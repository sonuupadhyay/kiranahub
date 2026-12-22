import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { withTransactionOrFallback } from '../../config/db.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { DeliveryPartner, Shop, Wholesaler, WholesalerWarehouse } from '../../models/Business.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { AdminStaffAssignment, CommissionCalculationLog } from '../../models/Enterprise.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import {
  B2B_DISPUTE_STATUSES,
  B2BDispute,
  B2BReturn,
  Delivery,
  Order,
  OrderStatus,
  PurchaseOrder,
} from '../../models/Orders.js';
import { AuditLog, SystemSetting } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import { WholesaleInvoice } from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { commitReservedStockAtomic, releaseInventoryAtomic } from '../orders/b2c.routes.js';
import { reverseB2BOrderPromotions } from '../../services/b2bPromotionEngine.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function canViewSensitive(req: AuthenticatedRequest): boolean {
  return Boolean(req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('b2b_orders.view_sensitive'));
}

function maskMobile(val?: string | null): string {
  if (!val) return '';
  return val.replace(/.(?=.{4})/g, '*');
}

function maskEmail(val?: string | null): string {
  if (!val) return '';
  return val.replace(/^(.{1,2})[^@]*(@.*)$/, '$1***$2');
}

function csvEscape(v: unknown): string {
  return `"${String(v ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
}

function parseDateRange(from?: string, to?: string, period?: string): { start?: Date; end?: Date } {
  let start: Date | undefined;
  let end: Date | undefined;
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) start = d;
  } else if (period && period !== 'all') {
    const days = period === '7d' ? 7 : period === '90d' ? 90 : period === '365d' ? 365 : 30;
    start = new Date(Date.now() - days * 86400000);
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      end = d;
    }
  }
  return { start, end };
}

// Strict B2B Order / Purchase Order Lifecycle:
// New Order (pending) -> Pending Acceptance (pending_acceptance) -> Accepted (accepted) -> Processing -> Packed -> Dispatched -> Delivered / Partially Delivered
const ALLOWED_B2B_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ['pending_acceptance', 'accepted', 'cancelled', 'rejected'],
  pending_acceptance: ['accepted', 'cancelled', 'rejected'],
  accepted: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  dispatched: ['out_for_delivery', 'partially_delivered', 'delivered'],
  out_for_delivery: ['partially_delivered', 'delivered'],
  partially_delivered: ['dispatched', 'partially_delivered', 'delivered'],
  delivered: ['refund_requested'],
  refund_requested: ['refunded'],
  cancelled: [],
  rejected: [],
  refunded: [],
};

async function resolveB2bOrderOrThrow(idOrNumber: string) {
  const ord = Types.ObjectId.isValid(idOrNumber)
    ? await Order.findOne({ _id: idOrNumber, orderType: 'b2b' })
    : await Order.findOne({ orderNumber: idOrNumber, orderType: 'b2b' });
  if (!ord) throw new AppError(404, 'B2B purchase order not found', 'B2B_ORDER_NOT_FOUND');
  return ord;
}

function formatWholesalerCode(w?: { _id?: Types.ObjectId | string; wholesalerCode?: string } | null): string {
  if (!w?._id) return '—';
  return w.wholesalerCode || `WHL-${String(w._id).slice(-6).toUpperCase()}`;
}

async function buildB2bOrderFilter(queryParams: Record<string, unknown>) {
  const view = String(queryParams.view || 'all').trim();
  const status = String(queryParams.status || '').trim();
  const paymentMode = String(queryParams.paymentMode || '').trim();
  const paymentStatus = String(queryParams.paymentStatus || '').trim();
  const creditStatus = String(queryParams.creditStatus || '').trim();
  const deliveryStatus = String(queryParams.deliveryStatus || '').trim();
  const retailerId = String(queryParams.retailerId || '').trim();
  const wholesalerId = String(queryParams.wholesalerId || '').trim();
  const pincode = String(queryParams.pincode || '').trim();
  const search = String(queryParams.search || '').trim();
  const { start, end } = parseDateRange(
    queryParams.from as string | undefined,
    queryParams.to as string | undefined,
    queryParams.period as string | undefined
  );

  const filter: Record<string, unknown> = { orderType: 'b2b' };

  const viewMap: Record<string, unknown> = {
    new: 'pending',
    pending_acceptance: 'pending_acceptance',
    accepted: 'accepted',
    processing: 'processing',
    packed: 'packed',
    dispatched: { $in: ['dispatched', 'out_for_delivery', 'ready_for_pickup'] },
    delivered: 'delivered',
    partially_delivered: 'partially_delivered',
    cancelled: { $in: ['cancelled', 'rejected'] },
  };
  if (view && view !== 'all' && viewMap[view]) {
    filter.status = viewMap[view];
  } else if (status && status !== 'all') {
    filter.status = status;
  }

  if (paymentMode && paymentMode !== 'all') filter.paymentMode = paymentMode;
  if (paymentStatus && paymentStatus !== 'all') filter.paymentStatus = paymentStatus;
  if (wholesalerId && Types.ObjectId.isValid(wholesalerId)) filter.sellerId = new Types.ObjectId(wholesalerId);
  if (retailerId && Types.ObjectId.isValid(retailerId)) filter.buyerId = new Types.ObjectId(retailerId);
  if (pincode) filter['deliveryAddress.pincode'] = pincode;
  if (start || end) filter.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };

  if (creditStatus && creditStatus !== 'all') {
    if (creditStatus === 'credit_used') filter.paymentMode = 'supplier_credit';
    else if (creditStatus === 'no_credit') filter.paymentMode = { $ne: 'supplier_credit' };
    else {
      filter.paymentMode = 'supplier_credit';
      filter.paymentStatus = creditStatus;
    }
  }

  if (deliveryStatus && deliveryStatus !== 'all') {
    const dels = await Delivery.find({ orderType: 'b2b', status: deliveryStatus }).select('orderId').lean();
    filter._id = { $in: dels.map((d) => d.orderId) };
  }

  if (search) {
    const rx = escapeRegex(search);
    const [matchedBuyers, matchedShops, matchedWs] = await Promise.all([
      User.find({ $or: [{ fullName: { $regex: rx, $options: 'i' } }, { mobile: { $regex: rx, $options: 'i' } }] }).select('_id').lean(),
      Shop.find({ name: { $regex: rx, $options: 'i' } }).select('ownerId').lean(),
      Wholesaler.find({ $or: [{ companyName: { $regex: rx, $options: 'i' } }, { wholesalerCode: { $regex: rx, $options: 'i' } }] }).select('_id').lean(),
    ]);
    const buyerIds = [...new Set([...matchedBuyers.map((u) => u._id), ...matchedShops.map((s) => s.ownerId)])];
    const orClauses: Record<string, unknown>[] = [
      { orderNumber: { $regex: rx, $options: 'i' } },
      { invoiceNumber: { $regex: rx, $options: 'i' } },
      { 'b2bFulfillment.poNumber': { $regex: rx, $options: 'i' } },
      { 'items.name': { $regex: rx, $options: 'i' } },
      { 'items.sku': { $regex: rx, $options: 'i' } },
      { 'deliveryAddress.pincode': { $regex: rx, $options: 'i' } },
    ];
    if (buyerIds.length) orClauses.push({ buyerId: { $in: buyerIds } });
    if (matchedWs.length) orClauses.push({ sellerId: { $in: matchedWs.map((w) => w._id) } });
    filter.$or = orClauses;
  }

  return filter;
}

// ---------------------------------------------------------------------------
// 1. SIDEBAR COUNTS & DASHBOARD STATS
// ---------------------------------------------------------------------------
router.get(
  '/b2b-orders/sidebar-counts',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (_req, res) => {
    const [
      all,
      newOrders,
      pendingAcceptance,
      accepted,
      processing,
      packed,
      dispatched,
      delivered,
      partiallyDelivered,
      cancelled,
      returns,
      disputes,
    ] = await Promise.all([
      Order.countDocuments({ orderType: 'b2b' }),
      Order.countDocuments({ orderType: 'b2b', status: 'pending' }),
      Order.countDocuments({ orderType: 'b2b', status: 'pending_acceptance' }),
      Order.countDocuments({ orderType: 'b2b', status: 'accepted' }),
      Order.countDocuments({ orderType: 'b2b', status: 'processing' }),
      Order.countDocuments({ orderType: 'b2b', status: 'packed' }),
      Order.countDocuments({ orderType: 'b2b', status: { $in: ['dispatched', 'out_for_delivery', 'ready_for_pickup'] } }),
      Order.countDocuments({ orderType: 'b2b', status: 'delivered' }),
      Order.countDocuments({ orderType: 'b2b', status: 'partially_delivered' }),
      Order.countDocuments({ orderType: 'b2b', status: { $in: ['cancelled', 'rejected'] } }),
      B2BReturn.countDocuments({}),
      B2BDispute.countDocuments({}),
    ]);

    return ok(res, {
      'b2b-orders-all': all,
      'b2b-orders-new': newOrders,
      'b2b-orders-pending-acceptance': pendingAcceptance,
      'b2b-orders-accepted': accepted,
      'b2b-orders-processing': processing,
      'b2b-orders-packed': packed,
      'b2b-orders-dispatched': dispatched,
      'b2b-orders-delivered': delivered,
      'b2b-orders-partially-delivered': partiallyDelivered,
      'b2b-orders-cancelled': cancelled,
      'b2b-orders-returns': returns,
      'b2b-orders-disputes': disputes,
    });
  })
);

router.get(
  '/b2b-orders/stats',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req, res) => {
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);
    const wholesalerId = req.query.wholesalerId ? String(req.query.wholesalerId) : '';
    const dateFilter: Record<string, unknown> = start || end ? { createdAt: { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) } } : {};
    const orderQuery: Record<string, unknown> = {
      orderType: 'b2b',
      ...dateFilter,
      ...(wholesalerId && Types.ObjectId.isValid(wholesalerId) ? { sellerId: new Types.ObjectId(wholesalerId) } : {}),
    };

    const [orders, returnRequests, openDisputes, creditAccounts, wholesalers, buyers] = await Promise.all([
      Order.find(orderQuery)
        .select('status paymentStatus paymentMode subtotalPaise totalPaise platformFeePaise sellerId buyerId createdAt')
        .lean(),
      B2BReturn.countDocuments(dateFilter),
      B2BDispute.countDocuments({ ...dateFilter, status: { $nin: ['resolved', 'rejected', 'closed'] } }),
      SupplierCreditAccount.find(wholesalerId && Types.ObjectId.isValid(wholesalerId) ? { wholesalerId } : {}).select('outstandingPaise').lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('_id companyName wholesalerCode').sort({ companyName: 1 }).lean(),
      User.find({ roles: { $in: ['retail_shopkeeper', 'business_buyer'] } }).select('_id fullName mobile').sort({ fullName: 1 }).limit(150).lean(),
    ]);

    let newOrders = 0;
    let pendingAcceptance = 0;
    let acceptedOrders = 0;
    let processingOrders = 0;
    let packedOrders = 0;
    let dispatchedOrders = 0;
    let deliveredOrders = 0;
    let partiallyDeliveredOrders = 0;
    let cancelledOrders = 0;
    let totalB2bOrderValuePaise = 0;
    let totalWholesaleSalesPaise = 0;
    let totalCommissionPaise = 0;
    let pendingPaymentsPaise = 0;

    const dailyMap = new Map<string, { label: string; orders: number; valueInr: number; commissionInr: number }>();
    const statusMap = new Map<string, number>();
    const wsSalesMap = new Map<string, number>();
    const buyerSalesMap = new Map<string, number>();

    for (const o of orders) {
      statusMap.set(o.status, (statusMap.get(o.status) || 0) + 1);
      if (o.status === 'pending') newOrders += 1;
      else if (o.status === 'pending_acceptance') pendingAcceptance += 1;
      else if (o.status === 'accepted') acceptedOrders += 1;
      else if (o.status === 'processing') processingOrders += 1;
      else if (o.status === 'packed') packedOrders += 1;
      else if (o.status === 'dispatched' || o.status === 'out_for_delivery' || o.status === 'ready_for_pickup') dispatchedOrders += 1;
      else if (o.status === 'delivered') deliveredOrders += 1;
      else if (o.status === 'partially_delivered') partiallyDeliveredOrders += 1;
      else if (o.status === 'cancelled' || o.status === 'rejected') cancelledOrders += 1;

      const isActiveRev = !['cancelled', 'rejected', 'refunded'].includes(o.status);
      if (isActiveRev) {
        totalB2bOrderValuePaise += Number(o.totalPaise || 0);
        totalWholesaleSalesPaise += Number(o.subtotalPaise || 0);
        totalCommissionPaise += Number(o.platformFeePaise || 0);
        wsSalesMap.set(String(o.sellerId), (wsSalesMap.get(String(o.sellerId)) || 0) + Number(o.totalPaise || 0));
        buyerSalesMap.set(String(o.buyerId), (buyerSalesMap.get(String(o.buyerId)) || 0) + Number(o.totalPaise || 0));
        if (['pending', 'authorized', 'failed'].includes(o.paymentStatus)) {
          pendingPaymentsPaise += Number(o.totalPaise || 0);
        }
      }

      const dayKey = new Date(o.createdAt || Date.now()).toISOString().slice(0, 10);
      const dEntry = dailyMap.get(dayKey) || { label: dayKey.slice(5), orders: 0, valueInr: 0, commissionInr: 0 };
      dEntry.orders += 1;
      if (isActiveRev) {
        dEntry.valueInr += Math.round(Number(o.totalPaise || 0) / 100);
        dEntry.commissionInr += Math.round(Number(o.platformFeePaise || 0) / 100);
      }
      dailyMap.set(dayKey, dEntry);
    }

    const outstandingCreditPaise = creditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
    const wsNameMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

    return ok(res, {
      kpis: {
        totalPurchaseOrders: orders.length,
        newOrders,
        pendingAcceptance,
        acceptedOrders,
        processingOrders,
        packedOrders,
        dispatchedOrders,
        deliveredOrders,
        partiallyDeliveredOrders,
        cancelledOrders,
        returnRequests,
        openDisputes,
        totalB2bOrderValuePaise,
        totalWholesaleSalesPaise,
        totalCommissionPaise,
        pendingPaymentsPaise,
        outstandingCreditPaise,
      },
      wholesalers,
      retailers: buyers,
      charts: {
        dailyTrend: Array.from(dailyMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([, v]) => v),
        statusBreakdown: Array.from(statusMap.entries()).map(([name, value]) => ({ name, value })),
        topWholesalers: Array.from(wsSalesMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([wid, val]) => ({ label: (wsNameMap.get(wid) || 'Wholesaler').slice(0, 14), value: Math.round(val / 100) })),
      },
    });
  })
);

// ---------------------------------------------------------------------------
// 2. B2B PURCHASE ORDERS DIRECTORY & CSV/EXCEL EXPORT
// ---------------------------------------------------------------------------
router.get(
  '/b2b-orders/export',
  requirePermission('b2b_orders.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const filter = await buildB2bOrderFilter(req.query as Record<string, unknown>);
    const format = String(req.query.format || 'csv').toLowerCase();
    const sep = format === 'excel' ? '\t' : ',';
    const sensitive = canViewSensitive(req);

    const orders = await Order.find(filter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(2000).lean();
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const buyerIds = [...new Set(orders.map((o) => (o.buyerId as unknown as { _id?: Types.ObjectId })?._id || o.buyerId))];
    const [wholesalers, shops] = await Promise.all([
      sellerIds.length ? Wholesaler.find({ _id: { $in: sellerIds } }).select('companyName wholesalerCode').lean() : Promise.resolve([]),
      buyerIds.length ? Shop.find({ ownerId: { $in: buyerIds } }).select('ownerId name').lean() : Promise.resolve([]),
    ]);
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const shopMap = new Map(shops.map((s) => [String(s.ownerId), s]));

    const headers = [
      'Purchase Order ID',
      'Retailer Name',
      'Retailer ID',
      'Wholesaler Name',
      'Wholesaler ID',
      'Products Count',
      'Total Quantities',
      'Wholesale Price (INR)',
      'GST (INR)',
      'Commission (INR)',
      'Total Amount (INR)',
      'Payment Type',
      'Credit Status',
      'Order Status',
      'Order Date',
    ];
    const rows = orders.map((o) => {
      const buyer = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const bId = String(buyer?._id || o.buyerId);
      const shop = shopMap.get(bId);
      const ws = wsMap.get(String(o.sellerId));
      const qtySum = (o.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0);
      return [
        o.b2bFulfillment?.poNumber || o.orderNumber,
        shop?.name || buyer?.fullName || (sensitive ? buyer?.mobile || 'Retailer' : maskMobile(buyer?.mobile) || 'Retailer'),
        `RET-${bId.slice(-6).toUpperCase()}`,
        ws?.companyName || 'Wholesaler',
        formatWholesalerCode(ws ? { _id: ws._id, wholesalerCode: ws.wholesalerCode } : null),
        (o.items || []).length,
        qtySum,
        (Number(o.subtotalPaise || 0) / 100).toFixed(2),
        (Number(o.taxPaise || 0) / 100).toFixed(2),
        (Number(o.platformFeePaise || 0) / 100).toFixed(2),
        (Number(o.totalPaise || 0) / 100).toFixed(2),
        o.paymentMode,
        o.paymentMode === 'supplier_credit' ? `Supplier Credit (${o.paymentStatus})` : 'Not Used',
        o.status,
        new Date(o.createdAt || Date.now()).toISOString(),
      ];
    });

    const content = (format === 'excel' ? '\uFEFF' : '') + [headers.map(csvEscape).join(sep), ...rows.map((r) => r.map(csvEscape).join(sep))].join('\n');
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2B_ORDERS_EXPORTED', resourceType: 'Order', details: { count: rows.length, format }, req });
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-b2b-orders.${format === 'excel' ? 'xls' : 'csv'}"`);
    return res.status(200).send(content);
  })
);

