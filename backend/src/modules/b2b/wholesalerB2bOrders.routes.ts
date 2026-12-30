import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BusinessProfile, DeliveryPartner, Wholesaler, WholesalerWarehouse } from '../../models/Business.js';
import { Inventory, Product } from '../../models/Catalog.js';
import { Payment, SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { B2BReturn, Delivery, IOrder, Order } from '../../models/Orders.js';
import { InventoryBatch } from '../../models/WholesaleInventory.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { recordRetailerActivity } from '../../services/retailerCrmService.js';
import { executeStockInWorkflow } from '../../services/wholesaleInventoryEngine.js';
import { reverseB2BOrderPromotions } from '../../services/b2bPromotionEngine.js';
import {
  creditSupplierCreditAtomic,
  postCreditFromReservationOnDispatchAtomic,
  releaseSupplierCreditReservationAtomic,
} from '../../services/supplierCreditService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { calculateGstPaise } from '../../utils/money.js';
import { buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { commitReservedStockAtomic, releaseInventoryAtomic, reserveInventoryAtomic } from '../orders/b2c.routes.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function istDayStart(): Date {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600000);
}

async function emitOrderLifecycleEvent(params: {
  eventType:
    | 'b2b_order.created'
    | 'b2b_order.accepted'
    | 'b2b_order.rejected'
    | 'b2b_order.change_proposed'
    | 'b2b_order.change_confirmed'
    | 'b2b_order.processing_started'
    | 'b2b_order.packed'
    | 'b2b_order.ready_for_dispatch'
    | 'b2b_order.dispatched'
    | 'b2b_order.tracking_updated'
    | 'b2b_order.delivered'
    | 'b2b_order.partially_delivered'
    | 'b2b_order.discrepancy_reported'
    | 'b2b_order.return_requested'
    | 'b2b_order.return_updated'
    | 'b2b_order.payment_updated'
    | 'b2b_order.closed';
  order: Pick<IOrder, '_id' | 'orderNumber' | 'buyerId' | 'sellerId' | 'status'>;
  wholesalerOwnerId?: Types.ObjectId | string;
  extra?: Record<string, unknown>;
}) {
  const targets = [String(params.order.buyerId)];
  if (params.wholesalerOwnerId) targets.push(String(params.wholesalerOwnerId));
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: 'Order',
    aggregateId: String(params.order._id),
    targetUserIds: targets,
    targetRoles: ['super_admin', 'operations_manager'],
    payload: {
      orderId: String(params.order._id),
      orderNumber: params.order.orderNumber,
      wholesalerId: String(params.order.sellerId),
      status: params.order.status,
      ...(params.extra || {}),
    },
  }).catch(() => {});

  const mappedEvt =
    params.eventType === 'b2b_order.accepted'
      ? 'b2b:order_accepted'
      : params.eventType === 'b2b_order.rejected'
      ? 'b2b:order_rejected'
      : params.eventType === 'b2b_order.packed'
      ? 'b2b:order_packed'
      : params.eventType === 'b2b_order.dispatched'
      ? 'b2b:order_dispatched'
      : params.eventType === 'b2b_order.partially_delivered'
      ? 'b2b:order_partially_received'
      : params.eventType === 'b2b_order.delivered'
      ? 'b2b:order_status_updated'
      : params.eventType === 'b2b_order.return_requested'
      ? 'b2b:return_requested'
      : params.eventType === 'b2b_order.return_updated'
      ? 'b2b:return_updated'
      : params.eventType === 'b2b_order.payment_updated'
      ? 'b2b:payment_updated'
      : 'b2b:order_status_updated';

  await publishDomainEvent({
    eventType: mappedEvt,
    aggregateType: 'Order',
    aggregateId: String(params.order._id),
    targetUserIds: targets,
    targetRoles: ['super_admin', 'operations_manager'],
    payload: {
      orderId: String(params.order._id),
      orderNumber: params.order.orderNumber,
      wholesalerId: String(params.order.sellerId),
      status: params.order.status,
      ...(params.extra || {}),
    },
  }).catch(() => {});
}

// Helper to resolve authorized order party (wholesaler owner/staff OR order's buyer OR assigned delivery partner)
async function resolveOrderAndParty(
  req: AuthenticatedRequest,
  orderId: string,
  allowedParties: Array<'wholesaler' | 'buyer' | 'delivery'>,
  wholesalerPerm: 'view' | 'manage_orders' | 'manage_finance' = 'manage_orders'
) {
  if (!Types.ObjectId.isValid(orderId)) throw new AppError(400, 'Invalid B2B order ID', 'INVALID_ID');
  const order = await Order.findOne({ _id: orderId, orderType: 'b2b', sellerType: 'wholesaler' });
  if (!order) throw new AppError(404, 'B2B order not found', 'ORDER_NOT_FOUND');

  if (allowedParties.includes('wholesaler') && req.user?.roles.includes('wholesaler')) {
    const actor = await resolveApprovedWholesalerActor(req, wholesalerPerm);
    if (String(actor.wholesaler._id) === String(order.sellerId)) {
      return { order, party: 'wholesaler' as const, actorName: actor.actorName, actorId: actor.actorId, wholesaler: actor.wholesaler };
    }
  }
  if (allowedParties.includes('buyer') && String(order.buyerId) === String(req.user?._id)) {
    const ws = await Wholesaler.findById(order.sellerId).lean();
    return { order, party: 'buyer' as const, actorName: req.user!.fullName, actorId: req.user!._id, wholesaler: ws };
  }
  if (allowedParties.includes('delivery') && req.user?.roles.includes('delivery_partner')) {
    const dp = await DeliveryPartner.findOne({ userId: req.user._id }).lean();
    if (dp) {
      const del = await Delivery.findOne({ orderId: order._id, deliveryPartnerId: dp._id }).lean();
      if (del) {
        const ws = await Wholesaler.findById(order.sellerId).lean();
        return { order, party: 'delivery' as const, actorName: req.user!.fullName, actorId: req.user!._id, wholesaler: ws };
      }
    }
  }
  throw new AppError(403, 'Unauthorized access to this B2B order', 'FORBIDDEN_ORDER_ACCESS');
}

