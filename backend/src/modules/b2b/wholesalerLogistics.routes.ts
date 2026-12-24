import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { DeliveryPartner, WholesalerWarehouse } from '../../models/Business.js';
import { Inventory } from '../../models/Catalog.js';
import { InventoryBatch } from '../../models/WholesaleInventory.js';
import { Delivery, Order } from '../../models/Orders.js';
import {
  DeliveryChargeRule,
  WholesaleDispatch,
  WholesalerLogisticsSettings,
} from '../../models/WholesaleLogistics.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { allocateInvoiceNumberAtomic, getOrCreateTaxConfig } from '../../services/wholesaleInvoiceTaxService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildXlsxBuffer } from '../../utils/reportExporters.js';
import { commitReservedStockAtomic } from '../orders/b2c.routes.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

async function getOrCreateLogisticsSettings(wholesalerId: Types.ObjectId) {
  const existing = await WholesalerLogisticsSettings.findOne({ wholesalerId });
  if (existing) return existing;
  try {
    const doc = await WholesalerLogisticsSettings.findOneAndUpdate(
      { wholesalerId },
      { $setOnInsert: { wholesalerId } },
      { upsert: true, new: true }
    );
    if (doc) return doc;
  } catch {
    const retry = await WholesalerLogisticsSettings.findOne({ wholesalerId });
    if (retry) return retry;
  }
  return WholesalerLogisticsSettings.create({ wholesalerId });
}

async function emitDeliveryEvent(params: {
  eventType:
    | 'delivery.created'
    | 'delivery.assigned'
    | 'delivery.assignment_updated'
    | 'delivery.ready_for_dispatch'
    | 'delivery.dispatched'
    | 'delivery.tracking_updated'
    | 'delivery.in_transit'
    | 'delivery.out_for_delivery'
    | 'delivery.delivered'
    | 'delivery.partially_delivered'
    | 'delivery.failed'
    | 'delivery.rescheduled'
    | 'delivery.proof_uploaded'
    | 'delivery.confirmation_received';
  dispatch: { _id: Types.ObjectId; dispatchId: string; orderId: Types.ObjectId; orderNumber: string; wholesalerId: Types.ObjectId; buyerId: Types.ObjectId; deliveryPartnerId?: Types.ObjectId; status: string };
  wholesalerOwnerId?: Types.ObjectId;
}) {
  const dp = params.dispatch.deliveryPartnerId
    ? await DeliveryPartner.findById(params.dispatch.deliveryPartnerId).select('userId').lean()
    : null;
  const targets = [
    String(params.dispatch.buyerId),
    ...(params.wholesalerOwnerId ? [String(params.wholesalerOwnerId)] : []),
    ...(dp?.userId ? [String(dp.userId)] : []),
  ];
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: 'WholesaleDispatch',
    aggregateId: String(params.dispatch._id),
    targetUserIds: targets,
    targetRoles: ['super_admin', 'operations_manager'],
    payload: {
      dispatchId: params.dispatch.dispatchId,
      orderId: String(params.dispatch.orderId),
      orderNumber: params.dispatch.orderNumber,
      wholesalerId: String(params.dispatch.wholesalerId),
      status: params.dispatch.status,
    },
  }).catch(() => {});
}

