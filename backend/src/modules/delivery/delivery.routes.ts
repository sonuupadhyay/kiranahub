import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { DeliveryPartner } from '../../models/Business.js';
import { Delivery, Order } from '../../models/Orders.js';
import { RetailerDeliveryAssignment } from '../../models/RetailerErp.js';
import { UserRole } from '../../models/User.js';
import {
  emitDeliveryRealtimeEvent,
  recordDeliveryFailureAndCreateReturn,
  verifyProofAndCompleteDelivery,
} from '../../services/retailerDeliveryService.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { commitReservedStockAtomic } from '../orders/b2c.routes.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { processOrderDeliveryPromotions } from '../../services/promotionEngine.js';
import { evaluateAndRecognizeOrderCommission } from '../../services/commissions.js';
import { recordCodCollection, syncFinanceForOrder } from '../../services/financeAccounting.js';

const router = Router();

router.post(
  '/register',
  authenticate,
  validate(
    z.object({
      vehicleType: z.enum(['bike', 'scooter', 'mini_truck', 'tempo']).default('bike'),
      vehicleNumber: z.string().min(4),
      licenseNumber: z.string().min(5),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOneAndUpdate(
      { userId: req.user!._id },
      { userId: req.user!._id, ...req.body, verificationStatus: 'pending' },
      { upsert: true, new: true }
    );
    if (!req.user!.roles.includes('delivery_partner')) {
      req.user!.roles.push('delivery_partner');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'delivery_partner' },
      { userId: req.user!._id, role: 'delivery_partner', approvalStatus: 'pending' },
      { upsert: true }
    );
    return ok(res, partner, 'Delivery partner registration submitted', 201);
  })
);

router.use(authenticate, requireRole('delivery_partner'));

router.get(
  '/profile',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Delivery partner profile not found', 'NOT_FOUND');
    return ok(res, partner);
  })
);

router.get(
  '/available',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const coverageOr: Record<string, unknown>[] = [{ pincode: { $in: partner.serviceablePincodes || [] } }];
    if (partner.assignedZoneCodes && partner.assignedZoneCodes.length > 0) {
      coverageOr.push({ zoneCode: { $in: partner.assignedZoneCodes } });
    }
    const jobs = await Delivery.find({
      status: 'unassigned',
      $or: coverageOr,
    })
      .populate('orderId', 'orderNumber orderType totalPaise paymentMode')
      .sort({ createdAt: -1 });
    return ok(res, jobs);
  })
);

router.get(
  '/my-jobs',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const jobs = await Delivery.find({ deliveryPartnerId: partner._id })
      .populate('orderId', 'orderNumber orderType totalPaise paymentMode status')
      .sort({ createdAt: -1 });
    return ok(res, jobs);
  })
);