// 1. Live B2B Order Management Dashboard (18 KPIs) + Paginated Filterable All Orders Table
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;

    const statusView = req.query.status ? String(req.query.status).trim() : 'all';
    const paymentStatusFilter = req.query.paymentStatus ? String(req.query.paymentStatus).trim() : '';
    const buyerFilter = req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId)) ? String(req.query.buyerId) : '';
    const warehouseFilter = req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId)) ? String(req.query.warehouseId) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;
    const sortBy = req.query.sortBy ? String(req.query.sortBy) : 'date_desc';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const baseFilter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: wId, orderType: 'b2b' };
    if (buyerFilter) baseFilter.buyerId = new Types.ObjectId(buyerFilter);
    if (paymentStatusFilter && paymentStatusFilter !== 'all') baseFilter.paymentStatus = paymentStatusFilter;
    if (warehouseFilter) baseFilter['b2bFulfillment.picking.warehouseId'] = new Types.ObjectId(warehouseFilter);
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      baseFilter.createdAt = { $gte: fromDate, ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}) };
    } else if (toDate && !Number.isNaN(toDate.getTime())) {
      baseFilter.createdAt = { $lte: toDate };
    }

    const todayCutoff = istDayStart();
    const [allScopedOrders, returnsCount, invoicesAll, deliveriesAll, relsAll, warehousesAll, outstandingCredit] = await Promise.all([
      Order.find(baseFilter).populate('buyerId', 'fullName mobile email').sort({ createdAt: -1 }).lean(),
      B2BReturn.countDocuments({ wholesalerId: wId }),
      WholesaleInvoice.find({ wholesalerId: wId }).select('orderId invoiceNumber documentType status totalPaise').lean(),
      Delivery.find({ sellerId: wId, orderType: 'b2b' }).populate('deliveryPartnerId', 'vehicleType vehicleNumber').lean(),
      RetailerRelationship.find({ wholesalerId: wId }).select('buyerId businessName mobile retailerCode').lean(),
      WholesalerWarehouse.find({ wholesalerId: wId }).select('name code').lean(),
      SupplierCreditAccount.find({ wholesalerId: wId }).select('outstandingPaise').lean(),
    ]);

    const invByOrder = new Map<string, typeof invoicesAll>();
    for (const inv of invoicesAll) {
      const oid = String(inv.orderId);
      const list = invByOrder.get(oid) || [];
      list.push(inv);
      invByOrder.set(oid, list);
    }
    const delByOrder = new Map(deliveriesAll.map((d) => [String(d.orderId), d]));
    const relByBuyer = new Map(relsAll.map((r) => [String(r.buyerId), r]));

    // 18 Live Dashboard KPIs without double-counting cancelled/rejected orders
    const validForRevenue = allScopedOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const todaysOrders = allScopedOrders.filter((o) => new Date((o as { createdAt?: Date }).createdAt || 0) >= todayCutoff);
    const todaysValidOrders = todaysOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const unInvoicedOrders = validForRevenue.filter((o) => {
      const list = invByOrder.get(String(o._id)) || [];
      return !list.some((i) => i.documentType === 'tax_invoice') && !o.invoiceNumber;
    });

    const kpis = {
      totalOrders: allScopedOrders.length,
      todaysOrders: todaysOrders.length,
      newOrders: allScopedOrders.filter((o) => o.status === 'pending').length,
      pendingAcceptance: allScopedOrders.filter((o) => ['pending', 'pending_acceptance'].includes(o.status)).length,
      acceptedOrders: allScopedOrders.filter((o) => ['accepted', 'confirmed'].includes(o.status)).length,
      processingOrders: allScopedOrders.filter((o) => o.status === 'processing').length,
      packedOrders: allScopedOrders.filter((o) => o.status === 'packed').length,
      readyForDispatch: allScopedOrders.filter((o) => ['ready_for_dispatch', 'ready_for_pickup'].includes(o.status)).length,
      dispatchedOrders: allScopedOrders.filter((o) => ['dispatched', 'out_for_delivery'].includes(o.status)).length,
      deliveredOrders: allScopedOrders.filter((o) => o.status === 'delivered').length,
      partiallyDeliveredOrders: allScopedOrders.filter((o) => o.status === 'partially_delivered').length,
      cancelledOrders: allScopedOrders.filter((o) => ['cancelled', 'rejected'].includes(o.status)).length,
      returnRequests: returnsCount,
      totalOrderValuePaise: validForRevenue.reduce((s, o) => s + (o.totalPaise || 0), 0),
      todaysOrderValuePaise: todaysValidOrders.reduce((s, o) => s + (o.totalPaise || 0), 0),
      pendingInvoiceAmountPaise: unInvoicedOrders.reduce((s, o) => s + (o.totalPaise || 0), 0),
      outstandingPaymentAmountPaise:
        validForRevenue.filter((o) => o.paymentStatus !== 'paid' && o.paymentMode !== 'supplier_credit').reduce((s, o) => s + (o.totalPaise || 0), 0) +
        outstandingCredit.reduce((s, c) => s + (c.outstandingPaise || 0), 0),
      awaitingRetailerConfirmation: allScopedOrders.filter((o) => o.status === 'awaiting_retailer_confirmation').length,
    };

    // Enrich rows + Filter per submenu status
    let enriched = allScopedOrders.map((o) => {
      const buyer = o.buyerId as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = buyer?._id ? String(buyer._id) : String(o.buyerId);
      const rel = relByBuyer.get(bId);
      const invs = invByOrder.get(String(o._id)) || [];
      const taxInv = invs.find((i) => i.documentType === 'tax_invoice');
      const challan = invs.find((i) => i.documentType === 'delivery_challan');
      const del = delByOrder.get(String(o._id)) || null;

      const totalOrderedQty = (o.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
      const totalAcceptedQty = (o.items || []).reduce((s, it) => s + (it.acceptedQty ?? (['accepted', 'confirmed', 'processing', 'packed', 'ready_for_pickup', 'ready_for_dispatch', 'dispatched', 'out_for_delivery', 'partially_delivered', 'delivered'].includes(o.status) ? it.quantity : 0)), 0);
      const totalDispatchedQty = (o.items || []).reduce((s, it) => s + (it.dispatchedQty ?? (['dispatched', 'out_for_delivery', 'delivered'].includes(o.status) ? it.quantity : 0)), 0);
      const totalDeliveredQty = (o.items || []).reduce((s, it) => s + (it.deliveredQty ?? (o.status === 'delivered' ? it.quantity : 0)), 0);

      return {
        ...o,
        retailerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Retailer',
        retailerBusinessName: rel?.businessName || buyer?.fullName || 'Retailer Business',
        retailerContact: buyer?.mobile || o.deliveryAddress?.mobile || '',
        retailerRelId: rel?._id ? String(rel._id) : null,
        totalProducts: (o.items || []).length,
        totalOrderedQty,
        totalAcceptedQty,
        totalDispatchedQty,
        totalDeliveredQty,
        invoiceNumberDisplay: taxInv?.invoiceNumber || o.invoiceNumber || '—',
        challanNumberDisplay: challan?.invoiceNumber || '—',
        delivery: del,
        invoices: invs,
      };
    });

    if (statusView && statusView !== 'all') {
      if (statusView === 'new') enriched = enriched.filter((o) => o.status === 'pending');
      else if (statusView === 'pending_acceptance') enriched = enriched.filter((o) => ['pending', 'pending_acceptance'].includes(o.status));
      else if (statusView === 'accepted') enriched = enriched.filter((o) => ['accepted', 'confirmed'].includes(o.status));
      else if (statusView === 'ready_for_dispatch') enriched = enriched.filter((o) => ['ready_for_dispatch', 'ready_for_pickup'].includes(o.status));
      else if (statusView === 'dispatched') enriched = enriched.filter((o) => ['dispatched', 'out_for_delivery'].includes(o.status));
      else if (statusView === 'cancelled') enriched = enriched.filter((o) => ['cancelled', 'rejected'].includes(o.status));
      else enriched = enriched.filter((o) => o.status === statusView);
    }

    if (search) {
      enriched = enriched.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(search) ||
          o.retailerName.toLowerCase().includes(search) ||
          o.retailerBusinessName.toLowerCase().includes(search) ||
          o.retailerContact.includes(search) ||
          o.invoiceNumberDisplay.toLowerCase().includes(search)
      );
    }

    if (sortBy === 'amount_desc') enriched.sort((a, b) => (b.totalPaise || 0) - (a.totalPaise || 0));
    else if (sortBy === 'amount_asc') enriched.sort((a, b) => (a.totalPaise || 0) - (b.totalPaise || 0));
    else if (sortBy === 'status') enriched.sort((a, b) => a.status.localeCompare(b.status));
    else {
      enriched.sort(
        (a, b) =>
          new Date((b as { createdAt?: Date }).createdAt || 0).getTime() -
          new Date((a as { createdAt?: Date }).createdAt || 0).getTime()
      );
    }

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = ['Order ID', 'Date', 'Retailer Business', 'Contact', 'Items', 'Ordered Qty', 'Delivered Qty', 'Total (INR)', 'GST (INR)', 'Invoice No', 'Payment Status', 'Order Status'];
      const rows = enriched.map((o) => [
        o.orderNumber,
        new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
        o.retailerBusinessName,
        o.retailerContact,
        String(o.totalProducts),
        String(o.totalOrderedQty),
        String(o.totalDeliveredQty),
        ((o.totalPaise || 0) / 100).toFixed(2),
        ((o.taxPaise || 0) / 100).toFixed(2),
        o.invoiceNumberDisplay,
        o.paymentStatus,
        o.status,
      ]);
      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Wholesaler B2B Orders', summaryRows: [['Total Orders', rows.length]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-b2b-orders.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-b2b-orders.csv"');
      return res.status(200).send(csv);
    }

    const total = enriched.length;
    const items = enriched.slice((page - 1) * limit, page * limit);

    return ok(res, {
      kpis,
      items,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      filtersMeta: {
        retailers: relsAll,
        warehouses: warehousesAll,
      },
    });
  })
);

// 2. Returns Management (Module 8 Returns Submenu)
router.get(
  '/returns',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await B2BReturn.find({ wholesalerId: actor.wholesaler._id })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/returns/:returnId/action',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['under_review', 'approved', 'rejected', 'pickup_arranged', 'received', 'quality_inspected', 'resolved', 'closed']),
      notes: z.string().trim().max(400).optional(),
      restockApproved: z.boolean().default(false),
      creditAdjustmentPaise: z.number().int().min(0).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const ret = await B2BReturn.findOne({ _id: req.params.returnId, wholesalerId: actor.wholesaler._id });
    if (!ret) throw new AppError(404, 'Return request not found', 'NOT_FOUND');

    const mapToSchemaStatus: Record<string, string> = {
      under_review: 'under_review',
      approved: 'approved',
      rejected: 'rejected',
      pickup_arranged: 'approved',
      received: 'received',
      quality_inspected: 'received',
      resolved: 'resolved',
      closed: 'resolved',
    };
    ret.status = (mapToSchemaStatus[req.body.status] || req.body.status) as typeof ret.status;
    if (req.body.status === 'pickup_arranged') ret.pickupStatus = 'scheduled';
    if (req.body.status === 'received') ret.pickupStatus = 'received_by_wholesaler';
    if (req.body.notes) ret.resolutionNotes = req.body.notes;
    ret.reviewedBy = actor.actorId;
    ret.reviewedAt = new Date();

    // Only restore returned goods to sellable inventory after inspection approval & idempotently
    if (!ret.stockRestored && req.body.restockApproved && ['received', 'quality_inspected', 'resolved', 'closed'].includes(req.body.status)) {
      let restored = false;
      for (const item of ret.items || []) {
        if ((item.returnQty || 0) <= 0) continue;
        if (item.conditionVerified === 'damaged' || item.conditionVerified === 'expired') continue;
        item.conditionVerified = 'sealed_good';
        item.restockable = true;
        await executeStockInWorkflow({
          wholesalerId: actor.wholesaler._id,
          productId: String(item.productId),
          quantity: item.returnQty,
          sourceType: 'return_receipt',
          sourceRef: ret.returnNumber,
          remarks: `Quality-inspected return receipt for ${ret.orderNumber}`,
          requireVerification: false,
          idempotencyKey: `RET_QC_${ret._id}_${item.productId}`,
          actorId: actor.actorId,
          actorName: actor.actorName,
        });
        restored = true;
      }
      if (restored) {
        ret.stockRestored = true;
        ret.restockReferenceId = ret.returnNumber;
        await Order.updateOne(
          { _id: ret.orderId },
          {
            $set: { returnStatus: 'completed' },
            $push: {
              statusHistory: {
                status: 'delivered',
                timestamp: new Date(),
                updatedBy: actor.actorId,
                actorRole: 'wholesaler',
                note: `Return ${ret.returnNumber} inspected & restocked`,
              },
            },
          }
        );
      }
    }

    if (req.body.creditAdjustmentPaise && req.body.creditAdjustmentPaise > 0 && !ret.creditReversedPaise) {
      const acct = await SupplierCreditAccount.findOne({ wholesalerId: actor.wholesaler._id, buyerId: ret.buyerId });
      if (acct && acct.outstandingPaise > 0) {
        const deduct = Math.min(acct.outstandingPaise, req.body.creditAdjustmentPaise);
        const before = acct.outstandingPaise;
        acct.outstandingPaise -= deduct;
        await acct.save();
        await SupplierCreditTransaction.create({
          transactionRef: generateRef('RET-CR'),
          accountId: acct._id,
          wholesalerId: actor.wholesaler._id,
          buyerId: ret.buyerId,
          type: 'reversal',
          amountPaise: deduct,
          balanceBeforePaise: before,
          balanceAfterPaise: acct.outstandingPaise,
          orderId: ret.orderId,
          notes: `Return credit adjustment for ${ret.returnNumber}`,
          createdBy: actor.actorId,
        });
        ret.creditReversedPaise = deduct;
      }
    }

    await ret.save();

    const ordDoc = await Order.findById(ret.orderId).select('_id orderNumber buyerId sellerId status').lean();
    if (ordDoc) {
      await emitOrderLifecycleEvent({
        eventType: 'b2b_order.return_updated',
        order: ordDoc,
        wholesalerOwnerId: actor.wholesaler.ownerId,
        extra: { returnNumber: ret.returnNumber, returnStatus: req.body.status, stockRestored: ret.stockRestored },
      });
    }

    return ok(res, ret, `Return ${ret.returnNumber} updated to ${req.body.status}`);
  })
);

