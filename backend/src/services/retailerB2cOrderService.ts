import { Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { paymentGatewayAdapter } from '../integrations/adapters.js';
import { DeliveryPartner, Shop } from '../models/Business.js';
import { Inventory, Product } from '../models/Catalog.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  WalletTransaction,
} from '../models/Finance.js';
import { Delivery, IOrder, Order, OrderReturn, OrderStatus } from '../models/Orders.js';
import { RetailerPackagingTask, RetailerOrderSettings, RetailerStaffAuditLog } from '../models/RetailerErp.js';
import { RetailerStockReservation } from '../models/RetailerInventory.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { commitReservedStockAtomic, releaseInventoryAtomic } from '../modules/orders/b2c.routes.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from './commissions.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { recordCodCollection, syncFinanceForOrder } from './financeAccounting.js';
import { notificationService } from './notifications.js';
import { buildAuthoritativeOrderTracking } from './orderTrackingService.js';
import { processOrderDeliveryPromotions, reverseOrderPromotions } from './promotionEngine.js';
import { emitRetailerInventoryEvents, restockRetailerReturn } from './retailerInventoryService.js';
import { processLenderOrderRefund } from './thirdPartyLenderService.js';

export interface OrderActorContext {
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  shopId: Types.ObjectId;
}

export const STRICT_RETAILER_B2C_TRANSITIONS: Record<string, string[]> = {
  pending: ['accepted', 'rejected', 'cancelled'],
  pending_acceptance: ['accepted', 'rejected', 'cancelled'],
  awaiting_retailer_confirmation: ['accepted', 'rejected', 'cancelled'],
  confirmed: ['accepted', 'processing', 'rejected', 'cancelled'],
  accepted: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['ready_for_pickup', 'ready_for_dispatch', 'dispatched', 'out_for_delivery', 'cancelled'],
  ready_for_pickup: ['delivered', 'out_for_delivery', 'dispatched', 'cancelled'],
  ready_for_dispatch: ['dispatched', 'out_for_delivery', 'cancelled'],
  dispatched: ['out_for_delivery', 'delivered', 'cancelled'],
  out_for_delivery: ['delivered'],
  partially_delivered: ['delivered'],
  delivered: [],
  cancelled: [],
  rejected: [],
  refund_requested: [],
  refunded: [],
};

const IST_OFFSET_MS = 330 * 60 * 1000;

function istDayBounds(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const start = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  return { start, end, y, m, d };
}

export function resolveDatePresetWindow(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m, d } = istDayBounds(now);
  const preset = params.preset || 'last_30_days';

  if (preset === 'today') {
    return { preset, from: todayStart, to: todayEnd };
  }
  if (preset === 'yesterday') {
    const from = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);
    const to = new Date(todayStart.getTime() - 1);
    return { preset, from, to };
  }
  if (preset === 'last_7_days') {
    const from = new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { preset, from, to: todayEnd };
  }
  if (preset === 'this_month') {
    const from = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    return { preset, from, to: todayEnd };
  }
  if (preset === 'last_month') {
    const from = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    const to = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1);
    return { preset, from, to };
  }
  if (preset === 'custom' && (params.startDate || params.endDate)) {
    const from = params.startDate ? new Date(`${params.startDate}T00:00:00+05:30`) : new Date(todayStart.getTime() - 29 * 86400000);
    const to = params.endDate ? new Date(`${params.endDate}T23:59:59.999+05:30`) : todayEnd;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'Invalid custom date range', 'INVALID_DATE_RANGE');
    }
    return { preset, from, to };
  }
  // default last_30_days
  const from = new Date(todayStart.getTime() - 29 * 24 * 60 * 60 * 1000);
  return { preset: 'last_30_days', from, to: todayEnd };
}

export async function getOrCreateOrderSettings(shopId: Types.ObjectId | string) {
  return RetailerOrderSettings.findOneAndUpdate(
    { shopId },
    { $setOnInsert: { shopId } },
    { upsert: true, new: true }
  );
}

export function assertValidB2cTransition(order: IOrder, targetStatus: OrderStatus) {
  const allowed = STRICT_RETAILER_B2C_TRANSITIONS[order.status] || [];
  if (!allowed.includes(targetStatus)) {
    throw new AppError(
      400,
      `Invalid order transition from "${order.status}" to "${targetStatus}". Allowed: ${allowed.join(', ') || 'none'}`,
      'INVALID_ORDER_TRANSITION'
    );
  }
  if (order.fulfillmentType === 'store_pickup' && targetStatus === 'out_for_delivery') {
    throw new AppError(
      400,
      'Store pickup orders cannot be marked Out for Delivery; mark Ready for Pickup then verify pickup code.',
      'PICKUP_ORDER_INVALID_DELIVERY_TRANSITION'
    );
  }
}

async function resolveShopOrder(shopId: Types.ObjectId, orderIdOrNumber: string) {
  const query = Types.ObjectId.isValid(orderIdOrNumber)
    ? { _id: orderIdOrNumber, sellerType: 'shop', sellerId: shopId, orderType: 'b2c' }
    : { orderNumber: orderIdOrNumber, sellerType: 'shop', sellerId: shopId, orderType: 'b2c' };
  const order = await Order.findOne(query);
  if (!order) {
    throw new AppError(404, 'Customer order not found for this store', 'ORDER_NOT_FOUND');
  }
  return order;
}

async function recordRetailerOrderAudit(
  actor: OrderActorContext,
  action: string,
  targetId: string,
  details?: Record<string, unknown>
) {
  await RetailerStaffAuditLog.create({
    shopId: actor.shopId,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    action,
    targetType: 'B2COrder',
    targetId,
    details,
  }).catch(() => undefined);
}

async function emitB2cOrderLifecycleEvents(params: {
  order: IOrder;
  events: DomainEventType[];
  extraPayload?: Record<string, unknown>;
  deliveryUserId?: string;
}) {
  const shop = await Shop.findById(params.order.sellerId).select('ownerId name').lean();
  const targetUserIds = new Set<string>([String(params.order.buyerId)]);
  if (shop?.ownerId) targetUserIds.add(String(shop.ownerId));
  if (params.deliveryUserId) targetUserIds.add(params.deliveryUserId);

  for (const eventType of params.events) {
    await publishDomainEvent({
      eventType,
      aggregateType: 'Order',
      aggregateId: String(params.order._id),
      payload: {
        orderId: String(params.order._id),
        orderNumber: params.order.orderNumber,
        shopId: String(params.order.sellerId),
        status: params.order.status,
        paymentStatus: params.order.paymentStatus,
        paymentMode: params.order.paymentMode,
        fulfillmentType: params.order.fulfillmentType,
        totalPaise: params.order.totalPaise,
        ...params.extraPayload,
      },
      targetRoles: ['super_admin', 'admin', 'operations_manager', 'retail_shopkeeper', 'customer', 'delivery_partner'],
      targetUserIds: Array.from(targetUserIds),
    }).catch(() => undefined);
  }

  // Mirror relevant B2C lifecycle events to Customer CRM channel
  const crmEvents = new Set<DomainEventType>(['customer:order-updated', 'customer:activity-updated']);
  if (params.events.includes('b2c-order:delivered')) {
    crmEvents.add('customer:order-delivered');
    crmEvents.add('customer:payment-updated');
  }
  if (params.events.includes('b2c-order:refund-updated')) {
    crmEvents.add('customer:refund-updated');
    crmEvents.add('customer:payment-updated');
  }
  for (const crmEvt of crmEvents) {
    await publishDomainEvent({
      eventType: crmEvt,
      aggregateType: 'RetailerCustomer',
      aggregateId: `${String(params.order.sellerId)}:${String(params.order.buyerId)}`,
      payload: {
        shopId: String(params.order.sellerId),
        customerId: String(params.order.buyerId),
        orderId: String(params.order._id),
        orderNumber: params.order.orderNumber,
        status: params.order.status,
      },
      targetRoles: ['retail_shopkeeper', 'admin'],
      targetUserIds: shop?.ownerId ? [String(shop.ownerId)] : [],
    }).catch(() => undefined);
  }
}

function generateFourDigitOtp() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function generatePickupCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function reversePaymentOrQueueRefund(params: {
  order: IOrder;
  actor: OrderActorContext;
  reason: string;
  idempotencySuffix: string;
}) {
  const { order, actor, reason } = params;

  if (order.paymentMode === 'lender_financing') {
    await processLenderOrderRefund({
      orderId: order._id,
      orderNumber: order.orderNumber,
      refundAmountPaise: order.totalPaise,
      reason,
      customerId: order.buyerId,
    }).catch(() => undefined);
    order.paymentStatus = 'refunded';
    return { mode: 'lender_reversed' as const, refund: null };
  }

  if (order.paymentMode === 'shopkeeper_credit') {
    const acct = await ShopkeeperCreditAccount.findOne({
      shopId: order.sellerId,
      customerId: order.buyerId,
    });
    if (acct && acct.outstandingPaise > 0) {
      const creditOffset = Math.min(acct.outstandingPaise, order.totalPaise);
      const before = acct.outstandingPaise;
      acct.outstandingPaise -= creditOffset;
      await acct.save();
      await ShopkeeperCreditTransaction.create({
        transactionRef: generateRef('KHT-REV'),
        idempotencyKey: `kht_rev_${String(order._id)}_${params.idempotencySuffix}`,
        accountId: acct._id,
        shopId: order.sellerId,
        customerId: order.buyerId,
        type: 'reversal',
        amountPaise: creditOffset,
        balanceBeforePaise: before,
        balanceAfterPaise: acct.outstandingPaise,
        orderId: order._id,
        orderNumber: order.orderNumber,
        notes: reason,
        actorRole: actor.actorRole,
        createdBy: actor.actorId,
      });
    }
    order.paymentStatus = 'refunded';
    return { mode: 'credit_reversed' as const, refund: null };
  }

  // Only create refund request for online/prepaid orders that were paid or authorized
  const isOnlinePrepaid = ['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode);
  if (isOnlinePrepaid && ['paid', 'authorized'].includes(order.paymentStatus)) {
    const idemKey = `rfd_order_${String(order._id)}_${params.idempotencySuffix}`;
    let refund = await Refund.findOne({ idempotencyKey: idemKey });
    if (!refund) {
      const payment = await Payment.findOne({ orderId: order._id }).lean();
      refund = await Refund.create({
        refundRef: generateRef('RFD'),
        paymentId: payment?._id || order._id,
        orderId: order._id,
        requesterId: order.buyerId,
        refundCategory: 'cancelled_order_refund',
        idempotencyKey: idemKey,
        paymentMethod: order.paymentMode,
        originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
        amountPaise: order.totalPaise,
        reason,
        status: 'requested',
        isManualMode: !payment?.gatewayPaymentId,
        history: [
          {
            status: 'requested',
            actorId: actor.actorId,
            actorName: actor.actorName,
            notes: reason,
            timestamp: new Date(),
          },
        ],
      });
      order.paymentStatus = 'refund_pending';
      await publishDomainEvent({
        eventType: 'b2c-order:refund-initiated',
        aggregateType: 'Refund',
        aggregateId: String(refund._id),
        payload: {
          refundId: String(refund._id),
          refundRef: refund.refundRef,
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          shopId: String(order.sellerId),
          amountPaise: refund.amountPaise,
          status: refund.status,
        },
        targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'customer'],
        targetUserIds: [String(order.buyerId)],
      }).catch(() => undefined);
    }
    return { mode: 'refund_queued' as const, refund };
  }

  return { mode: 'none' as const, refund: null };
}