router.patch(
  '/availability',
  validate(z.object({ availabilityStatus: z.enum(['available', 'busy', 'offline', 'on_break']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    if (partner.employmentStatus && partner.employmentStatus !== 'active') {
      throw new AppError(403, `Cannot change availability while status is ${partner.employmentStatus}`);
    }
    partner.availabilityStatus = req.body.availabilityStatus;
    partner.isAvailable = req.body.availabilityStatus === 'available';
    partner.availabilityUpdatedAt = new Date();
    partner.lastActiveAt = new Date();
    await partner.save();
    if (partner.shopId) {
      await emitDeliveryRealtimeEvent('delivery:staff-availability-updated', partner.shopId, {
        staffId: String(partner._id),
        availabilityStatus: partner.availabilityStatus,
      });
    }
    return ok(res, partner, 'Availability updated');
  })
);

router.post(
  '/:id/accept',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');

    const candidate = await Delivery.findById(req.params.id).lean();
    if (!candidate) throw new AppError(404, 'Delivery job not found', 'NOT_FOUND');
    const pinAllowed = (partner.serviceablePincodes || []).includes(candidate.pincode);
    const zoneAllowed = Boolean(candidate.zoneCode && (partner.assignedZoneCodes || []).includes(candidate.zoneCode));
    const storeAssignedToMe = candidate.status === 'assigned' && String(candidate.deliveryPartnerId) === String(partner._id);
    if (!pinAllowed && !zoneAllowed && !storeAssignedToMe) {
      throw new AppError(
        403,
        `Delivery PIN ${candidate.pincode} is outside your approved service coverage`,
        'OUTSIDE_SERVICE_COVERAGE'
      );
    }

    const job = await Delivery.findOneAndUpdate(
      {
        _id: req.params.id,
        $or: [
          { status: 'unassigned' },
          { status: 'assigned', deliveryPartnerId: partner._id },
        ],
      },
      {
        deliveryPartnerId: partner._id,
        status: 'accepted',
        assignmentStatus: 'accepted',
        acceptedAt: new Date(),
        $push: { timeline: { status: 'accepted', timestamp: new Date(), note: `Accepted by ${req.user!.fullName}` } },
      },
      { new: true }
    );
    if (!job) throw new AppError(409, 'Delivery already claimed or unavailable', 'ALREADY_ASSIGNED');

    await RetailerDeliveryAssignment.updateMany(
      { orderId: job.orderId, deliveryPartnerId: partner._id, status: 'assigned' },
      {
        $set: { status: 'accepted', respondedAt: new Date() },
        $push: { history: { action: 'accepted', partnerId: partner._id, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: new Date() } },
      }
    );

    const ord = await Order.findById(job.orderId).select('_id orderNumber buyerId sellerId').lean();
    if (ord) {
      await notificationService.dispatch({
        userId: ord.buyerId,
        event: 'DELIVERY_ASSIGNED',
        title: `Delivery Partner Assigned for ${ord.orderNumber}`,
        message: `${req.user!.fullName} has accepted delivery for your order.`,
        dedupeKey: `dlv_assign_${job._id}_${partner._id}`,
        metadata: { orderId: String(ord._id), orderNumber: ord.orderNumber },
      });
      await emitDeliveryRealtimeEvent(
        'delivery:assignment-accepted',
        ord.sellerId,
        { orderId: String(ord._id), orderNumber: ord.orderNumber, partnerName: req.user!.fullName },
        [String(ord.buyerId)]
      );
    }
    return ok(res, job, 'Delivery accepted');
  })
);

