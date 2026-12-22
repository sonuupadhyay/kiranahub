import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { withTransactionOrFallback } from '../../config/db.js';
import { paymentGatewayAdapter } from '../../integrations/adapters.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { DeliveryPartner, Shop } from '../../models/Business.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { AdminStaffAssignment, CommissionCalculationLog } from '../../models/Enterprise.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderTransaction,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
} from '../../models/Finance.js';
import {
  Delivery,
  DISPUTE_STATUSES,
  Order,
  OrderDispute,
  OrderReturn,
  OrderStatus,
} from '../../models/Orders.js';
import { AuditLog, SupportTicket } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { commitReservedStockAtomic, releaseInventoryAtomic } from '../orders/b2c.routes.js';
import { processOrderDeliveryPromotions, reverseOrderPromotions } from '../../services/promotionEngine.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function canViewSensitive(req: AuthenticatedRequest): boolean {
  return Boolean(req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('orders.view_sensitive'));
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

// Strict B2C order lifecycle transitions:
// New (pending) -> Confirmed -> Accepted -> Processing -> Packed -> Ready for Pickup -> Out for Delivery -> Delivered
const ALLOWED_STATUS_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ['confirmed', 'accepted', 'cancelled', 'rejected'],
  confirmed: ['accepted', 'processing', 'cancelled'],
  accepted: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['out_for_delivery', 'dispatched', 'cancelled'],
  dispatched: ['out_for_delivery', 'delivered'],
  out_for_delivery: ['delivered'],
  delivered: ['refund_requested'],
  refund_requested: ['refunded'],
  cancelled: [],
  rejected: [],
  refunded: [],
};

function getAllowedNextStatuses(status: string, fulfillmentType?: string): OrderStatus[] {
  const base = [...(ALLOWED_STATUS_TRANSITIONS[status] || [])];
  if (status === 'ready_for_pickup' && fulfillmentType === 'store_pickup' && !base.includes('delivered')) {
    base.push('delivered');
  }
  return base;
}

function resolveCreditFacilityLabel(paymentMode: string): string {
  if (paymentMode === 'shopkeeper_credit') return 'Shopkeeper Digital Khata';
  if (paymentMode === 'lender_financing') return 'Regulated Lender Loan';
  if (paymentMode === 'supplier_credit') return 'Supplier Credit';
  return 'None';
}

async function resolveOrderOrThrow(idOrNumber: string) {
  const ord = Types.ObjectId.isValid(idOrNumber)
    ? await Order.findOne({ _id: idOrNumber, orderType: 'b2c' })
    : await Order.findOne({ orderNumber: idOrNumber, orderType: 'b2c' });
  if (!ord) throw new AppError(404, 'B2C order not found', 'ORDER_NOT_FOUND');
  return ord;
}

async function buildB2cOrderFilter(queryParams: Record<string, unknown>) {
  const view = String(queryParams.view || 'all').trim();
  const status = String(queryParams.status || '').trim();
  const paymentStatus = String(queryParams.paymentStatus || '').trim();
  const creditStatus = String(queryParams.creditStatus || '').trim();
  const deliveryStatus = String(queryParams.deliveryStatus || '').trim();
  const shopId = String(queryParams.shopId || '').trim();
  const pincode = String(queryParams.pincode || '').trim();
  const search = String(queryParams.search || '').trim();
  const { start, end } = parseDateRange(
    queryParams.from as string | undefined,
    queryParams.to as string | undefined,
    queryParams.period as string | undefined
  );

  const filter: Record<string, unknown> = { orderType: 'b2c' };

  const viewStatusMap: Record<string, unknown> = {
    new: 'pending',
    confirmed: 'confirmed',
    accepted: 'accepted',
    processing: 'processing',
    packed: 'packed',
    ready_for_pickup: 'ready_for_pickup',
    out_for_delivery: { $in: ['dispatched', 'out_for_delivery'] },
    delivered: 'delivered',
    cancelled: { $in: ['cancelled', 'rejected'] },
  };
  if (view && view !== 'all' && viewStatusMap[view]) {
    filter.status = viewStatusMap[view];
  } else if (status && status !== 'all') {
    filter.status = status;
  }

  if (paymentStatus && paymentStatus !== 'all') {
    filter.paymentStatus = paymentStatus;
  }
  if (shopId && Types.ObjectId.isValid(shopId)) {
    filter.sellerId = new Types.ObjectId(shopId);
  }
  if (pincode) {
    filter['deliveryAddress.pincode'] = pincode;
  }
  if (start || end) {
    filter.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
  }

  if (creditStatus && creditStatus !== 'all') {
    if (creditStatus === 'credit_used') {
      filter.paymentMode = { $in: ['shopkeeper_credit', 'lender_financing'] };
    } else if (creditStatus === 'khata') {
      filter.paymentMode = 'shopkeeper_credit';
    } else if (creditStatus === 'lender') {
      filter.paymentMode = 'lender_financing';
    } else if (creditStatus === 'no_credit') {
      filter.paymentMode = { $nin: ['shopkeeper_credit', 'lender_financing'] };
    } else {
      filter.paymentMode = { $in: ['shopkeeper_credit', 'lender_financing'] };
      filter.paymentStatus = creditStatus;
    }
  }

  if (deliveryStatus && deliveryStatus !== 'all') {
    const matchingDeliveries = await Delivery.find({ orderType: 'b2c', status: deliveryStatus }).select('orderId').lean();
    filter._id = { $in: matchingDeliveries.map((d) => d.orderId) };
  }

  if (search) {
    const rx = escapeRegex(search);
    const [matchedUsers, matchedShops] = await Promise.all([
      User.find({ $or: [{ fullName: { $regex: rx, $options: 'i' } }, { mobile: { $regex: rx, $options: 'i' } }] })
        .select('_id')
        .lean(),
      Shop.find({ $or: [{ name: { $regex: rx, $options: 'i' } }, { businessName: { $regex: rx, $options: 'i' } }] })
        .select('_id')
        .lean(),
    ]);
    const orClauses: Record<string, unknown>[] = [
      { orderNumber: { $regex: rx, $options: 'i' } },
      { 'deliveryAddress.pincode': { $regex: rx, $options: 'i' } },
      { 'deliveryAddress.recipientName': { $regex: rx, $options: 'i' } },
      { 'deliveryAddress.mobile': { $regex: rx, $options: 'i' } },
    ];
    if (matchedUsers.length) orClauses.push({ buyerId: { $in: matchedUsers.map((u) => u._id) } });
    if (matchedShops.length) orClauses.push({ sellerId: { $in: matchedShops.map((s) => s._id) } });
    filter.$or = orClauses;
  }

  return filter;
}

// ---------------------------------------------------------------------------
// 1. SIDEBAR COUNTS & DASHBOARD STATS
// ---------------------------------------------------------------------------
router.get(
  '/b2c-orders/sidebar-counts',
  requirePermission('orders.view'),
  asyncHandler(async (_req, res) => {
    const b2cOrderIds = await Order.distinct('_id', { orderType: 'b2c' });
    const [
      all,
      newCount,
      confirmed,
      accepted,
      processing,
      packed,
      readyForPickup,
      outForDelivery,
      delivered,
      cancelled,
      returns,
      refunds,
      disputes,
    ] = await Promise.all([
      Order.countDocuments({ orderType: 'b2c' }),
      Order.countDocuments({ orderType: 'b2c', status: 'pending' }),
      Order.countDocuments({ orderType: 'b2c', status: 'confirmed' }),
      Order.countDocuments({ orderType: 'b2c', status: 'accepted' }),
      Order.countDocuments({ orderType: 'b2c', status: 'processing' }),
      Order.countDocuments({ orderType: 'b2c', status: 'packed' }),
      Order.countDocuments({ orderType: 'b2c', status: 'ready_for_pickup' }),
      Order.countDocuments({ orderType: 'b2c', status: { $in: ['dispatched', 'out_for_delivery'] } }),
      Order.countDocuments({ orderType: 'b2c', status: 'delivered' }),
      Order.countDocuments({ orderType: 'b2c', status: { $in: ['cancelled', 'rejected'] } }),
      OrderReturn.countDocuments({}),
      b2cOrderIds.length ? Refund.countDocuments({ orderId: { $in: b2cOrderIds } }) : Promise.resolve(0),
      OrderDispute.countDocuments({}),
    ]);

    return ok(res, {
      'b2c-orders-all': all,
      'b2c-orders-new': newCount,
      'b2c-orders-confirmed': confirmed,
      'b2c-orders-accepted': accepted,
      'b2c-orders-processing': processing,
      'b2c-orders-packed': packed,
      'b2c-orders-ready-pickup': readyForPickup,
      'b2c-orders-out-for-delivery': outForDelivery,
      'b2c-orders-delivered': delivered,
      'b2c-orders-cancelled': cancelled,
      'b2c-orders-returns': returns,
      'b2c-orders-refunds': refunds,
      'b2c-orders-disputes': disputes,
    });
  })
);