export async function listRetailerB2cOrders(params: {
  shopId: Types.ObjectId;
  section?: string;
  status?: string;
  search?: string;
  paymentMode?: string;
  paymentStatus?: string;
  fulfillmentType?: string;
  datePreset?: string;
  startDate?: string;
  endDate?: string;
  sortBy?: string;
  sortDir?: string;
  page?: number;
  limit?: number;
}) {
  const filter: Record<string, unknown> = {
    sellerType: 'shop',
    sellerId: params.shopId,
    orderType: 'b2c',
  };

  const section = params.section || 'all';
  if (section === 'new') {
    filter.status = { $in: ['pending', 'pending_acceptance', 'awaiting_retailer_confirmation', 'confirmed'] };
  } else if (section === 'pending_acceptance') {
    filter.status = { $in: ['pending', 'pending_acceptance', 'awaiting_retailer_confirmation'] };
  } else if (section === 'accepted') {
    filter.status = 'accepted';
  } else if (section === 'rejected') {
    filter.status = 'rejected';
  } else if (section === 'processing') {
    filter.status = 'processing';
  } else if (section === 'packed') {
    filter.status = 'packed';
  } else if (section === 'ready_for_pickup') {
    filter.status = 'ready_for_pickup';
  } else if (section === 'out_for_delivery') {
    filter.status = { $in: ['out_for_delivery', 'dispatched', 'ready_for_dispatch'] };
  } else if (section === 'delivered') {
    filter.status = { $in: ['delivered', 'partially_delivered'] };
  } else if (section === 'cancelled') {
    filter.status = 'cancelled';
  }

  if (params.status && params.status !== 'all') {
    filter.status = params.status;
  }
  if (params.paymentMode && params.paymentMode !== 'all') {
    filter.paymentMode = params.paymentMode;
  }
  if (params.paymentStatus && params.paymentStatus !== 'all') {
    filter.paymentStatus = params.paymentStatus;
  }
  if (params.fulfillmentType && params.fulfillmentType !== 'all') {
    filter.fulfillmentType = params.fulfillmentType;
  }
  if (params.datePreset || params.startDate || params.endDate) {
    const win = resolveDatePresetWindow({
      preset: params.datePreset,
      startDate: params.startDate,
      endDate: params.endDate,
    });
    filter.createdAt = { $gte: win.from, $lte: win.to };
  }

  if (params.search?.trim()) {
    const q = params.search.trim();
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { orderNumber: regex },
      { 'deliveryAddress.recipientName': regex },
      { 'deliveryAddress.mobile': regex },
      { 'deliveryAddress.pincode': regex },
      { invoiceNumber: regex },
      { 'items.name': regex },
    ];
  }

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(1, Number(params.limit || 20)));
  const skip = (page - 1) * limit;

  const sortField =
    params.sortBy === 'totalPaise'
      ? 'totalPaise'
      : params.sortBy === 'status'
        ? 'status'
        : 'createdAt';
  const sortOrder = params.sortDir === 'asc' ? 1 : -1;

  const [orders, total, deliveries, returns] = await Promise.all([
    Order.find(filter)
      .populate('buyerId', 'fullName mobile email')
      .sort({ [sortField]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
    Delivery.find({ sellerId: params.shopId, orderType: 'b2c' })
      .populate({
        path: 'deliveryPartnerId',
        select: 'vehicleType vehicleNumber isAvailable ratingAvg userId',
        populate: { path: 'userId', select: 'fullName mobile' },
      })
      .select('orderId status deliveryRef deliveryPartnerId proofUrl otpVerified')
      .lean(),
    OrderReturn.find({ shopId: params.shopId })
      .select('orderId returnRef status requestedAmountPaise')
      .lean(),
  ]);

  const deliveryMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
  const returnMap = new Map(returns.map((r) => [String(r.orderId), r]));

  const items = orders.map((o) => {
    const del = deliveryMap.get(String(o._id)) || null;
    const ret = returnMap.get(String(o._id)) || null;
    return {
      ...o,
      deliveryInfo: del,
      returnInfo: ret,
      tracking: buildAuthoritativeOrderTracking({ order: o, includeDriverContact: true }),
    };
  });

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getRetailerB2cOrderDetail(shopId: Types.ObjectId, orderIdOrNumber: string) {
  const order = await resolveShopOrder(shopId, orderIdOrNumber);
  const [buyer, delivery, orderReturns, refunds, payment, packagingTask, reservations, shop] = await Promise.all([
    User.findById(order.buyerId).select('fullName mobile email').lean(),
    Delivery.findOne({ orderId: order._id })
      .populate({
        path: 'deliveryPartnerId',
        populate: { path: 'userId', select: 'fullName mobile' },
      })
      .lean(),
    OrderReturn.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    Refund.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    Payment.findOne({ orderId: order._id }).lean(),
    RetailerPackagingTask.findOne({ orderId: order._id }).lean(),
    RetailerStockReservation.find({ shopId, orderNumber: order.orderNumber }).lean(),
    Shop.findById(shopId).select('name address city state pincode gstin mobile phone retailerCode ownerEmail').lean(),
  ]);

  return {
    order,
    buyer,
    shop,
    delivery,
    returns: orderReturns,
    refunds,
    payment,
    packagingTask,
    reservations,
    allowedNextStatuses: STRICT_RETAILER_B2C_TRANSITIONS[order.status] || [],
    tracking: buildAuthoritativeOrderTracking({ order, includeDriverContact: true }),
  };
}

export async function generateOrderInvoiceSnapshot(shopId: Types.ObjectId, orderIdOrNumber: string) {
  const order = await resolveShopOrder(shopId, orderIdOrNumber);
  if (!order.invoiceNumber) {
    order.invoiceNumber = generateRef('INV');
    order.invoiceGeneratedAt = new Date();
    await order.save();
  }
  const [shop, buyer, payment] = await Promise.all([
    Shop.findById(shopId).select('name address city state pincode gstin fssaiNumber mobile ownerEmail retailerCode').lean(),
    User.findById(order.buyerId).select('fullName mobile email').lean(),
    Payment.findOne({ orderId: order._id }).select('paymentRef gatewayPaymentId status mode').lean(),
  ]);

  const taxTotal = order.taxPaise || 0;
  const isInterState =
    Boolean(shop?.state && order.deliveryAddress?.state) &&
    shop!.state.trim().toLowerCase() !== order.deliveryAddress.state.trim().toLowerCase();

  return {
    invoiceNumber: order.invoiceNumber,
    invoiceDate: order.invoiceGeneratedAt || order.createdAt,
    orderId: order._id,
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    seller: {
      name: shop?.name || 'Kirana Store',
      retailerCode: shop?.retailerCode,
      address: shop?.address,
      city: shop?.city,
      state: shop?.state,
      pincode: shop?.pincode,
      gstNumber: shop?.gstin || 'N/A',
      fssaiLicense: shop?.fssaiNumber,
      mobile: shop?.mobile,
      email: shop?.ownerEmail,
    },
    buyer: {
      name: order.deliveryAddress?.recipientName || buyer?.fullName || 'Customer',
      mobile: order.deliveryAddress?.mobile || buyer?.mobile,
      email: buyer?.email,
      address: order.deliveryAddress,
    },
    payment: {
      mode: order.paymentMode,
      status: order.paymentStatus,
      reference: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
    },
    items: order.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      sku: item.sku,
      brand: item.brand,
      unit: item.unit,
      packSize: item.packSize,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      mrpPaise: item.unitPricePaise,
      gstBps: item.gstBps,
      taxPaise: item.taxPaise,
      lineTotalPaise: item.lineTotalPaise,
    })),
    totals: {
      subtotalPaise: order.subtotalPaise,
      discountPaise: order.discountPaise,
      deliveryFeePaise: order.deliveryFeePaise,
      codFeePaise: order.codFeePaise || 0,
      taxPaise: taxTotal,
      cgstPaise: isInterState ? 0 : Math.floor(taxTotal / 2),
      sgstPaise: isInterState ? 0 : Math.ceil(taxTotal / 2),
      igstPaise: isInterState ? taxTotal : 0,
      totalPaise: order.totalPaise,
    },
    isImmutableSnapshot: true,
  };
}