// 3. Complete 20-Section B2B Order Detail Page
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler', 'buyer'], 'view');
    const prodIds = order.items.map((i) => i.productId);

    const [
      retailerRel,
      buyerUser,
      inventories,
      batches,
      warehouses,
      invoices,
      delivery,
      payments,
      creditAccount,
      creditTxns,
      returns,
      partners,
    ] = await Promise.all([
      RetailerRelationship.findOne({ wholesalerId: order.sellerId, buyerId: order.buyerId }).lean(),
      Order.findById(order._id).populate('buyerId', 'fullName mobile email').select('buyerId').lean(),
      Inventory.find({ sellerId: order.sellerId, productId: { $in: prodIds } }).lean(),
      InventoryBatch.find({ wholesalerId: order.sellerId, productId: { $in: prodIds }, availableQty: { $gt: 0 } }).sort({ expiryDate: 1 }).lean(),
      WholesalerWarehouse.find({ wholesalerId: order.sellerId, isActive: true }).lean(),
      WholesaleInvoice.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
      Delivery.findOne({ orderId: order._id }).populate('deliveryPartnerId', 'vehicleType vehicleNumber').lean(),
      Payment.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditAccount.findOne({ wholesalerId: order.sellerId, buyerId: order.buyerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId: order.sellerId, buyerId: order.buyerId, orderId: order._id }).sort({ createdAt: -1 }).lean(),
      B2BReturn.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
      DeliveryPartner.find({ verificationStatus: 'approved' }).populate('userId', 'fullName mobile').limit(20).lean(),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const itemsDetailed = order.items.map((it) => {
      const inv = invMap.get(String(it.productId));
      const pBatches = batches.filter((b) => String(b.productId) === String(it.productId));
      const confirmedQty = it.quantity;
      const acceptedQty = it.acceptedQty ?? (order.status === 'pending' ? 0 : it.quantity);
      const pickedQty = it.pickedQty ?? 0;
      const packedQty = it.packedQty ?? 0;
      const dispatchedQty = it.dispatchedQty ?? 0;
      const deliveredQty = it.deliveredQty ?? 0;
      const returnedQty = it.returnedQty ?? 0;
      const cancelledQty = it.cancelledQty ?? 0;
      const remainingToDeliverQty = Math.max(0, (acceptedQty || confirmedQty) - deliveredQty - cancelledQty);

      return {
        ...it,
        confirmedQty,
        acceptedQty,
        pickedQty,
        packedQty,
        dispatchedQty,
        deliveredQty,
        returnedQty,
        cancelledQty,
        remainingToDeliverQty,
        availableStock: inv?.availableStock ?? 0,
        reservedStock: inv?.reservedStock ?? 0,
        warehouseStocks: inv?.warehouseStocks || [],
        batches: pBatches,
      };
    });

    return ok(res, {
      order: {
        ...order.toObject(),
        buyer: (buyerUser as { buyerId?: unknown } | null)?.buyerId || null,
      },
      retailer: retailerRel,
      items: itemsDetailed,
      warehouses,
      invoices,
      delivery,
      payments,
      creditAccount,
      creditTransactions: creditTxns,
      returns,
      deliveryPartners: partners,
    });
  })
);

// 4. Wholesaler Accept Complete Order + Reserve Metadata
router.post(
  '/:id/accept',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ remarks: z.string().max(400).optional(), expectedDeliveryAt: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['pending', 'pending_acceptance'].includes(order.status)) {
      throw new AppError(400, `Cannot accept order in "${order.status}" status`, 'INVALID_ORDER_TRANSITION');
    }

    const reservations = [];
    for (const item of order.items) {
      item.acceptedQty = item.quantity;
      reservations.push({
        productId: item.productId,
        variantId: item.variantId,
        warehouseId: item.warehouseId,
        batchNo: item.batchNo,
        reservedQty: item.quantity,
        reservedAt: new Date(),
        expiresAt: new Date(Date.now() + 7 * 86400000),
        status: 'reserved' as const,
      });
    }

    const prev = order.status;
    order.status = 'accepted';
    if (req.body.expectedDeliveryAt) order.expectedDeliveryAt = new Date(req.body.expectedDeliveryAt);
    order.set('b2bFulfillment.acceptedAt', new Date());
    order.set('b2bFulfillment.acceptedBy', actorId);
    if (req.body.remarks) order.set('b2bFulfillment.wholesalerRemarks', req.body.remarks);
    order.set('b2bFulfillment.stockReservations', reservations);
    order.statusHistory.push({
      previousStatus: prev,
      status: 'accepted',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: req.body.remarks || 'Order accepted by wholesaler',
    });
    await order.save();

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'ORDER_STATUS_UPDATED',
      title: `B2B Order Accepted: ${order.orderNumber}`,
      message: `${wholesaler!.companyName} accepted your order (${order.orderNumber}).`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    }).catch(() => {});

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.accepted', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, 'B2B order accepted');
  })
);

// 5. Reject Order with Mandatory Reason & Atomic Stock Release
router.post(
  '/:id/reject',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ reason: z.string().trim().min(3).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['pending', 'pending_acceptance', 'awaiting_retailer_confirmation', 'accepted'].includes(order.status)) {
      throw new AppError(400, `Cannot reject order once ${order.status}`, 'INVALID_ORDER_TRANSITION');
    }

    for (const item of order.items) {
      await releaseInventoryAtomic({
        sellerId: wholesaler!._id,
        productId: item.productId,
        qty: item.quantity,
        actorId,
        referenceType: 'B2BOrderRejection',
        referenceId: order.orderNumber,
      });
      item.cancelledQty = item.quantity;
    }

    const prev = order.status;
    order.status = 'rejected';
    order.rejectionReason = req.body.reason;
    const existingRes = order.b2bFulfillment?.stockReservations || [];
    if (existingRes.length > 0) {
      order.set(
        'b2bFulfillment.stockReservations',
        existingRes.map((r) => ({ ...r, status: 'released' }))
      );
    }
    order.statusHistory.push({
      previousStatus: prev,
      status: 'rejected',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: req.body.reason,
    });
    await order.save();
    await reverseB2BOrderPromotions(order);

    if (order.paymentMode === 'supplier_credit') {
      await releaseSupplierCreditReservationAtomic({
        orderId: order._id,
        orderNumber: order.orderNumber,
        reason: req.body.reason || 'Rejected by wholesaler',
        actorId,
        actorName,
      }).catch(() => {});
      const creditSaleTxn = await SupplierCreditTransaction.findOne({
        wholesalerId: wholesaler!._id,
        buyerId: order.buyerId,
        $or: [{ orderId: order._id }, { notes: { $regex: order.orderNumber } }],
        type: 'credit_sale',
      }).lean();
      if (creditSaleTxn) {
        await creditSupplierCreditAtomic({
          accountId: creditSaleTxn.accountId,
          amountPaise: creditSaleTxn.amountPaise,
          type: 'reversal',
          orderId: order._id,
          invoiceNumber: order.invoiceNumber,
          reversedTransactionRef: creditSaleTxn.transactionRef,
          idempotencyKey: `REJ_REV_${order.orderNumber}`,
          notes: `Automatic reversal for rejected order ${order.orderNumber}: ${req.body.reason}`,
          actorId,
          actorName,
          allowOverBalanceCap: true,
        }).catch(() => {});
      }
    }

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'ORDER_REJECTED',
      title: `Order Rejected: ${order.orderNumber}`,
      message: `Reason: ${req.body.reason}`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    }).catch(() => {});

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.rejected', order, wholesalerOwnerId: wholesaler?.ownerId, extra: { reason: req.body.reason } });
    return ok(res, order, 'B2B order rejected and stock released');
  })
);