router.get(
  '/b2b-orders',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const sortByRaw = String(req.query.sortBy || 'createdAt');
    const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;

    const filter = await buildB2bOrderFilter(req.query as Record<string, unknown>);
    const sortField = ['createdAt', 'totalPaise', 'status'].includes(sortByRaw) ? sortByRaw : 'createdAt';
    const [orders, total] = await Promise.all([
      Order.find(filter).populate('buyerId', 'fullName mobile email status').sort({ [sortField]: sortDir, _id: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);

    const orderIds = orders.map((o) => o._id);
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const buyerIds = [...new Set(orders.map((o) => (o.buyerId as unknown as { _id?: Types.ObjectId })?._id || o.buyerId))];
    const [wholesalers, shops, deliveries] = await Promise.all([
      sellerIds.length ? Wholesaler.find({ _id: { $in: sellerIds } }).select('_id companyName wholesalerCode pincode city').lean() : Promise.resolve([]),
      buyerIds.length ? Shop.find({ ownerId: { $in: buyerIds } }).select('_id ownerId name pincode').lean() : Promise.resolve([]),
      orderIds.length ? Delivery.find({ orderId: { $in: orderIds } }).select('orderId status').lean() : Promise.resolve([]),
    ]);
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const shopMap = new Map(shops.map((s) => [String(s.ownerId), s]));
    const delivMap = new Map(deliveries.map((d) => [String(d.orderId), d.status]));
    const sensitive = canViewSensitive(req);

    let items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const bId = String(buyer?._id || o.buyerId);
      const shop = shopMap.get(bId);
      const ws = wsMap.get(String(o.sellerId));
      const totalQty = (o.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
      return {
        ...o,
        poNumber: o.b2bFulfillment?.poNumber || o.orderNumber,
        retailerName: shop?.name || buyer?.fullName || o.deliveryAddress?.recipientName || 'Retailer',
        retailerCode: shop ? `SHP-${String(shop._id).slice(-6).toUpperCase()}` : `BUY-${bId.slice(-6).toUpperCase()}`,
        retailerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: formatWholesalerCode(ws),
        productCount: (o.items || []).length,
        productSummary: (o.items || []).slice(0, 2).map((i) => i.name).join(', '),
        totalQuantity: totalQty,
        creditStatus: o.paymentMode === 'supplier_credit' ? `Supplier Credit (${o.paymentStatus})` : 'Not Used',
        isCreditUsed: o.paymentMode === 'supplier_credit',
        deliveryStatus: delivMap.get(String(o._id)) || 'unassigned',
        pincode: o.deliveryAddress?.pincode || shop?.pincode || '',
        masked: !sensitive,
      };
    });

    if (sortByRaw === 'quantity') {
      items = items.sort((a, b) => (a.totalQuantity - b.totalQuantity) * sortDir);
    }

    return ok(res, { items, total, page, limit });
  })
);

