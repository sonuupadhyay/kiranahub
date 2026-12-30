import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { RetailerOrderSettings, RetailerPermission } from '../../models/RetailerErp.js';
import {
  acceptB2cOrder,
  assignDeliveryPartnerB2cOrder,
  cancelB2cOrderByRetailer,
  completeDeliveryB2cOrder,
  generateOrderInvoiceSnapshot,
  getOrCreateOrderSettings,
  getRetailerB2cOrderDashboard,
  getRetailerB2cOrderDetail,
  getRetailerB2cOrderReports,
  initiateB2cRefund,
  inspectAndResolveB2cReturn,
  listEligibleDeliveryPartners,
  listRetailerB2cOrders,
  listRetailerB2cRefunds,
  listRetailerB2cReturns,
  markOutForDeliveryB2cOrder,
  markPackedB2cOrder,
  markReadyForPickupB2cOrder,
  OrderActorContext,
  processB2cRefundAction,
  rejectB2cOrder,
  reviewB2cReturnRequest,
  startProcessingB2cOrder,
} from '../../services/retailerB2cOrderService.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

async function resolveOrderActor(
  req: AuthenticatedRequest,
  allowedAny: RetailerPermission[]
): Promise<OrderActorContext> {
  const ctx = await resolveRetailerShopAccess(req.user!._id, allowedAny);
  return {
    actorId: req.user!._id,
    actorName: req.user!.fullName,
    actorRole: ctx.roleCode,
    shopId: ctx.shop._id,
  };
}