// 1. Logistics Dashboard (Live DB Stats + Multi-Filters + Exports)
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const statusFilter = req.query.status ? String(req.query.status) : 'all';
    const warehouseFilter = req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId)) ? String(req.query.warehouseId) : '';
    const partnerFilter = req.query.deliveryPartnerId && Types.ObjectId.isValid(String(req.query.deliveryPartnerId)) ? String(req.query.deliveryPartnerId) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;

    const dispatchQuery: Record<string, unknown> = { wholesalerId: w._id };
    if (warehouseFilter) dispatchQuery.warehouseId = new Types.ObjectId(warehouseFilter);
    if (partnerFilter) dispatchQuery.deliveryPartnerId = new Types.ObjectId(partnerFilter);
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      dispatchQuery.createdAt = { $gte: fromDate, ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}) };
    } else if (toDate && !Number.isNaN(toDate.getTime())) {
      dispatchQuery.createdAt = { $lte: toDate };
    }

    const [dispatches, pendingOrders, warehouses, partners, rels, settings] = await Promise.all([
      WholesaleDispatch.find(dispatchQuery)
        .populate('buyerId', 'fullName mobile')
        .populate('deliveryPartnerId', 'vehicleType vehicleNumber userId')
        .sort({ createdAt: -1 })
        .lean(),
      Order.find({
        sellerType: 'wholesaler',
        sellerId: w._id,
        status: { $in: ['accepted', 'confirmed', 'processing', 'packed', 'ready_for_dispatch', 'ready_for_pickup', 'partially_delivered'] },
      })
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .lean(),
      WholesalerWarehouse.find({ wholesalerId: w._id }).lean(),
      DeliveryPartner.find({ verificationStatus: 'approved' }).populate('userId', 'fullName mobile').limit(30).lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName').lean(),
      getOrCreateLogisticsSettings(w._id),
    ]);

    const relMap = new Map(rels.map((r) => [String(r.buyerId), r.businessName]));
    const dispatchedOrderIds = new Set(dispatches.map((d) => String(d.orderId)));
    const pendingAssignments = pendingOrders.filter((o) => !dispatchedOrderIds.has(String(o._id)) || o.status === 'partially_delivered');

    const deliveredWithTime = dispatches.filter((d) => d.status === 'delivered' && d.dispatchedAt && d.deliveredAt);
    const avgDeliveryHours =
      deliveredWithTime.length > 0
        ? Math.round(
            deliveredWithTime.reduce(
              (s, d) => s + (new Date(d.deliveredAt!).getTime() - new Date(d.dispatchedAt!).getTime()) / 3600000,
              0
            ) / deliveredWithTime.length
          )
        : 0;

    const kpis = {
      totalDeliveries: dispatches.length,
      todaysDeliveries: dispatches.filter((d) => new Date((d as { createdAt?: Date }).createdAt || 0) >= todayStart).length,
      pendingAssignments: pendingAssignments.length,
      readyForDispatch: dispatches.filter((d) => d.status === 'ready_for_dispatch' || d.status === 'assigned').length,
      dispatched: dispatches.filter((d) => d.status === 'dispatched' || d.status === 'picked_up').length,
      inTransit: dispatches.filter((d) => ['in_transit', 'reached_hub', 'out_for_delivery'].includes(d.status)).length,
      delivered: dispatches.filter((d) => d.status === 'delivered').length,
      partiallyDelivered: dispatches.filter((d) => d.status === 'partially_delivered').length,
      failedDeliveries: dispatches.filter((d) => d.status === 'failed' || d.status === 'returned_to_warehouse').length,
      deliveryExceptions: dispatches.reduce((s, d) => s + (d.exceptions?.length || 0), 0),
      totalDeliveryChargesPaise: dispatches.reduce((s, d) => s + (d.deliveryChargePaise || 0), 0),
      pendingDeliveryChargesPaise: dispatches.filter((d) => d.status !== 'delivered').reduce((s, d) => s + (d.deliveryChargePaise || 0), 0),
      avgDeliveryHours,
    };

    let filteredDispatches = dispatches.map((d) => {
      const bObj = d.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = bObj?._id ? String(bObj._id) : String(d.buyerId);
      return {
        ...d,
        retailerName: relMap.get(bId) || bObj?.fullName || 'Retailer',
        retailerMobile: bObj?.mobile || '',
      };
    });

    if (statusFilter !== 'all') {
      if (statusFilter === 'pending_assignment') filteredDispatches = [];
      else if (statusFilter === 'exceptions') filteredDispatches = filteredDispatches.filter((d) => (d.exceptions?.length || 0) > 0 || d.status === 'failed');
      else filteredDispatches = filteredDispatches.filter((d) => d.status === statusFilter);
    }
    if (search) {
      filteredDispatches = filteredDispatches.filter(
        (d) =>
          d.dispatchId.toLowerCase().includes(search) ||
          d.orderNumber.toLowerCase().includes(search) ||
          (d.trackingId || '').toLowerCase().includes(search) ||
          d.retailerName.toLowerCase().includes(search)
      );
    }

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = ['Dispatch ID', 'Order No', 'Retailer', 'Warehouse', 'Transport', 'Tracking ID', 'Status', 'Packages', 'Charge (INR)', 'Proofs'];
      const rows = filteredDispatches.map((d) => [
        d.dispatchId,
        d.orderNumber,
        d.retailerName,
        d.warehouseName || '—',
        d.transportProvider || d.transportType,
        d.trackingId || '—',
        d.status,
        String(d.packageCount),
        ((d.deliveryChargePaise || 0) / 100).toFixed(2),
        String(d.proofs?.length || 0),
      ]);
      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Wholesaler Logistics & Dispatches', summaryRows: [['Total Dispatches', rows.length]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-deliveries.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-deliveries.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, {
      kpis,
      dispatches: filteredDispatches,
      pendingOrders: pendingAssignments,
      warehouses,
      deliveryPartners: partners,
      settings,
    });
  })
);

// 2. Eligible Warehouse Selection (Checks Real Inventory & Pincode Coverage)
router.get(
  '/warehouses',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const orderId = req.query.orderId ? String(req.query.orderId) : '';
    const warehouses = await WholesalerWarehouse.find({ wholesalerId: actor.wholesaler._id, isActive: true }).lean();
    const inventories = await Inventory.find({ sellerId: actor.wholesaler._id }).lean();
    const batches = await InventoryBatch.find({ wholesalerId: actor.wholesaler._id, availableQty: { $gt: 0 } }).lean();

    let order = null;
    if (orderId && Types.ObjectId.isValid(orderId)) {
      order = await Order.findOne({ _id: orderId, sellerId: actor.wholesaler._id }).lean();
    }

    const mapped = warehouses.map((wh) => {
      const whBatches = batches.filter((b) => String(b.warehouseId) === String(wh._id));
      const whStockSum = inventories.reduce((s, inv) => {
        const wsEntry = (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === String(wh._id));
        return s + (wsEntry?.qty ?? 0);
      }, 0);
      const totalFallbackAvail = inventories.reduce((s, inv) => s + (inv.availableStock || 0), 0);
      const coversPincode = order?.deliveryAddress?.pincode
        ? !wh.serviceablePincodes?.length || wh.serviceablePincodes.includes(order.deliveryAddress.pincode)
        : true;

      return {
        ...wh,
        availableStockUnits: whStockSum > 0 ? whStockSum : totalFallbackAvail,
        activeBatchCount: whBatches.length,
        coversOrderPincode: coversPincode,
        eligibleForOrder: coversPincode && (whStockSum > 0 || totalFallbackAvail > 0),
      };
    });

    return ok(res, mapped);
  })
);