router.get(
  '/b2c-orders/stats',
  requirePermission('orders.view'),
  asyncHandler(async (req, res) => {
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);
    const shopId = req.query.shopId ? String(req.query.shopId) : '';
    const dateFilter: Record<string, unknown> = start || end ? { createdAt: { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) } } : {};
    const orderQuery: Record<string, unknown> = {
      orderType: 'b2c',
      ...dateFilter,
      ...(shopId && Types.ObjectId.isValid(shopId) ? { sellerId: new Types.ObjectId(shopId) } : {}),
    };

    const [orders, allB2cIds, returnRequests, openDisputes, shops] = await Promise.all([
      Order.find(orderQuery)
        .select('status paymentStatus paymentMode totalPaise platformFeePaise sellerId deliveryAddress.pincode createdAt')
        .lean(),
      Order.distinct('_id', { orderType: 'b2c' }),
      OrderReturn.countDocuments(dateFilter),
      OrderDispute.countDocuments({ ...dateFilter, status: { $nin: ['resolved', 'rejected', 'closed'] } }),
      Shop.find({ approvalStatus: 'approved' }).select('_id name pincode').sort({ name: 1 }).lean(),
    ]);
    const refundRequests = allB2cIds.length
      ? await Refund.countDocuments({ orderId: { $in: allB2cIds }, ...dateFilter })
      : 0;

    let newOrders = 0;
    let confirmedOrders = 0;
    let acceptedOrders = 0;
    let processingOrders = 0;
    let packedOrders = 0;
    let readyForPickupOrders = 0;
    let outForDelivery = 0;
    let deliveredOrders = 0;
    let cancelledOrders = 0;
    let totalOrderValuePaise = 0;
    let totalCommissionPaise = 0;
    let pendingPaymentsPaise = 0;

    const dailyMap = new Map<string, { label: string; orders: number; valueInr: number; commissionInr: number }>();
    const statusMap = new Map<string, number>();
    const payModeMap = new Map<string, number>();
    const shopValueMap = new Map<string, number>();
    const pinCountMap = new Map<string, number>();

    for (const o of orders) {
      statusMap.set(o.status, (statusMap.get(o.status) || 0) + 1);
      payModeMap.set(o.paymentMode, (payModeMap.get(o.paymentMode) || 0) + 1);
      if (o.deliveryAddress?.pincode) {
        pinCountMap.set(o.deliveryAddress.pincode, (pinCountMap.get(o.deliveryAddress.pincode) || 0) + 1);
      }

      if (o.status === 'pending') newOrders += 1;
      else if (o.status === 'confirmed') confirmedOrders += 1;
      else if (o.status === 'accepted') acceptedOrders += 1;
      else if (o.status === 'processing') processingOrders += 1;
      else if (o.status === 'packed') packedOrders += 1;
      else if (o.status === 'ready_for_pickup') readyForPickupOrders += 1;
      else if (o.status === 'dispatched' || o.status === 'out_for_delivery') outForDelivery += 1;
      else if (o.status === 'delivered') deliveredOrders += 1;
      else if (o.status === 'cancelled' || o.status === 'rejected') cancelledOrders += 1;

      const isActiveRev = !['cancelled', 'rejected', 'refunded'].includes(o.status);
      if (isActiveRev) {
        totalOrderValuePaise += Number(o.totalPaise || 0);
        totalCommissionPaise += Number(o.platformFeePaise || 0);
        const sid = String(o.sellerId);
        shopValueMap.set(sid, (shopValueMap.get(sid) || 0) + Number(o.totalPaise || 0));
        if (['pending', 'authorized', 'failed'].includes(o.paymentStatus)) {
          pendingPaymentsPaise += Number(o.totalPaise || 0);
        }
      }

      const dayKey = new Date(o.createdAt || Date.now()).toISOString().slice(0, 10);
      const dayEntry = dailyMap.get(dayKey) || { label: dayKey.slice(5), orders: 0, valueInr: 0, commissionInr: 0 };
      dayEntry.orders += 1;
      if (isActiveRev) {
        dayEntry.valueInr += Math.round(Number(o.totalPaise || 0) / 100);
        dayEntry.commissionInr += Math.round(Number(o.platformFeePaise || 0) / 100);
      }
      dailyMap.set(dayKey, dayEntry);
    }

    const shopNameMap = new Map(shops.map((s) => [String(s._id), s.name]));
    return ok(res, {
      kpis: {
        totalOrders: orders.length,
        newOrders,
        confirmedOrders,
        acceptedOrders,
        processingOrders,
        packedOrders,
        readyForPickupOrders,
        outForDelivery,
        deliveredOrders,
        cancelledOrders,
        returnRequests,
        refundRequests,
        openDisputes,
        totalOrderValuePaise,
        totalCommissionPaise,
        pendingPaymentsPaise,
      },
      retailers: shops,
      charts: {
        dailyTrend: Array.from(dailyMap.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-14)
          .map(([, v]) => v),
        statusBreakdown: Array.from(statusMap.entries()).map(([name, value]) => ({ name, value })),
        paymentBreakdown: Array.from(payModeMap.entries()).map(([name, value]) => ({ name, value })),
        topRetailers: Array.from(shopValueMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([sid, val]) => ({ label: (shopNameMap.get(sid) || 'Shop').slice(0, 14), value: Math.round(val / 100) })),
        topPincodes: Array.from(pinCountMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([pin, count]) => ({ label: pin, value: count })),
      },
    });
  })
);

// ---------------------------------------------------------------------------
// 2. B2C ORDERS DIRECTORY & CSV / EXCEL EXPORT
// ---------------------------------------------------------------------------
router.get(
  '/b2c-orders/export',
  requirePermission('orders.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const filter = await buildB2cOrderFilter(req.query as Record<string, unknown>);
    const format = String(req.query.format || 'csv').toLowerCase();
    const sep = format === 'excel' ? '\t' : ',';
    const sensitive = canViewSensitive(req);

    const orders = await Order.find(filter)
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(2000)
      .lean();
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const orderIds = orders.map((o) => o._id);
    const [shops, deliveries] = await Promise.all([
      sellerIds.length ? Shop.find({ _id: { $in: sellerIds } }).select('name').lean() : Promise.resolve([]),
      orderIds.length ? Delivery.find({ orderId: { $in: orderIds } }).select('orderId status').lean() : Promise.resolve([]),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const delivMap = new Map(deliveries.map((d) => [String(d.orderId), d.status]));

    const headers = [
      'Order ID',
      'Customer Name',
      'Customer Mobile',
      'Retailer Name',
      'PIN Code',
      'Order Amount (INR)',
      'Commission (INR)',
      'Payment Method',
      'Payment Status',
      'Credit Facility',
      'Order Status',
      'Delivery Status',
      'Order Date',
    ];
    const rows = orders.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string; mobile?: string } | null;
      const mobile = buyer?.mobile || o.deliveryAddress?.mobile || '';
      return [
        o.orderNumber,
        buyer?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        sensitive ? mobile : maskMobile(mobile),
        shopMap.get(String(o.sellerId)) || 'Shop',
        o.deliveryAddress?.pincode || '',
        (Number(o.totalPaise || 0) / 100).toFixed(2),
        (Number(o.platformFeePaise || 0) / 100).toFixed(2),
        o.paymentMode,
        o.paymentStatus,
        resolveCreditFacilityLabel(o.paymentMode),
        o.status,
        delivMap.get(String(o._id)) || 'unassigned',
        new Date(o.createdAt || Date.now()).toISOString(),
      ];
    });

    const content = (format === 'excel' ? '\uFEFF' : '') + [headers.map(csvEscape).join(sep), ...rows.map((r) => r.map(csvEscape).join(sep))].join('\n');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2C_ORDERS_EXPORTED',
      resourceType: 'Order',
      details: { count: rows.length, format },
      req,
    });
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-b2c-orders.${format === 'excel' ? 'xls' : 'csv'}"`);
    return res.status(200).send(content);
  })
);