// 6. Propose Quantity / Delivery Negotiation Changes (Never silently overwrite original order)
router.post(
  '/:id/propose-changes',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      reason: z.string().trim().min(3).max(400),
      proposedDeliveryAt: z.string().optional(),
      proposedItems: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().int().min(1),
            unitPricePaise: z.number().int().positive().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['pending', 'pending_acceptance', 'accepted', 'processing'].includes(order.status)) {
      throw new AppError(400, `Cannot propose modifications in "${order.status}" state`, 'INVALID_STATE');
    }

    const mappedItems = (req.body.proposedItems as Array<{ productId: string; quantity: number; unitPricePaise?: number }>).map((pi) => {
      const orig = order.items.find((i) => String(i.productId) === pi.productId);
      if (!orig) throw new AppError(404, `Order item ${pi.productId} not found`, 'ITEM_NOT_FOUND');
      return {
        productId: orig.productId,
        quantity: pi.quantity,
        unitPricePaise: pi.unitPricePaise || orig.unitPricePaise,
      };
    });

    order.pendingModification = {
      proposedItems: mappedItems,
      reason: req.body.reason,
      proposedBy: actorId,
      proposedAt: new Date(),
      buyerApproved: undefined,
    };

    const prev = order.status;
    order.status = 'awaiting_retailer_confirmation';
    const history = order.b2bFulfillment?.negotiationHistory || [];
    history.push({
      action: 'proposed',
      reason: req.body.reason,
      proposedDeliveryAt: req.body.proposedDeliveryAt ? new Date(req.body.proposedDeliveryAt) : undefined,
      proposedItems: mappedItems,
      actorId,
      actorRole: 'wholesaler',
      timestamp: new Date(),
    });
    order.set('b2bFulfillment.negotiationHistory', history);
    order.set('b2bFulfillment.hasPartialAcceptance', true);
    order.statusHistory.push({
      previousStatus: prev,
      status: 'awaiting_retailer_confirmation',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: `Modification proposed: ${req.body.reason}`,
    });
    await order.save();

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'B2B_ORDER_MODIFICATION_PROPOSED',
      title: `Confirmation Needed: ${order.orderNumber}`,
      message: `${wholesaler!.companyName} proposed quantity/delivery adjustments: ${req.body.reason}`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    }).catch(() => {});

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.change_proposed', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, 'Negotiation proposal sent for retailer confirmation');
  })
);

// 7. Retailer Confirms, Rejects, or Counter-Proposes Modification
router.post(
  '/:id/confirm-changes',
  authenticate,
  validate(
    z.object({
      decision: z.enum(['accept', 'reject', 'counter_propose']),
      reason: z.string().max(400).optional(),
      counterItems: z
        .array(z.object({ productId: z.string(), quantity: z.number().int().min(1) }))
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, party, actorId, actorName, wholesaler } = await resolveOrderAndParty(
      req,
      String(req.params.id),
      ['buyer', 'wholesaler'],
      'manage_orders'
    );
    if (!order.pendingModification) {
      throw new AppError(400, 'No pending modification proposal on this order', 'NO_PENDING_MODIFICATION');
    }

    const negHistory = order.b2bFulfillment?.negotiationHistory || [];
    const lastNeg = negHistory[negHistory.length - 1];
    if (party === 'wholesaler' && (order.status !== 'pending_acceptance' || lastNeg?.action !== 'counter_proposed')) {
      throw new AppError(403, 'Awaiting retailer confirmation; wholesaler cannot self-confirm proposal', 'AWAITING_BUYER_CONFIRMATION');
    }
    if (party === 'buyer' && order.status !== 'awaiting_retailer_confirmation') {
      throw new AppError(400, 'Order is not awaiting retailer confirmation', 'INVALID_MODIFICATION_STATE');
    }

    if (req.body.decision === 'counter_propose') {
      if (party !== 'buyer') {
        throw new AppError(403, 'Only buyer can submit a counter-proposal via confirm-changes', 'BUYER_ONLY');
      }
      const counterMapped = (req.body.counterItems || []).map((ci: { productId: string; quantity: number }) => {
        const orig = order.items.find((i) => String(i.productId) === ci.productId);
        return {
          productId: orig ? orig.productId : new Types.ObjectId(ci.productId),
          quantity: ci.quantity,
          unitPricePaise: orig?.unitPricePaise || 0,
        };
      });
      negHistory.push({
        action: 'counter_proposed',
        reason: req.body.reason || 'Retailer counter-proposal',
        proposedItems: counterMapped,
        actorId,
        actorRole: 'retailer',
        timestamp: new Date(),
      });
      order.pendingModification.proposedItems = counterMapped;
      order.pendingModification.buyerApproved = undefined;
      order.status = 'pending_acceptance';
      order.set('b2bFulfillment.negotiationHistory', negHistory);
      order.statusHistory.push({
        previousStatus: 'awaiting_retailer_confirmation',
        status: 'pending_acceptance',
        timestamp: new Date(),
        updatedBy: actorId,
        actorName,
        actorRole: 'retailer',
        note: req.body.reason || 'Counter-proposal submitted by retailer',
      });
      await order.save();
      await emitOrderLifecycleEvent({ eventType: 'b2b_order.change_proposed', order, wholesalerOwnerId: wholesaler?.ownerId });
      return ok(res, order, 'Counter-proposal submitted to wholesaler');
    }

    const prev = order.status;
    const approve = req.body.decision === 'accept';
    order.pendingModification.buyerApproved = approve;

    if (approve) {
      let subtotal = 0;
      let tax = 0;
      for (const mod of order.pendingModification.proposedItems) {
        const existing = order.items.find((i) => String(i.productId) === String(mod.productId));
        if (existing) {
          const oldQty = existing.quantity;
          const delta = mod.quantity - oldQty;
          if (delta > 0) {
            await reserveInventoryAtomic({
              sellerId: order.sellerId,
              productId: existing.productId,
              qty: delta,
              actorId,
              referenceType: 'B2BOrderChangeConfirm',
              referenceId: order.orderNumber,
            });
          } else if (delta < 0) {
            await releaseInventoryAtomic({
              sellerId: order.sellerId,
              productId: existing.productId,
              qty: Math.abs(delta),
              actorId,
              referenceType: 'B2BOrderChangeConfirm',
              referenceId: order.orderNumber,
            });
          }
          existing.quantity = mod.quantity;
          existing.acceptedQty = mod.quantity;
          existing.unitPricePaise = mod.unitPricePaise;
          const base = mod.quantity * mod.unitPricePaise;
          existing.taxPaise = calculateGstPaise(base, existing.gstBps);
          existing.lineTotalPaise = base + existing.taxPaise;
          subtotal += base;
          tax += existing.taxPaise;
        }
      }
      order.subtotalPaise = subtotal;
      order.taxPaise = tax;
      order.totalPaise = Math.max(0, subtotal - (order.discountPaise || 0)) + tax + (order.deliveryFeePaise || 0);
      order.sellerPayablePaise = Math.max(0, order.totalPaise - (order.platformFeePaise || 0));
      const latestProp = [...negHistory].reverse().find((n) => n.action === 'proposed');
      if (latestProp?.proposedDeliveryAt) order.expectedDeliveryAt = latestProp.proposedDeliveryAt;
      order.status = 'accepted';
    } else {
      order.status = 'pending_acceptance';
    }

    const actorRole = party === 'wholesaler' ? 'wholesaler' : 'retailer';
    negHistory.push({
      action: approve ? 'confirmed' : 'rejected',
      reason: req.body.reason || (approve ? `${actorRole} confirmed proposed modifications` : `${actorRole} rejected proposed modifications`),
      proposedItems: order.pendingModification.proposedItems,
      actorId,
      actorRole,
      timestamp: new Date(),
    });
    order.set('b2bFulfillment.negotiationHistory', negHistory);
    order.statusHistory.push({
      previousStatus: prev,
      status: order.status,
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole,
      note: approve ? `${actorRole} accepted modification proposal` : req.body.reason || `${actorRole} declined modification`,
    });
    await order.save();

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.change_confirmed', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, approve ? 'Modifications confirmed cleanly' : 'Modification proposal rejected');
  })
);

// 8. Start Processing -> Picking -> Packing -> Ready for Dispatch
router.post(
  '/:id/start-processing',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ warehouseId: z.string().optional(), assignedStaffName: z.string().optional(), notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['accepted', 'confirmed'].includes(order.status)) {
      throw new AppError(400, 'Order must be accepted and confirmed before starting fulfilment processing', 'APPROVAL_REQUIRED_BEFORE_PROCESSING');
    }

    const wh = req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId)
      ? await WholesalerWarehouse.findOne({ _id: req.body.warehouseId, wholesalerId: wholesaler!._id }).lean()
      : await WholesalerWarehouse.findOne({ wholesalerId: wholesaler!._id, isPrimary: true }).lean();

    const prev = order.status;
    order.status = 'processing';
    order.set('b2bFulfillment.picking', {
      assignedStaffId: actorId,
      assignedStaffName: req.body.assignedStaffName || actorName,
      warehouseId: wh?._id,
      warehouseName: wh?.name,
      startedAt: new Date(),
      notes: req.body.notes,
      lines: [],
    });
    order.statusHistory.push({
      previousStatus: prev,
      status: 'processing',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: req.body.notes || 'Fulfilment & picking started',
    });
    await order.save();

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.processing_started', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, 'Order processing started');
  })
);