export function createRetailerB2cOrdersRouter() {
  const router = Router();
  router.use(requireRole('retail_shopkeeper', 'super_admin', 'admin'));

  // 1. Live B2C Order Dashboard KPIs + 10 Charts + Date Presets
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage', 'dashboard.view']);
      const data = await getRetailerB2cOrderDashboard({
        shopId: actor.shopId,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 2. Paginated / Filtered B2C Order Listing across all lifecycle sections
  router.get(
    '/',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage']);
      const data = await listRetailerB2cOrders({
        shopId: actor.shopId,
        section: typeof req.query.section === 'string' ? req.query.section : 'all',
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        paymentMode: typeof req.query.paymentMode === 'string' ? req.query.paymentMode : undefined,
        paymentStatus: typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
        fulfillmentType: typeof req.query.fulfillmentType === 'string' ? req.query.fulfillmentType : undefined,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined,
        sortDir: typeof req.query.sortDir === 'string' ? req.query.sortDir : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  // 3. Eligible Delivery Partners Directory
  router.get(
    '/delivery-partners',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage', 'delivery.manage']);
      const partners = await listEligibleDeliveryPartners({
        shopId: actor.shopId,
        pincode: typeof req.query.pincode === 'string' ? req.query.pincode : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return ok(res, partners);
    })
  );

  // 4. Returns & Inspection Queue
  router.get(
    '/returns',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage', 'refunds.manage']);
      const items = await listRetailerB2cReturns({
        shopId: actor.shopId,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return ok(res, items);
    })
  );

  router.post(
    '/returns/:returnId/review',
    validate(
      z.object({
        action: z.enum(['approve', 'reject', 'schedule_pickup', 'mark_received']),
        reason: z.string().max(500).optional(),
        notes: z.string().max(500).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'refunds.manage']);
      const ret = await reviewB2cReturnRequest({
        actor,
        returnId: String(req.params.returnId),
        action: req.body.action,
        reason: req.body.reason,
        notes: req.body.notes,
      });
      return ok(res, ret, 'Return request updated');
    })
  );

  router.post(
    '/returns/:returnId/inspect',
    validate(
      z.object({
        inspections: z
          .array(
            z.object({
              productId: z.string().min(1),
              conditionVerified: z.enum(['sealed_good', 'opened_good', 'damaged', 'expired']),
              resalableQty: z.number().int().min(0),
              damagedQty: z.number().int().min(0),
            })
          )
          .default([]),
        initiateRefund: z.boolean().optional(),
        refundAmountPaise: z.number().int().min(0).optional(),
        notes: z.string().max(500).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'inventory.manage', 'refunds.manage']);
      const result = await inspectAndResolveB2cReturn({
        actor,
        returnId: String(req.params.returnId),
        inspections: req.body.inspections,
        initiateRefund: req.body.initiateRefund,
        refundAmountPaise: req.body.refundAmountPaise,
        notes: req.body.notes,
      });
      return ok(res, result, 'Return inspection completed');
    })
  );

  // 5. Refund Management
  router.get(
    '/refunds',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'refunds.manage', 'finance.view']);
      const items = await listRetailerB2cRefunds(
        actor.shopId,
        typeof req.query.status === 'string' ? req.query.status : undefined
      );
      return ok(res, items);
    })
  );

  router.post(
    '/refunds',
    validate(
      z.object({
        orderId: z.string().min(1),
        amountPaise: z.number().int().positive(),
        reason: z.string().min(4).max(500),
        idempotencyKey: z.string().min(4).max(120),
        returnId: z.string().optional(),
        category: z
          .enum([
            'full_refund',
            'partial_refund',
            'approved_return_refund',
            'cancelled_order_refund',
            'duplicate_payment_refund',
            'manual_adjustment',
          ])
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['refunds.manage', 'finance.manage']);
      const refund = await initiateB2cRefund({
        actor,
        orderId: req.body.orderId,
        amountPaise: req.body.amountPaise,
        reason: req.body.reason,
        idempotencyKey: req.body.idempotencyKey,
        returnId: req.body.returnId,
        category: req.body.category,
      });
      return ok(res, refund, 'Refund initiated', 201);
    })
  );

  router.post(
    '/refunds/:refundId/action',
    validate(
      z.object({
        action: z.enum(['approve', 'reject', 'process_gateway', 'confirm_manual', 'credit_wallet', 'mark_failed']),
        manualReference: z.string().max(120).optional(),
        reason: z.string().max(500).optional(),
        notes: z.string().max(500).optional(),
        simulateOutcome: z.enum(['successful', 'failed']).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['refunds.manage', 'finance.manage']);
      const refund = await processB2cRefundAction({
        actor,
        refundId: String(req.params.refundId),
        action: req.body.action,
        manualReference: req.body.manualReference,
        reason: req.body.reason,
        notes: req.body.notes,
        simulateOutcome: req.body.simulateOutcome,
      });
      return ok(res, refund, `Refund updated to ${refund.status}`);
    })
  );

  // 6. Order Reports
  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'reports.view', 'finance.view']);
      const data = await getRetailerB2cOrderReports({
        shopId: actor.shopId,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        reportType: typeof req.query.reportType === 'string' ? req.query.reportType : undefined,
      });
      return ok(res, data);
    })
  );

  // 7. Order Settings
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage', 'settings.manage']);
      const settings = await getOrCreateOrderSettings(actor.shopId);
      return ok(res, settings);
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        autoAcceptOrders: z.boolean().optional(),
        autoAssignDelivery: z.boolean().optional(),
        defaultPrepTimeMins: z.number().int().min(5).max(240).optional(),
        requirePickupCode: z.boolean().optional(),
        requireDeliveryOtp: z.boolean().optional(),
        requireProofOfDelivery: z.boolean().optional(),
        allowCancellationBeforeStatuses: z.array(z.string()).optional(),
        returnWindowDays: z.number().int().min(0).max(30).optional(),
        codEnabled: z.boolean().optional(),
        maxCodAmountPaise: z.number().int().min(0).optional(),
        soundAlertEnabled: z.boolean().optional(),
        notifyOnNewOrder: z.boolean().optional(),
        notifyOnReturn: z.boolean().optional(),
        orderPrefix: z.string().min(2).max(10).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['settings.manage', 'orders.b2c.manage']);
      const settings = await RetailerOrderSettings.findOneAndUpdate(
        { shopId: actor.shopId },
        {
          $set: {
            ...req.body,
            updatedBy: actor.actorId,
          },
          $setOnInsert: { shopId: actor.shopId },
        },
        { upsert: true, new: true }
      );
      return ok(res, settings, 'Order settings saved');
    })
  );

  // 8. Order Detail & Immutable Invoice Snapshot
  router.get(
    '/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage']);
      const detail = await getRetailerB2cOrderDetail(actor.shopId, String(req.params.id));
      return ok(res, detail);
    })
  );

  router.get(
    '/:id/invoice',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.view', 'orders.b2c.manage', 'finance.view']);
      const invoice = await generateOrderInvoiceSnapshot(actor.shopId, String(req.params.id));
      return ok(res, invoice);
    })
  );

  // 9. Lifecycle Transitions
  router.post(
    '/:id/accept',
    validate(z.object({ note: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.accept', 'orders.b2c.manage']);
      const order = await acceptB2cOrder({
        actor,
        orderId: String(req.params.id),
        note: req.body.note,
      });
      return ok(res, order, 'Order accepted');
    })
  );

  router.post(
    '/:id/reject',
    validate(z.object({ reason: z.string().min(4).max(500) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.reject', 'orders.b2c.manage']);
      const result = await rejectB2cOrder({
        actor,
        orderId: String(req.params.id),
        reason: req.body.reason,
      });
      return ok(res, result, 'Order rejected');
    })
  );

  router.post(
    '/:id/processing',
    validate(z.object({ note: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.status', 'orders.b2c.manage']);
      const order = await startProcessingB2cOrder({
        actor,
        orderId: String(req.params.id),
        note: req.body.note,
      });
      return ok(res, order, 'Order moved to processing');
    })
  );

  router.post(
    '/:id/packed',
    validate(
      z.object({
        packageCount: z.number().int().min(1).max(100).optional(),
        packagingType: z.string().max(80).optional(),
        weightKg: z.number().min(0).optional(),
        dimensionsCm: z.string().max(80).optional(),
        packagingNotes: z.string().max(400).optional(),
        itemChecks: z
          .array(
            z.object({
              productId: z.string().min(1),
              verifiedQty: z.number().int().min(1),
            })
          )
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'packaging.manage']);
      const order = await markPackedB2cOrder({
        actor,
        orderId: String(req.params.id),
        ...req.body,
      });
      return ok(res, order, 'Order packed & verified');
    })
  );

  router.post(
    '/:id/ready-for-pickup',
    validate(z.object({ note: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'packaging.manage']);
      const order = await markReadyForPickupB2cOrder({
        actor,
        orderId: String(req.params.id),
        note: req.body.note,
      });
      return ok(res, order, 'Order marked ready for pickup');
    })
  );

  router.post(
    '/:id/assign-delivery',
    validate(
      z.object({
        deliveryPartnerId: z.string().min(1),
        notes: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'delivery.manage']);
      const result = await assignDeliveryPartnerB2cOrder({
        actor,
        orderId: String(req.params.id),
        deliveryPartnerId: req.body.deliveryPartnerId,
        notes: req.body.notes,
      });
      return ok(res, result, 'Delivery partner assigned');
    })
  );

  router.post(
    '/:id/out-for-delivery',
    validate(
      z.object({
        riderName: z.string().max(120).optional(),
        note: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'delivery.manage']);
      const order = await markOutForDeliveryB2cOrder({
        actor,
        orderId: String(req.params.id),
        riderName: req.body.riderName,
        note: req.body.note,
      });
      return ok(res, order, 'Order marked out for delivery');
    })
  );

  router.post(
    '/:id/delivered',
    validate(
      z.object({
        otpCode: z.string().max(12).optional(),
        pickupCode: z.string().max(12).optional(),
        proofUrl: z.string().max(500).optional(),
        recipientName: z.string().max(120).optional(),
        collectedCodAmountPaise: z.number().int().min(0).optional(),
        notes: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage', 'delivery.manage']);
      const order = await completeDeliveryB2cOrder({
        actor,
        orderId: String(req.params.id),
        ...req.body,
      });
      return ok(res, order, 'Order delivered and completed');
    })
  );

  router.post(
    '/:id/cancel',
    validate(z.object({ reason: z.string().min(4).max(500) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveOrderActor(req, ['orders.b2c.manage']);
      const result = await cancelB2cOrderByRetailer({
        actor,
        orderId: String(req.params.id),
        reason: req.body.reason,
      });
      return ok(res, result, 'Order cancelled');
    })
  );

  return router;
}

export default createRetailerB2cOrdersRouter;