// 3. Configurable Delivery Charges Engine
router.get(
  '/charges',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rules = await DeliveryChargeRule.find({ wholesalerId: actor.wholesaler._id }).sort({ priority: 1, createdAt: -1 }).lean();
    return ok(res, rules);
  })
);

router.post(
  '/charges/rules',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      ruleName: z.string().trim().min(2).max(120),
      ruleType: z.enum(['fixed', 'distance', 'weight', 'order_value', 'pincode', 'warehouse', 'retailer', 'special']),
      priority: z.number().int().min(1).max(999).default(10),
      baseChargePaise: z.number().int().min(0).default(0),
      perKmPaise: z.number().int().min(0).default(0),
      perKgPaise: z.number().int().min(0).default(0),
      minOrderPaise: z.number().int().min(0).default(0),
      freeAbovePaise: z.number().int().min(0).default(0),
      pincode: z.string().optional(),
      warehouseId: z.string().optional(),
      buyerId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const rule = await DeliveryChargeRule.create({
      wholesalerId: actor.wholesaler._id,
      ...req.body,
      warehouseId: req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId) ? new Types.ObjectId(req.body.warehouseId) : undefined,
      buyerId: req.body.buyerId && Types.ObjectId.isValid(req.body.buyerId) ? new Types.ObjectId(req.body.buyerId) : undefined,
    });
    return ok(res, rule, 'Delivery charge rule saved', 201);
  })
);

router.post(
  '/charges/calculate',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      weightKg: z.number().min(0).default(0),
      distanceKm: z.number().min(0).default(0),
      warehouseId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const order = await Order.findOne({ _id: req.body.orderId, sellerId: actor.wholesaler._id }).lean();
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

    const rules = await DeliveryChargeRule.find({ wholesalerId: actor.wholesaler._id, isActive: true }).sort({ priority: 1 }).lean();
    const matched = rules.find((r) => {
      if (r.ruleType === 'retailer' && String(r.buyerId) === String(order.buyerId)) return true;
      if (r.ruleType === 'pincode' && r.pincode === order.deliveryAddress?.pincode) return true;
      if (r.ruleType === 'warehouse' && req.body.warehouseId && String(r.warehouseId) === req.body.warehouseId) return true;
      if (r.ruleType === 'weight' && req.body.weightKg > 0) return true;
      if (r.ruleType === 'distance' && req.body.distanceKm > 0) return true;
      if (r.ruleType === 'fixed' || r.ruleType === 'order_value') return true;
      return false;
    });

    let chargePaise = actor.wholesaler.deliveryChargePaise || 0;
    if (matched) {
      if (matched.freeAbovePaise > 0 && order.subtotalPaise >= matched.freeAbovePaise) {
        chargePaise = 0;
      } else {
        chargePaise =
          matched.baseChargePaise +
          Math.round((req.body.distanceKm || 0) * matched.perKmPaise) +
          Math.round((req.body.weightKg || 0) * matched.perKgPaise);
      }
    }

    return ok(res, {
      orderId: order._id,
      chargePaise,
      appliedRule: matched ? matched.ruleName : 'Default Wholesaler Delivery Tariff',
      breakdown: {
        basePaise: matched?.baseChargePaise ?? actor.wholesaler.deliveryChargePaise ?? 0,
        distanceChargePaise: matched ? Math.round((req.body.distanceKm || 0) * matched.perKmPaise) : 0,
        weightChargePaise: matched ? Math.round((req.body.weightKg || 0) * matched.perKgPaise) : 0,
        freeThresholdPaise: matched?.freeAbovePaise ?? actor.wholesaler.freeDeliveryAbovePaise ?? 0,
      },
    });
  })
);