router.post(
  '/:id/reject',
  validate(z.object({ reason: z.string().min(3).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const job = await Delivery.findOne({ _id: req.params.id, deliveryPartnerId: partner._id });
    if (!job) throw new AppError(404, 'Assigned delivery job not found', 'NOT_FOUND');
    if (!['assigned', 'accepted'].includes(job.status)) {
      throw new AppError(400, 'Cannot reject delivery after pickup');
    }

    const now = new Date();
    job.status = 'unassigned';
    job.assignmentStatus = 'rejected';
    job.deliveryPartnerId = undefined;
    job.timeline.push({ status: 'rejected', timestamp: now, note: `Rejected by ${req.user!.fullName}: ${req.body.reason}` });
    await job.save();

    await RetailerDeliveryAssignment.updateMany(
      { orderId: job.orderId, deliveryPartnerId: partner._id, status: { $in: ['assigned', 'accepted'] } },
      {
        $set: { status: 'rejected', rejectionReason: req.body.reason, respondedAt: now },
        $push: { history: { action: 'rejected', partnerId: partner._id, reason: req.body.reason, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: now } },
      }
    );

    const activeLeft = await RetailerDeliveryAssignment.countDocuments({
      deliveryPartnerId: partner._id,
      status: { $in: ['assigned', 'accepted'] },
    });
    if (activeLeft === 0 && partner.employmentStatus === 'active') {
      partner.availabilityStatus = 'available';
      partner.isAvailable = true;
      partner.currentDeliveryId = undefined;
      partner.currentOrderId = undefined;
      await partner.save();
    }

    await emitDeliveryRealtimeEvent('delivery:assignment-rejected', job.sellerId, {
      orderId: String(job.orderId),
      deliveryId: String(job._id),
      partnerId: String(partner._id),
      reason: req.body.reason,
    });
    return ok(res, job, 'Assignment rejected');
  })
);

router.post(
  '/:id/location',
  validate(
    z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracyMeters: z.number().min(0).optional(),
      source: z.enum(['device_gps', 'browser_geolocation']).default('browser_geolocation'),
      consentGiven: z.boolean(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.body.consentGiven) {
      throw new AppError(400, 'Explicit staff location-sharing consent is required', 'LOCATION_CONSENT_REQUIRED');
    }
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const job = await Delivery.findOne({ _id: req.params.id, deliveryPartnerId: partner._id });
    if (!job) throw new AppError(404, 'Delivery job not found', 'NOT_FOUND');
    if (['delivered', 'failed'].includes(job.status)) {
      throw new AppError(400, 'Location tracking stops automatically after delivery completes or fails.', 'TRACKING_CLOSED');
    }

    const now = new Date();
    job.latestLocation = {
      lat: req.body.lat,
      lng: req.body.lng,
      accuracyMeters: req.body.accuracyMeters,
      capturedAt: now,
      source: req.body.source,
      consentGiven: true,
    };
    job.locationHistory = [...(job.locationHistory || []).slice(-49), { lat: req.body.lat, lng: req.body.lng, accuracyMeters: req.body.accuracyMeters, capturedAt: now, recordedBy: req.user!._id }];
    await job.save();

    await emitDeliveryRealtimeEvent(
      'delivery:location-updated',
      job.sellerId,
      { orderId: String(job.orderId), deliveryId: String(job._id), latestLocation: job.latestLocation },
      [String(job.buyerId)]
    );
    return ok(res, job.latestLocation, 'Verified device location recorded');
  })
);