// ---------------------------------------------------------------------------
// 3. CANCELLATIONS, RETURNS, DISPUTES & PURCHASE ORDER DRAFTS (BEFORE :id)
// ---------------------------------------------------------------------------
router.get(
  '/b2b-orders/cancellations',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = String(req.query.search || '').trim();
    const filter: Record<string, unknown> = {
      orderType: 'b2b',
      $or: [{ status: { $in: ['cancelled', 'rejected'] } }, { 'cancellation.approvalStatus': { $in: ['pending', 'approved', 'rejected'] } }],
    };
    if (search) filter.orderNumber = { $regex: escapeRegex(search), $options: 'i' };

    const [orders, total] = await Promise.all([
      Order.find(filter).populate('buyerId', 'fullName mobile').sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    const wsIds = [...new Set(orders.map((o) => o.sellerId))];
    const wholesalers = wsIds.length ? await Wholesaler.find({ _id: { $in: wsIds } }).select('companyName wholesalerCode').lean() : [];
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    const items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string } | null;
      const ws = wsMap.get(String(o.sellerId));
      return {
        _id: o._id,
        orderNumber: o.orderNumber,
        poNumber: o.b2bFulfillment?.poNumber || o.orderNumber,
        retailerName: buyer?.fullName || 'Retailer',
        wholesalerName: ws?.companyName || 'Wholesaler',
        cancellationReason: o.cancellation?.reason || o.cancellationReason || o.rejectionReason || '—',
        requestedBy: o.cancellation?.requestedBy || 'system',
        requestDate: o.cancellation?.requestedAt || o.updatedAt || o.createdAt,
        currentStatus: o.status,
        paymentStatus: o.paymentStatus,
        creditStatus: o.paymentMode === 'supplier_credit' ? o.paymentStatus : 'none',
        stockRestored: Boolean(o.cancellation?.stockRestored),
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/b2b-orders/returns',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const statusFilter = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const query: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'all') query.status = statusFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ returnNumber: { $regex: rx, $options: 'i' } }, { orderNumber: { $regex: rx, $options: 'i' } }, { notes: { $regex: rx, $options: 'i' } }];
    }

    const [returns, total] = await Promise.all([
      B2BReturn.find(query)
        .populate('buyerId', 'fullName mobile')
        .populate('wholesalerId', 'companyName wholesalerCode')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      B2BReturn.countDocuments(query),
    ]);
    const sensitive = canViewSensitive(req);
    const items = returns.map((r) => {
      const buyer = r.buyerId as unknown as { fullName?: string; mobile?: string } | null;
      const ws = r.wholesalerId as unknown as { companyName?: string; wholesalerCode?: string } | null;
      return {
        ...r,
        retailerName: buyer?.fullName || 'Retailer',
        retailerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
        wholesalerName: ws?.companyName || 'Wholesaler',
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/b2b-orders/disputes',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const statusFilter = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const query: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'all') query.status = statusFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ disputeRef: { $regex: rx, $options: 'i' } }, { orderNumber: { $regex: rx, $options: 'i' } }, { description: { $regex: rx, $options: 'i' } }];
    }

    const [disputes, total, staffAssignments] = await Promise.all([
      B2BDispute.find(query)
        .populate('buyerId', 'fullName mobile')
        .populate('wholesalerId', 'companyName wholesalerCode')
        .populate('assignedTo', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      B2BDispute.countDocuments(query),
      AdminStaffAssignment.find({ isActive: true }).populate('userId', 'fullName activeRole').lean(),
    ]);
    const items = disputes.map((d) => {
      const buyer = d.buyerId as unknown as { fullName?: string } | null;
      const ws = d.wholesalerId as unknown as { companyName?: string } | null;
      const admin = d.assignedTo as unknown as { fullName?: string } | null;
      return {
        ...d,
        retailerName: buyer?.fullName || 'Retailer',
        wholesalerName: ws?.companyName || 'Wholesaler',
        assignedAdminName: admin?.fullName || null,
      };
    });
    const admins = staffAssignments
      .map((s) => {
        const u = s.userId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
        return u ? { _id: String(u._id), fullName: u.fullName || 'Admin', role: s.staffRoleCode } : null;
      })
      .filter(Boolean);
    return ok(res, { items, total, page, limit, staffAdmins: admins });
  })
);

router.get(
  '/b2b-orders/purchase-orders',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (_req, res) => {
    const pos = await PurchaseOrder.find({})
      .populate('buyerId', 'fullName mobile')
      .populate('wholesalerId', 'companyName wholesalerCode')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, pos);
  })
);