export async function acceptB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  note?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'accepted');

  // Verify payment readiness for prepaid gateway methods
  if (['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode) && !['paid', 'authorized'].includes(order.paymentStatus)) {
    throw new AppError(400, 'Online payment has not been verified yet', 'PAYMENT_NOT_VERIFIED');
  }

  // Revalidate reservation or stock without double-deducting
  for (const item of order.items) {
    const activeRes = await RetailerStockReservation.findOne({
      shopId: order.sellerId,
      productId: item.productId,
      orderNumber: order.orderNumber,
      status: 'active',
    }).lean();
    if (!activeRes) {
      const inv = await Inventory.findOne({ sellerId: order.sellerId, productId: item.productId }).lean();
      const reservedOrAvail = inv ? Math.max(inv.reservedStock, inv.availableStock) : 0;
      if (!inv || reservedOrAvail < item.quantity) {
        throw new AppError(400, `Insufficient stock/reservation for "${item.name}" to accept order`, 'INSUFFICIENT_STOCK');
      }
    }
  }

  const prevStatus = order.status;
  order.status = 'accepted';
  order.acceptedAt = new Date();
  order.acceptedBy = params.actor.actorId;
  if (order.fulfillmentType === 'store_pickup') {
    order.pickupVerification = {
      ...(order.pickupVerification || {}),
      pickupCode: order.pickupVerification?.pickupCode || generatePickupCode(),
      codeGeneratedAt: order.pickupVerification?.codeGeneratedAt || new Date(),
    };
  } else {
    order.deliveryVerification = {
      ...(order.deliveryVerification || {}),
      otpCode: order.deliveryVerification?.otpCode || generateFourDigitOtp(),
      otpVerified: Boolean(order.deliveryVerification?.otpVerified),
    };
  }

  order.statusHistory.push({
    previousStatus: prevStatus,
    status: 'accepted',
    timestamp: new Date(),
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: params.note || 'Order accepted by retailer',
  });
  await order.save();

  await Delivery.updateOne(
    { orderId: order._id },
    { $push: { timeline: { status: 'accepted', timestamp: new Date(), note: 'Order accepted by shop' } } }
  );

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Accepted (${order.orderNumber})`,
    titleHi: `ऑर्डर स्वीकृत (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} has been accepted and will be prepared shortly.`,
    messageHi: `आपका ऑर्डर ${order.orderNumber} स्वीकार कर लिया गया है और जल्द तैयार किया जाएगा।`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_ACCEPTED', order.orderNumber, { note: params.note });
  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:accepted', 'b2c-order:updated', 'ORDER_ACCEPTED'],
  });
  return order;
}

export async function rejectB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  reason: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'rejected');

  if (order.cancellation?.stockRestored || order.stockStatus === 'released') {
    throw new AppError(409, 'Order reservation was already released', 'ALREADY_RELEASED');
  }

  await withTransactionOrFallback(async (session) => {
    for (const item of order.items) {
      await releaseInventoryAtomic({
        sellerId: order.sellerId,
        productId: item.productId,
        variantId: item.variantId,
        qty: item.quantity,
        orderId: order._id,
        actorId: params.actor.actorId,
        actorName: params.actor.actorName,
        referenceType: 'OrderRejection',
        referenceId: order.orderNumber,
        session,
      });
    }
    const prev = order.status;
    order.status = 'rejected';
    order.stockStatus = 'released';
    order.rejectionReason = params.reason;
    order.rejectedAt = new Date();
    order.rejectedBy = params.actor.actorId;
    order.cancellation = {
      requestedBy: 'retailer',
      requestedById: params.actor.actorId,
      requestedByName: params.actor.actorName,
      reason: params.reason,
      statusAtRequest: prev,
      approvalStatus: 'approved',
      requestedAt: new Date(),
      reviewedBy: params.actor.actorId,
      reviewedAt: new Date(),
      reviewNotes: 'Rejected by retailer during acceptance review',
      stockRestored: true,
    };
    order.statusHistory.push({
      previousStatus: prev,
      status: 'rejected',
      timestamp: new Date(),
      updatedBy: params.actor.actorId,
      actorName: params.actor.actorName,
      actorRole: params.actor.actorRole,
      note: params.reason,
    });
    await order.save({ session: session ?? undefined });
  });

  await reverseOrderPromotions(order, `Rejected by retailer: ${params.reason}`).catch(() => undefined);
  await reverseOrderCommissionForEvent({
    orderId: order._id,
    triggerEvent: 'order_cancelled',
    reason: params.reason,
    idempotencyKey: `rev_rej_${String(order._id)}`,
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
  }).catch(() => undefined);

  const paymentReversal = await reversePaymentOrQueueRefund({
    order,
    actor: params.actor,
    reason: `Order rejected: ${params.reason}`,
    idempotencySuffix: 'reject',
  });
  await order.save();

  await Delivery.updateOne(
    { orderId: order._id },
    { status: 'failed', $push: { timeline: { status: 'rejected', timestamp: new Date(), note: params.reason } } }
  );

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Rejected (${order.orderNumber})`,
    titleHi: `ऑर्डर अस्वीकृत (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} was rejected: ${params.reason}`,
    messageHi: `आपका ऑर्डर ${order.orderNumber} अस्वीकार कर दिया गया है: ${params.reason}`,
  }).catch(() => undefined);

  await emitRetailerInventoryEvents({
    shopId: order.sellerId,
    eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
    payload: { orderNumber: order.orderNumber, action: 'rejected_release' },
    includeCustomers: true,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_REJECTED', order.orderNumber, {
    reason: params.reason,
    paymentReversalMode: paymentReversal.mode,
  });

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:rejected', 'b2c-order:updated', 'ORDER_REJECTED'],
    extraPayload: { reason: params.reason },
  });

  return { order, paymentReversal };
}

export async function startProcessingB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  note?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'processing');

  const prev = order.status;
  order.status = 'processing';
  order.statusHistory.push({
    previousStatus: prev,
    status: 'processing',
    timestamp: new Date(),
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: params.note || 'Order picking and preparation started',
  });
  await order.save();

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Processing (${order.orderNumber})`,
    titleHi: `ऑर्डर तैयार हो रहा है (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} is now being picked and prepared.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_PROCESSING', order.orderNumber, { note: params.note });
  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:processing', 'b2c-order:updated', 'ORDER_PROCESSING'],
  });
  return order;
}

export async function markPackedB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  packageCount?: number;
  packagingType?: string;
  weightKg?: number;
  dimensionsCm?: string;
  packagingNotes?: string;
  itemChecks?: { productId: string; verifiedQty: number }[];
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'packed');

  if (params.itemChecks && params.itemChecks.length > 0) {
    for (const chk of params.itemChecks) {
      const line = order.items.find((i) => String(i.productId) === String(chk.productId));
      if (!line) {
        throw new AppError(400, `Product ${chk.productId} is not part of this order`, 'INVALID_ITEM_CHECK');
      }
      if (chk.verifiedQty !== line.quantity) {
        throw new AppError(
          400,
          `Packed quantity mismatch for "${line.name}" (expected ${line.quantity}, got ${chk.verifiedQty})`,
          'PACK_QTY_MISMATCH'
        );
      }
    }
  }

  const prev = order.status;
  const now = new Date();
  order.status = 'packed';
  order.packedAt = now;
  order.packingDetails = {
    packageCount: params.packageCount || 1,
    packagingType: params.packagingType || 'Standard Crate / Bag',
    weightKg: params.weightKg,
    dimensionsCm: params.dimensionsCm,
    packagingNotes: params.packagingNotes,
    itemChecks:
      params.itemChecks?.map((c) => ({ productId: new Types.ObjectId(c.productId), verifiedQty: c.verifiedQty })) ||
      order.items.map((i) => ({ productId: i.productId, verifiedQty: i.quantity })),
    packedAt: now,
    packedBy: params.actor.actorId,
    packedByName: params.actor.actorName,
  };
  order.statusHistory.push({
    previousStatus: prev,
    status: 'packed',
    timestamp: now,
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: params.packagingNotes || `Packed (${order.packingDetails.packageCount} pkg)`,
  });
  await order.save();

  await RetailerPackagingTask.findOneAndUpdate(
    { orderId: order._id },
    {
      shopId: order.sellerId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      packagingType: order.packingDetails.packagingType,
      packageCount: order.packingDetails.packageCount,
      weightKg: params.weightKg,
      dimensionsCm: params.dimensionsCm,
      checklistCompleted: true,
      checklistItems: order.items.map((i) => ({ label: `${i.name} x${i.quantity}`, checked: true })),
      sealVerified: true,
      notes: params.packagingNotes,
      packedBy: params.actor.actorId,
      packedByName: params.actor.actorName,
      packedAt: now,
    },
    { upsert: true, new: true }
  );

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Packed (${order.orderNumber})`,
    titleHi: `ऑर्डर पैक हो गया (${order.orderNumber})`,
    message: `All items in order ${order.orderNumber} are packed and verified.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_PACKED', order.orderNumber, {
    packageCount: order.packingDetails.packageCount,
  });
  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:packed', 'b2c-order:updated', 'ORDER_PACKED'],
  });
  return order;
}

export async function markReadyForPickupB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  note?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'ready_for_pickup');

  const prev = order.status;
  order.status = 'ready_for_pickup';
  if (order.fulfillmentType === 'store_pickup') {
    order.pickupVerification = {
      ...(order.pickupVerification || {}),
      pickupCode: order.pickupVerification?.pickupCode || generatePickupCode(),
      codeGeneratedAt: order.pickupVerification?.codeGeneratedAt || new Date(),
    };
  }
  order.statusHistory.push({
    previousStatus: prev,
    status: 'ready_for_pickup',
    timestamp: new Date(),
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: params.note || (order.fulfillmentType === 'store_pickup' ? 'Ready at store counter for customer pickup' : 'Ready for courier pickup'),
  });
  await order.save();

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Ready for Pickup (${order.orderNumber})`,
    titleHi: `ऑर्डर पिकअप के लिए तैयार (${order.orderNumber})`,
    message:
      order.fulfillmentType === 'store_pickup'
        ? `Your order ${order.orderNumber} is ready for pickup at the store. Pickup Code: ${order.pickupVerification?.pickupCode}`
        : `Your order ${order.orderNumber} is packed and awaiting courier pickup.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_READY_PICKUP', order.orderNumber);
  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:ready-for-pickup', 'b2c-order:updated'],
  });
  return order;
}