router.post(
  '/:id/picking',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      warehouseId: z.string().optional(),
      assignedStaffName: z.string().optional(),
      notes: z.string().max(400).optional(),
      lines: z
        .array(
          z.object({
            productId: z.string(),
            warehouseId: z.string().optional(),
            batchNo: z.string().optional(),
            pickedQty: z.number().int().min(0),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['accepted', 'confirmed', 'processing'].includes(order.status)) {
      throw new AppError(400, `Picking not allowed in "${order.status}" status`, 'INVALID_ORDER_TRANSITION');
    }

    const mappedLines = [];
    for (const ln of req.body.lines as Array<{ productId: string; warehouseId?: string; batchNo?: string; pickedQty: number }>) {
      const item = order.items.find((i) => String(i.productId) === ln.productId);
      if (!item) throw new AppError(404, `Order item ${ln.productId} not found`, 'ITEM_NOT_FOUND');
      const limitQty = item.acceptedQty ?? item.quantity;
      if (ln.pickedQty > limitQty) {
        throw new AppError(400, `Picked quantity for ${item.name} (${ln.pickedQty}) cannot exceed confirmed quantity (${limitQty})`, 'EXCEEDS_CONFIRMED_QTY');
      }
      item.pickedQty = ln.pickedQty;
      if (ln.warehouseId && Types.ObjectId.isValid(ln.warehouseId)) item.warehouseId = new Types.ObjectId(ln.warehouseId);
      if (ln.batchNo) item.batchNo = ln.batchNo.trim().toUpperCase();
      mappedLines.push({
        productId: item.productId,
        warehouseId: item.warehouseId,
        batchNo: item.batchNo,
        pickedQty: ln.pickedQty,
      });
    }

    if (order.status !== 'processing') order.status = 'processing';
    order.set('b2bFulfillment.picking', {
      assignedStaffId: actorId,
      assignedStaffName: req.body.assignedStaffName || actorName,
      warehouseId: req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId) ? new Types.ObjectId(req.body.warehouseId) : order.b2bFulfillment?.picking?.warehouseId,
      startedAt: order.b2bFulfillment?.picking?.startedAt || new Date(),
      completedAt: new Date(),
      notes: req.body.notes,
      lines: mappedLines,
    });
    await order.save();
    return ok(res, order, 'Picking workspace updated');
  })
);

router.post(
  '/:id/packing',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      packageCount: z.number().int().min(1).default(1),
      totalWeightKg: z.number().positive().optional(),
      dimensionsCm: z.string().max(80).optional(),
      packagingType: z.string().max(60).default('Carton Box'),
      damagedOrMissingNotes: z.string().max(300).optional(),
      packagingNotes: z.string().max(400).optional(),
      allowPartialPack: z.boolean().default(true),
      packedItems: z.array(z.object({ productId: z.string(), packedQty: z.number().int().min(0) })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['accepted', 'confirmed', 'processing'].includes(order.status)) {
      throw new AppError(400, `Cannot pack order in "${order.status}" status`, 'INVALID_ORDER_TRANSITION');
    }

    if (Array.isArray(req.body.packedItems)) {
      for (const pi of req.body.packedItems as Array<{ productId: string; packedQty: number }>) {
        const item = order.items.find((i) => String(i.productId) === pi.productId);
        if (!item) throw new AppError(404, `Order item ${pi.productId} not found`, 'ITEM_NOT_FOUND');
        const cap = item.acceptedQty ?? item.quantity;
        if (pi.packedQty > cap) {
          throw new AppError(400, `Packed quantity exceeds confirmed quantity for ${item.name}`, 'EXCEEDS_CONFIRMED_QTY');
        }
        item.packedQty = pi.packedQty;
      }
    } else {
      for (const item of order.items) {
        item.packedQty = item.pickedQty && item.pickedQty > 0 ? item.pickedQty : (item.acceptedQty ?? item.quantity);
      }
    }

    const totalPacked = order.items.reduce((s, i) => s + (i.packedQty || 0), 0);
    if (totalPacked <= 0) throw new AppError(400, 'At least one item must have a positive packed quantity', 'ZERO_PACKED_QTY');

    const pkgIds = Array.from({ length: req.body.packageCount }, (_, idx) => `${generateRef('PKG')}-${idx + 1}`);
    const prev = order.status;
    order.status = 'packed';
    order.set('b2bFulfillment.packing', {
      packageCount: req.body.packageCount,
      totalWeightKg: req.body.totalWeightKg,
      dimensionsCm: req.body.dimensionsCm,
      packagingType: req.body.packagingType,
      packageIds: pkgIds,
      damagedOrMissingNotes: req.body.damagedOrMissingNotes,
      packedByName: actorName,
      packagingNotes: req.body.packagingNotes,
      packedAt: new Date(),
      packedConfirmedBy: actorId,
    });
    order.statusHistory.push({
      previousStatus: prev,
      status: 'packed',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: `Packed into ${req.body.packageCount} package(s) (${req.body.packagingType})`,
    });
    await order.save();

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.packed', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, 'Order packed cleanly');
  })
);

router.post(
  '/:id/ready-for-dispatch',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ deliveryPartnerId: z.string().optional(), notes: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['packed', 'processing'].includes(order.status)) {
      throw new AppError(400, 'Order must be packed before marking ready for dispatch', 'PACKING_REQUIRED');
    }

    if (req.body.deliveryPartnerId && Types.ObjectId.isValid(req.body.deliveryPartnerId)) {
      const dp = await DeliveryPartner.findById(req.body.deliveryPartnerId).lean();
      if (!dp) throw new AppError(404, 'Selected delivery partner not found', 'NOT_FOUND');
      await Delivery.findOneAndUpdate(
        { orderId: order._id },
        {
          orderId: order._id,
          orderType: 'b2b',
          sellerId: wholesaler!._id,
          buyerId: order.buyerId,
          deliveryPartnerId: dp._id,
          status: 'assigned',
          pickupAddress: `${wholesaler!.companyName}, ${wholesaler!.warehouseAddress || wholesaler!.address}`,
          dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`,
          pincode: order.deliveryAddress?.pincode || wholesaler!.pincode,
        },
        { upsert: true }
      );
    }

    const prev = order.status;
    order.status = 'ready_for_dispatch';
    order.statusHistory.push({
      previousStatus: prev,
      status: 'ready_for_dispatch',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: req.body.notes || 'Ready for dispatch',
    });
    await order.save();

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.ready_for_dispatch', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, order, 'Order marked ready for dispatch');
  })
);

// 9. Dispatch (Supports Full or Partial Dispatch Batches) & Live Tracking Checkpoints
router.post(
  '/:id/dispatch',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      deliveryPartnerId: z.string().optional(),
      shippingProvider: z.string().trim().max(80).optional(),
      transportName: z.string().trim().max(80).optional(),
      trackingNumber: z.string().trim().max(80).optional(),
      vehicleNumber: z.string().trim().max(40).optional(),
      expectedDeliveryAt: z.string().optional(),
      notes: z.string().trim().max(400).optional(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    if (!['packed', 'ready_for_dispatch', 'ready_for_pickup', 'partially_delivered', 'dispatched'].includes(order.status)) {
      throw new AppError(400, `Cannot dispatch order in "${order.status}" state`, 'INVALID_ORDER_TRANSITION');
    }

    const dispatchItems: { productId: Types.ObjectId; quantity: number }[] = [];
    if (Array.isArray(req.body.items) && req.body.items.length > 0) {
      for (const di of req.body.items as Array<{ productId: string; quantity: number }>) {
        const item = order.items.find((i) => String(i.productId) === di.productId);
        if (!item) throw new AppError(404, `Item ${di.productId} not in order`, 'ITEM_NOT_FOUND');
        const cap = item.acceptedQty ?? item.quantity;
        const alreadyDisp = item.dispatchedQty || 0;
        if (alreadyDisp + di.quantity > cap) {
          throw new AppError(400, `Dispatch quantity for ${item.name} exceeds remaining eligible quantity (${cap - alreadyDisp})`, 'EXCEEDS_ELIGIBLE_QTY');
        }
        item.dispatchedQty = alreadyDisp + di.quantity;
        dispatchItems.push({ productId: item.productId, quantity: di.quantity });
      }
    } else {
      for (const item of order.items) {
        const cap = item.acceptedQty ?? item.quantity;
        const alreadyDisp = item.dispatchedQty || 0;
        const rem = Math.max(0, cap - alreadyDisp);
        if (rem > 0) {
          item.dispatchedQty = cap;
          dispatchItems.push({ productId: item.productId, quantity: rem });
        }
      }
    }

    if (dispatchItems.length === 0) {
      throw new AppError(400, 'All accepted units have already been dispatched', 'ALREADY_FULLY_DISPATCHED');
    }

    const dispatchId = generateRef('DSP');
    const prev = order.status;
    order.status = 'dispatched';
    if (req.body.expectedDeliveryAt) order.expectedDeliveryAt = new Date(req.body.expectedDeliveryAt);
    order.set('b2bFulfillment.dispatch', {
      dispatchId,
      dispatchedAt: new Date(),
      shippingProvider: req.body.shippingProvider,
      transportName: req.body.transportName,
      trackingNumber: req.body.trackingNumber,
      vehicleNumber: req.body.vehicleNumber,
      packageSummary: `${order.b2bFulfillment?.packing?.packageCount || 1} pkg`,
      dispatchStatus: 'in_transit',
    });
    const prevDispatches = order.b2bFulfillment?.dispatches || [];
    prevDispatches.push({
      dispatchId,
      dispatchedAt: new Date(),
      shippingProvider: req.body.shippingProvider || req.body.transportName,
      trackingNumber: req.body.trackingNumber,
      items: dispatchItems,
      status: 'dispatched',
      notes: req.body.notes,
    });
    order.set('b2bFulfillment.dispatches', prevDispatches);
    order.statusHistory.push({
      previousStatus: prev,
      status: 'dispatched',
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: 'wholesaler',
      note: req.body.notes || `Dispatched (${dispatchId})`,
    });
    await order.save();

    if (order.paymentMode === 'supplier_credit') {
      let dispatchedLineTotalPaise = 0;
      for (const di of dispatchItems) {
        const oi = order.items.find((x) => String(x.productId) === String(di.productId));
        if (oi && oi.quantity > 0) {
          dispatchedLineTotalPaise += Math.round((oi.lineTotalPaise * di.quantity) / oi.quantity);
        }
      }
      const isFinalFullDispatch = order.items.every((x) => (x.dispatchedQty || 0) >= (x.acceptedQty ?? x.quantity));
      const proportionalAmount = isFinalFullDispatch
        ? order.totalPaise
        : dispatchedLineTotalPaise + (prevDispatches.length === 1 ? order.deliveryFeePaise || 0 : 0);

      await postCreditFromReservationOnDispatchAtomic({
        orderId: order._id,
        orderNumber: order.orderNumber,
        wholesalerId: order.sellerId,
        buyerId: order.buyerId,
        invoiceNumber: order.invoiceNumber,
        dispatchAmountPaise: proportionalAmount,
        dispatchRef: dispatchId,
        actorId,
        actorName,
      }).catch(() => {});
    }

    let dpId: Types.ObjectId | undefined;
    if (req.body.deliveryPartnerId && Types.ObjectId.isValid(req.body.deliveryPartnerId)) {
      const dp = await DeliveryPartner.findById(req.body.deliveryPartnerId).select('_id').lean();
      if (dp) dpId = dp._id;
    }

    const delivery = await Delivery.findOneAndUpdate(
      { orderId: order._id },
      {
        orderId: order._id,
        orderType: 'b2b',
        sellerId: wholesaler!._id,
        buyerId: order.buyerId,
        ...(dpId ? { deliveryPartnerId: dpId } : {}),
        status: 'in_transit',
        pickupAddress: `${wholesaler!.companyName}, ${wholesaler!.warehouseAddress || wholesaler!.address}`,
        dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`,
        pincode: order.deliveryAddress?.pincode || wholesaler!.pincode,
        $push: {
          timeline: {
            status: 'in_transit',
            timestamp: new Date(),
            note: `${dispatchId}${req.body.trackingNumber ? ` | AWB: ${req.body.trackingNumber}` : ''}${req.body.notes ? ` — ${req.body.notes}` : ''}`,
          },
        },
      },
      { upsert: true, new: true }
    );

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'ORDER_DISPATCHED',
      title: `Shipment Dispatched: ${order.orderNumber}`,
      message: `${dispatchItems.reduce((s, x) => s + x.quantity, 0)} unit(s) dispatched via ${req.body.shippingProvider || req.body.transportName || 'Wholesaler Logistics'}.`,
      metadata: { orderId: String(order._id), dispatchId, deliveryRef: delivery.deliveryRef },
    }).catch(() => {});

    await emitOrderLifecycleEvent({
      eventType: 'b2b_order.dispatched',
      order,
      wholesalerOwnerId: wholesaler?.ownerId,
      extra: { dispatchId, trackingNumber: req.body.trackingNumber },
    });

    return ok(res, { order, delivery, dispatchId }, `Order dispatched (${dispatchId})`);
  })
);