// ---------------------------------------------------------------------------
// 4. COMPLETE PURCHASE ORDER DETAIL VIEW
// ---------------------------------------------------------------------------
router.get(
  '/b2b-orders/:id',
  requirePermission('b2b_orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const orderDoc = await resolveB2bOrderOrThrow(String(req.params.id));
    const oid = orderDoc._id;
    const o = orderDoc.toObject();
    const sensitive = canViewSensitive(req);

    const productIds = (o.items || []).map((i) => i.productId).filter(Boolean);
    const [
      buyerUser,
      retailerShop,
      wholesaler,
      warehouses,
      products,
      inventories,
      payments,
      refunds,
      delivery,
      returns,
      disputes,
      commissionLogs,
      invoices,
      poDoc,
      supplierCreditAccts,
      supplierCreditTxns,
      auditLogs,
      deliveryPartners,
    ] = await Promise.all([
      User.findById(o.buyerId).select('fullName mobile email status createdAt').lean(),
      Shop.findOne({ ownerId: o.buyerId }).select('name businessName mobile address pincode city state approvalStatus accountStatus').lean(),
      Wholesaler.findById(o.sellerId).select('companyName businessName wholesalerCode mobile email address warehouseAddress pincode city state approvalStatus accountStatus ownerId').lean(),
      WholesalerWarehouse.find({ wholesalerId: o.sellerId, isActive: true }).lean(),
      productIds.length ? Product.find({ _id: { $in: productIds } }).populate('categoryId', 'name').select('_id masterProductId name brand sku images categoryId').lean() : Promise.resolve([]),
      productIds.length ? Inventory.find({ sellerId: o.sellerId, productId: { $in: productIds } }).select('productId availableStock reservedStock').lean() : Promise.resolve([]),
      Payment.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      Refund.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      Delivery.findOne({ orderId: oid }).populate({ path: 'deliveryPartnerId', populate: { path: 'userId', select: 'fullName mobile' } }).lean(),
      B2BReturn.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      B2BDispute.find({ orderId: oid }).populate('assignedTo', 'fullName').sort({ createdAt: -1 }).lean(),
      CommissionCalculationLog.find({ orderId: oid }).populate('ruleId', 'code name feeMode rateBps').lean(),
      WholesaleInvoice.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      PurchaseOrder.findOne({ orderId: oid }).lean(),
      SupplierCreditAccount.find({ wholesalerId: o.sellerId, buyerId: o.buyerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId: o.sellerId, buyerId: o.buyerId }).sort({ createdAt: -1 }).limit(20).lean(),
      AuditLog.find({ $or: [{ resourceId: String(oid) }, { resourceId: o.orderNumber }] }).populate('actorId', 'fullName').sort({ createdAt: -1 }).limit(40).lean(),
      DeliveryPartner.find({ verificationStatus: 'approved' }).populate('userId', 'fullName mobile').limit(40).lean(),
    ]);

    const prodMap = new Map(products.map((p) => [String(p._id), p]));
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const isInterState =
      o.b2bFulfillment?.isInterState ??
      Boolean(wholesaler?.state && o.deliveryAddress?.state && wholesaler.state.trim().toLowerCase() !== o.deliveryAddress.state.trim().toLowerCase());

    const totalSubtotal = Number(o.subtotalPaise || 0) || 1;
    const items = (o.items || []).map((it) => {
      const p = prodMap.get(String(it.productId));
      const inv = invMap.get(String(it.productId));
      const cat = p?.categoryId as unknown as { name?: string } | null;
      const lineShare = ((it.unitPricePaise || 0) * (it.quantity || 1)) / totalSubtotal;
      const lineTax = Number(it.taxPaise || 0);
      const lineComm = it.commissionPaise ?? Math.round(Number(o.platformFeePaise || 0) * lineShare);
      return {
        ...it,
        imageUrl: it.imageUrl || p?.images?.[0] || null,
        masterProductId: it.masterProductId || p?.masterProductId || null,
        brand: it.brand || p?.brand || '—',
        categoryName: it.categoryName || cat?.name || 'Wholesale',
        sku: it.sku || p?.sku || '—',
        acceptedQty: it.acceptedQty ?? it.quantity,
        packedQty: it.packedQty ?? 0,
        dispatchedQty: it.dispatchedQty ?? 0,
        deliveredQty: it.deliveredQty ?? (o.status === 'delivered' ? it.quantity : 0),
        returnedQty: it.returnedQty ?? 0,
        cgstPaise: it.cgstPaise ?? (isInterState ? 0 : Math.floor(lineTax / 2)),
        sgstPaise: it.sgstPaise ?? (isInterState ? 0 : lineTax - Math.floor(lineTax / 2)),
        igstPaise: it.igstPaise ?? (isInterState ? lineTax : 0),
        commissionPaise: lineComm,
        availableStock: inv?.availableStock ?? null,
      };
    });

    const totalTax = Number(o.taxPaise || 0);
    const storedGstSum =
      Number(o.b2bFulfillment?.cgstPaise || 0) +
      Number(o.b2bFulfillment?.sgstPaise || 0) +
      Number(o.b2bFulfillment?.igstPaise || 0);
    const cgstPaise = storedGstSum > 0 ? Number(o.b2bFulfillment?.cgstPaise || 0) : isInterState ? 0 : Math.floor(totalTax / 2);
    const sgstPaise = storedGstSum > 0 ? Number(o.b2bFulfillment?.sgstPaise || 0) : isInterState ? 0 : totalTax - Math.floor(totalTax / 2);
    const igstPaise = storedGstSum > 0 ? Number(o.b2bFulfillment?.igstPaise || 0) : isInterState ? totalTax : 0;

    const primaryPayment = payments[0] || null;
    const creditAcct = supplierCreditAccts[0] || null;
    const amountPaidPaise = o.paymentStatus === 'paid' ? o.totalPaise : primaryPayment?.status === 'verified' ? primaryPayment.amountPaise : 0;

    return ok(res, {
      order: {
        ...o,
        poNumber: o.b2bFulfillment?.poNumber || poDoc?.poNumber || o.orderNumber,
        orderSource: o.orderSource || 'web',
        expectedDeliveryAt: o.expectedDeliveryAt || new Date(new Date(o.createdAt || Date.now()).getTime() + 48 * 3600000),
      },
      retailer: {
        _id: o.buyerId,
        shopId: retailerShop?._id || null,
        name: retailerShop?.name || buyerUser?.fullName || 'Retailer',
        storeName: retailerShop?.businessName || retailerShop?.name || 'Business Buyer / Store',
        mobile: sensitive ? buyerUser?.mobile || retailerShop?.mobile || '' : maskMobile(buyerUser?.mobile || retailerShop?.mobile),
        email: sensitive ? buyerUser?.email || '' : maskEmail(buyerUser?.email),
        address: retailerShop?.address || o.deliveryAddress?.line1 || '',
        city: retailerShop?.city || o.deliveryAddress?.city || '',
        state: retailerShop?.state || o.deliveryAddress?.state || '',
        pincode: retailerShop?.pincode || o.deliveryAddress?.pincode || '',
        accountStatus: retailerShop?.accountStatus || buyerUser?.status || 'active',
        masked: !sensitive,
      },
      wholesaler: wholesaler
        ? {
            _id: wholesaler._id,
            wholesalerCode: formatWholesalerCode(wholesaler),
            companyName: wholesaler.companyName,
            businessName: wholesaler.businessName || wholesaler.companyName,
            mobile: sensitive ? wholesaler.mobile : maskMobile(wholesaler.mobile),
            email: sensitive ? wholesaler.email || '' : maskEmail(wholesaler.email),
            warehouseAddress: wholesaler.warehouseAddress || wholesaler.address,
            city: wholesaler.city,
            state: wholesaler.state,
            pincode: wholesaler.pincode,
            accountStatus: wholesaler.accountStatus || wholesaler.approvalStatus,
            warehouses,
          }
        : null,
      items,
      financial: {
        subtotalPaise: o.subtotalPaise,
        discountPaise: o.discountPaise || 0,
        taxPaise: totalTax,
        isInterState,
        cgstPaise,
        sgstPaise,
        igstPaise,
        deliveryFeePaise: o.deliveryFeePaise || 0,
        additionalChargesPaise: o.b2bFulfillment?.additionalChargesPaise || 0,
        additionalChargesNote: o.b2bFulfillment?.additionalChargesNote || null,
        platformFeePaise: o.platformFeePaise || 0,
        sellerPayablePaise: o.sellerPayablePaise || 0,
        totalPaise: o.totalPaise,
        commissionLogs,
        invoices,
      },
      payment: {
        paymentMode: o.paymentMode,
        paymentStatus: o.paymentStatus,
        paymentRef: primaryPayment?.paymentRef || null,
        amountPaidPaise,
        outstandingAmountPaise: o.paymentStatus === 'paid' || o.paymentStatus === 'refunded' ? 0 : Math.max(0, o.totalPaise - amountPaidPaise),
        payments,
        refunds,
      },
      credit: {
        creditUsed: o.paymentMode === 'supplier_credit',
        creditProvider: o.paymentMode === 'supplier_credit' ? 'Wholesaler Supplier Credit' : 'None',
        supplierCredit: creditAcct
          ? {
              accountId: creditAcct._id,
              status: creditAcct.status,
              creditLimitPaise: creditAcct.creditLimitPaise,
              outstandingPaise: creditAcct.outstandingPaise,
              repaymentStatus: creditAcct.outstandingPaise > 0 ? 'due' : 'settled',
              nextDueDate: creditAcct.nextDueDate,
              transactions: supplierCreditTxns,
            }
          : null,
      },
      delivery,
      deliveryPartners: deliveryPartners.map((dp) => {
        const u = dp.userId as unknown as { fullName?: string; mobile?: string } | null;
        return { _id: String(dp._id), name: u?.fullName || 'Partner', vehicleType: dp.vehicleType, vehicleNumber: dp.vehicleNumber };
      }),
      returns,
      disputes,
      auditLogs,
      allowedNextStatuses: ALLOWED_B2B_TRANSITIONS[o.status] || [],
    });
  })
);