router.get(
  '/b2c-orders',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const sortByRaw = String(req.query.sortBy || 'createdAt');
    const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;
    const sortField = ['createdAt', 'totalPaise', 'status'].includes(sortByRaw) ? sortByRaw : 'createdAt';

    const filter = await buildB2cOrderFilter(req.query as Record<string, unknown>);
    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate('buyerId', 'fullName mobile email status')
        .sort({ [sortField]: sortDir, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Order.countDocuments(filter),
    ]);

    const orderIds = orders.map((o) => o._id);
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const [shops, deliveries, returns, disputes] = await Promise.all([
      sellerIds.length ? Shop.find({ _id: { $in: sellerIds } }).select('_id name pincode city').lean() : Promise.resolve([]),
      orderIds.length ? Delivery.find({ orderId: { $in: orderIds } }).select('orderId status deliveryPartnerId').lean() : Promise.resolve([]),
      orderIds.length ? OrderReturn.find({ orderId: { $in: orderIds } }).select('orderId status returnRef').lean() : Promise.resolve([]),
      orderIds.length ? OrderDispute.find({ orderId: { $in: orderIds } }).select('orderId status disputeRef').lean() : Promise.resolve([]),
    ]);

    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const delivMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
    const retMap = new Map(returns.map((r) => [String(r.orderId), r]));
    const dispMap = new Map(disputes.map((d) => [String(d.orderId), d]));
    const sensitive = canViewSensitive(req);

    const items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string; email?: string; status?: string } | null;
      const shop = shopMap.get(String(o.sellerId));
      const deliv = delivMap.get(String(o._id));
      const ret = retMap.get(String(o._id));
      const disp = dispMap.get(String(o._id));
      const rawMobile = buyer?.mobile || o.deliveryAddress?.mobile || '';
      const isCreditOrder = o.paymentMode === 'shopkeeper_credit' || o.paymentMode === 'lender_financing';
      return {
        ...o,
        customerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        customerMobile: sensitive ? rawMobile : maskMobile(rawMobile),
        customerEmail: sensitive ? buyer?.email || '' : maskEmail(buyer?.email),
        shopName: shop?.name || 'Retail Shop',
        shopPincode: shop?.pincode || '',
        pincode: o.deliveryAddress?.pincode || '',
        deliveryStatus: deliv?.status || 'unassigned',
        creditStatus: isCreditOrder ? `${resolveCreditFacilityLabel(o.paymentMode)} (${o.paymentStatus})` : 'Not Used',
        isCreditUsed: isCreditOrder,
        returnRequest: ret || null,
        dispute: disp || null,
        masked: !sensitive,
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

// ---------------------------------------------------------------------------
// 3. CANCELLATIONS, RETURNS, REFUNDS & DISPUTES LISTINGS (BEFORE :id WILDCARD)
// ---------------------------------------------------------------------------
router.get(
  '/b2c-orders/cancellations',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = String(req.query.search || '').trim();
    const filter: Record<string, unknown> = {
      orderType: 'b2c',
      $or: [{ status: { $in: ['cancelled', 'rejected'] } }, { 'cancellation.approvalStatus': { $in: ['pending', 'approved', 'rejected'] } }],
    };
    if (search) {
      filter.orderNumber = { $regex: escapeRegex(search), $options: 'i' };
    }
    const [orders, total] = await Promise.all([
      Order.find(filter).populate('buyerId', 'fullName mobile').sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const shops = sellerIds.length ? await Shop.find({ _id: { $in: sellerIds } }).select('name').lean() : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const sensitive = canViewSensitive(req);

    const items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string; mobile?: string } | null;
      return {
        _id: o._id,
        orderNumber: o.orderNumber,
        customerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        customerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
        shopName: shopMap.get(String(o.sellerId)) || 'Shop',
        cancellationReason: o.cancellation?.reason || o.cancellationReason || o.rejectionReason || '—',
        requestedBy: o.cancellation?.requestedBy || 'system',
        requestDate: o.cancellation?.requestedAt || o.updatedAt || o.createdAt,
        statusAtCancellation: o.cancellation?.statusAtRequest || o.status,
        paymentStatus: o.paymentStatus,
        paymentMode: o.paymentMode,
        totalPaise: o.totalPaise,
        refundEligible: o.paymentStatus === 'paid' || o.paymentStatus === 'refund_pending',
        cancellationStatus: o.cancellation?.approvalStatus && o.cancellation.approvalStatus !== 'none' ? o.cancellation.approvalStatus : o.status === 'cancelled' ? 'approved' : 'pending',
        stockRestored: Boolean(o.cancellation?.stockRestored),
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/b2c-orders/returns',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const statusFilter = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const query: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'all') query.status = statusFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ returnRef: { $regex: rx, $options: 'i' } }, { orderNumber: { $regex: rx, $options: 'i' } }, { reason: { $regex: rx, $options: 'i' } }];
    }

    const [returns, total] = await Promise.all([
      OrderReturn.find(query)
        .populate('customerId', 'fullName mobile')
        .populate('shopId', 'name pincode')
        .populate('refundId', 'refundRef status amountPaise')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      OrderReturn.countDocuments(query),
    ]);
    const sensitive = canViewSensitive(req);
    const items = returns.map((r) => {
      const cust = r.customerId as unknown as { fullName?: string; mobile?: string } | null;
      const shop = r.shopId as unknown as { name?: string; pincode?: string } | null;
      return {
        ...r,
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile),
        shopName: shop?.name || 'Shop',
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/b2c-orders/refunds',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const statusFilter = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const b2cOrderIds = await Order.distinct('_id', { orderType: 'b2c' });
    const query: Record<string, unknown> = { orderId: { $in: b2cOrderIds } };
    if (statusFilter && statusFilter !== 'all') {
      query.status = statusFilter === 'successful' ? { $in: ['successful', 'processed'] } : statusFilter;
    }
    if (search) {
      const rx = escapeRegex(search);
      const matchingOrders = await Order.find({ orderType: 'b2c', orderNumber: { $regex: rx, $options: 'i' } }).select('_id').lean();
      query.$or = [
        { refundRef: { $regex: rx, $options: 'i' } },
        { gatewayRefundId: { $regex: rx, $options: 'i' } },
        ...(matchingOrders.length ? [{ orderId: { $in: matchingOrders.map((o) => o._id) } }] : []),
      ];
    }

    const [refunds, total] = await Promise.all([
      Refund.find(query)
        .populate({ path: 'orderId', select: 'orderNumber buyerId paymentMode paymentStatus totalPaise', populate: { path: 'buyerId', select: 'fullName mobile' } })
        .populate('paymentId', 'paymentRef gatewayPaymentId mode status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Refund.countDocuments(query),
    ]);
    const sensitive = canViewSensitive(req);
    const items = refunds.map((r) => {
      const ord = r.orderId as unknown as { _id?: Types.ObjectId; orderNumber?: string; paymentMode?: string; totalPaise?: number; buyerId?: { fullName?: string; mobile?: string } } | null;
      const pay = r.paymentId as unknown as { paymentRef?: string; gatewayPaymentId?: string; mode?: string } | null;
      return {
        ...r,
        orderNumber: ord?.orderNumber || '—',
        customerName: ord?.buyerId?.fullName || 'Customer',
        customerMobile: sensitive ? ord?.buyerId?.mobile || '' : maskMobile(ord?.buyerId?.mobile),
        paymentMethod: r.paymentMethod || pay?.mode || ord?.paymentMode || 'gateway',
        originalTransactionRef: r.originalTransactionRef || pay?.gatewayPaymentId || pay?.paymentRef || '—',
        eligibleOrderAmountPaise: ord?.totalPaise || 0,
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/b2c-orders/disputes',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const statusFilter = String(req.query.status || '').trim();
    const categoryFilter = String(req.query.category || '').trim();
    const search = String(req.query.search || '').trim();
    const query: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'all') query.status = statusFilter;
    if (categoryFilter && categoryFilter !== 'all') query.category = categoryFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ disputeRef: { $regex: rx, $options: 'i' } }, { orderNumber: { $regex: rx, $options: 'i' } }, { description: { $regex: rx, $options: 'i' } }];
    }

    const [disputes, total, staffAssignments] = await Promise.all([
      OrderDispute.find(query)
        .populate('customerId', 'fullName mobile')
        .populate('shopId', 'name pincode')
        .populate('assignedTo', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      OrderDispute.countDocuments(query),
      AdminStaffAssignment.find({ isActive: true }).populate('userId', 'fullName activeRole').lean(),
    ]);
    const sensitive = canViewSensitive(req);
    const items = disputes.map((d) => {
      const cust = d.customerId as unknown as { fullName?: string; mobile?: string } | null;
      const shop = d.shopId as unknown as { name?: string } | null;
      const admin = d.assignedTo as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
      return {
        ...d,
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile),
        shopName: shop?.name || 'Shop',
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

// ---------------------------------------------------------------------------
// 4. COMPLETE ORDER DETAILS PAGE
// ---------------------------------------------------------------------------
router.get(
  '/b2c-orders/:id',
  requirePermission('orders.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const orderDoc = await resolveOrderOrThrow(String(req.params.id));
    const oid = orderDoc._id;
    const o = orderDoc.toObject();
    const sensitive = canViewSensitive(req);

    const productIds = (o.items || []).map((it) => it.productId).filter(Boolean);
    const [
      customer,
      shop,
      products,
      payments,
      refunds,
      delivery,
      returns,
      disputes,
      commissionLogs,
      khataAccounts,
      khataTxns,
      lenderApps,
      auditLogs,
      deliveryPartners,
      tickets,
    ] = await Promise.all([
      User.findById(o.buyerId).select('fullName mobile email status createdAt').lean(),
      Shop.findById(o.sellerId).select('name businessName mobile address pincode city state ownerId approvalStatus accountStatus').populate('ownerId', 'fullName mobile email').lean(),
      productIds.length ? Product.find({ _id: { $in: productIds } }).select('_id name images sku').lean() : Promise.resolve([]),
      Payment.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      Refund.find({ orderId: oid }).populate('processedBy', 'fullName').sort({ createdAt: -1 }).lean(),
      Delivery.findOne({ orderId: oid }).populate({ path: 'deliveryPartnerId', populate: { path: 'userId', select: 'fullName mobile' } }).lean(),
      OrderReturn.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
      OrderDispute.find({ orderId: oid }).populate('assignedTo', 'fullName').sort({ createdAt: -1 }).lean(),
      CommissionCalculationLog.find({ orderId: oid }).populate('ruleId', 'code name feeMode rateBps').lean(),
      ShopkeeperCreditAccount.find({ shopId: o.sellerId, customerId: o.buyerId }).lean(),
      ShopkeeperCreditTransaction.find({ shopId: o.sellerId, customerId: o.buyerId }).sort({ createdAt: -1 }).limit(20).lean(),
      LenderApplication.find({ applicantId: o.buyerId, $or: [{ orderId: oid }, { lendingType: 'b2c_personal' }] }).lean(),
      AuditLog.find({ $or: [{ resourceId: String(oid) }, { resourceId: o.orderNumber }] }).populate('actorId', 'fullName').sort({ createdAt: -1 }).limit(40).lean(),
      DeliveryPartner.find({ verificationStatus: 'approved' }).populate('userId', 'fullName mobile').limit(40).lean(),
      SupportTicket.find({ orderId: oid }).sort({ createdAt: -1 }).lean(),
    ]);

    const prodMap = new Map(products.map((p) => [String(p._id), p]));
    const items = (o.items || []).map((it) => {
      const p = prodMap.get(String(it.productId));
      const baseSubtotal = Number(it.unitPricePaise || 0) * Number(it.quantity || 1);
      return {
        ...it,
        imageUrl: it.imageUrl || p?.images?.[0] || null,
        sku: it.sku || p?.sku || '—',
        discountPaise: it.discountPaise || 0,
        subtotalPaise: baseSubtotal,
      };
    });

    const primaryPayment = payments[0] || null;
    const totalRefundedPaise = refunds
      .filter((r) => ['successful', 'processed'].includes(r.status))
      .reduce((sum, r) => sum + Number(r.amountPaise || 0), 0);
    const activeRefundReservedPaise = refunds
      .filter((r) => !['rejected', 'failed'].includes(r.status))
      .reduce((sum, r) => sum + Number(r.amountPaise || 0), 0);
    const amountPaidPaise = ['paid', 'refund_pending'].includes(o.paymentStatus)
      ? o.totalPaise
      : o.paymentStatus === 'refunded'
      ? Math.max(0, o.totalPaise - totalRefundedPaise)
      : primaryPayment?.status === 'verified'
      ? primaryPayment.amountPaise
      : 0;

    const lenderIds = lenderApps.map((l) => l._id);
    const lenderTxns = lenderIds.length ? await LenderTransaction.find({ applicationId: { $in: lenderIds } }).sort({ createdAt: -1 }).limit(20).lean() : [];

    const khataAcct = khataAccounts[0] || null;
    const lenderApp = lenderApps[0] || null;
    const shopOwner = shop?.ownerId as unknown as { fullName?: string; mobile?: string; email?: string } | null;

    return ok(res, {
      order: {
        ...o,
        orderSource: o.orderSource || 'web',
        expectedDeliveryAt:
          o.expectedDeliveryAt ||
          new Date(new Date(o.createdAt || Date.now()).getTime() + Number(o.deliveryZoneSnapshot?.estimatedDeliveryMins || 30) * 60000),
      },
      customer: {
        _id: customer?._id || o.buyerId,
        fullName: customer?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        mobile: sensitive ? customer?.mobile || o.deliveryAddress?.mobile || '' : maskMobile(customer?.mobile || o.deliveryAddress?.mobile),
        email: sensitive ? customer?.email || '' : maskEmail(customer?.email),
        accountStatus: customer?.status || 'active',
        deliveryAddress: o.deliveryAddress,
        masked: !sensitive,
      },
      retailer: shop
        ? {
            _id: shop._id,
            name: shop.name,
            businessName: shop.businessName || shop.name,
            mobile: sensitive ? shop.mobile : maskMobile(shop.mobile),
            email: sensitive ? shopOwner?.email || '' : maskEmail(shopOwner?.email),
            address: shop.address,
            pincode: shop.pincode,
            city: shop.city,
            state: shop.state,
            ownerName: shopOwner?.fullName || 'Owner',
            ownerMobile: sensitive ? shopOwner?.mobile || '' : maskMobile(shopOwner?.mobile),
            approvalStatus: shop.approvalStatus,
            accountStatus: shop.accountStatus || 'active',
          }
        : null,
      items,
      financial: {
        subtotalPaise: o.subtotalPaise,
        discountPaise: o.discountPaise || 0,
        deliveryFeePaise: o.deliveryFeePaise || 0,
        taxPaise: o.taxPaise || 0,
        platformFeePaise: o.platformFeePaise || 0,
        sellerPayablePaise: o.sellerPayablePaise || 0,
        totalPaise: o.totalPaise,
        commissionLogs,
      },
      payment: {
        paymentMode: o.paymentMode,
        paymentStatus: o.paymentStatus,
        paymentRef: primaryPayment?.paymentRef || null,
        gatewayOrderId: primaryPayment?.gatewayOrderId || null,
        gatewayPaymentId: sensitive ? primaryPayment?.gatewayPaymentId || null : maskMobile(primaryPayment?.gatewayPaymentId),
        paymentDate: (primaryPayment as unknown as { createdAt?: Date } | null)?.createdAt || o.createdAt,
        amountPaidPaise,
        outstandingAmountPaise: o.paymentStatus === 'paid' || o.paymentStatus === 'refunded' ? 0 : Math.max(0, o.totalPaise - amountPaidPaise),
        refundAmountPaise: totalRefundedPaise,
        refundableRemainingPaise: Math.max(0, o.totalPaise - activeRefundReservedPaise),
        refundStatus: refunds[0]?.status || 'none',
        isAutomatedGateway: ['upi', 'card', 'netbanking', 'gateway'].includes(o.paymentMode),
        payments,
        refunds,
      },
      credit: {
        creditUsed: o.paymentMode === 'shopkeeper_credit' || o.paymentMode === 'lender_financing',
        creditProviderType: resolveCreditFacilityLabel(o.paymentMode),
        // Strictly separated credit ledgers — never merged
        shopkeeperKhata: khataAcct
          ? {
              accountId: khataAcct._id,
              status: khataAcct.status,
              isCustomerVerified: khataAcct.isCustomerVerified,
              creditLimitPaise: khataAcct.creditLimitPaise,
              outstandingPaise: khataAcct.outstandingPaise,
              repaymentStatus: khataAcct.outstandingPaise > 0 ? 'due' : 'settled',
              nextDueDate: khataAcct.nextDueDate,
              transactions: khataTxns,
            }
          : null,
        lenderLoan: lenderApp
          ? {
              applicationId: lenderApp._id,
              applicationNumber: lenderApp.applicationNumber,
              lenderCode: lenderApp.lenderCode,
              approvalStatus: lenderApp.status,
              approvedLimitPaise: lenderApp.approvedLimitPaise,
              outstandingPaise: lenderApp.outstandingPaise,
              repaymentStatus: lenderApp.outstandingPaise > 0 ? 'active' : 'settled',
              transactions: lenderTxns,
            }
          : null,
      },
      delivery,
      deliveryPartners: deliveryPartners.map((dp) => {
        const u = dp.userId as unknown as { fullName?: string; mobile?: string } | null;
        return {
          _id: String(dp._id),
          name: u?.fullName || 'Partner',
          mobile: sensitive ? u?.mobile || '' : maskMobile(u?.mobile),
          vehicleType: dp.vehicleType,
          vehicleNumber: dp.vehicleNumber,
        };
      }),
      returns,
      disputes,
      tickets,
      auditLogs,
      allowedNextStatuses: getAllowedNextStatuses(o.status, o.fulfillmentType),
    });
  })
);

// ---------------------------------------------------------------------------
// 5. REAL-TIME ORDER STATUS TRANSITIONS & DELIVERY VERIFICATION
// ---------------------------------------------------------------------------
router.patch(
  '/b2c-orders/:id/status',
  requirePermission('orders.update_status'),
  validate(
    z.object({
      status: z.enum(['confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'out_for_delivery', 'delivered']),
      note: z.string().min(2).max(500),
      deliveryPartnerId: z.string().optional(),
      deliveryOtpVerified: z.boolean().optional(),
      deliveryProofUrl: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveOrderOrThrow(String(req.params.id));
    const nextStatus = req.body.status as OrderStatus;
    if (order.status === nextStatus) {
      throw new AppError(400, `Order is already in status "${nextStatus}"`, 'DUPLICATE_STATUS');
    }
    const allowed = getAllowedNextStatuses(order.status, order.fulfillmentType);
    if (!allowed.includes(nextStatus)) {
      throw new AppError(
        400,
        `Invalid order transition from "${order.status}" to "${nextStatus}". Allowed next: ${allowed.join(', ') || 'none'}`,
        'INVALID_ORDER_TRANSITION'
      );
    }

    const delivery = await Delivery.findOne({ orderId: order._id });
    if (nextStatus === 'delivered') {
      const partnerDelivered = delivery?.status === 'delivered';
      const pickupConfirmed = order.fulfillmentType === 'store_pickup';
      const hasPartnerProof =
        Boolean(delivery?.deliveryPartnerId || req.body.deliveryPartnerId) &&
        Boolean(req.body.deliveryOtpVerified || req.body.deliveryProofUrl || delivery?.otpVerified || delivery?.proofUrl);
      if (!partnerDelivered && !pickupConfirmed && !hasPartnerProof) {
        throw new AppError(
          400,
          'Cannot mark order as Delivered without verified delivery partner completion, OTP verification, or proof of delivery',
          'DELIVERY_CONFIRMATION_REQUIRED'
        );
      }
    }

    const prevStatus = order.status;
    await withTransactionOrFallback(async (session) => {
      if (nextStatus === 'delivered') {
        for (const item of order.items) {
          await commitReservedStockAtomic({
            sellerId: order.sellerId,
            productId: item.productId,
            qty: item.quantity,
            actorId: req.user!._id,
            referenceType: 'AdminVerifiedDelivery',
            referenceId: order.orderNumber,
            session,
          });
        }
        if (order.paymentMode === 'cash' && order.paymentStatus !== 'paid') {
          order.paymentStatus = 'paid';
          await FinancialLedgerEntry.create(
            [
              {
                entryRef: generateRef('LDG-COD'),
                domain: 'payment',
                accountId: String(order.buyerId),
                debitPaise: 0,
                creditPaise: order.totalPaise,
                referenceType: 'OrderCOD',
                referenceId: order.orderNumber,
                description: `Cash on delivery collected for ${order.orderNumber}`,
              },
            ],
            { session: session ?? undefined }
          );
        }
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

      const deliveryUpdate: Record<string, unknown> = {};
      if (req.body.deliveryPartnerId) deliveryUpdate.deliveryPartnerId = req.body.deliveryPartnerId;
      if (nextStatus === 'ready_for_pickup' && req.body.deliveryPartnerId) deliveryUpdate.status = 'assigned';
      if (nextStatus === 'dispatched') deliveryUpdate.status = 'picked_up';
      if (nextStatus === 'out_for_delivery') deliveryUpdate.status = 'in_transit';
      if (nextStatus === 'delivered') {
        deliveryUpdate.status = 'delivered';
        if (req.body.deliveryOtpVerified) deliveryUpdate.otpVerified = true;
        if (req.body.deliveryProofUrl) deliveryUpdate.proofUrl = req.body.deliveryProofUrl;
      }

      if (Object.keys(deliveryUpdate).length > 0 || delivery) {
        await Delivery.findOneAndUpdate(
          { orderId: order._id },
          {
            ...deliveryUpdate,
            $setOnInsert: {
              deliveryRef: generateRef('DLV'),
              orderId: order._id,
              orderType: 'b2c',
              sellerId: order.sellerId,
              buyerId: order.buyerId,
              pickupAddress: 'Seller Store',
              dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.pincode || ''}`,
              pincode: order.deliveryAddress?.pincode,
            },
            $push: {
              timeline: { status: String(deliveryUpdate.status || nextStatus), timestamp: new Date(), note: `Admin (${req.user!.fullName}): ${req.body.note}` },
            },
          },
          { upsert: true, new: true, session: session ?? undefined }
        );
      }
    });

    const shop = await Shop.findById(order.sellerId).select('ownerId').lean();
    const eventTypeMap: Partial<Record<OrderStatus, 'ORDER_ACCEPTED' | 'ORDER_DISPATCHED' | 'ORDER_DELIVERED'>> = {
      confirmed: 'ORDER_ACCEPTED',
      accepted: 'ORDER_ACCEPTED',
      processing: 'ORDER_ACCEPTED',
      packed: 'ORDER_ACCEPTED',
      ready_for_pickup: 'ORDER_ACCEPTED',
      dispatched: 'ORDER_DISPATCHED',
      out_for_delivery: 'ORDER_DISPATCHED',
      delivered: 'ORDER_DELIVERED',
    };
    await publishDomainEvent({
      eventType: eventTypeMap[nextStatus] || 'ORDER_ACCEPTED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, previousStatus: prevStatus, status: nextStatus },
      targetUserIds: [String(order.buyerId), ...(shop?.ownerId ? [String(shop.ownerId)] : [])],
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'retail_shopkeeper', 'delivery_partner'],
    });
    await notificationService.dispatch({
      userId: order.buyerId,
      event: 'ORDER_STATUS_UPDATED',
      title: `Order ${order.orderNumber} is ${nextStatus.replace(/_/g, ' ')}`,
      titleHi: `ऑर्डर ${order.orderNumber} की स्थिति: ${nextStatus.replace(/_/g, ' ')}`,
      message: req.body.note,
      messageHi: req.body.note,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber, status: nextStatus },
    });
    if (shop?.ownerId) {
      await notificationService.dispatch({
        userId: shop.ownerId,
        event: 'ORDER_STATUS_UPDATED',
        title: `Order ${order.orderNumber} updated to ${nextStatus.replace(/_/g, ' ')}`,
        titleHi: `ऑर्डर ${order.orderNumber} अपडेट: ${nextStatus.replace(/_/g, ' ')}`,
        message: req.body.note,
        messageHi: req.body.note,
      });
    }
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2C_ORDER_STATUS_${nextStatus.toUpperCase()}`,
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: { previousStatus: prevStatus, nextStatus, note: req.body.note },
      req,
    });
    if (nextStatus === 'delivered' && prevStatus !== 'delivered') {
      await processOrderDeliveryPromotions(order);
    }
    if (['accepted', 'dispatched', 'out_for_delivery', 'delivered'].includes(nextStatus)) {
      await evaluateAndRecognizeOrderCommission({
        orderId: order._id,
        eventType:
          nextStatus === 'delivered'
            ? 'order_delivered'
            : nextStatus === 'accepted'
              ? 'order_accepted'
              : 'order_dispatched',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }
    return ok(res, order, `Order updated to ${nextStatus}`);
  })
);

router.post(
  '/b2c-orders/:id/notes',
  requirePermission('orders.view'),
  validate(z.object({ note: z.string().min(2).max(1000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveOrderOrThrow(String(req.params.id));
    order.adminNotes = order.adminNotes || [];
    order.adminNotes.push({
      note: req.body.note.trim(),
      authorId: req.user!._id,
      authorName: req.user!.fullName,
      createdAt: new Date(),
    });
    await order.save();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2C_ORDER_ADMIN_NOTE_ADDED',
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: { note: req.body.note },
      req,
    });
    return ok(res, order.adminNotes, 'Internal admin note recorded');
  })
);

// ---------------------------------------------------------------------------
// 6. CANCELLATION WORKFLOW
// ---------------------------------------------------------------------------
router.post(
  '/b2c-orders/:id/cancel',
  requirePermission('orders.cancel'),
  validate(z.object({ reason: z.string().min(4).max(500), decision: z.enum(['approve', 'reject']).default('approve'), initiateRefund: z.boolean().default(false) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveOrderOrThrow(String(req.params.id));
    const { reason, decision, initiateRefund } = req.body as { reason: string; decision: 'approve' | 'reject'; initiateRefund: boolean };

    if (decision === 'reject') {
      const curC = order.cancellation ? JSON.parse(JSON.stringify(order.cancellation)) : {};
      order.cancellation = {
        ...curC,
        approvalStatus: 'rejected',
        reviewedBy: req.user!._id,
        reviewedAt: new Date(),
        reviewNotes: reason,
      };
      order.adminNotes = order.adminNotes || [];
      order.adminNotes.push({ note: `Cancellation request rejected: ${reason}`, authorId: req.user!._id, authorName: req.user!.fullName, createdAt: new Date() });
      await order.save();
      await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'B2C_ORDER_CANCEL_REJECTED', resourceType: 'Order', resourceId: order.orderNumber, details: { reason }, req });
      return ok(res, order, 'Cancellation request rejected');
    }

    if (['dispatched', 'out_for_delivery', 'delivered', 'refunded'].includes(order.status)) {
      throw new AppError(400, `Cannot cancel order after dispatch/delivery (current status: ${order.status})`, 'CANNOT_CANCEL_DISPATCHED_OR_DELIVERED');
    }
    if (order.status === 'cancelled' || order.cancellation?.stockRestored) {
      throw new AppError(409, 'Order is already cancelled and inventory already reconciled', 'ALREADY_CANCELLED');
    }

    const prevStatus = order.status;
    let createdRefund = null;

    await withTransactionOrFallback(async (session) => {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'AdminOrderCancellation',
          referenceId: order.orderNumber,
          session,
        });
      }

      // Reverse Khata outstanding if unpaid credit order is cancelled before delivery
      if (order.paymentMode === 'shopkeeper_credit' && order.paymentStatus === 'authorized') {
        const acct = await ShopkeeperCreditAccount.findOne({ shopId: order.sellerId, customerId: order.buyerId }).session(session ?? null);
        if (acct && acct.outstandingPaise >= order.totalPaise) {
          const before = acct.outstandingPaise;
          acct.outstandingPaise -= order.totalPaise;
          await acct.save({ session: session ?? undefined });
          await ShopkeeperCreditTransaction.create(
            [
              {
                transactionRef: generateRef('KHT-CANC'),
                accountId: acct._id,
                shopId: order.sellerId,
                customerId: order.buyerId,
                type: 'reversal',
                amountPaise: order.totalPaise,
                balanceBeforePaise: before,
                balanceAfterPaise: acct.outstandingPaise,
                orderId: order._id,
                notes: `Credit released on cancelled order ${order.orderNumber}: ${reason}`,
                createdBy: req.user!._id,
              },
            ],
            { session: session ?? undefined }
          );
          order.paymentStatus = 'refunded';
        }
      }

      order.status = 'cancelled';
      order.cancellationReason = reason;
      order.cancellation = {
        requestedBy: order.cancellation?.requestedBy || 'admin',
        requestedById: order.cancellation?.requestedById || req.user!._id,
        requestedByName: order.cancellation?.requestedByName || req.user!.fullName,
        reason,
        statusAtRequest: prevStatus,
        approvalStatus: 'approved',
        requestedAt: order.cancellation?.requestedAt || new Date(),
        reviewedBy: req.user!._id,
        reviewedAt: new Date(),
        reviewNotes: reason,
        stockRestored: true,
      };
      order.statusHistory.push({
        previousStatus: prevStatus,
        status: 'cancelled',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.adminStaffRoleCode || req.user!.activeRole,
        note: reason,
      });
      await order.save({ session: session ?? undefined });

      await Delivery.updateOne(
        { orderId: order._id },
        { status: 'failed', $push: { timeline: { status: 'cancelled', timestamp: new Date(), note: reason } } },
        { session: session ?? undefined }
      );
    });

    if (initiateRefund && order.paymentStatus === 'paid') {
      const payment = await Payment.findOne({ orderId: order._id }).lean();
      if (payment) {
        const existingRefund = await Refund.findOne({ orderId: order._id, status: { $nin: ['rejected', 'failed'] } });
        if (!existingRefund) {
          createdRefund = await Refund.create({
            refundRef: generateRef('RFD'),
            paymentId: payment._id,
            orderId: order._id,
            requesterId: order.buyerId,
            idempotencyKey: `rfd_cancel_${String(order._id)}`,
            paymentMethod: order.paymentMode,
            originalTransactionRef: payment.gatewayPaymentId || payment.paymentRef,
            amountPaise: payment.amountPaise,
            reason: `Order cancelled: ${reason}`,
            status: 'requested',
            isManualMode: !['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode),
            history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: reason, timestamp: new Date() }],
          });
          await Order.updateOne({ _id: order._id }, { paymentStatus: 'refund_pending' });
        }
      }
    }

    const shop = await Shop.findById(order.sellerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: 'ORDER_CANCELLED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, reason },
      targetUserIds: [String(order.buyerId), ...(shop?.ownerId ? [String(shop.ownerId)] : [])],
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'retail_shopkeeper'],
    });
    await reverseOrderPromotions(order, `Admin cancelled: ${reason}`);
    await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: 'order_cancelled',
      reason,
      idempotencyKey: `rev_cancel_${String(order._id)}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await notificationService.dispatch({
      userId: order.buyerId,
      event: 'ORDER_CANCELLED',
      title: `Order ${order.orderNumber} Cancelled`,
      titleHi: `ऑर्डर ${order.orderNumber} रद्द किया गया`,
      message: `Your order was cancelled. Reason: ${reason}`,
      messageHi: `आपका ऑर्डर रद्द किया गया है। कारण: ${reason}`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2C_ORDER_CANCELLED',
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: { previousStatus: prevStatus, reason, initiateRefund },
      req,
    });
    await reverseOrderPromotions(order, `Order cancelled: ${reason}`);
    return ok(res, { order, refund: createdRefund }, 'Order cancelled and reserved stock released');
  })
);

// ---------------------------------------------------------------------------
// 7. RETURNS MANAGEMENT (CONDITION-VERIFIED RESTOCKING ONLY)
// ---------------------------------------------------------------------------
router.put(
  '/b2c-orders/returns/:returnId/action',
  requirePermission('orders.manage_returns'),
  validate(
    z.object({
      action: z.enum(['under_review', 'approve', 'reject', 'schedule_pickup', 'mark_received', 'initiate_refund']),
      notes: z.string().max(500).optional(),
      reason: z.string().max(500).optional(),
      verifiedItems: z
        .array(
          z.object({
            productId: z.string(),
            conditionVerified: z.enum(['sealed_good', 'opened_good', 'damaged', 'expired']),
            restockable: z.boolean(),
          })
        )
        .optional(),
      refundAmountPaise: z.number().int().positive().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ret = await OrderReturn.findById(String(req.params.returnId));
    if (!ret) throw new AppError(404, 'Return request not found', 'NOT_FOUND');

    const { action, notes, reason, verifiedItems, refundAmountPaise } = req.body as {
      action: 'under_review' | 'approve' | 'reject' | 'schedule_pickup' | 'mark_received' | 'initiate_refund';
      notes?: string;
      reason?: string;
      verifiedItems?: { productId: string; conditionVerified: 'sealed_good' | 'opened_good' | 'damaged' | 'expired'; restockable: boolean }[];
      refundAmountPaise?: number;
    };

    const order = await Order.findById(ret.orderId);
    if (!order) throw new AppError(404, 'Linked order not found', 'ORDER_NOT_FOUND');

    if (action === 'under_review') {
      ret.status = 'under_review';
      ret.reviewedBy = req.user!._id;
    } else if (action === 'approve') {
      if (!['requested', 'under_review'].includes(ret.status)) {
        throw new AppError(400, `Cannot approve return in status ${ret.status}`, 'INVALID_STATE');
      }
      ret.status = 'approved';
      ret.reviewedBy = req.user!._id;
      ret.reviewedAt = new Date();
    } else if (action === 'reject') {
      if (!reason?.trim() && !notes?.trim()) {
        throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
      }
      ret.status = 'rejected';
      ret.rejectionReason = reason || notes;
      ret.reviewedBy = req.user!._id;
      ret.reviewedAt = new Date();
    } else if (action === 'schedule_pickup') {
      if (ret.status !== 'approved') throw new AppError(400, 'Return must be approved before scheduling pickup', 'INVALID_STATE');
      ret.status = 'pickup_scheduled';
      ret.pickupStatus = 'scheduled';
    } else if (action === 'mark_received') {
      if (ret.stockRestored) {
        throw new AppError(409, 'Return condition and restock already reconciled', 'ALREADY_RESTOCKED');
      }
      if (!['approved', 'pickup_scheduled'].includes(ret.status)) {
        throw new AppError(400, 'Return must be approved or pickup_scheduled before receipt verification', 'INVALID_STATE');
      }

      // Update per-item condition assessments; ONLY restockable items after physical receipt enter Inventory!
      await withTransactionOrFallback(async (session) => {
        let restockedCount = 0;
        for (const item of ret.items) {
          const match = verifiedItems?.find((v) => String(v.productId) === String(item.productId));
          item.conditionVerified = match?.conditionVerified || 'sealed_good';
          item.restockable = match ? match.restockable : item.conditionVerified === 'sealed_good';

          if (item.restockable && ['sealed_good', 'opened_good'].includes(item.conditionVerified)) {
            const inv = await Inventory.findOneAndUpdate(
              { sellerId: ret.shopId, productId: item.productId },
              { $inc: { totalStock: item.quantity, availableStock: item.quantity } },
              { new: true, session: session ?? undefined }
            );
            if (inv) {
              restockedCount += item.quantity;
              await StockMovement.create(
                [
                  {
                    inventoryId: inv._id,
                    sellerId: ret.shopId,
                    productId: item.productId,
                    type: 'return',
                    deltaQty: item.quantity,
                    previousStock: inv.availableStock - item.quantity,
                    updatedStock: inv.availableStock,
                    referenceType: 'OrderReturn',
                    referenceId: ret.returnRef,
                    notes: `Verified return receipt (${item.conditionVerified})`,
                    createdBy: req.user!._id,
                    staffMemberName: req.user!.fullName,
                  },
                ],
                { session: session ?? undefined }
              );
            }
          }
        }
        ret.pickupStatus = 'received_by_shop';
        ret.status = 'received';
        ret.stockRestored = restockedCount > 0;
        ret.restockReferenceId = restockedCount > 0 ? generateRef('RSTK') : undefined;
      });
    } else if (action === 'initiate_refund') {
      if (!['approved', 'pickup_scheduled', 'received'].includes(ret.status)) {
        throw new AppError(400, 'Return must be approved/received before initiating refund', 'INVALID_STATE');
      }
      if (ret.refundId) {
        const linked = await Refund.findById(ret.refundId);
        if (linked && !['rejected', 'failed'].includes(linked.status)) {
          return ok(res, { orderReturn: ret, refund: linked }, 'Linked refund already exists');
        }
      }
      const existingRefunds = await Refund.find({ orderId: order._id, status: { $nin: ['rejected', 'failed'] } }).lean();
      const alreadyReserved = existingRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
      const maxEligible = Math.max(0, order.totalPaise - alreadyReserved);
      const targetAmt = refundAmountPaise || ret.requestedAmountPaise;
      if (maxEligible <= 0 || targetAmt > maxEligible) {
        throw new AppError(400, `Refund exceeds eligible balance (remaining: ₹${(maxEligible / 100).toFixed(2)})`, 'REFUND_LIMIT_EXCEEDED');
      }
      const payment = await Payment.findOne({ orderId: order._id }).lean();
      const refund = await Refund.create({
        refundRef: generateRef('RFD'),
        paymentId: payment?._id || order._id,
        orderId: order._id,
        requesterId: ret.customerId,
        returnId: ret._id,
        idempotencyKey: `rfd_ret_${String(ret._id)}`,
        paymentMethod: order.paymentMode,
        originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
        amountPaise: targetAmt,
        reason: `Return ${ret.returnRef}: ${ret.reason}`,
        status: 'requested',
        isManualMode: !['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode),
        history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: notes || ret.reason, timestamp: new Date() }],
      });
      ret.refundId = refund._id;
      ret.status = 'completed';
    }

    if (notes) ret.notes = notes;
    ret.history.push({ status: ret.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: reason || notes || action, timestamp: new Date() });
    await ret.save();

    order.returnStatus = ret.status;
    await order.save();

    await publishDomainEvent({
      eventType: 'ORDER_RETURN_UPDATED',
      aggregateType: 'OrderReturn',
      aggregateId: String(ret._id),
      payload: { returnRef: ret.returnRef, status: ret.status, stockRestored: ret.stockRestored },
      targetUserIds: [String(ret.customerId)],
      targetRoles: ['super_admin', 'admin', 'support_manager', 'retail_shopkeeper'],
    });
    await notificationService.dispatch({
      userId: ret.customerId,
      event: 'ORDER_RETURN_UPDATED',
      title: `Return ${ret.returnRef}: ${ret.status.replace(/_/g, ' ')}`,
      titleHi: `रिटर्न अनुरोध ${ret.returnRef}: ${ret.status}`,
      message: reason || notes || `Your return request is now ${ret.status.replace(/_/g, ' ')}.`,
      messageHi: reason || notes || `आपका रिटर्न अनुरोध अब ${ret.status} है।`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2C_RETURN_${action.toUpperCase()}`,
      resourceType: 'OrderReturn',
      resourceId: ret.returnRef,
      details: { status: ret.status, stockRestored: ret.stockRestored, reason },
      req,
    });
    return ok(res, ret, `Return updated to ${ret.status}`);
  })
);

// ---------------------------------------------------------------------------
// 8. REFUND MANAGEMENT (GATEWAY CONFIRMATION, IDEMPOTENCY & MANUAL WORKFLOW)
// ---------------------------------------------------------------------------
router.post(
  '/b2c-orders/:id/refunds',
  requirePermission('orders.manage_refunds'),
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      reason: z.string().min(4).max(500),
      idempotencyKey: z.string().min(4).max(120),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveOrderOrThrow(String(req.params.id));
    const existingByKey = await Refund.findOne({ idempotencyKey: req.body.idempotencyKey });
    if (existingByKey) {
      return ok(res, existingByKey, 'Idempotent refund request returned');
    }

    const activeRefunds = await Refund.find({ orderId: order._id, status: { $nin: ['rejected', 'failed'] } }).lean();
    const usedPaise = activeRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
    const remainingEligible = Math.max(0, order.totalPaise - usedPaise);
    if (req.body.amountPaise > remainingEligible) {
      throw new AppError(400, `Refund amount exceeds remaining refundable balance (₹${(remainingEligible / 100).toFixed(2)})`, 'REFUND_LIMIT_EXCEEDED');
    }

    const payment = await Payment.findOne({ orderId: order._id }).lean();
    const isAutomated = ['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode);
    if (isAutomated && payment && !['verified', 'refunded'].includes(payment.status) && order.paymentStatus !== 'paid') {
      throw new AppError(400, 'Original online payment is not settled/verified for refund', 'PAYMENT_NOT_VERIFIED');
    }

    const refund = await Refund.create({
      refundRef: generateRef('RFD'),
      paymentId: payment?._id || order._id,
      orderId: order._id,
      requesterId: order.buyerId,
      idempotencyKey: req.body.idempotencyKey,
      paymentMethod: order.paymentMode,
      originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      status: 'requested',
      isManualMode: !isAutomated,
      history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.reason, timestamp: new Date() }],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2C_REFUND_REQUESTED',
      resourceType: 'Refund',
      resourceId: refund.refundRef,
      details: { amountPaise: refund.amountPaise, orderNumber: order.orderNumber },
      req,
    });
    return ok(res, refund, 'Refund request created', 201);
  })
);

router.put(
  '/b2c-orders/refunds/:refundId/action',
  requirePermission('orders.manage_refunds'),
  validate(
    z.object({
      action: z.enum(['under_review', 'approve', 'reject', 'process_gateway', 'confirm_manual', 'mark_failed']),
      notes: z.string().max(500).optional(),
      reason: z.string().max(500).optional(),
      manualReference: z.string().max(120).optional(),
      simulateOutcome: z.enum(['successful', 'failed']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const refund = await Refund.findById(String(req.params.refundId));
    if (!refund) throw new AppError(404, 'Refund record not found', 'NOT_FOUND');
    const order = await Order.findById(refund.orderId);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

    const { action, notes, reason, manualReference, simulateOutcome } = req.body as {
      action: 'under_review' | 'approve' | 'reject' | 'process_gateway' | 'confirm_manual' | 'mark_failed';
      notes?: string;
      reason?: string;
      manualReference?: string;
      simulateOutcome?: 'successful' | 'failed';
    };

    if (['successful', 'processed'].includes(refund.status)) {
      throw new AppError(409, 'Refund already completed (duplicate payout prevented)', 'REFUND_ALREADY_COMPLETED');
    }

    if (action === 'under_review') {
      refund.status = 'under_review';
    } else if (action === 'approve') {
      if (!['requested', 'under_review'].includes(refund.status)) {
        throw new AppError(400, `Cannot approve refund in status ${refund.status}`, 'INVALID_STATE');
      }
      // Strictly mark 'approved' ONLY — never 'successful' before gateway or verified manual confirmation
      refund.status = 'approved';
      refund.processedBy = req.user!._id;
      await Order.updateOne({ _id: order._id }, { paymentStatus: 'refund_pending' });
    } else if (action === 'reject') {
      if (!reason?.trim() && !notes?.trim()) {
        throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
      }
      refund.status = 'rejected';
      refund.rejectionReason = reason || notes;
      refund.processedBy = req.user!._id;
    } else if (action === 'mark_failed') {
      refund.status = 'failed';
      refund.failureReason = reason || notes || 'Gateway or settlement failure';
    } else if (action === 'process_gateway') {
      if (!['approved', 'failed', 'processing'].includes(refund.status)) {
        throw new AppError(400, 'Refund must be approved before submitting to payment gateway', 'APPROVAL_REQUIRED');
      }
      if (refund.isManualMode) {
        throw new AppError(400, `Payment mode "${order.paymentMode}" does not support automated gateway refund; use manual settlement confirmation.`, 'MANUAL_REFUND_REQUIRED');
      }
      const payment = await Payment.findById(refund.paymentId);
      const idemKey = refund.idempotencyKey || `rfd_${String(refund._id)}`;
      refund.idempotencyKey = idemKey;
      refund.status = 'processing';
      await refund.save();

      const gwRes = await paymentGatewayAdapter.processRefund({
        refundRef: refund.refundRef,
        paymentRef: payment?.paymentRef || order.orderNumber,
        gatewayPaymentId: payment?.gatewayPaymentId,
        amountPaise: refund.amountPaise,
        idempotencyKey: idemKey,
        simulateOutcome,
      });

      refund.gatewayRefundId = gwRes.gatewayRefundId;
      if (!gwRes.confirmed || gwRes.status === 'failed') {
        refund.status = 'failed';
        refund.gatewayStatus = 'failed';
        refund.failureReason = gwRes.failureReason || 'Payment gateway declined refund';
      } else {
        refund.status = 'successful';
        refund.gatewayStatus = 'confirmed';
        refund.gatewayConfirmedAt = new Date();
        refund.processedAt = new Date();
        refund.processedBy = req.user!._id;

        await withTransactionOrFallback(async (session) => {
          order.paymentStatus = 'refunded';
          order.status = 'refunded';
          order.statusHistory.push({
            status: 'refunded',
            timestamp: new Date(),
            updatedBy: req.user!._id,
            actorName: req.user!.fullName,
            note: `Refund ${refund.refundRef} confirmed (${gwRes.gatewayRefundId})`,
          });
          await order.save({ session: session ?? undefined });
          if (payment) {
            payment.status = 'refunded';
            await payment.save({ session: session ?? undefined });
          }
          await FinancialLedgerEntry.create(
            [
              {
                entryRef: generateRef('LDG-RFD'),
                domain: 'refund',
                accountId: String(order._id),
                debitPaise: refund.amountPaise,
                creditPaise: 0,
                referenceType: 'Refund',
                referenceId: refund.refundRef,
                description: `Gateway-confirmed refund ${refund.refundRef} (${gwRes.gatewayRefundId})`,
              },
            ],
            { session: session ?? undefined }
          );
        });
      }
    } else if (action === 'confirm_manual') {
      if (!['approved', 'failed'].includes(refund.status)) {
        throw new AppError(400, 'Refund must be approved before confirming manual payout', 'APPROVAL_REQUIRED');
      }
      if (!manualReference?.trim()) {
        throw new AppError(400, 'Verified manual receipt / credit-reversal reference is required', 'MANUAL_REFERENCE_REQUIRED');
      }
      await withTransactionOrFallback(async (session) => {
        refund.gatewayRefundId = manualReference.trim();
        refund.gatewayStatus = 'manual_verified';
        refund.gatewayConfirmedAt = new Date();
        refund.processedAt = new Date();
        refund.processedBy = req.user!._id;
        refund.status = 'successful';

        if (order.paymentMode === 'shopkeeper_credit') {
          const acct = await ShopkeeperCreditAccount.findOne({ shopId: order.sellerId, customerId: order.buyerId }).session(session ?? null);
          if (acct && acct.outstandingPaise > 0) {
            const creditOffset = Math.min(acct.outstandingPaise, refund.amountPaise);
            const before = acct.outstandingPaise;
            acct.outstandingPaise -= creditOffset;
            await acct.save({ session: session ?? undefined });
            await ShopkeeperCreditTransaction.create(
              [
                {
                  transactionRef: generateRef('KHT-RFD'),
                  accountId: acct._id,
                  shopId: order.sellerId,
                  customerId: order.buyerId,
                  type: 'reversal',
                  amountPaise: creditOffset,
                  balanceBeforePaise: before,
                  balanceAfterPaise: acct.outstandingPaise,
                  orderId: order._id,
                  notes: `Manual Khata refund adjustment (${manualReference.trim()})`,
                  createdBy: req.user!._id,
                },
              ],
              { session: session ?? undefined }
            );
          }
        }

        order.paymentStatus = 'refunded';
        order.status = 'refunded';
        order.statusHistory.push({
          status: 'refunded',
          timestamp: new Date(),
          updatedBy: req.user!._id,
          actorName: req.user!.fullName,
          note: `Manual refund ${refund.refundRef} settled (${manualReference.trim()})`,
        });
        await order.save({ session: session ?? undefined });
        await FinancialLedgerEntry.create(
          [
            {
              entryRef: generateRef('LDG-MRFD'),
              domain: 'refund',
              accountId: String(order._id),
              debitPaise: refund.amountPaise,
              creditPaise: 0,
              referenceType: 'ManualRefund',
              referenceId: refund.refundRef,
              description: `Verified manual refund ${refund.refundRef} (${manualReference.trim()})`,
            },
          ],
          { session: session ?? undefined }
        );
      });
    }

    refund.history = refund.history || [];
    refund.history.push({ status: refund.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: reason || notes || manualReference || action, timestamp: new Date() });
    await refund.save();

    if (refund.status === 'successful') {
      await reverseOrderPromotions(order, `Refund ${refund.refundRef} settled`);
      await reverseOrderCommissionForEvent({
        orderId: order._id,
        triggerEvent: refund.amountPaise >= order.totalPaise ? 'full_refund' : 'partial_refund',
        affectedOrderAmountPaise: refund.amountPaise,
        reason: refund.reason || `Refund ${refund.refundRef} settled`,
        idempotencyKey: refund.returnId
          ? `rev_ret_or_rfd_${String(refund.returnId)}`
          : `rev_rfd_${String(refund._id)}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      await publishDomainEvent({
        eventType: 'REFUND_COMPLETED',
        aggregateType: 'Refund',
        aggregateId: String(refund._id),
        payload: { refundRef: refund.refundRef, amountPaise: refund.amountPaise, gatewayRefundId: refund.gatewayRefundId },
        targetUserIds: [String(order.buyerId)],
        targetRoles: ['super_admin', 'admin', 'finance_manager'],
      });
    }
    await notificationService.dispatch({
      userId: order.buyerId,
      event: `REFUND_${refund.status.toUpperCase()}`,
      title: `Refund ${refund.refundRef}: ${refund.status.replace(/_/g, ' ')}`,
      titleHi: `रिफंड ${refund.refundRef}: ${refund.status}`,
      message: `Refund status for order ${order.orderNumber} is now ${refund.status}. ${refund.failureReason || refund.rejectionReason || ''}`,
      messageHi: `ऑर्डर ${order.orderNumber} का रिफंड अब ${refund.status} है।`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2C_REFUND_${action.toUpperCase()}`,
      resourceType: 'Refund',
      resourceId: refund.refundRef,
      details: { status: refund.status, gatewayRefundId: refund.gatewayRefundId, reason },
      req,
    });
    return ok(res, refund, `Refund updated to ${refund.status}`);
  })
);

// ---------------------------------------------------------------------------
// 9. DISPUTE MANAGEMENT (NO AUTO-FINANCIAL CHANGES)
// ---------------------------------------------------------------------------
router.post(
  '/b2c-orders/:id/disputes',
  requirePermission('orders.manage_disputes'),
  validate(
    z.object({
      category: z.enum(['missing_items', 'damaged_goods', 'wrong_item', 'delivery_delay', 'payment_discrepancy', 'quality_issue', 'other']),
      description: z.string().min(5).max(1000),
      evidence: z.array(z.object({ url: z.string().min(1), name: z.string().optional() })).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await resolveOrderOrThrow(String(req.params.id));
    const dispute = await OrderDispute.create({
      disputeRef: generateRef('DSP'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: order.buyerId,
      shopId: order.sellerId,
      category: req.body.category,
      description: req.body.description,
      evidence: (req.body.evidence || []).map((ev: { url: string; name?: string }) => ({
        url: ev.url,
        name: ev.name || 'Evidence',
        uploadedBy: req.user!._id,
        uploadedByRole: 'admin',
        uploadedAt: new Date(),
      })),
      status: 'open',
      assignedTo: req.user!._id,
      assignedAt: new Date(),
      history: [{ status: 'open', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.description, timestamp: new Date() }],
    });

    await publishDomainEvent({
      eventType: 'ORDER_DISPUTE_UPDATED',
      aggregateType: 'OrderDispute',
      aggregateId: String(dispute._id),
      payload: { disputeRef: dispute.disputeRef, status: 'open', orderNumber: order.orderNumber },
      targetUserIds: [String(order.buyerId)],
      targetRoles: ['super_admin', 'admin', 'support_manager', 'operations_manager'],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2C_DISPUTE_CREATED',
      resourceType: 'OrderDispute',
      resourceId: dispute.disputeRef,
      details: { orderNumber: order.orderNumber, category: dispute.category },
      req,
    });
    return ok(res, dispute, 'Dispute ticket opened', 201);
  })
);

router.put(
  '/b2c-orders/disputes/:disputeId/action',
  requirePermission('orders.manage_disputes'),
  validate(
    z.object({
      status: z.enum(DISPUTE_STATUSES).optional(),
      assignedTo: z.string().optional(),
      internalNote: z.string().max(1000).optional(),
      resolutionNotes: z.string().max(1000).optional(),
      evidenceUrl: z.string().optional(),
      evidenceName: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const dispute = await OrderDispute.findById(String(req.params.disputeId));
    if (!dispute) throw new AppError(404, 'Dispute not found', 'NOT_FOUND');

    const { status, assignedTo, internalNote, resolutionNotes, evidenceUrl, evidenceName } = req.body as {
      status?: (typeof DISPUTE_STATUSES)[number];
      assignedTo?: string;
      internalNote?: string;
      resolutionNotes?: string;
      evidenceUrl?: string;
      evidenceName?: string;
    };

    if (status && ['resolved', 'rejected', 'closed'].includes(status) && !resolutionNotes?.trim() && !dispute.resolutionNotes) {
      throw new AppError(400, 'Resolution notes / reasoning are required when resolving, rejecting, or closing a dispute', 'RESOLUTION_NOTES_REQUIRED');
    }

    if (assignedTo && Types.ObjectId.isValid(assignedTo)) {
      dispute.assignedTo = new Types.ObjectId(assignedTo);
      dispute.assignedAt = new Date();
    }
    if (internalNote?.trim()) {
      dispute.internalNotes.push({ note: internalNote.trim(), authorId: req.user!._id, authorName: req.user!.fullName, createdAt: new Date() });
    }
    if (evidenceUrl?.trim()) {
      dispute.evidence.push({ url: evidenceUrl.trim(), name: evidenceName || 'Admin Evidence', uploadedBy: req.user!._id, uploadedByRole: 'admin', uploadedAt: new Date() });
    }
    if (resolutionNotes?.trim()) {
      dispute.resolutionNotes = resolutionNotes.trim();
    }
    if (status) {
      dispute.status = status;
      dispute.history.push({
        status,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        notes: resolutionNotes || internalNote || `Dispute status changed to ${status}`,
        timestamp: new Date(),
      });
    } else if (internalNote?.trim() || assignedTo) {
      dispute.history.push({
        status: dispute.status,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        notes: internalNote?.trim() || 'Administrator updated dispute assignment',
        timestamp: new Date(),
      });
    }
    await dispute.save();

    await publishDomainEvent({
      eventType: 'ORDER_DISPUTE_UPDATED',
      aggregateType: 'OrderDispute',
      aggregateId: String(dispute._id),
      payload: { disputeRef: dispute.disputeRef, status: dispute.status, orderNumber: dispute.orderNumber },
      targetUserIds: [String(dispute.customerId)],
      targetRoles: ['super_admin', 'admin', 'support_manager', 'operations_manager'],
    });
    await notificationService.dispatch({
      userId: dispute.customerId,
      event: 'ORDER_DISPUTE_UPDATED',
      title: `Dispute ${dispute.disputeRef}: ${dispute.status.replace(/_/g, ' ')}`,
      titleHi: `विवाद ${dispute.disputeRef}: ${dispute.status}`,
      message: resolutionNotes || `Your order dispute ${dispute.disputeRef} is now ${dispute.status.replace(/_/g, ' ')}.`,
      messageHi: resolutionNotes || `आपका ऑर्डर विवाद ${dispute.disputeRef} अब ${dispute.status} है।`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `B2C_DISPUTE_${(status || 'UPDATED').toUpperCase()}`,
      resourceType: 'OrderDispute',
      resourceId: dispute.disputeRef,
      details: { status: dispute.status, assignedTo, resolutionNotes },
      req,
    });
    return ok(res, dispute, 'Dispute updated cleanly (financial records unchanged)');
  })
);

export default router;