router.post(
  '/:id/tracking',
  authenticate,
  validate(z.object({ status: z.enum(['picked_up', 'in_transit', 'out_for_delivery', 'exception']), location: z.string().optional(), note: z.string().min(2).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler', 'delivery']);
    const delivery = await Delivery.findOne({ orderId: order._id });
    if (!delivery) throw new AppError(404, 'No shipment record found for this order', 'NOT_FOUND');

    const mapped = req.body.status === 'exception' ? 'failed' : req.body.status;
    delivery.status = mapped;
    delivery.timeline.push({
      status: mapped,
      timestamp: new Date(),
      note: req.body.location ? `[${req.body.location}] ${req.body.note}` : req.body.note,
    });
    await delivery.save();

    if (req.body.status === 'out_for_delivery' && order.status === 'dispatched') {
      order.status = 'out_for_delivery';
      await order.save();
    }

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.tracking_updated', order, wholesalerOwnerId: wholesaler?.ownerId, extra: { trackingStatus: req.body.status } });
    return ok(res, delivery, 'Tracking update recorded');
  })
);

// 10. Delivery Confirmation (Full or Partial Delivery -> Single Authoritative Stock Commit, Never Double-Deducted!)
router.post(
  '/:id/delivery-confirmation',
  authenticate,
  validate(
    z.object({
      recipientName: z.string().trim().min(2).max(100),
      proofUrl: z.string().trim().optional(),
      notes: z.string().trim().max(400).optional(),
      otpVerified: z.boolean().default(false),
      deliveredItems: z.array(z.object({ productId: z.string(), deliveredQty: z.number().int().min(0) })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, party, actorId, actorName, wholesaler } = await resolveOrderAndParty(
      req,
      String(req.params.id),
      ['wholesaler', 'buyer', 'delivery'],
      'manage_orders'
    );
    if (!['dispatched', 'out_for_delivery', 'partially_delivered', 'ready_for_dispatch', 'ready_for_pickup'].includes(order.status)) {
      throw new AppError(400, `Delivery cannot be confirmed while order status is "${order.status}"`, 'INVALID_ORDER_TRANSITION');
    }

    // Commit ONLY newly delivered delta units atomically so partial deliveries never double-deduct stock!
    let newlyCommittedTotal = 0;
    for (const item of order.items) {
      const cap = item.acceptedQty ?? item.quantity;
      const prevDeliv = item.deliveredQty || 0;
      const reqItem = Array.isArray(req.body.deliveredItems)
        ? (req.body.deliveredItems as Array<{ productId: string; deliveredQty: number }>).find((d) => d.productId === String(item.productId))
        : null;
      const deltaDeliv = reqItem ? reqItem.deliveredQty : Math.max(0, cap - prevDeliv);
      if (prevDeliv + deltaDeliv > cap) {
        throw new AppError(400, `Delivered quantity for ${item.name} exceeds confirmed quantity (${cap})`, 'EXCEEDS_CONFIRMED_QTY');
      }
      if (deltaDeliv > 0) {
        await commitReservedStockAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          qty: deltaDeliv,
          actorId,
          referenceType: 'B2BOrderDelivered',
          referenceId: order.orderNumber,
        });
        item.deliveredQty = prevDeliv + deltaDeliv;
        newlyCommittedTotal += deltaDeliv;
      }
    }

    const totalAccepted = order.items.reduce((s, i) => s + (i.acceptedQty ?? i.quantity), 0);
    const totalDelivered = order.items.reduce((s, i) => s + (i.deliveredQty || 0), 0);
    const isPartial = totalDelivered < totalAccepted;
    const prevStatus = order.status;
    order.status = isPartial ? 'partially_delivered' : 'delivered';

    order.set('b2bFulfillment.deliveryConfirmation', {
      deliveredAt: new Date(),
      recipientName: req.body.recipientName,
      proofUrl: req.body.proofUrl,
      otpVerified: req.body.otpVerified,
      notes: req.body.notes,
      isPartial,
    });
    if (!isPartial) {
      order.set('b2bFulfillment.closedAt', new Date());
      order.set('b2bFulfillment.closedBy', actorId);
    }

    // IMPORTANT: Never mark payment 'paid' merely because delivered; only preserve existing paid/authorized status
    order.statusHistory.push({
      previousStatus: prevStatus,
      status: order.status,
      timestamp: new Date(),
      updatedBy: actorId,
      actorName,
      actorRole: party,
      note: req.body.notes || `${isPartial ? 'Partial' : 'Full'} delivery confirmed`,
    });
    await order.save();

    await Delivery.updateOne(
      { orderId: order._id },
      {
        $set: { status: isPartial ? 'in_transit' : 'delivered', ...(req.body.proofUrl ? { proofUrl: req.body.proofUrl } : {}) },
        $push: {
          timeline: {
            status: isPartial ? 'in_transit' : 'delivered',
            timestamp: new Date(),
            note: `Delivery confirmed by ${party} (${req.body.recipientName}): ${totalDelivered}/${totalAccepted} units`,
          },
        },
      }
    );

    await emitOrderLifecycleEvent({
      eventType: isPartial ? 'b2b_order.partially_delivered' : 'b2b_order.delivered',
      order,
      wholesalerOwnerId: wholesaler?.ownerId,
      extra: { totalDelivered, totalAccepted, newlyCommittedTotal },
    });
    if (!isPartial) {
      await emitOrderLifecycleEvent({ eventType: 'b2b_order.closed', order, wholesalerOwnerId: wholesaler?.ownerId });
    }

    return ok(res, order, isPartial ? `Partial delivery confirmed (${totalDelivered}/${totalAccepted})` : 'Order delivery confirmed');
  })
);