// ---------------------------------------------------------------------------
// 5. WHOLESALER ACCEPTANCE / PARTIAL ACCEPTANCE & LIFECYCLE TRANSITIONS
// ---------------------------------------------------------------------------
router.post(
  '/b2b-orders/:id/accept',
  requirePermission('b2b_orders.update_status'),
  validate(
    z.object({
      decision: z.enum(['accepted', 'rejected']),
      wholesalerConfirmed: z.boolean().default(false),
      adminRuleOverride: z.boolean().default(false),
      remarks: z.string().min(3).max(500),
      expectedDispatchAt: z.string().optional(),
      acceptedItems: z.array(z.object({ productId: z.string(), acceptedQty: z.number().int().min(0), itemRemarks: z.string().optional() })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveB2bOrderOrThrow(String(req.params.id));
    if (!['pending', 'pending_acceptance'].includes(order.status)) {
      throw new AppError(400, `Cannot accept/reject purchase order in status "${order.status}"`, 'INVALID_STATE');
    }

    const { decision, wholesalerConfirmed, adminRuleOverride, remarks, expectedDispatchAt, acceptedItems } = req.body as {
      decision: 'accepted' | 'rejected';
      wholesalerConfirmed: boolean;
      adminRuleOverride: boolean;
      remarks: string;
      expectedDispatchAt?: string;
      acceptedItems?: { productId: string; acceptedQty: number; itemRemarks?: string }[];
    };

    if (decision === 'accepted' && !wholesalerConfirmed) {
      const ruleSetting = await SystemSetting.findOne({ key: 'b2b_allow_admin_auto_accept' }).lean();
      if (!adminRuleOverride && ruleSetting?.value !== true) {
        throw new AppError(400, 'Explicit wholesaler acceptance confirmation or configured rule override is required before accepting purchase order', 'WHOLESALER_ACCEPTANCE_REQUIRED');
      }
    }

    const prevStatus = order.status;
    await withTransactionOrFallback(async (session) => {
      if (decision === 'rejected') {
        for (const item of order.items) {
          await releaseInventoryAtomic({
            sellerId: order.sellerId,
            productId: item.productId,
            qty: item.quantity,
            actorId: req.user!._id,
            referenceType: 'B2BOrderRejected',
            referenceId: order.orderNumber,
            session,
          });
        }
        order.status = 'rejected';
        order.rejectionReason = remarks;
      } else {
        let partial = false;
        for (const item of order.items) {
          const override = acceptedItems?.find((a) => String(a.productId) === String(item.productId));
          const accQty = override ? Math.min(item.quantity, override.acceptedQty) : item.quantity;
          item.acceptedQty = accQty;
          if (override?.itemRemarks) item.itemRemarks = override.itemRemarks;
          if (accQty < item.quantity) {
            partial = true;
            const releaseQty = item.quantity - accQty;
            await releaseInventoryAtomic({
              sellerId: order.sellerId,
              productId: item.productId,
              qty: releaseQty,
              actorId: req.user!._id,
              referenceType: 'B2BPartialAcceptance',
              referenceId: order.orderNumber,
              session,
            });
          }
        }
        order.status = 'accepted';
        const curF = order.b2bFulfillment ? JSON.parse(JSON.stringify(order.b2bFulfillment)) : {};
        order.b2bFulfillment = {
          ...curF,
          acceptedAt: new Date(),
          acceptedBy: req.user!._id,
          wholesalerRemarks: remarks,
          hasPartialAcceptance: partial,
          ...(expectedDispatchAt ? { expectedDispatchAt: new Date(expectedDispatchAt) } : {}),
        };
      }

      order.statusHistory.push({
        previousStatus: prevStatus,
        status: order.status,
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.adminStaffRoleCode || req.user!.activeRole,
        note: remarks,
      });
      await order.save({ session: session ?? undefined });
    });

    const ws = await Wholesaler.findById(order.sellerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: 'B2B_ORDER_UPDATED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, status: order.status },
      targetUserIds: [String(order.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'wholesaler', 'business_buyer', 'retail_shopkeeper'],
    });
    await notificationService.dispatch({
      userId: order.buyerId,
      event: `B2B_ORDER_${order.status.toUpperCase()}`,
      title: `Purchase Order ${order.orderNumber} ${order.status}`,
      titleHi: `परचेज़ ऑर्डर ${order.orderNumber}: ${order.status}`,
      message: remarks,
      messageHi: remarks,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2B_ORDER_${order.status.toUpperCase()}`,
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: { previousStatus: prevStatus, decision, remarks, wholesalerConfirmed, adminRuleOverride },
      req,
    });
    if (decision === 'rejected') {
      await reverseOrderCommissionForEvent({
        orderId: order._id,
        triggerEvent: 'order_cancelled',
        reason: `B2B PO rejected: ${remarks}`,
        idempotencyKey: `rev_cancel_${String(order._id)}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    } else {
      const origUnits = order.items.reduce((s, it) => s + (it.quantity || 0), 0);
      const accUnits = order.items.reduce((s, it) => s + (it.acceptedQty ?? it.quantity ?? 0), 0);
      if (origUnits > 0 && accUnits < origUnits) {
        const reducedPaise = Math.max(0, Math.round((order.totalPaise * (origUnits - accUnits)) / origUnits));
        if (reducedPaise > 0) {
          await reverseOrderCommissionForEvent({
            orderId: order._id,
            triggerEvent: 'partial_cancellation',
            affectedOrderAmountPaise: reducedPaise,
            reason: `Partial acceptance (${accUnits}/${origUnits} units): ${remarks}`,
            idempotencyKey: `rev_part_acc_${String(order._id)}`,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
          });
        }
      }
      await evaluateAndRecognizeOrderCommission({
        orderId: order._id,
        eventType: 'order_accepted',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }
    return ok(res, order, `Purchase order ${order.status}`);
  })
);

router.patch(
  '/b2b-orders/:id/status',
  requirePermission('b2b_orders.update_status'),
  validate(
    z.object({
      status: z.enum(['pending_acceptance', 'accepted', 'processing', 'packed', 'dispatched', 'partially_delivered', 'delivered']),
      note: z.string().min(2).max(500),
      wholesalerConfirmed: z.boolean().optional(),
      adminRuleOverride: z.boolean().optional(),
      packageCount: z.number().int().min(1).optional(),
      totalWeightKg: z.number().positive().optional(),
      dimensionsCm: z.string().max(120).optional(),
      shippingProvider: z.string().max(120).optional(),
      trackingNumber: z.string().max(120).optional(),
      deliveryPartnerId: z.string().optional(),
      deliveryOtpVerified: z.boolean().optional(),
      deliveryProofUrl: z.string().optional(),
      deliveredItems: z.array(z.object({ productId: z.string(), deliveredQty: z.number().int().min(0) })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveB2bOrderOrThrow(String(req.params.id));
    let nextStatus = req.body.status as OrderStatus;
    if (order.status === nextStatus && nextStatus !== 'partially_delivered') {
      throw new AppError(400, `Purchase order is already "${nextStatus}"`, 'DUPLICATE_STATUS');
    }
    const allowed = ALLOWED_B2B_TRANSITIONS[order.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new AppError(400, `Invalid B2B status transition "${order.status}" -> "${nextStatus}". Allowed: ${allowed.join(', ') || 'none'}`, 'INVALID_ORDER_TRANSITION');
    }

    if (nextStatus === 'accepted' && !req.body.wholesalerConfirmed) {
      const ruleSetting = await SystemSetting.findOne({ key: 'b2b_allow_admin_auto_accept' }).lean();
      if (!req.body.adminRuleOverride && ruleSetting?.value !== true) {
        throw new AppError(400, 'Wholesaler acceptance confirmation or configured rule override is required', 'WHOLESALER_ACCEPTANCE_REQUIRED');
      }
    }

    const delivery = await Delivery.findOne({ orderId: order._id });
    if (nextStatus === 'delivered' || nextStatus === 'partially_delivered') {
      const partnerDone = delivery?.status === 'delivered';
      const selfPickup = ['buyer_pickup', 'store_pickup'].includes(order.fulfillmentType);
      const hasProof = Boolean(req.body.deliveryOtpVerified || req.body.deliveryProofUrl || delivery?.otpVerified || delivery?.proofUrl);
      if (!partnerDone && !selfPickup && !hasProof) {
        throw new AppError(400, 'Delivery confirmation, OTP verification, or proof of delivery is required before marking delivered/partially delivered', 'DELIVERY_CONFIRMATION_REQUIRED');
      }
    }

    const prevStatus = order.status;
    await withTransactionOrFallback(async (session) => {
      if (nextStatus === 'packed') {
        for (const it of order.items) {
          it.packedQty = it.acceptedQty ?? it.quantity;
        }
        const curF = order.b2bFulfillment ? JSON.parse(JSON.stringify(order.b2bFulfillment)) : {};
        order.b2bFulfillment = {
          ...curF,
          packing: {
            packageCount: req.body.packageCount || curF.packing?.packageCount || 1,
            totalWeightKg: req.body.totalWeightKg ?? curF.packing?.totalWeightKg,
            dimensionsCm: req.body.dimensionsCm || curF.packing?.dimensionsCm,
            packagingNotes: req.body.note,
            packedAt: new Date(),
            packedConfirmedBy: req.user!._id,
          },
        };
      } else if (nextStatus === 'dispatched') {
        const dispatchId = generateRef('DSP-B2B');
        for (const it of order.items) {
          it.dispatchedQty = it.acceptedQty ?? it.quantity;
        }
        const dispatchBatch = {
          dispatchId,
          dispatchedAt: new Date(),
          shippingProvider: req.body.shippingProvider || order.fulfillmentType,
          trackingNumber: req.body.trackingNumber || dispatchId,
          items: order.items.map((it) => ({ productId: it.productId, quantity: (it.acceptedQty ?? it.quantity) - (it.deliveredQty ?? 0) })),
          status: 'dispatched' as const,
          notes: req.body.note,
        };
        const curF = order.b2bFulfillment ? JSON.parse(JSON.stringify(order.b2bFulfillment)) : {};
        order.b2bFulfillment = {
          ...curF,
          dispatch: {
            dispatchId,
            dispatchedAt: dispatchBatch.dispatchedAt,
            shippingProvider: dispatchBatch.shippingProvider,
            trackingNumber: dispatchBatch.trackingNumber,
            dispatchStatus: 'in_transit',
          },
          dispatches: [...(curF.dispatches || []), dispatchBatch],
        };
      } else if (nextStatus === 'delivered' || nextStatus === 'partially_delivered') {
        let allFulfilled = true;
        for (const it of order.items) {
          const targetQty = it.acceptedQty ?? it.quantity;
          const prevDeliv = it.deliveredQty ?? 0;
          const batchInput = req.body.deliveredItems?.find((d: { productId: string; deliveredQty: number }) => String(d.productId) === String(it.productId));
          const addQty = batchInput ? Math.min(targetQty - prevDeliv, batchInput.deliveredQty) : nextStatus === 'delivered' ? targetQty - prevDeliv : 0;

          if (addQty > 0) {
            await commitReservedStockAtomic({
              sellerId: order.sellerId,
              productId: it.productId,
              qty: addQty,
              actorId: req.user!._id,
              referenceType: 'B2BDeliveryVerified',
              referenceId: order.orderNumber,
              session,
            });
            it.deliveredQty = prevDeliv + addQty;
          }
          if ((it.deliveredQty ?? 0) < targetQty) {
            allFulfilled = false;
          }
        }
        // Cannot mark complete 'delivered' until 100% of active ordered quantities are delivered
        if (!allFulfilled) {
          nextStatus = 'partially_delivered';
        }
        const curF = order.b2bFulfillment ? JSON.parse(JSON.stringify(order.b2bFulfillment)) : {};
        order.b2bFulfillment = {
          ...curF,
          deliveryConfirmation: {
            deliveredAt: new Date(),
            recipientName: order.deliveryAddress?.recipientName || 'Buyer',
            proofUrl: req.body.deliveryProofUrl || delivery?.proofUrl,
            otpVerified: Boolean(req.body.deliveryOtpVerified || delivery?.otpVerified),
            notes: req.body.note,
            isPartial: !allFulfilled,
          },
        };
      }

      order.status = nextStatus;
      order.statusHistory.push({
        previousStatus: prevStatus,
        status: nextStatus,
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.adminStaffRoleCode || req.user!.activeRole,
        note: req.body.note,
      });
      await order.save({ session: session ?? undefined });

      const delivStatusMap: Partial<Record<OrderStatus, string>> = {
        dispatched: 'picked_up',
        partially_delivered: 'in_transit',
        delivered: 'delivered',
      };
      if (req.body.deliveryPartnerId || delivStatusMap[nextStatus] || delivery) {
        await Delivery.findOneAndUpdate(
          { orderId: order._id },
          {
            ...(req.body.deliveryPartnerId ? { deliveryPartnerId: req.body.deliveryPartnerId } : {}),
            ...(delivStatusMap[nextStatus] ? { status: delivStatusMap[nextStatus] } : {}),
            ...(req.body.deliveryOtpVerified ? { otpVerified: true } : {}),
            ...(req.body.deliveryProofUrl ? { proofUrl: req.body.deliveryProofUrl } : {}),
            $setOnInsert: {
              deliveryRef: generateRef('DLV'),
              orderId: order._id,
              orderType: 'b2b',
              sellerId: order.sellerId,
              buyerId: order.buyerId,
              pickupAddress: 'Wholesaler Warehouse',
              dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.pincode || ''}`,
              pincode: order.deliveryAddress?.pincode,
            },
            $push: { timeline: { status: delivStatusMap[nextStatus] || nextStatus, timestamp: new Date(), note: req.body.note } },
          },
          { upsert: true, new: true, session: session ?? undefined }
        );
      }
    });

    const ws = await Wholesaler.findById(order.sellerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: nextStatus === 'dispatched' ? 'ORDER_DISPATCHED' : nextStatus === 'delivered' ? 'ORDER_DELIVERED' : 'B2B_ORDER_UPDATED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, previousStatus: prevStatus, status: nextStatus },
      targetUserIds: [String(order.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'wholesaler', 'business_buyer', 'retail_shopkeeper', 'delivery_partner'],
    });
    await notificationService.dispatch({
      userId: order.buyerId,
      event: 'B2B_ORDER_STATUS_UPDATED',
      title: `Purchase Order ${order.orderNumber}: ${nextStatus.replace(/_/g, ' ')}`,
      titleHi: `परचेज़ ऑर्डर ${order.orderNumber}: ${nextStatus.replace(/_/g, ' ')}`,
      message: req.body.note,
      messageHi: req.body.note,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2B_ORDER_STATUS_${nextStatus.toUpperCase()}`,
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: { previousStatus: prevStatus, nextStatus, note: req.body.note },
      req,
    });
    if (['accepted', 'dispatched', 'partially_delivered', 'delivered'].includes(nextStatus)) {
      await evaluateAndRecognizeOrderCommission({
        orderId: order._id,
        eventType:
          nextStatus === 'delivered'
            ? 'order_delivered'
            : nextStatus === 'partially_delivered'
              ? 'partially_delivered'
              : nextStatus === 'accepted'
                ? 'order_accepted'
                : 'order_dispatched',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }
    return ok(res, order, `B2B order updated to ${nextStatus}`);
  })
);

router.post(
  '/b2b-orders/:id/notes',
  requirePermission('b2b_orders.view'),
  validate(z.object({ note: z.string().min(2).max(1000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveB2bOrderOrThrow(String(req.params.id));
    order.adminNotes = order.adminNotes || [];
    order.adminNotes.push({ note: req.body.note.trim(), authorId: req.user!._id, authorName: req.user!.fullName, createdAt: new Date() });
    await order.save();
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2B_ORDER_NOTE_ADDED', resourceType: 'Order', resourceId: order.orderNumber, details: { note: req.body.note }, req });
    return ok(res, order.adminNotes, 'Note saved');
  })
);

// ---------------------------------------------------------------------------
// 6. CANCELLATION, RETURNS (CONDITION-VERIFIED RESTOCKING), & DISPUTES
// ---------------------------------------------------------------------------
router.post(
  '/b2b-orders/:id/cancel',
  requirePermission('b2b_orders.cancel'),
  validate(z.object({ reason: z.string().min(4).max(500), decision: z.enum(['approve', 'reject']).default('approve') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveB2bOrderOrThrow(String(req.params.id));
    if (req.body.decision === 'reject') {
      const curC = order.cancellation ? JSON.parse(JSON.stringify(order.cancellation)) : {};
      order.cancellation = { ...curC, approvalStatus: 'rejected', reviewedBy: req.user!._id, reviewedAt: new Date(), reviewNotes: req.body.reason };
      await order.save();
      await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2B_CANCEL_REJECTED', resourceType: 'Order', resourceId: order.orderNumber, details: { reason: req.body.reason }, req });
      return ok(res, order, 'Cancellation request rejected');
    }
    if (['dispatched', 'out_for_delivery', 'partially_delivered', 'delivered', 'refunded'].includes(order.status)) {
      throw new AppError(400, `Cannot cancel B2B order once "${order.status}"`, 'CANNOT_CANCEL_DISPATCHED_OR_DELIVERED');
    }
    if (order.status === 'cancelled' || order.cancellation?.stockRestored) {
      throw new AppError(409, 'B2B order already cancelled and stock reconciled', 'ALREADY_CANCELLED');
    }

    const prevStatus = order.status;
    await withTransactionOrFallback(async (session) => {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          qty: item.acceptedQty ?? item.quantity,
          actorId: req.user!._id,
          referenceType: 'AdminB2BCancel',
          referenceId: order.orderNumber,
          session,
        });
      }

      if (order.paymentMode === 'supplier_credit' && order.paymentStatus === 'authorized') {
        const acct = await SupplierCreditAccount.findOne({ wholesalerId: order.sellerId, buyerId: order.buyerId }).session(session ?? null);
        if (acct && acct.outstandingPaise >= order.totalPaise) {
          const before = acct.outstandingPaise;
          acct.outstandingPaise -= order.totalPaise;
          await acct.save({ session: session ?? undefined });
          await SupplierCreditTransaction.create(
            [
              {
                transactionRef: generateRef('SCT-CANC'),
                accountId: acct._id,
                wholesalerId: order.sellerId,
                buyerId: order.buyerId,
                type: 'adjustment',
                amountPaise: order.totalPaise,
                balanceBeforePaise: before,
                balanceAfterPaise: acct.outstandingPaise,
                notes: `Supplier credit reversed on cancelled B2B order ${order.orderNumber}: ${req.body.reason}`,
                createdBy: req.user!._id,
              },
            ],
            { session: session ?? undefined }
          );
          order.paymentStatus = 'refunded';
        }
      }

      order.status = 'cancelled';
      order.cancellationReason = req.body.reason;
      order.cancellation = {
        requestedBy: order.cancellation?.requestedBy || 'admin',
        requestedById: order.cancellation?.requestedById || req.user!._id,
        requestedByName: order.cancellation?.requestedByName || req.user!.fullName,
        reason: req.body.reason,
        statusAtRequest: prevStatus,
        approvalStatus: 'approved',
        requestedAt: order.cancellation?.requestedAt || new Date(),
        reviewedBy: req.user!._id,
        reviewedAt: new Date(),
        reviewNotes: req.body.reason,
        stockRestored: true,
      };
      order.statusHistory.push({
        previousStatus: prevStatus,
        status: 'cancelled',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        note: req.body.reason,
      });
      await order.save({ session: session ?? undefined });
    });

    const ws = await Wholesaler.findById(order.sellerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: 'ORDER_CANCELLED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, reason: req.body.reason },
      targetUserIds: [String(order.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'wholesaler'],
    });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2B_ORDER_CANCELLED', resourceType: 'Order', resourceId: order.orderNumber, details: { previousStatus: prevStatus, reason: req.body.reason }, req });
    await reverseB2BOrderPromotions(order);
    await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: 'order_cancelled',
      reason: req.body.reason,
      idempotencyKey: `rev_cancel_${String(order._id)}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, order, 'B2B order cancelled & inventory released');
  })
);

router.put(
  '/b2b-orders/returns/:returnId/action',
  requirePermission('b2b_orders.manage_returns'),
  validate(
    z.object({
      action: z.enum(['under_review', 'approve', 'reject', 'schedule_pickup', 'mark_received', 'initiate_settlement']),
      notes: z.string().max(500).optional(),
      reason: z.string().max(500).optional(),
      verifiedItems: z.array(z.object({ productId: z.string(), conditionVerified: z.enum(['sealed_good', 'opened_good', 'damaged', 'expired']), restockable: z.boolean() })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ret = await B2BReturn.findById(String(req.params.returnId));
    if (!ret) throw new AppError(404, 'B2B return request not found', 'NOT_FOUND');

    const { action, notes, reason, verifiedItems } = req.body as {
      action: 'under_review' | 'approve' | 'reject' | 'schedule_pickup' | 'mark_received' | 'initiate_settlement';
      notes?: string;
      reason?: string;
      verifiedItems?: { productId: string; conditionVerified: 'sealed_good' | 'opened_good' | 'damaged' | 'expired'; restockable: boolean }[];
    };

    const order = await Order.findById(ret.orderId);
    if (!order) throw new AppError(404, 'Linked B2B order not found', 'NOT_FOUND');

    if (action === 'under_review') {
      ret.status = 'under_review';
      ret.reviewedBy = req.user!._id;
    } else if (action === 'approve') {
      if (!['requested', 'under_review'].includes(ret.status)) throw new AppError(400, `Cannot approve return in status ${ret.status}`, 'INVALID_STATE');
      ret.status = 'approved';
      ret.reviewedBy = req.user!._id;
      ret.reviewedAt = new Date();
    } else if (action === 'reject') {
      if (!reason?.trim() && !notes?.trim()) throw new AppError(400, 'Rejection reason required', 'REASON_REQUIRED');
      ret.status = 'rejected';
      ret.resolutionNotes = reason || notes;
      ret.reviewedBy = req.user!._id;
      ret.reviewedAt = new Date();
    } else if (action === 'schedule_pickup') {
      if (ret.status !== 'approved') throw new AppError(400, 'Return must be approved before scheduling pickup', 'INVALID_STATE');
      ret.status = 'pickup_scheduled';
      ret.pickupStatus = 'scheduled';
    } else if (action === 'mark_received') {
      if (ret.stockRestored) throw new AppError(409, 'Return condition and restock already reconciled', 'ALREADY_RESTOCKED');
      if (!['approved', 'pickup_scheduled'].includes(ret.status)) throw new AppError(400, 'Return must be approved or pickup_scheduled before receipt verification', 'INVALID_STATE');

      await withTransactionOrFallback(async (session) => {
        let restockedUnits = 0;
        const retItems = ret.items?.length
          ? ret.items
          : order.items.map((it) => ({ productId: it.productId, name: it.name, returnQty: it.quantity, conditionVerified: 'unchecked' as const, restockable: false }));

        for (const item of retItems) {
          const match = verifiedItems?.find((v) => String(v.productId) === String(item.productId));
          item.conditionVerified = match?.conditionVerified || 'sealed_good';
          item.restockable = match ? match.restockable : item.conditionVerified === 'sealed_good';
          if (item.restockable && ['sealed_good', 'opened_good'].includes(item.conditionVerified)) {
            const inv = await Inventory.findOneAndUpdate(
              { sellerId: ret.wholesalerId, productId: item.productId },
              { $inc: { totalStock: item.returnQty, availableStock: item.returnQty } },
              { new: true, session: session ?? undefined }
            );
            if (inv) {
              restockedUnits += item.returnQty;
              await StockMovement.create(
                [
                  {
                    inventoryId: inv._id,
                    sellerId: ret.wholesalerId,
                    productId: item.productId,
                    type: 'return',
                    deltaQty: item.returnQty,
                    previousStock: inv.availableStock - item.returnQty,
                    updatedStock: inv.availableStock,
                    referenceType: 'B2BReturn',
                    referenceId: ret.returnNumber,
                    notes: `Verified B2B return receipt (${item.conditionVerified})`,
                    createdBy: req.user!._id,
                    staffMemberName: req.user!.fullName,
                  },
                ],
                { session: session ?? undefined }
              );
            }
          }
          const ordItem = order.items.find((oIt) => String(oIt.productId) === String(item.productId));
          if (ordItem) ordItem.returnedQty = (ordItem.returnedQty ?? 0) + item.returnQty;
        }
        ret.items = retItems;
        ret.pickupStatus = 'received_by_wholesaler';
        ret.status = 'received';
        ret.stockRestored = restockedUnits > 0;
        ret.restockReferenceId = restockedUnits > 0 ? generateRef('RSTK-B2B') : undefined;
        await order.save({ session: session ?? undefined });
      });
    } else if (action === 'initiate_settlement') {
      if (!['approved', 'received'].includes(ret.status)) throw new AppError(400, 'Return must be approved or received before settlement', 'INVALID_STATE');
      const settlePaise = Math.min(order.totalPaise, ret.requestedAmountPaise || order.totalPaise);
      if (order.paymentMode === 'supplier_credit') {
        const acct = await SupplierCreditAccount.findOne({ wholesalerId: ret.wholesalerId, buyerId: ret.buyerId });
        if (acct && acct.outstandingPaise > 0) {
          const offset = Math.min(acct.outstandingPaise, settlePaise);
          const before = acct.outstandingPaise;
          acct.outstandingPaise -= offset;
          await acct.save();
          await SupplierCreditTransaction.create({
            transactionRef: generateRef('SCT-RET'),
            accountId: acct._id,
            wholesalerId: ret.wholesalerId,
            buyerId: ret.buyerId,
            type: 'adjustment',
            amountPaise: offset,
            balanceBeforePaise: before,
            balanceAfterPaise: acct.outstandingPaise,
            notes: `Credit note adjustment for return ${ret.returnNumber}`,
            createdBy: req.user!._id,
          });
          ret.creditReversedPaise = offset;
        }
      } else {
        const payment = await Payment.findOne({ orderId: order._id }).lean();
        if (!ret.refundId) {
          const refund = await Refund.create({
            refundRef: generateRef('RFD'),
            paymentId: payment?._id || order._id,
            orderId: order._id,
            requesterId: ret.buyerId,
            idempotencyKey: `rfd_b2bret_${String(ret._id)}`,
            paymentMethod: order.paymentMode,
            originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
            amountPaise: settlePaise,
            reason: `B2B Return ${ret.returnNumber}`,
            status: 'requested',
            isManualMode: !['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode),
          });
          ret.refundId = refund._id;
        }
      }
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG-B2BRET'),
        domain: 'refund',
        accountId: String(order._id),
        debitPaise: settlePaise,
        creditPaise: 0,
        referenceType: 'B2BReturn',
        referenceId: ret.returnNumber,
        description: `B2B Return settlement ${ret.returnNumber}`,
      });
      await reverseOrderCommissionForEvent({
        orderId: order._id,
        triggerEvent: 'return_approved',
        affectedOrderAmountPaise: settlePaise,
        reason: `B2B Return ${ret.returnNumber} settlement`,
        idempotencyKey: `rev_ret_or_rfd_${String(ret._id)}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      ret.status = 'resolved';
    }

    if (notes || reason) ret.resolutionNotes = notes || reason;
    ret.history = ret.history || [];
    ret.history.push({ status: ret.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: reason || notes || action, timestamp: new Date() });
    await ret.save();

    await publishDomainEvent({
      eventType: 'B2B_RETURN_UPDATED',
      aggregateType: 'B2BReturn',
      aggregateId: String(ret._id),
      payload: { returnNumber: ret.returnNumber, status: ret.status, stockRestored: ret.stockRestored },
      targetUserIds: [String(ret.buyerId)],
      targetRoles: ['super_admin', 'admin', 'wholesaler', 'support_manager'],
    });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `B2B_RETURN_${action.toUpperCase()}`, resourceType: 'B2BReturn', resourceId: ret.returnNumber, details: { status: ret.status, stockRestored: ret.stockRestored }, req });
    return ok(res, ret, `B2B return updated to ${ret.status}`);
  })
);

router.post(
  '/b2b-orders/:id/disputes',
  requirePermission('b2b_orders.manage_disputes'),
  validate(
    z.object({
      category: z.enum(['short_supply', 'damaged_goods', 'wrong_item', 'pricing_gst_discrepancy', 'delivery_delay', 'payment_credit_dispute', 'quality_issue', 'other']),
      description: z.string().min(5).max(1000),
      evidence: z.array(z.object({ url: z.string().min(1), name: z.string().optional() })).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveB2bOrderOrThrow(String(req.params.id));
    const dispute = await B2BDispute.create({
      disputeRef: generateRef('BDSP'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      poNumber: order.b2bFulfillment?.poNumber,
      buyerId: order.buyerId,
      wholesalerId: order.sellerId,
      category: req.body.category,
      description: req.body.description,
      evidence: (req.body.evidence || []).map((e: { url: string; name?: string }) => ({ url: e.url, name: e.name || 'Evidence', uploadedBy: req.user!._id, uploadedByRole: 'admin', uploadedAt: new Date() })),
      status: 'open',
      assignedTo: req.user!._id,
      assignedAt: new Date(),
      history: [{ status: 'open', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.description, timestamp: new Date() }],
    });
    await publishDomainEvent({ eventType: 'B2B_DISPUTE_UPDATED', aggregateType: 'B2BDispute', aggregateId: String(dispute._id), payload: { disputeRef: dispute.disputeRef, status: 'open' }, targetUserIds: [String(order.buyerId)], targetRoles: ['super_admin', 'admin', 'support_manager'] });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2B_DISPUTE_CREATED', resourceType: 'B2BDispute', resourceId: dispute.disputeRef, details: { orderNumber: order.orderNumber }, req });
    return ok(res, dispute, 'B2B dispute logged (no financial records altered)', 201);
  })
);

router.put(
  '/b2b-orders/disputes/:disputeId/action',
  requirePermission('b2b_orders.manage_disputes'),
  validate(z.object({ status: z.enum(B2B_DISPUTE_STATUSES).optional(), assignedTo: z.string().optional(), internalNote: z.string().max(1000).optional(), resolutionNotes: z.string().max(1000).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const dispute = await B2BDispute.findById(String(req.params.disputeId));
    if (!dispute) throw new AppError(404, 'B2B dispute not found', 'NOT_FOUND');

    const { status, assignedTo, internalNote, resolutionNotes } = req.body as { status?: (typeof B2B_DISPUTE_STATUSES)[number]; assignedTo?: string; internalNote?: string; resolutionNotes?: string };
    if (status && ['resolved', 'rejected', 'closed'].includes(status) && !resolutionNotes?.trim() && !dispute.resolutionNotes) {
      throw new AppError(400, 'Resolution notes are required when resolving, rejecting, or closing a B2B dispute', 'RESOLUTION_NOTES_REQUIRED');
    }
    if (assignedTo && Types.ObjectId.isValid(assignedTo)) {
      dispute.assignedTo = new Types.ObjectId(assignedTo);
      dispute.assignedAt = new Date();
    }
    if (internalNote?.trim()) {
      dispute.internalNotes.push({ note: internalNote.trim(), authorId: req.user!._id, authorName: req.user!.fullName, createdAt: new Date() });
    }
    if (resolutionNotes?.trim()) dispute.resolutionNotes = resolutionNotes.trim();
    if (status) {
      dispute.status = status;
      dispute.history.push({ status, actorId: req.user!._id, actorName: req.user!.fullName, notes: resolutionNotes || internalNote || status, timestamp: new Date() });
    } else if (internalNote?.trim() || assignedTo) {
      dispute.history.push({ status: dispute.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: internalNote?.trim() || 'Admin updated dispute assignment', timestamp: new Date() });
    }
    await dispute.save();

    await publishDomainEvent({ eventType: 'B2B_DISPUTE_UPDATED', aggregateType: 'B2BDispute', aggregateId: String(dispute._id), payload: { disputeRef: dispute.disputeRef, status: dispute.status }, targetUserIds: [String(dispute.buyerId)], targetRoles: ['super_admin', 'admin', 'support_manager', 'wholesaler'] });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `B2B_DISPUTE_${(status || 'UPDATED').toUpperCase()}`, resourceType: 'B2BDispute', resourceId: dispute.disputeRef, details: { status: dispute.status, resolutionNotes }, req });
    return ok(res, dispute, 'B2B dispute updated cleanly (no financial auto-changes)');
  })
);

export default router;