// 4. Create Assignment & Dispatch Batch (Supports Multiple Partial Dispatches per B2B Order!)
router.post(
  '/deliveries/:orderId/assign',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      warehouseId: z.string().optional(),
      deliveryPartnerId: z.string().optional(),
      transportType: z.enum(['own_fleet', 'delivery_partner', 'third_party_courier', 'buyer_pickup']).default('own_fleet'),
      transportProvider: z.string().trim().max(100).optional(),
      vehicleType: z.string().trim().max(60).optional(),
      vehicleNumber: z.string().trim().max(40).optional(),
      driverName: z.string().trim().max(100).optional(),
      driverContact: z.string().trim().max(20).optional(),
      lrNumber: z.string().trim().max(60).optional(),
      trackingId: z.string().trim().max(80).optional(),
      packageCount: z.number().int().min(1).default(1),
      totalWeightKg: z.number().min(0).default(0),
      deliveryChargePaise: z.number().int().min(0).optional(),
      expectedDeliveryAt: z.string().optional(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.params.orderId, sellerType: 'wholesaler', sellerId: w._id });
    if (!order) throw new AppError(404, 'B2B order not found', 'ORDER_NOT_FOUND');
    if (['pending', 'pending_acceptance', 'cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, `Cannot assign logistics for order in "${order.status}" state`, 'ORDER_NOT_ELIGIBLE');
    }

    let wh = null;
    if (req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId)) {
      wh = await WholesalerWarehouse.findOne({ _id: req.body.warehouseId, wholesalerId: w._id, isActive: true }).lean();
      if (!wh) throw new AppError(404, 'Selected warehouse not found or inactive', 'WAREHOUSE_NOT_FOUND');
      if (wh.serviceablePincodes?.length && order.deliveryAddress?.pincode && !wh.serviceablePincodes.includes(order.deliveryAddress.pincode)) {
        throw new AppError(400, `Warehouse ${wh.name} does not cover destination PIN ${order.deliveryAddress.pincode}`, 'WAREHOUSE_PIN_MISMATCH');
      }
    }

    let dp = null;
    if (req.body.deliveryPartnerId && Types.ObjectId.isValid(req.body.deliveryPartnerId)) {
      dp = await DeliveryPartner.findOne({ _id: req.body.deliveryPartnerId, verificationStatus: 'approved' }).lean();
      if (!dp) throw new AppError(404, 'Approved delivery partner not found', 'PARTNER_NOT_FOUND');
    }

    const reqItemMap = new Map<string, number>((req.body.items || []).map((x: { productId: string; quantity: number }) => [x.productId, x.quantity]));
    const dispatchLines = [];
    for (const oi of order.items) {
      const cap = oi.acceptedQty ?? oi.quantity;
      const alreadyDisp = oi.dispatchedQty || 0;
      const remainingToDisp = Math.max(0, cap - alreadyDisp);
      const allocQty = reqItemMap.size > 0 ? (reqItemMap.get(String(oi.productId)) || 0) : remainingToDisp;
      if (allocQty > remainingToDisp) {
        throw new AppError(400, `Allocated dispatch qty for ${oi.name} exceeds remaining eligible qty (${remainingToDisp})`, 'EXCEEDS_REMAINING_QTY');
      }
      if (allocQty > 0) {
        dispatchLines.push({
          productId: oi.productId,
          name: oi.name,
          sku: oi.sku,
          batchNo: oi.batchNo,
          orderedQty: oi.quantity,
          allocatedQty: allocQty,
          dispatchedQty: allocQty,
          deliveredQty: 0,
        });
      }
    }
    if (dispatchLines.length === 0) {
      throw new AppError(400, 'No remaining quantities available to dispatch on this order', 'NOTHING_TO_DISPATCH');
    }

    // Prevent double-charging shipping fee across split dispatches under 'first_dispatch' policy
    const existingDispatchesCount = await WholesaleDispatch.countDocuments({ orderId: order._id });
    const charge =
      typeof req.body.deliveryChargePaise === 'number'
        ? req.body.deliveryChargePaise
        : existingDispatchesCount === 0
          ? order.deliveryFeePaise || 0
          : 0;

    const dispatchId = generateRef('DSP');
    const trackingId = req.body.trackingId || `TRK-${dispatchId}`;

    const dispatch = await WholesaleDispatch.create({
      dispatchId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      wholesalerId: w._id,
      buyerId: order.buyerId,
      warehouseId: wh?._id,
      warehouseName: wh?.name || '',
      deliveryPartnerId: dp?._id,
      transportType: dp ? 'delivery_partner' : req.body.transportType,
      transportProvider: req.body.transportProvider || w.companyName,
      vehicleType: req.body.vehicleType || dp?.vehicleType,
      vehicleNumber: req.body.vehicleNumber || dp?.vehicleNumber,
      driverName: req.body.driverName,
      driverContact: req.body.driverContact,
      lrNumber: req.body.lrNumber,
      trackingId,
      trackingSource: dp ? 'delivery_partner_app' : 'internal',
      status: 'assigned',
      packageCount: req.body.packageCount,
      totalWeightKg: req.body.totalWeightKg,
      deliveryChargePaise: charge,
      expectedDeliveryAt: req.body.expectedDeliveryAt ? new Date(req.body.expectedDeliveryAt) : order.expectedDeliveryAt,
      items: dispatchLines,
      trackingEvents: [
        {
          eventId: generateRef('EV'),
          eventType: 'delivery_assigned',
          timestamp: new Date(),
          updatedBy: actor.actorId,
          updatedByName: actor.actorName,
          remarks: `Assigned ${dispatchLines.length} SKU(s) (${wh?.name || 'Primary Warehouse'}) · Tracking ${trackingId}`,
          source: 'internal',
        },
      ],
    });

    const del = await Delivery.findOneAndUpdate(
      { orderId: order._id },
      {
        orderId: order._id,
        orderType: 'b2b',
        sellerId: w._id,
        buyerId: order.buyerId,
        ...(dp ? { deliveryPartnerId: dp._id } : {}),
        status: 'assigned',
        pickupAddress: wh ? `${wh.name}, ${wh.address}` : `${w.companyName}, ${w.address}`,
        dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`,
        pincode: order.deliveryAddress?.pincode || w.pincode,
        $push: {
          timeline: {
            status: 'assigned',
            timestamp: new Date(),
            note: `Dispatch ${dispatchId} assigned (${trackingId})`,
          },
        },
      },
      { upsert: true, new: true }
    );
    dispatch.deliveryRef = del.deliveryRef;
    await dispatch.save();

    await emitDeliveryEvent({ eventType: 'delivery.assigned', dispatch, wholesalerOwnerId: w.ownerId });
    return ok(res, dispatch, `Delivery dispatch ${dispatchId} assigned cleanly`, 201);
  })
);

// 5. Execute Dispatch + Auto-Generate Linked Module 10 Delivery Challan (Duplicate Guard)
router.post(
  '/deliveries/:dispatchId/dispatch',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      vehicleNumber: z.string().trim().max(40).optional(),
      driverName: z.string().trim().max(100).optional(),
      driverContact: z.string().trim().max(20).optional(),
      lrNumber: z.string().trim().max(60).optional(),
      trackingId: z.string().trim().max(80).optional(),
      generateChallan: z.boolean().default(true),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const w = actor.wholesaler;
    const d = await WholesaleDispatch.findOne({
      wholesalerId: w._id,
      $or: [
        ...(Types.ObjectId.isValid(String(req.params.dispatchId)) ? [{ _id: req.params.dispatchId }] : []),
        { dispatchId: req.params.dispatchId },
      ],
    });
    if (!d) throw new AppError(404, 'Dispatch record not found', 'DISPATCH_NOT_FOUND');
    if (!['ready_for_dispatch', 'assigned', 'dispatch_verified'].includes(d.status)) {
      throw new AppError(400, `Cannot dispatch shipment already in "${d.status}" state`, 'INVALID_STATE');
    }

    const order = await Order.findOne({ _id: d.orderId, sellerId: w._id }).populate('buyerId', 'fullName mobile email');
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

    // Update order item dispatched quantities atomically
    for (const di of d.items) {
      const oi = order.items.find((x) => String(x.productId) === String(di.productId));
      if (oi) {
        const cap = oi.acceptedQty ?? oi.quantity;
        const nextDisp = (oi.dispatchedQty || 0) + di.dispatchedQty;
        if (nextDisp > cap) {
          throw new AppError(400, `Dispatch exceeds confirmed quantity for ${oi.name}`, 'EXCEEDS_CONFIRMED_QTY');
        }
        oi.dispatchedQty = nextDisp;
      }
    }

    d.status = 'dispatched';
    d.dispatchedAt = new Date();
    if (req.body.vehicleNumber) d.vehicleNumber = req.body.vehicleNumber;
    if (req.body.driverName) d.driverName = req.body.driverName;
    if (req.body.driverContact) d.driverContact = req.body.driverContact;
    if (req.body.lrNumber) d.lrNumber = req.body.lrNumber;
    if (req.body.trackingId) d.trackingId = req.body.trackingId;
    d.trackingEvents.push({
      eventId: generateRef('EV'),
      eventType: 'dispatched',
      timestamp: new Date(),
      updatedBy: actor.actorId,
      updatedByName: actor.actorName,
      remarks: req.body.notes || `Dispatched via ${d.transportProvider || d.transportType} (${d.trackingId})`,
      source: 'internal',
    });

    // Generate or retrieve unique Module 10 Delivery Challan for this exact dispatchId
    let challan = await WholesaleInvoice.findOne({ wholesalerId: w._id, dispatchId: d.dispatchId, documentType: 'delivery_challan', status: { $ne: 'cancelled' } });
    if (!challan && req.body.generateChallan) {
      const taxCfg = await getOrCreateTaxConfig(w._id);
      const buyerDoc = order.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
      const num = await allocateInvoiceNumberAtomic(w._id, 'delivery_challan');
      const itemsSnap = d.items.map((di) => {
        const oi = order.items.find((x) => String(x.productId) === String(di.productId));
        const unitPrice = oi?.unitPricePaise || 0;
        const taxable = unitPrice * di.dispatchedQty;
        return {
          productId: di.productId,
          name: `${di.name}${di.batchNo ? ` [Batch ${di.batchNo}]` : ''}`,
          sku: di.sku,
          hsnCode: '1001',
          unit: oi?.unit || 'unit',
          quantity: di.dispatchedQty,
          unitPricePaise: unitPrice,
          taxablePaise: taxable,
          gstBps: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
          lineTotalPaise: taxable,
        };
      });
      challan = await WholesaleInvoice.create({
        invoiceNumber: num.invoiceNumber,
        invoiceSeries: num.invoiceSeries,
        documentType: 'delivery_challan',
        wholesalerId: w._id,
        buyerId: buyerDoc._id,
        orderId: order._id,
        orderNumber: order.orderNumber,
        dispatchId: d.dispatchId,
        sellerTaxInfo: { companyName: taxCfg.legalName || w.companyName, gstin: taxCfg.supplierGstin || w.gstin, address: w.address, state: w.state, pincode: w.pincode },
        buyerTaxInfo: { name: buyerDoc.fullName, mobile: buyerDoc.mobile, email: buyerDoc.email, address: order.deliveryAddress?.line1 || '', state: order.deliveryAddress?.state || w.state, pincode: order.deliveryAddress?.pincode || '' },
        items: itemsSnap,
        subtotalPaise: itemsSnap.reduce((s, i) => s + i.taxablePaise, 0),
        totalPaise: itemsSnap.reduce((s, i) => s + i.lineTotalPaise, 0),
        notes: `Delivery Challan for Dispatch ${d.dispatchId} | Vehicle ${d.vehicleNumber || '-'} | LR ${d.lrNumber || '-'}`,
        status: 'issued',
        createdBy: actor.actorId,
      });
    }
    if (challan) {
      d.challanId = challan._id;
      d.challanNumber = challan.invoiceNumber;
    }
    await d.save();

    order.status = order.status === 'partially_delivered' ? 'partially_delivered' : 'dispatched';
    order.set('b2bFulfillment.dispatch', {
      dispatchId: d.dispatchId,
      dispatchedAt: d.dispatchedAt,
      transportName: d.transportProvider,
      trackingNumber: d.trackingId,
      vehicleNumber: d.vehicleNumber,
      packageSummary: `${d.packageCount} pkg (${d.totalWeightKg} kg)`,
      dispatchStatus: 'in_transit',
    });
    await order.save();

    await Delivery.updateOne(
      { orderId: order._id },
      { $set: { status: 'in_transit' }, $push: { timeline: { status: 'in_transit', timestamp: new Date(), note: `Dispatch ${d.dispatchId} departed` } } }
    );

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'ORDER_DISPATCHED',
      title: `Shipment Dispatched: ${order.orderNumber} (${d.dispatchId})`,
      message: `Tracking: ${d.trackingId} · Challan: ${d.challanNumber || 'Issued'}`,
      metadata: { dispatchId: d.dispatchId, orderId: String(order._id) },
    }).catch(() => {});

    await emitDeliveryEvent({ eventType: 'delivery.dispatched', dispatch: d, wholesalerOwnerId: w.ownerId });
    return ok(res, { dispatch: d, challan, order }, `Dispatch ${d.dispatchId} shipped`);
  })
);

// 6. Real Tracking Events + Delivery Confirmation (Partial & Full) + Proof of Delivery + Exceptions
router.post(
  '/deliveries/:dispatchId/tracking-events',
  authenticate,
  requireRole('wholesaler', 'delivery_partner'),
  validate(
    z.object({
      eventType: z.enum(['picked_up', 'in_transit', 'reached_hub', 'out_for_delivery', 'delivery_attempted', 'exception', 'returned_to_warehouse']),
      location: z.string().trim().max(120).optional(),
      remarks: z.string().trim().min(2).max(300),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user?.roles.includes('wholesaler') ? await resolveApprovedWholesalerActor(req, 'manage_orders') : null;
    const d = await WholesaleDispatch.findOne({
      ...(actor ? { wholesalerId: actor.wholesaler._id } : {}),
      $or: [
        ...(Types.ObjectId.isValid(String(req.params.dispatchId)) ? [{ _id: req.params.dispatchId }] : []),
        { dispatchId: req.params.dispatchId },
      ],
    });
    if (!d) throw new AppError(404, 'Dispatch record not found', 'DISPATCH_NOT_FOUND');

    d.status = req.body.eventType === 'exception' ? 'failed' : req.body.eventType;
    d.trackingEvents.push({
      eventId: generateRef('EV'),
      eventType: req.body.eventType,
      timestamp: new Date(),
      location: req.body.location,
      updatedBy: req.user!._id,
      updatedByName: req.user!.fullName,
      remarks: req.body.remarks,
      source: req.user?.roles.includes('delivery_partner') ? 'delivery_partner_app' : 'internal',
    });
    await d.save();

    await emitDeliveryEvent({
      eventType: req.body.eventType === 'in_transit' ? 'delivery.in_transit' : req.body.eventType === 'out_for_delivery' ? 'delivery.out_for_delivery' : 'delivery.tracking_updated',
      dispatch: d,
    });
    return ok(res, d, 'Tracking event logged cleanly');
  })
);

router.post(
  '/deliveries/:dispatchId/confirm',
  authenticate,
  requireRole('wholesaler', 'business_buyer', 'delivery_partner'),
  validate(
    z.object({
      receiverName: z.string().trim().min(2).max(100),
      receiverContact: z.string().trim().max(20).optional(),
      otpVerified: z.boolean().default(false),
      remarks: z.string().trim().max(400).optional(),
      deliveredItems: z.array(z.object({ productId: z.string(), deliveredQty: z.number().int().min(0) })).optional(),
      idempotencyKey: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user?.roles.includes('wholesaler') ? await resolveApprovedWholesalerActor(req, 'manage_orders') : null;
    const d = await WholesaleDispatch.findOne({
      ...(actor ? { wholesalerId: actor.wholesaler._id } : {}),
      $or: [
        ...(Types.ObjectId.isValid(String(req.params.dispatchId)) ? [{ _id: req.params.dispatchId }] : []),
        { dispatchId: req.params.dispatchId },
      ],
    });
    if (!d) throw new AppError(404, 'Dispatch record not found', 'DISPATCH_NOT_FOUND');
    if (d.status === 'delivered') {
      throw new AppError(400, `Dispatch ${d.dispatchId} delivery already confirmed`, 'ALREADY_DELIVERED');
    }

    const order = await Order.findById(d.orderId);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');

    const delInputMap = new Map<string, number>((req.body.deliveredItems || []).map((x: { productId: string; deliveredQty: number }) => [x.productId, x.deliveredQty]));
    let dispatchReceivedTotal = 0;

    for (const di of d.items) {
      const targetQty = delInputMap.size > 0 ? (delInputMap.get(String(di.productId)) ?? di.dispatchedQty) : di.dispatchedQty;
      const maxRemainingDispatch = Math.max(0, di.dispatchedQty - di.deliveredQty);
      if (targetQty > maxRemainingDispatch) {
        throw new AppError(400, `Delivered qty for ${di.name} (${targetQty}) exceeds remaining dispatched qty (${maxRemainingDispatch})`, 'EXCEEDS_DISPATCHED_QTY');
      }
      if (targetQty > 0) {
        const oi = order.items.find((x) => String(x.productId) === String(di.productId));
        if (oi) {
          await commitReservedStockAtomic({
            sellerId: order.sellerId,
            productId: oi.productId,
            qty: targetQty,
            actorId: req.user!._id,
            referenceType: 'WholesaleDispatchDelivery',
            referenceId: `${order.orderNumber}-${d.dispatchId}`,
          });
          oi.deliveredQty = (oi.deliveredQty || 0) + targetQty;
        }
        di.deliveredQty += targetQty;
        dispatchReceivedTotal += targetQty;
      }
    }

    if (dispatchReceivedTotal === 0) {
      throw new AppError(400, 'At least one item must have a positive delivered quantity', 'ZERO_DELIVERY_QTY');
    }

    const dispatchFullyDelivered = d.items.every((di) => di.deliveredQty >= di.dispatchedQty);
    d.status = dispatchFullyDelivered ? 'delivered' : 'partially_delivered';
    d.deliveredAt = new Date();
    d.deliveryConfirmation = {
      confirmedByRole: req.user!.activeRole || 'wholesaler',
      confirmedByName: req.user!.fullName,
      confirmedAt: new Date(),
      receiverName: req.body.receiverName,
      receiverContact: req.body.receiverContact,
      otpVerified: req.body.otpVerified,
      receivedQtyTotal: dispatchReceivedTotal,
      remarks: req.body.remarks,
    };
    d.trackingEvents.push({
      eventId: generateRef('EV'),
      eventType: dispatchFullyDelivered ? 'delivered' : 'partially_delivered',
      timestamp: new Date(),
      updatedBy: req.user!._id,
      updatedByName: req.user!.fullName,
      remarks: `Received ${dispatchReceivedTotal} unit(s) by ${req.body.receiverName}`,
      source: 'internal',
    });
    await d.save();

    const totalAccepted = order.items.reduce((s, i) => s + (i.acceptedQty ?? i.quantity), 0);
    const totalDelivered = order.items.reduce((s, i) => s + (i.deliveredQty || 0), 0);
    const orderPartial = totalDelivered < totalAccepted;
    order.status = orderPartial ? 'partially_delivered' : 'delivered';
    order.statusHistory.push({
      status: order.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      actorName: req.user!.fullName,
      note: `${d.dispatchId}: confirmed ${dispatchReceivedTotal} unit(s) (${totalDelivered}/${totalAccepted})`,
    });
    await order.save();

    await Delivery.updateOne(
      { orderId: order._id },
      {
        $set: { status: orderPartial ? 'in_transit' : 'delivered', otpVerified: req.body.otpVerified },
        $push: { timeline: { status: orderPartial ? 'in_transit' : 'delivered', timestamp: new Date(), note: `Confirmed ${d.dispatchId}` } },
      }
    );

    await emitDeliveryEvent({ eventType: orderPartial ? 'delivery.partially_delivered' : 'delivery.delivered', dispatch: d });
    return ok(res, { dispatch: d, order, orderStatus: order.status }, orderPartial ? 'Partial delivery confirmed' : 'Full order delivery confirmed');
  })
);

router.post(
  '/deliveries/:dispatchId/proof',
  authenticate,
  requireRole('wholesaler', 'delivery_partner'),
  validate(
    z.object({
      documentType: z.enum(['photo', 'signature', 'acknowledgement', 'otp', 'other']).default('photo'),
      fileUrl: z.string().trim().min(5).max(500),
      mimeType: z.string().trim().default('image/jpeg'),
      sizeBytes: z.number().int().min(1).max(10_000_000).default(102400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user?.roles.includes('wholesaler') ? await resolveApprovedWholesalerActor(req, 'manage_orders') : null;
    const d = await WholesaleDispatch.findOne({
      ...(actor ? { wholesalerId: actor.wholesaler._id } : {}),
      $or: [
        ...(Types.ObjectId.isValid(String(req.params.dispatchId)) ? [{ _id: req.params.dispatchId }] : []),
        { dispatchId: req.params.dispatchId },
      ],
    });
    if (!d) throw new AppError(404, 'Dispatch record not found', 'DISPATCH_NOT_FOUND');

    const proof = {
      proofId: generateRef('POD'),
      documentType: req.body.documentType,
      fileUrl: req.body.fileUrl,
      mimeType: req.body.mimeType,
      sizeBytes: req.body.sizeBytes,
      uploadedBy: req.user!._id,
      uploadedByName: req.user!.fullName,
      uploadedAt: new Date(),
      verificationStatus: 'uploaded' as const,
    };
    d.proofs.push(proof);
    await d.save();
    await Delivery.updateOne({ orderId: d.orderId }, { $set: { proofUrl: req.body.fileUrl } });

    await emitDeliveryEvent({ eventType: 'delivery.proof_uploaded', dispatch: d });
    return ok(res, { proof, dispatch: d }, 'Proof of delivery uploaded cleanly', 201);
  })
);

router.post(
  '/deliveries/:dispatchId/exception',
  authenticate,
  requireRole('wholesaler', 'delivery_partner'),
  validate(
    z.object({
      reason: z.string().trim().min(3).max(200),
      remarks: z.string().trim().max(400).optional(),
      action: z.enum(['mark_failed', 'reschedule', 'return_to_warehouse']).default('mark_failed'),
      rescheduledAt: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user?.roles.includes('wholesaler') ? await resolveApprovedWholesalerActor(req, 'manage_orders') : null;
    const d = await WholesaleDispatch.findOne({
      ...(actor ? { wholesalerId: actor.wholesaler._id } : {}),
      $or: [
        ...(Types.ObjectId.isValid(String(req.params.dispatchId)) ? [{ _id: req.params.dispatchId }] : []),
        { dispatchId: req.params.dispatchId },
      ],
    });
    if (!d) throw new AppError(404, 'Dispatch record not found', 'DISPATCH_NOT_FOUND');

    d.exceptions.push({
      exceptionId: generateRef('EXC'),
      reason: req.body.reason,
      reportedBy: req.user!._id,
      reportedByName: req.user!.fullName,
      timestamp: new Date(),
      remarks: req.body.remarks,
      resolutionAction: req.body.action,
      ...(req.body.action === 'reschedule' ? { resolvedAt: new Date() } : {}),
    });

    if (req.body.action === 'reschedule') {
      d.status = 'assigned';
      if (req.body.rescheduledAt) d.expectedDeliveryAt = new Date(req.body.rescheduledAt);
    } else if (req.body.action === 'return_to_warehouse') {
      d.status = 'returned_to_warehouse';
    } else {
      d.status = 'failed';
    }
    d.trackingEvents.push({
      eventId: generateRef('EV'),
      eventType: req.body.action === 'reschedule' ? 'delivery_rescheduled' : d.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      updatedByName: req.user!.fullName,
      remarks: `${req.body.reason} (${req.body.action})`,
      source: 'internal',
    });
    await d.save();

    await emitDeliveryEvent({ eventType: req.body.action === 'reschedule' ? 'delivery.rescheduled' : 'delivery.failed', dispatch: d });
    return ok(res, d, `Exception handled (${req.body.action})`);
  })
);

router.get(
  '/deliveries/:dispatchId',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.dispatchId);
    const d = await WholesaleDispatch.findOne({
      $or: [...(Types.ObjectId.isValid(id) ? [{ _id: id }] : []), { dispatchId: id }],
    })
      .populate('buyerId', 'fullName mobile')
      .populate('warehouseId', 'name address pincode')
      .populate('deliveryPartnerId', 'vehicleType vehicleNumber userId')
      .lean();
    if (!d) throw new AppError(404, 'Dispatch record not found', 'NOT_FOUND');

    let allowed = false;
    if (req.user?.roles.includes('wholesaler')) {
      const actor = await resolveApprovedWholesalerActor(req, 'view');
      if (String(actor.wholesaler._id) === String(d.wholesalerId)) allowed = true;
    } else if (String(d.buyerId?._id || d.buyerId) === String(req.user?._id)) {
      allowed = true;
    } else if (req.user?.roles.some((r) => ['super_admin', 'admin', 'delivery_partner'].includes(r))) {
      allowed = true;
    }
    if (!allowed) throw new AppError(403, 'Unauthorized dispatch access', 'FORBIDDEN');

    const [challan, order] = await Promise.all([
      d.challanId ? WholesaleInvoice.findById(d.challanId).lean() : Promise.resolve(null),
      Order.findById(d.orderId).select('orderNumber status totalPaise paymentStatus deliveryAddress items').lean(),
    ]);
    return ok(res, { dispatch: d, challan, order });
  })
);

// 7. Logistics Settings
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getOrCreateLogisticsSettings(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.patch(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      defaultWarehouseId: z.string().optional(),
      dispatchCutoffHour: z.number().int().min(0).max(23).optional(),
      estimatedDaysDefault: z.number().int().min(1).max(30).optional(),
      requireProofOfDelivery: z.boolean().optional(),
      requireOtpConfirmation: z.boolean().optional(),
      allowPartialDelivery: z.boolean().optional(),
      maxFailedAttempts: z.number().int().min(1).max(10).optional(),
      chargePolicy: z.enum(['first_dispatch', 'pro_rata_partial', 'every_dispatch']).optional(),
      serviceablePincodes: z.array(z.string()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const settings = await getOrCreateLogisticsSettings(actor.wholesaler._id);
    if (req.body.defaultWarehouseId && Types.ObjectId.isValid(req.body.defaultWarehouseId)) {
      settings.defaultWarehouseId = new Types.ObjectId(req.body.defaultWarehouseId);
    }
    if (typeof req.body.dispatchCutoffHour === 'number') settings.dispatchCutoffHour = req.body.dispatchCutoffHour;
    if (typeof req.body.estimatedDaysDefault === 'number') settings.estimatedDaysDefault = req.body.estimatedDaysDefault;
    if (typeof req.body.requireProofOfDelivery === 'boolean') settings.requireProofOfDelivery = req.body.requireProofOfDelivery;
    if (typeof req.body.requireOtpConfirmation === 'boolean') settings.requireOtpConfirmation = req.body.requireOtpConfirmation;
    if (typeof req.body.allowPartialDelivery === 'boolean') settings.allowPartialDelivery = req.body.allowPartialDelivery;
    if (typeof req.body.maxFailedAttempts === 'number') settings.maxFailedAttempts = req.body.maxFailedAttempts;
    if (req.body.chargePolicy) settings.chargePolicy = req.body.chargePolicy;
    if (Array.isArray(req.body.serviceablePincodes)) settings.serviceablePincodes = req.body.serviceablePincodes;
    settings.updatedBy = actor.actorId;
    await settings.save();
    return ok(res, settings, 'Logistics settings saved cleanly');
  })
);

export default router;