// 11. Quantity Discrepancy Reporting & Resolution Workflow
router.post(
  '/:id/discrepancies',
  authenticate,
  validate(
    z.object({
      productId: z.string(),
      actualQty: z.number().int().min(0),
      type: z.enum(['short_qty', 'excess_qty', 'damaged', 'wrong_product', 'expired', 'missing', 'incorrect_batch']),
      evidenceUrls: z.array(z.string()).default([]),
      remarks: z.string().trim().min(3).max(500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, party, actorId, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['buyer', 'wholesaler', 'delivery']);
    const item = order.items.find((i) => String(i.productId) === req.body.productId);
    if (!item) throw new AppError(404, 'Product not found in this order', 'ITEM_NOT_FOUND');

    const expectedQty = item.deliveredQty && item.deliveredQty > 0 ? item.deliveredQty : (item.acceptedQty ?? item.quantity);
    const discrepancyQty = Math.abs(expectedQty - req.body.actualQty);
    const discId = generateRef('DSC');

    const list = order.b2bFulfillment?.discrepancies || [];
    list.push({
      discrepancyId: discId,
      productId: item.productId,
      productName: item.name,
      expectedQty,
      actualQty: req.body.actualQty,
      discrepancyQty,
      type: req.body.type,
      evidenceUrls: req.body.evidenceUrls,
      remarks: req.body.remarks,
      reportedBy: actorId,
      reportedByRole: party,
      status: 'reported',
      createdAt: new Date(),
    });
    order.set('b2bFulfillment.discrepancies', list);
    order.set('goodsReceipt.claimStatus', 'reported');
    await order.save();

    await emitOrderLifecycleEvent({
      eventType: 'b2b_order.discrepancy_reported',
      order,
      wholesalerOwnerId: wholesaler?.ownerId,
      extra: { discrepancyId: discId, type: req.body.type, discrepancyQty },
    });

    return ok(res, list[list.length - 1], `Discrepancy ${discId} recorded`, 201);
  })
);

router.patch(
  '/:id/discrepancies/:discId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['under_review', 'evidence_requested', 'accepted_replacement', 'accepted_credit', 'accepted_refund', 'rejected']),
      resolutionNotes: z.string().trim().min(3).max(400),
      creditAmountPaise: z.number().int().min(0).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler']);
    const list = order.b2bFulfillment?.discrepancies || [];
    const idx = list.findIndex((d) => d.discrepancyId === req.params.discId);
    if (idx === -1) throw new AppError(404, 'Discrepancy record not found', 'NOT_FOUND');

    list[idx].status = req.body.status;
    list[idx].resolutionNotes = req.body.resolutionNotes;
    list[idx].resolvedBy = actorId;
    list[idx].resolvedAt = new Date();
    order.set('b2bFulfillment.discrepancies', list);

    if (req.body.status === 'accepted_credit' && req.body.creditAmountPaise && req.body.creditAmountPaise > 0) {
      const acct = await SupplierCreditAccount.findOne({ wholesalerId: order.sellerId, buyerId: order.buyerId });
      if (acct && acct.outstandingPaise > 0) {
        const deduct = Math.min(acct.outstandingPaise, req.body.creditAmountPaise);
        const before = acct.outstandingPaise;
        acct.outstandingPaise -= deduct;
        await acct.save();
        await SupplierCreditTransaction.create({
          transactionRef: generateRef('DSC-CR'),
          accountId: acct._id,
          wholesalerId: order.sellerId,
          buyerId: order.buyerId,
          type: 'reversal',
          amountPaise: deduct,
          balanceBeforePaise: before,
          balanceAfterPaise: acct.outstandingPaise,
          orderId: order._id,
          notes: `Discrepancy ${req.params.discId}: ${req.body.resolutionNotes}`,
          createdBy: actorId,
        });
      }
    }
    await order.save();

    await emitOrderLifecycleEvent({ eventType: 'b2b_order.payment_updated', order, wholesalerOwnerId: wholesaler?.ownerId });
    return ok(res, list[idx], `Discrepancy ${req.params.discId} updated`);
  })
);

// 12. Create Return Request against Delivered / Partially Delivered Order
router.post(
  '/:id/returns',
  authenticate,
  validate(
    z.object({
      type: z.enum(['damaged', 'wrong_product', 'expired', 'quality_issue', 'short_qty', 'replacement', 'return']).default('return'),
      notes: z.string().trim().min(4).max(500),
      evidenceUrls: z.array(z.string()).default([]),
      items: z.array(z.object({ productId: z.string(), returnQty: z.number().int().min(1), reason: z.string().optional() })).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, wholesaler } = await resolveOrderAndParty(req, String(req.params.id), ['buyer', 'wholesaler']);
    if (!['delivered', 'partially_delivered'].includes(order.status)) {
      throw new AppError(400, 'Returns can only be initiated against delivered or partially delivered orders', 'INVALID_STATE');
    }

    const mappedItems = (req.body.items as Array<{ productId: string; returnQty: number; reason?: string }>).map((ri) => {
      const it = order.items.find((i) => String(i.productId) === ri.productId);
      if (!it) throw new AppError(404, `Item ${ri.productId} not found in order`, 'ITEM_NOT_FOUND');
      const maxRet = Math.max(0, (it.deliveredQty ?? it.quantity) - (it.returnedQty || 0));
      if (ri.returnQty > maxRet) {
        throw new AppError(400, `Return qty for ${it.name} exceeds remaining returnable quantity (${maxRet})`, 'EXCEEDS_RETURNABLE');
      }
      it.returnedQty = (it.returnedQty || 0) + ri.returnQty;
      return {
        productId: it.productId,
        name: it.name,
        sku: it.sku,
        orderedQty: it.quantity,
        deliveredQty: it.deliveredQty ?? it.quantity,
        returnQty: ri.returnQty,
        unitPricePaise: it.unitPricePaise,
        reason: ri.reason || req.body.notes,
        conditionVerified: 'unchecked' as const,
        restockable: false,
      };
    });

    const mappedType: 'short_qty' | 'damaged' | 'replacement' | 'return' =
      req.body.type === 'damaged'
        ? 'damaged'
        : req.body.type === 'replacement'
          ? 'replacement'
          : req.body.type === 'short_qty'
            ? 'short_qty'
            : 'return';

    const ret = await B2BReturn.create({
      returnNumber: generateRef('RET'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      buyerId: order.buyerId,
      wholesalerId: order.sellerId,
      type: mappedType,
      items: mappedItems,
      notes: req.body.notes,
      evidenceUrls: req.body.evidenceUrls,
      status: 'requested',
    });

    order.returnStatus = 'requested';
    await order.save();

    await emitOrderLifecycleEvent({
      eventType: 'b2b_order.return_requested',
      order,
      wholesalerOwnerId: wholesaler?.ownerId,
      extra: { returnNumber: ret.returnNumber },
    });

    return ok(res, ret, `Return ${ret.returnNumber} submitted`, 201);
  })
);

// 13. Verified Payment / Partial Payment Recording (Never Duplicate, Respects Ledger)
router.post(
  '/:id/payments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      mode: z.enum(['cash', 'bank_transfer', 'upi', 'netbanking']),
      transactionRef: z.string().trim().min(3).max(80),
      idempotencyKey: z.string().trim().optional(),
      notes: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId, actorName, wholesaler } = await resolveOrderAndParty(
      req,
      String(req.params.id),
      ['wholesaler'],
      'manage_finance'
    );
    const idempKey = req.body.idempotencyKey || `ORDPAY_${order._id}_${req.body.transactionRef}`;
    const existing = await Payment.findOne({ idempotencyKey: idempKey }).lean();
    if (existing) return ok(res, { payment: existing, order, deduplicated: true }, 'Payment already recorded');

    const priorPayments = await Payment.find({ orderId: order._id, status: 'verified' }).lean();
    const priorPaidPaise = priorPayments.reduce((s, p) => s + (p.amountPaise || 0), 0);
    if (priorPaidPaise + req.body.amountPaise > order.totalPaise) {
      throw new AppError(400, `Payment exceeds remaining balance due (${order.totalPaise - priorPaidPaise} paise)`, 'OVERPAYMENT');
    }

    const mappedMode: 'upi' | 'netbanking' | 'cash' | 'gateway' = req.body.mode === 'bank_transfer' ? 'netbanking' : req.body.mode;
    const pay = await Payment.create({
      paymentRef: generateRef('PAY'),
      idempotencyKey: idempKey,
      orderId: order._id,
      payerId: order.buyerId,
      mode: mappedMode,
      amountPaise: req.body.amountPaise,
      gatewayPaymentId: req.body.transactionRef,
      status: 'verified',
      verifiedAt: new Date(),
      isSandbox: false,
    });

    const nextPaidTotal = priorPaidPaise + req.body.amountPaise;
    order.paymentStatus = nextPaidTotal >= order.totalPaise ? 'paid' : 'authorized';
    await order.save();

    await recordRetailerActivity({
      wholesalerId: order.sellerId,
      buyerId: order.buyerId,
      eventType: 'retailer_payment_received',
      title: `Order Payment Verified: ₹${(req.body.amountPaise / 100).toFixed(2)}`,
      description: `${order.orderNumber} (${req.body.transactionRef})`,
      sourceType: 'Payment',
      sourceRef: pay.paymentRef,
      actorId,
      actorName,
    }).catch(() => {});

    await emitOrderLifecycleEvent({
      eventType: 'b2b_order.payment_updated',
      order,
      wholesalerOwnerId: wholesaler?.ownerId,
      extra: { paymentRef: pay.paymentRef, paymentStatus: order.paymentStatus },
    });

    return ok(res, { payment: pay, order, totalPaidPaise: nextPaidTotal }, 'Payment verified & recorded', 201);
  })
);