export async function listEligibleDeliveryPartners(params: {
  shopId: Types.ObjectId;
  pincode?: string;
  search?: string;
}) {
  const shop = await Shop.findById(params.shopId).select('pincode serviceablePincodes city').lean();
  const filter: Record<string, unknown> = { verificationStatus: 'approved' };
  const targetPincode = params.pincode || shop?.pincode;
  const partners = await DeliveryPartner.find(filter)
    .populate('userId', 'fullName mobile email isActive')
    .sort({ isAvailable: -1, ratingAvg: -1 })
    .lean();

  const mapped = partners
    .filter((p) => Boolean(p.userId && (p.userId as unknown as { isActive?: boolean }).isActive !== false))
    .filter((p) => {
      if (!params.search?.trim()) return true;
      const q = params.search.trim().toLowerCase();
      const userObj = p.userId as unknown as { fullName?: string; mobile?: string };
      return (
        String(userObj?.fullName || '').toLowerCase().includes(q) ||
        String(userObj?.mobile || '').toLowerCase().includes(q) ||
        String(p.vehicleNumber || '').toLowerCase().includes(q)
      );
    })
    .map((p) => {
      const userObj = p.userId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string };
      const servesTarget = targetPincode ? p.serviceablePincodes.includes(targetPincode) : true;
      return {
        _id: p._id,
        userId: userObj._id,
        fullName: userObj.fullName || 'Delivery Rider',
        mobile: userObj.mobile || '',
        vehicleType: p.vehicleType,
        vehicleNumber: p.vehicleNumber,
        city: p.city,
        serviceablePincodes: p.serviceablePincodes,
        isAvailable: p.isAvailable,
        totalDeliveries: p.totalDeliveries,
        ratingAvg: p.ratingAvg,
        servesOrderPincode: servesTarget,
      };
    })
    .sort((a, b) => Number(b.servesOrderPincode) - Number(a.servesOrderPincode));

  return mapped;
}