router.post(
  '/:id/fail',
  validate(
    z.object({
      failureReason: z.enum(['customer_unavailable', 'incorrect_address', 'customer_refused', 'customer_not_reachable', 'area_inaccessible', 'other']),
      failureNotes: z.string().max(300).optional(),
      failureProofUrl: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const job = await Delivery.findOne({ _id: req.params.id, deliveryPartnerId: partner._id });
    if (!job) throw new AppError(404, 'Delivery job not found');
    const result = await recordDeliveryFailureAndCreateReturn({
      orderId: String(job.orderId),
      deliveryPartnerId: partner._id,
      ...req.body,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, 'Delivery failure recorded');
  })
);

router.post(
  '/:id/verify-pod',
  validate(
    z.object({
      verificationMethod: z.enum(['customer_otp', 'delivery_photo', 'customer_signature', 'authorized_recipient']).default('customer_otp'),
      otpCode: z.string().optional(),
      proofImageUrl: z.string().optional(),
      signatureDataUrl: z.string().optional(),
      recipientName: z.string().optional(),
      notes: z.string().max(300).optional(),
      collectedCodAmountPaise: z.number().int().min(0).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const job = await Delivery.findOne({ _id: req.params.id, deliveryPartnerId: partner._id });
    if (!job) throw new AppError(404, 'Delivery job not found');
    const result = await verifyProofAndCompleteDelivery({
      orderId: String(job.orderId),
      deliveryPartnerId: partner._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: 'delivery_partner',
      ...req.body,
    });
    return ok(res, result, 'Proof of Delivery verified and order delivered');
  })
);

router.patch(
  '/:id/status',
  validate(
    z.object({
      status: z.enum(['picked_up', 'in_transit', 'delivered', 'failed']),
      proofUrl: z.string().optional(),
      note: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await DeliveryPartner.findOne({ userId: req.user!._id });
    if (!partner) throw new AppError(404, 'Partner not found');
    const job = await Delivery.findOne({ _id: req.params.id, deliveryPartnerId: partner._id });
    if (!job) throw new AppError(404, 'Delivery job not found', 'NOT_FOUND');

    job.status = req.body.status;
    if (req.body.proofUrl) job.proofUrl = req.body.proofUrl;
    job.timeline.push({ status: req.body.status, timestamp: new Date(), note: req.body.note });
    await job.save();

    const order = await Order.findById(job.orderId);
    if (order) {
      const prevOrderStatus = order.status;
      if (req.body.status === 'picked_up') order.status = 'dispatched';
      if (req.body.status === 'in_transit') order.status = 'out_for_delivery';
      if (req.body.status === 'delivered') {
        if (order.status !== 'delivered' && order.stockStatus !== 'committed') {
          for (const item of order.items) {
            await commitReservedStockAtomic({
              sellerId: order.sellerId,
              productId: item.productId,
              variantId: item.variantId,
              qty: item.quantity,
              orderId: order._id,
              actorId: req.user!._id,
              actorName: req.user!.fullName,
              referenceType: 'DeliveryCompleted',
              referenceId: order.orderNumber,
            });
          }
          order.stockStatus = 'committed';
          partner.totalDeliveries += 1;
          partner.totalEarningsPaise += job.partnerEarningPaise;
          await partner.save();
        }
        order.status = 'delivered';
        order.deliveredAt = order.deliveredAt || new Date();
        if (order.paymentMode === 'cash') {
          order.paymentStatus = 'paid';
          order.codCollectedPaise = order.totalPaise;
          order.codCollectedAt = new Date();
          order.codCollectedBy = req.user!._id;
        }
      }
      order.statusHistory.push({
        previousStatus: prevOrderStatus,
        status: order.status,
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: 'delivery_partner',
        note: req.body.note || `Delivery update: ${req.body.status.replace(/_/g, ' ')}`,
      });
      await order.save();
      if (req.body.status === 'delivered') {
        await processOrderDeliveryPromotions(order);
        await evaluateAndRecognizeOrderCommission({
          orderId: order._id,
          eventType: 'order_delivered',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
        if (order.paymentMode === 'cash') {
          await recordCodCollection({
            orderId: order._id,
            collectedAmountPaise: order.totalPaise,
            deliveryPartnerId: req.user!._id,
            deliveryPartnerName: req.user!.fullName,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
          });
        } else {
          await syncFinanceForOrder(order._id);
        }
      } else if (req.body.status === 'picked_up') {
        await evaluateAndRecognizeOrderCommission({
          orderId: order._id,
          eventType: 'order_dispatched',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
      }
      await notificationService.dispatch({
        userId: order.buyerId,
        event: 'DELIVERY_UPDATE',
        title: `Order ${order.orderNumber} ${req.body.status.replace(/_/g, ' ')}`,
        message: req.body.note || `Delivery status is now ${req.body.status}`,
        dedupeKey: `dlv_st_${job._id}_${req.body.status}_${job.timeline.length}`,
        metadata: { orderId: String(order._id), orderNumber: order.orderNumber, status: req.body.status },
      });
      await publishDomainEvent({
        eventType: req.body.status === 'delivered' ? 'ORDER_DELIVERED' : 'ORDER_DISPATCHED',
        aggregateType: 'Delivery',
        aggregateId: String(order._id),
        payload: { orderId: String(order._id), orderNumber: order.orderNumber, status: order.status, deliveryStatus: req.body.status },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(order.buyerId)],
      });
      await publishDomainEvent({
        eventType: 'order:tracking_updated',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderId: String(order._id), orderNumber: order.orderNumber, status: order.status, deliveryStatus: req.body.status },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(order.buyerId)],
      });
      await publishDomainEvent({
        eventType:
          req.body.status === 'delivered'
            ? 'b2c-order:delivered'
            : req.body.status === 'in_transit'
              ? 'b2c-order:out-for-delivery'
              : 'b2c-order:updated',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: {
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          shopId: String(order.sellerId),
          status: order.status,
          deliveryStatus: req.body.status,
        },
        targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'customer', 'delivery_partner'],
        targetUserIds: [String(order.buyerId)],
      });
    }

    return ok(res, job, 'Delivery status updated');
  })
);

export default router;