// 14. Invoice & Delivery Challan Generation (Reuses WholesaleInvoice, Prevents Duplicates, Exports PDF)
async function getOrCreateOrderDocument(params: {
  order: IOrder;
  wholesalerId: Types.ObjectId;
  documentType: 'tax_invoice' | 'delivery_challan';
  actorId: Types.ObjectId;
}) {
  const existing = await WholesaleInvoice.findOne({
    orderId: params.order._id,
    wholesalerId: params.wholesalerId,
    documentType: params.documentType,
    status: { $ne: 'cancelled' },
  }).lean();
  if (existing) return existing;

  if (['pending', 'pending_acceptance', 'rejected', 'cancelled'].includes(params.order.status)) {
    throw new AppError(400, `Cannot generate ${params.documentType} before order acceptance`, 'ACCEPTANCE_REQUIRED');
  }

  const w = await Wholesaler.findById(params.wholesalerId);
  if (!w) throw new AppError(404, 'Wholesaler account not found', 'WHOLESALER_NOT_FOUND');
  const buyerDoc = await Order.findById(params.order._id).populate('buyerId', 'fullName mobile email').lean();
  const buyer = buyerDoc?.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string } | undefined;
  const buyerProfile = buyer ? await BusinessProfile.findOne({ userId: buyer._id }).lean() : null;

  let seq = w.invoiceConfig?.nextSeq || 1001;
  const basePrefix =
    w.invoiceConfig?.seriesPrefix && w.invoiceConfig.seriesPrefix !== 'RH-INV'
      ? w.invoiceConfig.seriesPrefix
      : `RH-${String(w._id).slice(-4).toUpperCase()}`;
  const prefix = params.documentType === 'delivery_challan' ? `${basePrefix}-DC` : basePrefix;
  let docNumber = `${prefix}-${seq}`;
  while (await WholesaleInvoice.exists({ invoiceNumber: docNumber })) {
    seq += 1;
    docNumber = `${prefix}-${seq}`;
  }
  w.invoiceConfig = { seriesPrefix: basePrefix, nextSeq: seq + 1, defaultTerms: w.invoiceConfig?.defaultTerms || '' };
  await w.save();

  const sellerState = (w.state || 'Madhya Pradesh').trim().toLowerCase();
  const buyerState = (params.order.deliveryAddress?.state || w.state || 'Madhya Pradesh').trim().toLowerCase();
  const intraState = sellerState === buyerState;
  const prods = await Product.find({ _id: { $in: params.order.items.map((i) => i.productId) } }).select('hsnCode').lean();
  const hsnMap = new Map(prods.map((p) => [String(p._id), p.hsnCode || '1001']));

  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;
  const invItems = params.order.items.map((it) => {
    const qty = params.documentType === 'delivery_challan' ? (it.dispatchedQty || it.acceptedQty || it.quantity) : (it.acceptedQty || it.quantity);
    const taxable = it.unitPricePaise * qty;
    const tax = calculateGstPaise(taxable, it.gstBps || 0);
    const cgst = intraState ? Math.floor(tax / 2) : 0;
    const sgst = intraState ? tax - cgst : 0;
    const igst = intraState ? 0 : tax;
    cgstSum += cgst;
    sgstSum += sgst;
    igstSum += igst;
    return {
      productId: it.productId,
      name: `${it.name}${it.batchNo ? ` [Batch: ${it.batchNo}]` : ''}`,
      sku: it.sku,
      hsnCode: hsnMap.get(String(it.productId)) || '1001',
      unit: it.unit,
      quantity: qty,
      unitPricePaise: it.unitPricePaise,
      taxablePaise: taxable,
      gstBps: it.gstBps || 0,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      lineTotalPaise: taxable + tax,
    };
  });

  const doc = await WholesaleInvoice.create({
    invoiceNumber: docNumber,
    invoiceSeries: prefix,
    documentType: params.documentType,
    wholesalerId: w._id,
    buyerId: buyer?._id || params.order.buyerId,
    orderId: params.order._id,
    orderNumber: params.order.orderNumber,
    sellerTaxInfo: {
      companyName: w.companyName,
      gstin: w.gstin,
      panNumber: w.panNumber,
      address: w.warehouseAddress || w.address,
      state: w.state,
      pincode: w.pincode,
    },
    buyerTaxInfo: {
      name: buyerProfile?.businessName || buyer?.fullName || 'Retailer',
      gstin: buyerProfile?.gstin,
      mobile: buyer?.mobile || params.order.deliveryAddress?.mobile || '',
      email: buyer?.email,
      address: `${params.order.deliveryAddress?.line1 || ''}, ${params.order.deliveryAddress?.city || ''}`,
      state: params.order.deliveryAddress?.state || w.state,
      pincode: params.order.deliveryAddress?.pincode || '',
    },
    items: invItems,
    subtotalPaise: params.order.subtotalPaise,
    cgstPaise: cgstSum,
    sgstPaise: sgstSum,
    igstPaise: igstSum,
    taxPaise: cgstSum + sgstSum + igstSum,
    deliveryPaise: params.order.deliveryFeePaise || 0,
    totalPaise: params.order.subtotalPaise + cgstSum + sgstSum + igstSum + (params.order.deliveryFeePaise || 0),
    createdBy: params.actorId,
  });

  if (params.documentType === 'tax_invoice' && !params.order.invoiceNumber) {
    params.order.invoiceNumber = doc.invoiceNumber;
    params.order.invoiceGeneratedAt = new Date();
    await params.order.save();
  }
  return doc.toObject();
}

router.get(
  '/:id/invoice',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler', 'buyer'], 'view');
    const doc = await getOrCreateOrderDocument({
      order,
      wholesalerId: order.sellerId,
      documentType: 'tax_invoice',
      actorId,
    });
    if (req.query.download === 'pdf') {
      const pdfBuf = buildPdfBuffer({
        title: `TAX INVOICE — ${doc.invoiceNumber}`,
        category: 'GST_WHOLESALE_INVOICE',
        dateRangeLabel: doc.orderNumber || '-',
        appliedFiltersLabel: `Seller=${doc.sellerTaxInfo?.companyName || ''} | Buyer=${doc.buyerTaxInfo?.name || ''}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [
          ['Invoice No', doc.invoiceNumber],
          ['Order No', doc.orderNumber || '-'],
          ['Seller GSTIN', doc.sellerTaxInfo?.gstin || 'Unregistered'],
          ['Buyer GSTIN', doc.buyerTaxInfo?.gstin || 'Unregistered'],
          ['Taxable Value', `INR ${(doc.subtotalPaise / 100).toFixed(2)}`],
          ['CGST / SGST / IGST', `INR ${(doc.cgstPaise / 100).toFixed(2)} / ${(doc.sgstPaise / 100).toFixed(2)} / ${(doc.igstPaise / 100).toFixed(2)}`],
          ['Total Amount', `INR ${(doc.totalPaise / 100).toFixed(2)}`],
        ],
        headers: ['Product', 'HSN', 'Qty', 'Rate (INR)', 'GST (INR)', 'Total (INR)'],
        rows: (doc.items || []).map((i) => [
          i.name,
          i.hsnCode || '-',
          `${i.quantity} ${i.unit || ''}`,
          (i.unitPricePaise / 100).toFixed(2),
          (((i.cgstPaise || 0) + (i.sgstPaise || 0) + (i.igstPaise || 0)) / 100).toFixed(2),
          (i.lineTotalPaise / 100).toFixed(2),
        ]),
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${doc.invoiceNumber}.pdf"`);
      return res.status(200).send(pdfBuf);
    }
    return ok(res, doc);
  })
);

router.get(
  '/:id/challan',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { order, actorId } = await resolveOrderAndParty(req, String(req.params.id), ['wholesaler', 'buyer', 'delivery'], 'view');
    const doc = await getOrCreateOrderDocument({
      order,
      wholesalerId: order.sellerId,
      documentType: 'delivery_challan',
      actorId,
    });
    if (req.query.download === 'pdf') {
      const pdfBuf = buildPdfBuffer({
        title: `DELIVERY CHALLAN — ${doc.invoiceNumber}`,
        category: 'B2B_DELIVERY_CHALLAN',
        dateRangeLabel: doc.orderNumber || '-',
        appliedFiltersLabel: `Dispatch=${order.b2bFulfillment?.dispatch?.dispatchId || '-'} | Transport=${order.b2bFulfillment?.dispatch?.transportName || order.fulfillmentType}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [
          ['Challan No', doc.invoiceNumber],
          ['Order No', doc.orderNumber || '-'],
          ['Consignor', doc.sellerTaxInfo?.companyName || '-'],
          ['Consignee', doc.buyerTaxInfo?.name || '-'],
          ['Drop Address', `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`],
        ],
        headers: ['Product / Batch', 'SKU', 'Dispatched Qty', 'Unit Rate (INR)', 'Line Total (INR)'],
        rows: (doc.items || []).map((i) => [
          i.name,
          i.sku || '-',
          `${i.quantity} ${i.unit || ''}`,
          (i.unitPricePaise / 100).toFixed(2),
          (i.lineTotalPaise / 100).toFixed(2),
        ]),
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${doc.invoiceNumber}.pdf"`);
      return res.status(200).send(pdfBuf);
    }
    return ok(res, doc);
  })
);

export default router;