export async function assignDeliveryPartnerB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  deliveryPartnerId: string;
  notes?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  if (order.fulfillmentType === 'store_pickup') {
    throw new AppError(400, 'Cannot assign delivery rider to a store pickup order', 'STORE_PICKUP_NO_RIDER');
  }
  if (!['packed', 'ready_for_pickup', 'ready_for_dispatch', 'accepted', 'processing'].includes(order.status)) {
    throw new AppError(400, `Cannot assign delivery partner when order status is ${order.status}`, 'INVALID_STATE');
  }

  const partner = await DeliveryPartner.findOne({
    _id: params.deliveryPartnerId,
    verificationStatus: 'approved',
  }).populate('userId', 'fullName mobile');
  if (!partner) {
    throw new AppError(404, 'Approved delivery partner not found', 'PARTNER_NOT_FOUND');
  }
  const partnerUser = partner.userId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string };

  const shop = await Shop.findById(order.sellerId).select('name address city pincode').lean();
  let delivery = await Delivery.findOne({ orderId: order._id });
  if (!delivery) {
    delivery = await Delivery.create({
      deliveryRef: generateRef('DLV'),
      orderId: order._id,
      orderType: 'b2c',
      sellerId: order.sellerId,
      buyerId: order.buyerId,
      deliveryPartnerId: partner._id,
      status: 'assigned',
      pickupAddress: `${shop?.name || ''}, ${shop?.address || ''}`.trim(),
      dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} ${order.deliveryAddress?.pincode || ''}`.trim(),
      pincode: order.deliveryAddress?.pincode || shop?.pincode || '',
      deliveryChargePaise: order.deliveryFeePaise || 0,
      partnerEarningPaise: Math.max(2500, order.deliveryFeePaise || 2500),
      timeline: [{ status: 'assigned', timestamp: new Date(), note: params.notes || `Assigned to ${partnerUser.fullName}` }],
    });
  } else {
    delivery.deliveryPartnerId = partner._id;
    delivery.status = 'assigned';
    delivery.timeline.push({
      status: 'assigned',
      timestamp: new Date(),
      note: params.notes || `Assigned to ${partnerUser.fullName}`,
    });
    await delivery.save();
  }

  order.deliveryVerification = {
    ...(order.deliveryVerification || {}),
    otpCode: order.deliveryVerification?.otpCode || generateFourDigitOtp(),
    otpVerified: Boolean(order.deliveryVerification?.otpVerified),
    deliveryPartnerId: partner._id,
    deliveryPartnerName: partnerUser.fullName || 'Delivery Rider',
  };
  order.statusHistory.push({
    previousStatus: order.status,
    status: order.status,
    timestamp: new Date(),
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: `Assigned delivery partner: ${partnerUser.fullName || 'Rider'} (${partner.vehicleNumber})`,
  });
  await order.save();

  await notificationService.dispatch({
    userId: partnerUser._id,
    event: 'DELIVERY_ASSIGNED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `New Delivery Job (${order.orderNumber})`,
    titleHi: `नया डिलीवरी कार्य (${order.orderNumber})`,
    message: `Pick up order ${order.orderNumber} from ${shop?.name || 'store'} and deliver to ${order.deliveryAddress?.pincode}.`,
  }).catch(() => undefined);

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Rider Assigned (${order.orderNumber})`,
    titleHi: `डिलीवरी पार्टनर नियुक्त (${order.orderNumber})`,
    message: `${partnerUser.fullName || 'A delivery partner'} (${partner.vehicleNumber}) is assigned to deliver your order.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_DELIVERY_ASSIGNED', order.orderNumber, {
    deliveryPartnerId: String(partner._id),
    partnerName: partnerUser.fullName,
  });

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:delivery-assigned', 'b2c-order:updated', 'DELIVERY_ASSIGNED'],
    deliveryUserId: String(partnerUser._id),
    extraPayload: {
      deliveryPartnerId: String(partner._id),
      deliveryPartnerName: partnerUser.fullName,
    },
  });

  return { order, delivery };
}

export async function markOutForDeliveryB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  riderName?: string;
  note?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'out_for_delivery');

  const delivery = await Delivery.findOne({ orderId: order._id });
  const hasPartner = Boolean(delivery?.deliveryPartnerId || order.deliveryVerification?.deliveryPartnerId);
  const isShopFleet = order.fulfillmentType === 'shop_delivery';

  if (!hasPartner && !isShopFleet) {
    throw new AppError(400, 'Assign an eligible delivery partner before marking Out for Delivery', 'DELIVERY_PARTNER_REQUIRED');
  }

  const prev = order.status;
  const now = new Date();
  order.status = 'out_for_delivery';
  order.dispatchedAt = now;
  order.deliveryVerification = {
    ...(order.deliveryVerification || {}),
    otpCode: order.deliveryVerification?.otpCode || generateFourDigitOtp(),
    otpVerified: Boolean(order.deliveryVerification?.otpVerified),
    deliveryPartnerName: order.deliveryVerification?.deliveryPartnerName || params.riderName || 'Shop Rider',
  };
  order.statusHistory.push({
    previousStatus: prev,
    status: 'out_for_delivery',
    timestamp: now,
    updatedBy: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    note: params.note || `Out for delivery (${order.deliveryVerification.deliveryPartnerName})`,
  });
  await order.save();

  if (delivery) {
    delivery.status = 'in_transit';
    delivery.timeline.push({
      status: 'in_transit',
      timestamp: now,
      note: params.note || 'Order picked up and out for delivery',
    });
    await delivery.save();
  }

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Out for Delivery (${order.orderNumber})`,
    titleHi: `डिलीवरी के लिए निकला (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} is out for delivery. Share Delivery OTP ${order.deliveryVerification.otpCode} upon arrival.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_OUT_FOR_DELIVERY', order.orderNumber);
  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:out-for-delivery', 'b2c-order:updated', 'ORDER_DISPATCHED'],
  });
  return order;
}

export async function completeDeliveryB2cOrder(params: {
  actor: OrderActorContext;
  orderId: string;
  otpCode?: string;
  pickupCode?: string;
  proofUrl?: string;
  recipientName?: string;
  collectedCodAmountPaise?: number;
  notes?: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  assertValidB2cTransition(order, 'delivered');

  const settings = await getOrCreateOrderSettings(order.sellerId);

  if (order.fulfillmentType === 'store_pickup') {
    const expectedCode = order.pickupVerification?.pickupCode;
    if (settings.requirePickupCode && expectedCode) {
      if (!params.pickupCode || params.pickupCode.trim() !== expectedCode.trim()) {
        throw new AppError(400, 'Invalid store pickup verification code', 'INVALID_PICKUP_CODE');
      }
    }
  } else {
    const expectedOtp = order.deliveryVerification?.otpCode;
    if (settings.requireDeliveryOtp && expectedOtp) {
      if (!params.otpCode || params.otpCode.trim() !== expectedOtp.trim()) {
        throw new AppError(400, 'Invalid delivery verification OTP', 'INVALID_DELIVERY_OTP');
      }
    }
    if (settings.requireProofOfDelivery && !params.proofUrl?.trim()) {
      throw new AppError(400, 'Proof of delivery URL is required by store order settings', 'POD_REQUIRED');
    }
  }

  const now = new Date();
  await withTransactionOrFallback(async (session) => {
    if (order.stockStatus !== 'committed') {
      for (const item of order.items) {
        await commitReservedStockAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          variantId: item.variantId,
          qty: item.quantity,
          orderId: order._id,
          actorId: params.actor.actorId,
          actorName: params.actor.actorName,
          referenceType: 'OrderDelivered',
          referenceId: order.orderNumber,
          session,
        });
      }
      order.stockStatus = 'committed';
    }

    const prev = order.status;
    order.status = 'delivered';
    order.deliveredAt = now;
    if (!order.invoiceNumber) {
      order.invoiceNumber = generateRef('INV');
      order.invoiceGeneratedAt = now;
    }

    if (order.fulfillmentType === 'store_pickup') {
      order.pickupVerification = {
        ...(order.pickupVerification || {}),
        verifiedAt: now,
        verifiedBy: params.actor.actorId,
        collectorName: params.recipientName || order.deliveryAddress?.recipientName,
      };
    } else {
      order.deliveryVerification = {
        ...(order.deliveryVerification || {}),
        otpVerified: Boolean(params.otpCode || !settings.requireDeliveryOtp),
        proofUrl: params.proofUrl || order.deliveryVerification?.proofUrl,
        recipientName: params.recipientName || order.deliveryAddress?.recipientName,
        deliveredAt: now,
        notes: params.notes,
      };
    }

    if (order.paymentMode === 'cash') {
      order.paymentStatus = 'paid';
      order.codCollectedPaise = params.collectedCodAmountPaise ?? order.totalPaise;
      order.codCollectedAt = now;
      order.codCollectedBy = params.actor.actorId;
    }

    order.statusHistory.push({
      previousStatus: prev,
      status: 'delivered',
      timestamp: now,
      updatedBy: params.actor.actorId,
      actorName: params.actor.actorName,
      actorRole: params.actor.actorRole,
      note: params.notes || (order.fulfillmentType === 'store_pickup' ? 'Picked up & verified at store' : 'Delivered & verified'),
    });
    await order.save({ session: session ?? undefined });

    const delivery = await Delivery.findOne({ orderId: order._id }).session(session ?? null);
    if (delivery) {
      delivery.status = 'delivered';
      delivery.otpVerified = Boolean(order.deliveryVerification?.otpVerified);
      if (params.proofUrl) delivery.proofUrl = params.proofUrl;
      delivery.timeline.push({ status: 'delivered', timestamp: now, note: params.notes || 'Delivered' });
      await delivery.save({ session: session ?? undefined });
      if (delivery.deliveryPartnerId) {
        await DeliveryPartner.updateOne(
          { _id: delivery.deliveryPartnerId },
          { $inc: { totalDeliveries: 1, totalEarningsPaise: delivery.partnerEarningPaise || 2500 } },
          { session: session ?? undefined }
        );
      }
    }
  });

  if (order.paymentMode === 'cash') {
    await recordCodCollection({
      orderId: order._id,
      collectedAmountPaise: order.codCollectedPaise || order.totalPaise,
      deliveryPartnerId: order.deliveryVerification?.deliveryPartnerId,
      deliveryPartnerName: order.deliveryVerification?.deliveryPartnerName || params.actor.actorName,
      remitNow: false,
      referenceNote: `COD collected upon verified completion (${order.orderNumber})`,
      actorId: params.actor.actorId,
      actorName: params.actor.actorName,
    }).catch(() => undefined);
  }

  await processOrderDeliveryPromotions(order).catch(() => undefined);
  await evaluateAndRecognizeOrderCommission({
    orderId: order._id,
    eventType: 'order_delivered',
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
  }).catch(() => undefined);
  await syncFinanceForOrder(order._id).catch(() => undefined);

  await emitRetailerInventoryEvents({
    shopId: order.sellerId,
    eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
    payload: { orderNumber: order.orderNumber, action: 'delivered_commit' },
    includeCustomers: true,
  }).catch(() => undefined);

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Delivered (${order.orderNumber})`,
    titleHi: `ऑर्डर डिलीवर हो गया (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} has been completed and delivered.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_DELIVERED', order.orderNumber, {
    codCollectedPaise: order.codCollectedPaise,
  });

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:delivered', 'b2c-order:updated', 'ORDER_DELIVERED', 'DELIVERY_STATUS_UPDATED'],
  });

  return order;
}

export async function cancelB2cOrderByRetailer(params: {
  actor: OrderActorContext;
  orderId: string;
  reason: string;
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  if (['delivered', 'cancelled', 'rejected', 'refunded', 'out_for_delivery'].includes(order.status)) {
    throw new AppError(400, `Cannot cancel order in status "${order.status}"`, 'CANNOT_CANCEL');
  }
  if (order.cancellation?.stockRestored || order.stockStatus === 'released') {
    throw new AppError(409, 'Order reservation already released (duplicate cancellation prevented)', 'ALREADY_CANCELLED');
  }

  await withTransactionOrFallback(async (session) => {
    for (const item of order.items) {
      await releaseInventoryAtomic({
        sellerId: order.sellerId,
        productId: item.productId,
        variantId: item.variantId,
        qty: item.quantity,
        orderId: order._id,
        actorId: params.actor.actorId,
        actorName: params.actor.actorName,
        referenceType: 'OrderCancellation',
        referenceId: order.orderNumber,
        session,
      });
    }
    const prev = order.status;
    order.status = 'cancelled';
    order.stockStatus = 'released';
    order.cancellationReason = params.reason;
    order.cancellation = {
      requestedBy: 'retailer',
      requestedById: params.actor.actorId,
      requestedByName: params.actor.actorName,
      reason: params.reason,
      statusAtRequest: prev,
      approvalStatus: 'approved',
      requestedAt: new Date(),
      reviewedBy: params.actor.actorId,
      reviewedAt: new Date(),
      reviewNotes: 'Cancelled by retailer',
      stockRestored: true,
    };
    order.statusHistory.push({
      previousStatus: prev,
      status: 'cancelled',
      timestamp: new Date(),
      updatedBy: params.actor.actorId,
      actorName: params.actor.actorName,
      actorRole: params.actor.actorRole,
      note: params.reason,
    });
    await order.save({ session: session ?? undefined });
  });

  await reverseOrderPromotions(order, `Cancelled by retailer: ${params.reason}`).catch(() => undefined);
  await reverseOrderCommissionForEvent({
    orderId: order._id,
    triggerEvent: 'order_cancelled',
    reason: params.reason,
    idempotencyKey: `rev_ret_cancel_${String(order._id)}`,
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
  }).catch(() => undefined);

  const paymentReversal = await reversePaymentOrQueueRefund({
    order,
    actor: params.actor,
    reason: `Order cancelled: ${params.reason}`,
    idempotencySuffix: 'cancel',
  });
  await order.save();

  await Delivery.updateOne(
    { orderId: order._id },
    { status: 'failed', $push: { timeline: { status: 'cancelled', timestamp: new Date(), note: params.reason } } }
  );

  await emitRetailerInventoryEvents({
    shopId: order.sellerId,
    eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
    payload: { orderNumber: order.orderNumber, action: 'cancelled_release' },
    includeCustomers: true,
  }).catch(() => undefined);

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_STATUS_UPDATED',
    category: 'orders',
    entityType: 'Order',
    entityId: String(order._id),
    actionUrl: `/orders/${order._id}`,
    title: `Order Cancelled (${order.orderNumber})`,
    titleHi: `ऑर्डर रद्द (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} has been cancelled: ${params.reason}`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, 'B2C_ORDER_CANCELLED', order.orderNumber, {
    reason: params.reason,
    paymentReversalMode: paymentReversal.mode,
  });

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:cancelled', 'b2c-order:updated', 'ORDER_CANCELLED'],
    extraPayload: { reason: params.reason },
  });

  return { order, paymentReversal };
}

export async function listRetailerB2cReturns(params: {
  shopId: Types.ObjectId;
  status?: string;
  search?: string;
}) {
  const filter: Record<string, unknown> = { shopId: params.shopId };
  if (params.status && params.status !== 'all') filter.status = params.status;
  if (params.search?.trim()) {
    const q = new RegExp(params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ returnRef: q }, { orderNumber: q }, { reason: q }];
  }
  const items = await OrderReturn.find(filter)
    .populate('customerId', 'fullName mobile email')
    .populate('orderId', 'orderNumber status paymentMode paymentStatus totalPaise')
    .populate('refundId', 'refundRef status amountPaise gatewayRefundId isManualMode')
    .sort({ createdAt: -1 })
    .limit(120)
    .lean();
  return items;
}

export async function reviewB2cReturnRequest(params: {
  actor: OrderActorContext;
  returnId: string;
  action: 'approve' | 'reject' | 'schedule_pickup' | 'mark_received';
  reason?: string;
  notes?: string;
}) {
  const ret = await OrderReturn.findOne({ _id: params.returnId, shopId: params.actor.shopId });
  if (!ret) throw new AppError(404, 'Return request not found', 'RETURN_NOT_FOUND');
  const order = await Order.findById(ret.orderId);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

  if (params.action === 'approve') {
    if (!['requested', 'under_review'].includes(ret.status)) {
      throw new AppError(400, `Cannot approve return in status ${ret.status}`, 'INVALID_STATE');
    }
    ret.status = 'approved';
    ret.pickupStatus = 'pending';
    ret.reviewedBy = params.actor.actorId;
    ret.reviewedAt = new Date();
  } else if (params.action === 'reject') {
    if (!['requested', 'under_review', 'approved'].includes(ret.status)) {
      throw new AppError(400, `Cannot reject return in status ${ret.status}`, 'INVALID_STATE');
    }
    if (!params.reason?.trim() && !params.notes?.trim()) {
      throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
    }
    ret.status = 'rejected';
    ret.rejectionReason = params.reason || params.notes;
    ret.reviewedBy = params.actor.actorId;
    ret.reviewedAt = new Date();
  } else if (params.action === 'schedule_pickup') {
    if (ret.status !== 'approved') {
      throw new AppError(400, 'Return must be approved before scheduling pickup', 'INVALID_STATE');
    }
    ret.status = 'pickup_scheduled';
    ret.pickupStatus = 'scheduled';
  } else if (params.action === 'mark_received') {
    if (!['approved', 'pickup_scheduled', 'requested'].includes(ret.status)) {
      throw new AppError(400, `Cannot mark received from status ${ret.status}`, 'INVALID_STATE');
    }
    ret.status = 'inspection_pending';
    ret.pickupStatus = 'received_by_shop';
  }

  if (params.notes) ret.notes = params.notes;
  ret.history.push({
    status: ret.status,
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
    notes: params.reason || params.notes || params.action,
    timestamp: new Date(),
  });
  await ret.save();

  order.returnStatus = ret.status;
  await order.save();

  const events: DomainEventType[] = ['b2c-order:updated', 'ORDER_RETURN_UPDATED'];
  if (params.action === 'approve') events.push('b2c-order:return-approved');
  if (params.action === 'mark_received') events.push('b2c-order:return-received');
  await emitB2cOrderLifecycleEvents({
    order,
    events,
    extraPayload: { returnRef: ret.returnRef, returnStatus: ret.status },
  });

  await notificationService.dispatch({
    userId: ret.customerId,
    event: 'ORDER_RETURN_UPDATED',
    category: 'orders',
    entityType: 'OrderReturn',
    entityId: String(ret._id),
    actionUrl: `/orders/${order._id}`,
    title: `Return Update (${ret.returnRef})`,
    message: `Your return request ${ret.returnRef} is now ${ret.status.replace(/_/g, ' ')}.`,
  }).catch(() => undefined);

  await recordRetailerOrderAudit(params.actor, `B2C_RETURN_${params.action.toUpperCase()}`, ret.returnRef, {
    status: ret.status,
  });

  return ret;
}

export async function inspectAndResolveB2cReturn(params: {
  actor: OrderActorContext;
  returnId: string;
  inspections: Array<{
    productId: string;
    conditionVerified: 'sealed_good' | 'opened_good' | 'damaged' | 'expired';
    resalableQty: number;
    damagedQty: number;
  }>;
  initiateRefund?: boolean;
  refundAmountPaise?: number;
  notes?: string;
}) {
  const ret = await OrderReturn.findOne({ _id: params.returnId, shopId: params.actor.shopId });
  if (!ret) throw new AppError(404, 'Return request not found', 'RETURN_NOT_FOUND');
  if (ret.stockRestored) {
    throw new AppError(409, 'Return inspection & restock already completed', 'RETURN_ALREADY_RESTOCKED');
  }
  if (!['approved', 'pickup_scheduled', 'received', 'inspection_pending'].includes(ret.status)) {
    throw new AppError(400, `Cannot inspect return in status ${ret.status}`, 'INVALID_STATE');
  }
  const order = await Order.findById(ret.orderId);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

  let totalResalable = 0;
  let totalDamaged = 0;
  let computedRefundPaise = 0;

  await withTransactionOrFallback(async (session) => {
    for (const item of ret.items) {
      const check = params.inspections.find((i) => String(i.productId) === String(item.productId));
      const condition = check?.conditionVerified || 'sealed_good';
      const maxQty = item.quantity;
      const resalableQty = Math.min(maxQty, Math.max(0, check?.resalableQty ?? (condition === 'damaged' || condition === 'expired' ? 0 : maxQty)));
      const damagedQty = Math.min(maxQty - resalableQty, Math.max(0, check?.damagedQty ?? (maxQty - resalableQty)));

      item.conditionVerified = condition;
      const isResalable = (condition === 'sealed_good' || condition === 'opened_good') && resalableQty > 0;
      item.restockable = isResalable;

      if (isResalable && resalableQty > 0) {
        await restockRetailerReturn({
          shopId: order.sellerId,
          productId: item.productId,
          qty: resalableQty,
          returnRef: ret.returnRef,
          orderNumber: order.orderNumber,
          conditionVerified: condition,
          actorId: params.actor.actorId,
          actorName: params.actor.actorName,
          session,
        });
      }

      totalResalable += resalableQty;
      totalDamaged += damagedQty;
      computedRefundPaise += item.unitPricePaise * (resalableQty + damagedQty);
    }

    ret.stockRestored = totalResalable > 0;
    ret.restockReferenceId = ret.stockRestored ? `RET_IN_${ret.returnRef}` : undefined;
    ret.pickupStatus = 'received_by_shop';
    ret.inspection = {
      inspectedAt: new Date(),
      inspectedBy: params.actor.actorId,
      inspectedByName: params.actor.actorName,
      resalableQtyTotal: totalResalable,
      damagedQtyTotal: totalDamaged,
      notes: params.notes,
    };

    if (totalResalable === 0 && totalDamaged > 0 && !params.initiateRefund) {
      ret.status = 'rejected_after_inspection';
    } else if (totalDamaged > 0 && totalResalable > 0) {
      ret.status = params.initiateRefund ? 'refund_pending' : 'partially_accepted';
    } else {
      ret.status = params.initiateRefund ? 'refund_pending' : 'accepted';
    }

    ret.refundAmountPaise = params.refundAmountPaise ?? Math.min(ret.requestedAmountPaise, computedRefundPaise || ret.requestedAmountPaise);
    ret.history.push({
      status: ret.status,
      actorId: params.actor.actorId,
      actorName: params.actor.actorName,
      notes: `Inspected: ${totalResalable} resalable restocked, ${totalDamaged} damaged/unsellable. ${params.notes || ''}`.trim(),
      timestamp: new Date(),
    });
    await ret.save({ session: session ?? undefined });

    order.returnStatus = ret.status;
    await order.save({ session: session ?? undefined });
  });

  let refund = ret.refundId ? await Refund.findById(ret.refundId) : null;
  if (params.initiateRefund !== false && ret.status !== 'rejected_after_inspection') {
    const targetAmt = params.refundAmountPaise ?? ret.refundAmountPaise ?? ret.requestedAmountPaise;
    if (targetAmt > 0) {
      if (refund && !['rejected', 'failed'].includes(refund.status)) {
        refund.amountPaise = Math.min(refund.amountPaise || targetAmt, targetAmt);
        refund.returnId = ret._id;
        refund.refundCategory = 'approved_return_refund';
        await refund.save();
      } else {
        refund = await initiateB2cRefund({
          actor: params.actor,
          orderId: String(order._id),
          amountPaise: targetAmt,
          reason: `Return inspection (${ret.returnRef})`,
          idempotencyKey: `rfd_ret_${String(ret._id)}`,
          returnId: String(ret._id),
          category: 'approved_return_refund',
        });
        ret.refundId = refund._id;
        await ret.save();
      }
    }
  }

  await emitRetailerInventoryEvents({
    shopId: order.sellerId,
    eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
    payload: { returnRef: ret.returnRef, action: 'return_inspected' },
    includeCustomers: true,
  }).catch(() => undefined);

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:return-received', 'b2c-order:updated', 'ORDER_RETURN_UPDATED'],
    extraPayload: { returnRef: ret.returnRef, totalResalable, totalDamaged },
  });

  await recordRetailerOrderAudit(params.actor, 'B2C_RETURN_INSPECTED', ret.returnRef, {
    totalResalable,
    totalDamaged,
    refundId: refund ? String(refund._id) : undefined,
  });

  return { orderReturn: ret, refund };
}

export async function listRetailerB2cRefunds(shopId: Types.ObjectId, status?: string) {
  const shopOrders = await Order.find({ sellerType: 'shop', sellerId: shopId, orderType: 'b2c' })
    .select('_id orderNumber')
    .lean();
  const orderIds = shopOrders.map((o) => o._id);
  const filter: Record<string, unknown> = { orderId: { $in: orderIds } };
  if (status && status !== 'all') filter.status = status;

  return Refund.find(filter)
    .populate('orderId', 'orderNumber totalPaise paymentMode paymentStatus status')
    .populate('requesterId', 'fullName mobile email')
    .sort({ createdAt: -1 })
    .limit(120)
    .lean();
}

export async function initiateB2cRefund(params: {
  actor: OrderActorContext;
  orderId: string;
  amountPaise: number;
  reason: string;
  idempotencyKey: string;
  returnId?: string;
  category?:
    | 'full_refund'
    | 'partial_refund'
    | 'approved_return_refund'
    | 'cancelled_order_refund'
    | 'duplicate_payment_refund'
    | 'manual_adjustment';
}) {
  const order = await resolveShopOrder(params.actor.shopId, params.orderId);
  const existing = await Refund.findOne({ idempotencyKey: params.idempotencyKey });
  if (existing) return existing;

  const activeRefunds = await Refund.find({
    orderId: order._id,
    status: { $nin: ['rejected', 'failed'] },
  }).lean();
  const alreadyReserved = activeRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
  const maxEligible = Math.max(0, order.totalPaise - alreadyReserved);
  if (params.amountPaise > maxEligible) {
    throw new AppError(
      400,
      `Refund exceeds remaining eligible order amount (remaining: ₹${(maxEligible / 100).toFixed(2)})`,
      'REFUND_LIMIT_EXCEEDED'
    );
  }

  const payment = await Payment.findOne({ orderId: order._id }).lean();
  const isOnline = ['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode);
  if (isOnline && payment && !['verified', 'refunded'].includes(payment.status) && order.paymentStatus !== 'paid') {
    throw new AppError(400, 'Online payment is not yet verified for refund', 'PAYMENT_NOT_VERIFIED');
  }

  const refund = await Refund.create({
    refundRef: generateRef('RFD'),
    paymentId: payment?._id || order._id,
    orderId: order._id,
    requesterId: order.buyerId,
    returnId: params.returnId ? new Types.ObjectId(params.returnId) : undefined,
    refundCategory: params.category || (params.amountPaise < order.totalPaise ? 'partial_refund' : 'full_refund'),
    idempotencyKey: params.idempotencyKey,
    paymentMethod: order.paymentMode,
    originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
    amountPaise: params.amountPaise,
    reason: params.reason,
    status: 'requested',
    isManualMode: !isOnline || !payment?.gatewayPaymentId,
    history: [
      {
        status: 'requested',
        actorId: params.actor.actorId,
        actorName: params.actor.actorName,
        notes: params.reason,
        timestamp: new Date(),
      },
    ],
  });

  await Order.updateOne({ _id: order._id }, { paymentStatus: 'refund_pending' });

  await emitB2cOrderLifecycleEvents({
    order,
    events: ['b2c-order:refund-initiated', 'b2c-order:updated'],
    extraPayload: { refundRef: refund.refundRef, amountPaise: refund.amountPaise, refundStatus: refund.status },
  });
  await recordRetailerOrderAudit(params.actor, 'B2C_REFUND_INITIATED', refund.refundRef, {
    orderNumber: order.orderNumber,
    amountPaise: refund.amountPaise,
  });

  return refund;
}

export async function processB2cRefundAction(params: {
  actor: OrderActorContext;
  refundId: string;
  action: 'approve' | 'reject' | 'process_gateway' | 'confirm_manual' | 'credit_wallet' | 'mark_failed';
  manualReference?: string;
  reason?: string;
  notes?: string;
  simulateOutcome?: 'successful' | 'failed';
}) {
  const refund = await Refund.findById(params.refundId);
  if (!refund) throw new AppError(404, 'Refund record not found', 'NOT_FOUND');
  const order = await resolveShopOrder(params.actor.shopId, String(refund.orderId));

  if (['successful', 'processed'].includes(refund.status)) {
    throw new AppError(409, 'Refund already completed; duplicate payout prevented', 'REFUND_ALREADY_COMPLETED');
  }

  if (params.action === 'approve') {
    if (!['requested', 'under_review'].includes(refund.status)) {
      throw new AppError(400, `Cannot approve refund in status ${refund.status}`, 'INVALID_STATE');
    }
    refund.status = 'approved';
    refund.processedBy = params.actor.actorId;
  } else if (params.action === 'reject') {
    if (!params.reason?.trim() && !params.notes?.trim()) {
      throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
    }
    refund.status = 'rejected';
    refund.rejectionReason = params.reason || params.notes;
    refund.processedBy = params.actor.actorId;
  } else if (params.action === 'mark_failed') {
    refund.status = 'failed';
    refund.failureReason = params.reason || params.notes || 'Gateway or settlement failed';
  } else if (params.action === 'process_gateway') {
    if (!['approved', 'failed', 'processing'].includes(refund.status)) {
      throw new AppError(400, 'Refund must be approved before submitting to gateway', 'APPROVAL_REQUIRED');
    }
    if (refund.isManualMode) {
      throw new AppError(400, `Payment mode "${order.paymentMode}" requires manual settlement confirmation or wallet credit`, 'MANUAL_REFUND_REQUIRED');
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
      simulateOutcome: params.simulateOutcome,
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
      refund.processedBy = params.actor.actorId;

      await withTransactionOrFallback(async (session) => {
        order.paymentStatus = 'refunded';
        order.status = 'refunded';
        order.statusHistory.push({
          status: 'refunded',
          timestamp: new Date(),
          updatedBy: params.actor.actorId,
          actorName: params.actor.actorName,
          actorRole: params.actor.actorRole,
          note: `Gateway refund ${refund.refundRef} verified (${gwRes.gatewayRefundId})`,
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
              accountId: String(order.sellerId),
              debitPaise: refund.amountPaise,
              creditPaise: 0,
              referenceType: 'Refund',
              referenceId: refund.refundRef,
              description: `Verified gateway refund ${refund.refundRef} (${gwRes.gatewayRefundId})`,
            },
          ],
          { session: session ?? undefined }
        );
      });
    }
  } else if (params.action === 'confirm_manual') {
    if (!['approved', 'failed'].includes(refund.status)) {
      throw new AppError(400, 'Refund must be approved before confirming manual settlement', 'APPROVAL_REQUIRED');
    }
    if (!params.manualReference?.trim()) {
      throw new AppError(400, 'Verified manual payout/UPI/credit-reversal reference is required', 'MANUAL_REFERENCE_REQUIRED');
    }
    await withTransactionOrFallback(async (session) => {
      const refStr = params.manualReference!.trim();
      refund.gatewayRefundId = refStr;
      refund.gatewayStatus = 'manual_verified';
      refund.gatewayConfirmedAt = new Date();
      refund.processedAt = new Date();
      refund.processedBy = params.actor.actorId;
      refund.status = 'successful';

      if (order.paymentMode === 'shopkeeper_credit') {
        const acct = await ShopkeeperCreditAccount.findOne({
          shopId: order.sellerId,
          customerId: order.buyerId,
        }).session(session ?? null);
        if (acct && acct.outstandingPaise > 0) {
          const offset = Math.min(acct.outstandingPaise, refund.amountPaise);
          const before = acct.outstandingPaise;
          acct.outstandingPaise -= offset;
          await acct.save({ session: session ?? undefined });
          await ShopkeeperCreditTransaction.create(
            [
              {
                transactionRef: generateRef('KHT-RFD'),
                accountId: acct._id,
                shopId: order.sellerId,
                customerId: order.buyerId,
                type: 'reversal',
                amountPaise: offset,
                balanceBeforePaise: before,
                balanceAfterPaise: acct.outstandingPaise,
                orderId: order._id,
                notes: `Khata refund adjustment (${refStr})`,
                createdBy: params.actor.actorId,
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
        updatedBy: params.actor.actorId,
        actorName: params.actor.actorName,
        actorRole: params.actor.actorRole,
        note: `Manual refund ${refund.refundRef} verified (${refStr})`,
      });
      await order.save({ session: session ?? undefined });
      await FinancialLedgerEntry.create(
        [
          {
            entryRef: generateRef('LDG-MRFD'),
            domain: 'refund',
            accountId: String(order.sellerId),
            debitPaise: refund.amountPaise,
            creditPaise: 0,
            referenceType: 'Refund',
            referenceId: refund.refundRef,
            description: `Manual refund ${refund.refundRef} (${refStr})`,
          },
        ],
        { session: session ?? undefined }
      );
    });
  } else if (params.action === 'credit_wallet') {
    if (!['approved', 'failed'].includes(refund.status)) {
      throw new AppError(400, 'Refund must be approved before crediting customer wallet', 'APPROVAL_REQUIRED');
    }
    await withTransactionOrFallback(async (session) => {
      const customer = await User.findById(order.buyerId).session(session ?? null);
      if (!customer) throw new AppError(404, 'Customer account not found', 'CUSTOMER_NOT_FOUND');
      const lastW = await WalletTransaction.findOne({ userId: customer._id })
        .sort({ createdAt: -1 })
        .session(session ?? null)
        .lean();
      const currentBal = lastW?.balanceAfterPaise ?? 0;
      const newBal = currentBal + refund.amountPaise;

      const walletTxn = await WalletTransaction.create(
        [
          {
            userId: customer._id,
            type: 'refund',
            amountPaise: refund.amountPaise,
            balanceBeforePaise: currentBal,
            balanceAfterPaise: newBal,
            reference: generateRef('WLT-RFD'),
            description: `Verified return/order refund ${refund.refundRef}`,
            orderId: order._id,
            createdBy: params.actor.actorId,
          },
        ],
        { session: session ?? undefined }
      );

      refund.gatewayRefundId = walletTxn[0].reference;
      refund.gatewayStatus = 'wallet_credited';
      refund.gatewayConfirmedAt = new Date();
      refund.processedAt = new Date();
      refund.processedBy = params.actor.actorId;
      refund.status = 'successful';

      order.paymentStatus = 'refunded';
      order.status = 'refunded';
      order.statusHistory.push({
        status: 'refunded',
        timestamp: new Date(),
        updatedBy: params.actor.actorId,
        actorName: params.actor.actorName,
        actorRole: params.actor.actorRole,
        note: `Credited to customer wallet (${walletTxn[0].reference})`,
      });
      await order.save({ session: session ?? undefined });
    });
  }

  refund.history = refund.history || [];
  refund.history.push({
    status: refund.status,
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
    notes: params.notes || params.reason || params.manualReference || params.action,
    timestamp: new Date(),
  });
  await refund.save();

  if (refund.returnId && refund.status === 'successful') {
    await OrderReturn.updateOne({ _id: refund.returnId }, { status: 'refunded' });
    await Order.updateOne({ _id: order._id }, { returnStatus: 'refunded' });
  }

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'REFUND_UPDATED',
    category: 'payments',
    entityType: 'Refund',
    entityId: String(refund._id),
    actionUrl: `/orders/${order._id}`,
    title: `Refund ${refund.refundRef}: ${refund.status}`,
    message: `Your refund for order ${order.orderNumber} (₹${(refund.amountPaise / 100).toFixed(2)}) is now ${refund.status}.`,
  }).catch(() => undefined);

  await emitB2cOrderLifecycleEvents({
    order,
    events: [
      'b2c-order:refund-updated',
      'b2c-order:updated',
      ...(refund.status === 'successful' ? (['REFUND_COMPLETED'] as DomainEventType[]) : []),
    ],
    extraPayload: { refundRef: refund.refundRef, refundStatus: refund.status, amountPaise: refund.amountPaise },
  });

  await recordRetailerOrderAudit(params.actor, `B2C_REFUND_${params.action.toUpperCase()}`, refund.refundRef, {
    status: refund.status,
    amountPaise: refund.amountPaise,
  });

  return refund;
}

export async function getRetailerB2cOrderDashboard(params: {
  shopId: Types.ObjectId;
  datePreset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { preset, from, to } = resolveDatePresetWindow({
    preset: params.datePreset,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m } = istDayBounds(now);
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  const baseMatch = { sellerType: 'shop' as const, sellerId: params.shopId, orderType: 'b2c' as const };

  const [windowOrders, todayOrders, monthOrders, windowReturns, windowRefunds] = await Promise.all([
    Order.find({ ...baseMatch, createdAt: { $gte: from, $lte: to } })
      .select('orderNumber status paymentMode paymentStatus fulfillmentType totalPaise items createdAt')
      .lean(),
    Order.find({ ...baseMatch, createdAt: { $gte: todayStart, $lte: todayEnd }, status: { $nin: ['cancelled', 'rejected'] } })
      .select('totalPaise')
      .lean(),
    Order.find({ ...baseMatch, createdAt: { $gte: monthStart, $lte: todayEnd }, status: { $nin: ['cancelled', 'rejected'] } })
      .select('totalPaise')
      .lean(),
    OrderReturn.find({ shopId: params.shopId, createdAt: { $gte: from, $lte: to } })
      .select('status requestedAmountPaise createdAt')
      .lean(),
    Order.find({ ...baseMatch, status: 'refunded', updatedAt: { $gte: from, $lte: to } })
      .select('totalPaise updatedAt')
      .lean(),
  ]);

  const countStatuses = (statuses: string[]) =>
    windowOrders.filter((o) => statuses.includes(o.status)).length;

  const kpis = {
    totalOrders: windowOrders.length,
    newOrders: countStatuses(['pending', 'pending_acceptance', 'awaiting_retailer_confirmation', 'confirmed']),
    pendingAcceptanceOrders: countStatuses(['pending', 'pending_acceptance', 'awaiting_retailer_confirmation']),
    acceptedOrders: countStatuses(['accepted']),
    processingOrders: countStatuses(['processing']),
    packedOrders: countStatuses(['packed']),
    readyForPickupOrders: countStatuses(['ready_for_pickup']),
    outForDeliveryOrders: countStatuses(['out_for_delivery', 'dispatched', 'ready_for_dispatch']),
    deliveredOrders: countStatuses(['delivered', 'partially_delivered']),
    cancelledOrders: countStatuses(['cancelled']),
    rejectedOrders: countStatuses(['rejected']),
    returnRequests: windowReturns.length,
    refundedOrders: countStatuses(['refunded']) || windowRefunds.length,
    todaySalesPaise: todayOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0),
    monthlySalesPaise: monthOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0),
    codOrders: windowOrders.filter((o) => o.paymentMode === 'cash').length,
    onlinePaidOrders: windowOrders.filter(
      (o) => ['upi', 'card', 'netbanking', 'gateway'].includes(o.paymentMode) && ['paid', 'authorized'].includes(o.paymentStatus)
    ).length,
  };

  // Daily Order & Sales Trends
  const dailyMap = new Map<
    string,
    { date: string; total: number; delivered: number; cancelled: number; salesPaise: number }
  >();
  for (const o of windowOrders) {
    const dt = new Date(new Date(o.createdAt || now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = dailyMap.get(dt) || { date: dt, total: 0, delivered: 0, cancelled: 0, salesPaise: 0 };
    cur.total += 1;
    if (o.status === 'delivered') cur.delivered += 1;
    if (o.status === 'cancelled' || o.status === 'rejected') cur.cancelled += 1;
    if (!['cancelled', 'rejected'].includes(o.status)) cur.salesPaise += Number(o.totalPaise || 0);
    dailyMap.set(dt, cur);
  }
  const dailyTrend = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, revenueRupees: Number((d.salesPaise / 100).toFixed(2)) }));

  // Monthly Order & Revenue Trends (last 6 months across shop orders)
  const sixMonthsAgo = new Date(Date.UTC(y, m - 5, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const halfYearOrders = await Order.find({
    ...baseMatch,
    createdAt: { $gte: sixMonthsAgo, $lte: todayEnd },
  })
    .select('status totalPaise createdAt')
    .lean();
  const monthlyMap = new Map<string, { month: string; orders: number; delivered: number; revenuePaise: number }>();
  for (const o of halfYearOrders) {
    const mo = new Date(new Date(o.createdAt || now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const cur = monthlyMap.get(mo) || { month: mo, orders: 0, delivered: 0, revenuePaise: 0 };
    cur.orders += 1;
    if (o.status === 'delivered') cur.delivered += 1;
    if (!['cancelled', 'rejected'].includes(o.status)) cur.revenuePaise += Number(o.totalPaise || 0);
    monthlyMap.set(mo, cur);
  }
  const monthlyTrend = Array.from(monthlyMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((row) => ({ ...row, revenueRupees: Number((row.revenuePaise / 100).toFixed(2)) }));

  // Order Status Distribution
  const statusCounts = new Map<string, number>();
  for (const o of windowOrders) {
    statusCounts.set(o.status, (statusCounts.get(o.status) || 0) + 1);
  }
  const statusDistribution = Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count }));

  // Delivered vs Cancelled comparison
  const deliveredVsCancelled = [
    { label: 'Delivered', count: kpis.deliveredOrders },
    { label: 'Cancelled', count: kpis.cancelledOrders },
    { label: 'Rejected', count: kpis.rejectedOrders },
    { label: 'Active Pipeline', count: Math.max(0, kpis.totalOrders - kpis.deliveredOrders - kpis.cancelledOrders - kpis.rejectedOrders) },
  ];

  // Payment Method Distribution
  const payMap = new Map<string, { method: string; count: number; amountPaise: number }>();
  for (const o of windowOrders) {
    const cur = payMap.get(o.paymentMode) || { method: o.paymentMode, count: 0, amountPaise: 0 };
    cur.count += 1;
    cur.amountPaise += Number(o.totalPaise || 0);
    payMap.set(o.paymentMode, cur);
  }
  const paymentDistribution = Array.from(payMap.values()).map((p) => ({
    ...p,
    amountRupees: Number((p.amountPaise / 100).toFixed(2)),
  }));

  // Product aggregates (Top Selling & Most Frequently Ordered)
  const prodMap = new Map<
    string,
    { productId: string; name: string; sku: string; totalQty: number; revenuePaise: number; orderFrequency: number }
  >();
  for (const o of windowOrders) {
    if (['cancelled', 'rejected'].includes(o.status)) continue;
    const seenInOrder = new Set<string>();
    for (const item of o.items) {
      const pid = String(item.productId);
      const cur = prodMap.get(pid) || {
        productId: pid,
        name: item.name,
        sku: item.sku,
        totalQty: 0,
        revenuePaise: 0,
        orderFrequency: 0,
      };
      cur.totalQty += Number(item.quantity || 0);
      cur.revenuePaise += Number(item.lineTotalPaise || 0);
      if (!seenInOrder.has(pid)) {
        cur.orderFrequency += 1;
        seenInOrder.add(pid);
      }
      prodMap.set(pid, cur);
    }
  }
  const productRows = Array.from(prodMap.values()).map((p) => ({
    ...p,
    revenueRupees: Number((p.revenuePaise / 100).toFixed(2)),
  }));
  const topSellingProducts = [...productRows].sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 8);
  const mostFrequentProducts = [...productRows].sort((a, b) => b.orderFrequency - a.orderFrequency).slice(0, 8);

  // Return & Refund Trends
  const retRefundMap = new Map<string, { date: string; returns: number; refunds: number; refundAmountPaise: number }>();
  for (const r of windowReturns) {
    const dt = new Date(new Date(r.createdAt || now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = retRefundMap.get(dt) || { date: dt, returns: 0, refunds: 0, refundAmountPaise: 0 };
    cur.returns += 1;
    retRefundMap.set(dt, cur);
  }
  for (const rf of windowRefunds) {
    const dt = new Date(new Date(rf.updatedAt || now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = retRefundMap.get(dt) || { date: dt, returns: 0, refunds: 0, refundAmountPaise: 0 };
    cur.refunds += 1;
    cur.refundAmountPaise += Number(rf.totalPaise || 0);
    retRefundMap.set(dt, cur);
  }
  const returnRefundTrends = Array.from(retRefundMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => ({ ...x, refundAmountRupees: Number((x.refundAmountPaise / 100).toFixed(2)) }));

  return {
    window: { preset, from, to },
    kpis,
    charts: {
      dailyOrderTrends: dailyTrend,
      monthlyOrderTrends: monthlyTrend,
      statusDistribution,
      dailySales: dailyTrend.map((d) => ({ date: d.date, revenueRupees: d.revenueRupees, orders: d.total })),
      monthlyRevenue: monthlyTrend.map((mRow) => ({ month: mRow.month, revenueRupees: mRow.revenueRupees })),
      deliveredVsCancelled,
      paymentMethodDistribution: paymentDistribution,
      topSellingProducts,
      mostFrequentProducts,
      returnRefundTrends,
    },
  };
}

export async function getRetailerB2cOrderReports(params: {
  shopId: Types.ObjectId;
  datePreset?: string;
  startDate?: string;
  endDate?: string;
  reportType?: string;
}) {
  const { preset, from, to } = resolveDatePresetWindow({
    preset: params.datePreset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const orders = await Order.find({
    sellerType: 'shop',
    sellerId: params.shopId,
    orderType: 'b2c',
    createdAt: { $gte: from, $lte: to },
  })
    .populate('buyerId', 'fullName mobile')
    .sort({ createdAt: -1 })
    .lean();

  const [returns, deliveries] = await Promise.all([
    OrderReturn.find({ shopId: params.shopId, createdAt: { $gte: from, $lte: to } }).lean(),
    Delivery.find({ sellerId: params.shopId, orderType: 'b2c', createdAt: { $gte: from, $lte: to } })
      .populate({ path: 'deliveryPartnerId', populate: { path: 'userId', select: 'fullName mobile' } })
      .lean(),
  ]);

  const grossSalesPaise = orders
    .filter((o) => !['cancelled', 'rejected'].includes(o.status))
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const deliveredOrders = orders.filter((o) => o.status === 'delivered');
  const rejectedOrCancelled = orders.filter((o) => ['cancelled', 'rejected'].includes(o.status));
  const avgFulfillmentMins = (() => {
    const diffs = deliveredOrders
      .filter((o) => o.deliveredAt && o.createdAt)
      .map((o) => (new Date(o.deliveredAt!).getTime() - new Date(o.createdAt!).getTime()) / 60000)
      .filter((m) => m >= 0);
    if (diffs.length === 0) return 0;
    return Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length);
  })();

  // Payment breakdown
  const paymentSummary: Record<string, { orders: number; amountPaise: number }> = {};
  for (const o of orders) {
    if (!paymentSummary[o.paymentMode]) paymentSummary[o.paymentMode] = { orders: 0, amountPaise: 0 };
    paymentSummary[o.paymentMode].orders += 1;
    paymentSummary[o.paymentMode].amountPaise += Number(o.totalPaise || 0);
  }

  // Delivery partner performance
  const partnerPerf = new Map<string, { partnerName: string; assigned: number; delivered: number; failed: number }>();
  for (const d of deliveries) {
    const pUser = (d.deliveryPartnerId as unknown as { userId?: { fullName?: string } } | undefined)?.userId;
    const key = d.deliveryPartnerId ? String(d.deliveryPartnerId) : 'unassigned';
    const cur = partnerPerf.get(key) || {
      partnerName: pUser?.fullName || (key === 'unassigned' ? 'Store / Unassigned' : 'Rider'),
      assigned: 0,
      delivered: 0,
      failed: 0,
    };
    cur.assigned += 1;
    if (d.status === 'delivered') cur.delivered += 1;
    if (d.status === 'failed') cur.failed += 1;
    partnerPerf.set(key, cur);
  }

  return {
    window: { preset, from, to },
    summary: {
      totalOrders: orders.length,
      deliveredCount: deliveredOrders.length,
      cancelledOrRejectedCount: rejectedOrCancelled.length,
      grossSalesPaise,
      avgOrderValuePaise: orders.length > 0 ? Math.round(grossSalesPaise / Math.max(1, orders.length - rejectedOrCancelled.length)) : 0,
      avgFulfillmentMins,
      returnRatePct: orders.length > 0 ? Number(((returns.length / orders.length) * 100).toFixed(2)) : 0,
      cancellationRatePct: orders.length > 0 ? Number(((rejectedOrCancelled.length / orders.length) * 100).toFixed(2)) : 0,
      totalReturns: returns.length,
    },
    paymentSummary,
    deliveryPerformance: Array.from(partnerPerf.values()),
    orders: orders.slice(0, 200),
  };
}
