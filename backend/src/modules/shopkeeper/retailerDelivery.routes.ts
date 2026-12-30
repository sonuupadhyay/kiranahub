import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { DeliveryPartner, Shop } from '../../models/Business.js';
import { Delivery, DeliverySlotReservation, Order } from '../../models/Orders.js';
import { Notification } from '../../models/Platform.js';
import {
  RetailerDeliveryAssignment,
  RetailerDeliveryChargeRule,
  RetailerDeliveryProof,
  RetailerDeliveryReturn,
  RetailerDeliverySlot,
} from '../../models/RetailerErp.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { getDynamicDeliverySlots } from '../../services/checkoutService.js';
import {
  assignOrderToDeliveryStaff,
  calculateDynamicRetailerDeliveryFee,
  cancelOrderDeliveryAssignment,
  emitDeliveryRealtimeEvent,
  generateAndNotifyPickupReady,
  generateSecureDeliveryOtp,
  getAdminDeliveryPolicy,
  getDeliveryDashboardSnapshot,
  getOrCreateRetailerDeliverySettings,
  listStoreDeliveryStaff,
  progressFailedOrReturnDelivery,
  reassignOrderDeliveryStaff,
  recordDeliveryFailureAndCreateReturn,
  registerRetailerDeliveryStaff,
  resolveDeliveryDateWindow,
  suggestBestDeliveryStaffForOrder,
  updateRetailerDeliveryStaff,
  verifyAndCompleteStorePickup,
  verifyProofAndCompleteDelivery,
} from '../../services/retailerDeliveryService.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

export function createRetailerDeliveryRouter() {
  const router = Router();

  // 1. Delivery Dashboard (16 KPIs + 8 Charts + 8 Date Presets)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const data = await getDeliveryDashboardSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      return ok(res, data);
    })
  );

  // 2-6. Delivery Staff Directory, Profile, Create, Edit, Activate/Deactivate/Availability
  router.get(
    '/staff',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const filter = (String(req.query.filter || 'all') as 'all' | 'active' | 'inactive' | 'available' | 'suspended');
      const staff = await listStoreDeliveryStaff({
        shopId: shop._id,
        filter,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      return ok(res, staff);
    })
  );

  router.get(
    '/staff/:staffId/profile',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const partner = await DeliveryPartner.findOne({ _id: req.params.staffId, shopId: shop._id })
        .populate('userId', 'fullName mobile email isActive')
        .lean();
      if (!partner) throw new AppError(404, 'Delivery staff profile not found', 'STAFF_NOT_FOUND');

      const [deliveries, assignments] = await Promise.all([
        Delivery.find({ deliveryPartnerId: partner._id, sellerId: shop._id })
          .populate('orderId', 'orderNumber totalPaise status deliveryAddress createdAt deliveredAt')
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
        RetailerDeliveryAssignment.find({ deliveryPartnerId: partner._id, shopId: shop._id })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
      ]);

      return ok(res, { staff: partner, deliveries, assignments });
    })
  );

  router.post(
    '/staff',
    validate(
      z.object({
        fullName: z.string().min(2).max(100),
        mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter valid 10-digit Indian mobile number'),
        email: z.string().email().optional().or(z.literal('')),
        password: z.string().min(6).optional(),
        profilePhotoUrl: z.string().optional(),
        gender: z.string().max(20).optional(),
        address: z.string().max(300).optional(),
        city: z.string().max(80).optional(),
        state: z.string().max(80).optional(),
        pincode: z.string().regex(/^\d{6}$/).optional(),
        emergencyContact: z.string().max(20).optional(),
        vehicleType: z.enum(['bike', 'scooter', 'mini_truck', 'tempo', 'bicycle', 'van']).default('bike'),
        vehicleNumber: z.string().min(4).max(20),
        licenseNumber: z.string().min(5).max(30),
        licenseExpiryDate: z.string().optional(),
        serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const staff = await registerRetailerDeliveryStaff({
        shop,
        actorId: req.user!._id,
        ...req.body,
        email: req.body.email || undefined,
      });
      await recordAudit({
        actorId: req.user!._id,
        actorRole: 'retailer',
        action: 'RETAILER_DELIVERY_STAFF_CREATED',
        resourceType: 'DeliveryPartner',
        resourceId: String(staff._id),
        details: { fullName: req.body.fullName, mobile: req.body.mobile },
        req,
      });
      return ok(res, staff, 'Delivery staff registered and linked to store', 201);
    })
  );

  router.put(
    '/staff/:staffId',
    validate(
      z.object({
        fullName: z.string().min(2).max(100).optional(),
        email: z.string().email().optional(),
        profilePhotoUrl: z.string().optional(),
        gender: z.string().max(20).optional(),
        address: z.string().max(300).optional(),
        city: z.string().max(80).optional(),
        state: z.string().max(80).optional(),
        pincode: z.string().regex(/^\d{6}$/).optional(),
        emergencyContact: z.string().max(20).optional(),
        vehicleType: z.enum(['bike', 'scooter', 'mini_truck', 'tempo', 'bicycle', 'van']).optional(),
        vehicleNumber: z.string().min(4).max(20).optional(),
        licenseNumber: z.string().min(5).max(30).optional(),
        serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
        employmentStatus: z.enum(['active', 'inactive', 'suspended']).optional(),
        availabilityStatus: z.enum(['available', 'busy', 'offline', 'on_break', 'inactive', 'suspended']).optional(),
        suspensionReason: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const updated = await updateRetailerDeliveryStaff({
        shopId: shop._id,
        staffId: String(req.params.staffId),
        patch: req.body,
      });
      return ok(res, updated, 'Delivery staff updated');
    })
  );

  router.patch(
    '/staff/:staffId/availability',
    validate(
      z.object({
        availabilityStatus: z.enum(['available', 'busy', 'offline', 'on_break']),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const updated = await updateRetailerDeliveryStaff({
        shopId: shop._id,
        staffId: String(req.params.staffId),
        patch: { availabilityStatus: req.body.availabilityStatus },
      });
      return ok(res, updated, `Availability updated to ${req.body.availabilityStatus}`);
    })
  );

  router.delete(
    '/staff/:staffId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const partner = await DeliveryPartner.findOne({ _id: req.params.staffId, shopId: shop._id });
      if (!partner) throw new AppError(404, 'Delivery staff not found');
      const [delivCount, assignCount] = await Promise.all([
        Delivery.countDocuments({ deliveryPartnerId: partner._id }),
        RetailerDeliveryAssignment.countDocuments({ deliveryPartnerId: partner._id }),
      ]);
      if (delivCount > 0 || assignCount > 0) {
        throw new AppError(
          400,
          'Cannot delete delivery staff linked to historical deliveries or assignments. Deactivate staff instead.',
          'STAFF_HAS_HISTORY'
        );
      }
      await DeliveryPartner.deleteOne({ _id: partner._id });
      return ok(res, { deleted: true }, 'Delivery staff removed');
    })
  );

  // 7-8. Delivery Assignment, Reassignment, Suggestions & Assignment History
  router.get(
    '/orders/awaiting-assignment',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, permissions, isOwner } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const canSeeSensitive = isOwner || permissions.includes('customers.sensitive');

      const [orders, deliveries, availableStaff] = await Promise.all([
        Order.find({
          orderType: 'b2c',
          sellerType: 'shop',
          sellerId: shop._id,
          fulfillmentType: { $ne: 'store_pickup' },
          status: { $in: ['accepted', 'processing', 'packed', 'ready_for_pickup', 'ready_for_dispatch', 'out_for_delivery'] },
        })
          .populate('buyerId', 'fullName mobile')
          .sort({ createdAt: -1 })
          .limit(100)
          .lean(),
        Delivery.find({ sellerId: shop._id, orderType: 'b2c' })
          .populate('deliveryPartnerId', 'fullName mobile vehicleNumber availabilityStatus')
          .lean(),
        listStoreDeliveryStaff({ shopId: shop._id, filter: 'available' }),
      ]);

      const delivByOrder = new Map(deliveries.map((d) => [String(d.orderId), d]));
      const rows = orders.map((o) => {
        const cust = o.buyerId as unknown as { fullName?: string; mobile?: string } | undefined;
        const d = delivByOrder.get(String(o._id));
        return {
          ...o,
          customerName: o.deliveryAddress?.recipientName || cust?.fullName || 'Customer',
          customerMobile: canSeeSensitive
            ? o.deliveryAddress?.mobile || cust?.mobile || ''
            : String(o.deliveryAddress?.mobile || cust?.mobile || '').replace(/.(?=.{4})/g, '*'),
          deliveryRecord: d || null,
        };
      });

      return ok(res, { orders: rows, availableStaff });
    })
  );

  router.get(
    '/orders/:orderId/suggest-staff',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const ranked = await suggestBestDeliveryStaffForOrder(shop, String(req.params.orderId));
      return ok(res, ranked);
    })
  );

  router.post(
    '/assignments',
    validate(
      z.object({
        orderId: z.string(),
        deliveryPartnerId: z.string().optional(),
        assignmentMethod: z.enum(['manual', 'suggested', 'auto']).default('manual'),
        notes: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      let targetPartnerId = req.body.deliveryPartnerId;
      if (!targetPartnerId && (req.body.assignmentMethod === 'auto' || req.body.assignmentMethod === 'suggested')) {
        const ranked = await suggestBestDeliveryStaffForOrder(shop, req.body.orderId);
        if (!ranked.length) {
          throw new AppError(400, 'No eligible available delivery staff found for auto/suggested assignment.', 'NO_STAFF_AVAILABLE');
        }
        targetPartnerId = String(ranked[0]._id);
      }
      if (!targetPartnerId) {
        throw new AppError(400, 'Please select a delivery staff member.', 'PARTNER_REQUIRED');
      }

      const result = await assignOrderToDeliveryStaff({
        shop,
        orderId: req.body.orderId,
        deliveryPartnerId: targetPartnerId,
        assignmentMethod: req.body.assignmentMethod,
        notes: req.body.notes,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });

      return ok(res, result, 'Order assigned to delivery staff', 201);
    })
  );

  router.post(
    '/assignments/:orderId/reassign',
    validate(
      z.object({
        newDeliveryPartnerId: z.string(),
        reason: z.string().min(3).max(300),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await reassignOrderDeliveryStaff({
        shop,
        orderId: String(req.params.orderId),
        newDeliveryPartnerId: req.body.newDeliveryPartnerId,
        reason: req.body.reason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, result, 'Delivery reassigned cleanly');
    })
  );

  router.post(
    '/assignments/:orderId/cancel',
    validate(z.object({ reason: z.string().min(3).max(300) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const cancelled = await cancelOrderDeliveryAssignment({
        shopId: shop._id,
        orderId: String(req.params.orderId),
        reason: req.body.reason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, cancelled, 'Assignment cancelled and rider released');
    })
  );

  router.get(
    '/assignments/history',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const history = await RetailerDeliveryAssignment.find({ shopId: shop._id })
        .populate('deliveryPartnerId', 'fullName mobile vehicleNumber')
        .populate('previousPartnerId', 'fullName vehicleNumber')
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();
      return ok(res, history);
    })
  );

  // 9. Delivery Charges Rules & Calculator Preview
  router.get(
    '/charges',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const [rules, policy, settings] = await Promise.all([
        RetailerDeliveryChargeRule.find({ shopId: shop._id }).sort({ priority: 1, createdAt: -1 }).lean(),
        getAdminDeliveryPolicy(),
        getOrCreateRetailerDeliverySettings(shop._id),
      ]);
      return ok(res, { rules, policy, shopDefaults: { deliveryFeePaise: shop.deliveryFeePaise, freeDeliveryAbovePaise: shop.freeDeliveryAbovePaise, pickupFeePaise: settings.pickupFeePaise } });
    })
  );

  router.post(
    '/charges',
    validate(
      z.object({
        chargeName: z.string().min(2).max(120),
        chargeType: z.enum(['fixed', 'distance_based', 'order_value_based', 'free_above', 'pincode_based', 'area_based', 'pickup_charge']),
        pincode: z.string().optional(),
        areaName: z.string().optional(),
        minOrderPaise: z.number().int().min(0).default(0),
        maxOrderPaise: z.number().int().min(0).optional(),
        minDistanceKm: z.number().min(0).default(0),
        maxDistanceKm: z.number().min(0).optional(),
        baseChargePaise: z.number().int().min(0).default(0),
        perKmChargePaise: z.number().int().min(0).default(0),
        minChargePaise: z.number().int().min(0).default(0),
        maxChargePaise: z.number().int().min(0).optional(),
        freeDeliveryThresholdPaise: z.number().int().min(0).optional(),
        effectiveFrom: z.string().optional(),
        effectiveTo: z.string().optional(),
        priority: z.number().int().min(1).max(100).default(10),
        isActive: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const policy = await getAdminDeliveryPolicy();
      if (req.body.baseChargePaise > policy.maxDeliveryFeePaise) {
        throw new AppError(
          400,
          `Base charge cannot exceed Admin platform policy limit of Rs. ${(policy.maxDeliveryFeePaise / 100).toFixed(2)}.`,
          'EXCEEDS_ADMIN_FEE_POLICY'
        );
      }
      const rule = await RetailerDeliveryChargeRule.create({
        ruleRef: generateRef('DCR'),
        shopId: shop._id,
        ...req.body,
        effectiveFrom: req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : undefined,
        effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined,
        updatedBy: req.user!._id,
      });
      return ok(res, rule, 'Delivery charge rule created', 201);
    })
  );

  router.put(
    '/charges/:ruleId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const rule = await RetailerDeliveryChargeRule.findOne({ _id: req.params.ruleId, shopId: shop._id });
      if (!rule) throw new AppError(404, 'Delivery charge rule not found');
      const policy = await getAdminDeliveryPolicy();
      if (typeof req.body.baseChargePaise === 'number' && req.body.baseChargePaise > policy.maxDeliveryFeePaise) {
        throw new AppError(400, 'Exceeds Admin maximum delivery fee policy', 'EXCEEDS_ADMIN_FEE_POLICY');
      }
      Object.assign(rule, req.body, { updatedBy: req.user!._id });
      await rule.save();
      return ok(res, rule, 'Delivery charge rule updated');
    })
  );

  router.delete(
    '/charges/:ruleId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const deleted = await RetailerDeliveryChargeRule.findOneAndDelete({ _id: req.params.ruleId, shopId: shop._id });
      if (!deleted) throw new AppError(404, 'Delivery charge rule not found');
      return ok(res, { deleted: true }, 'Delivery charge rule removed');
    })
  );

  router.post(
    '/charges/preview',
    validate(
      z.object({
        subtotalPaise: z.number().int().min(0),
        pincode: z.string().optional(),
        areaName: z.string().optional(),
        fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
        lat: z.number().optional(),
        lng: z.number().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const result = await calculateDynamicRetailerDeliveryFee({
        shop,
        subtotalPaise: req.body.subtotalPaise,
        pincode: req.body.pincode,
        areaName: req.body.areaName,
        fulfillmentType: req.body.fulfillmentType,
        customerCoords:
          typeof req.body.lat === 'number' && typeof req.body.lng === 'number'
            ? { lat: req.body.lat, lng: req.body.lng }
            : null,
      });
      return ok(res, result);
    })
  );

  // 10. Delivery Slots & Capacity Management
  router.get(
    '/slots',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const [customSlots, liveSlots, reservations] = await Promise.all([
        RetailerDeliverySlot.find({ shopId: shop._id }).sort({ startTime: 1 }).lean(),
        getDynamicDeliverySlots({ shopId: shop._id, pincode: shop.pincode }),
        DeliverySlotReservation.find({ shopId: shop._id, status: { $in: ['reserved', 'confirmed'] } })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
      ]);
      return ok(res, { customSlots, liveSlots: liveSlots.slots, reservations });
    })
  );

  router.post(
    '/slots',
    validate(
      z.object({
        slotName: z.string().min(2).max(80),
        slotType: z.enum(['delivery', 'pickup', 'both']).default('both'),
        startTime: z.string().regex(/^\d{1,2}:\d{2}$/),
        endTime: z.string().regex(/^\d{1,2}:\d{2}$/),
        applicableDays: z.array(z.string()).default(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
        applicablePincodes: z.array(z.string()).default([]),
        maxOrders: z.number().int().min(1).max(500).default(15),
        maxCapacity: z.number().int().min(1).max(500).default(15),
        minPrepTimeMins: z.number().int().min(0).max(480).default(20),
        advanceBookingDays: z.number().int().min(1).max(30).default(3),
        cutoffMinsBeforeStart: z.number().int().min(0).max(240).default(30),
        isActive: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const slot = await RetailerDeliverySlot.create({
        slotRef: generateRef('SLT'),
        shopId: shop._id,
        ...req.body,
        updatedBy: req.user!._id,
      });
      await emitDeliveryRealtimeEvent('delivery:slot-updated', shop._id, {
        slotRef: slot.slotRef,
        slotName: slot.slotName,
        isActive: slot.isActive,
      });
      return ok(res, slot, 'Delivery slot created', 201);
    })
  );

  router.put(
    '/slots/:slotId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const slot = await RetailerDeliverySlot.findOne({ _id: req.params.slotId, shopId: shop._id });
      if (!slot) throw new AppError(404, 'Delivery slot not found');
      Object.assign(slot, req.body, { updatedBy: req.user!._id });
      await slot.save();
      await emitDeliveryRealtimeEvent('delivery:slot-updated', shop._id, { slotRef: slot.slotRef });
      return ok(res, slot, 'Delivery slot updated');
    })
  );

  // 11. Delivery Radius & Service Areas
  router.get(
    '/service-areas',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const [settings, policy] = await Promise.all([
        getOrCreateRetailerDeliverySettings(shop._id),
        getAdminDeliveryPolicy(),
      ]);
      return ok(res, {
        deliveryRadiusKm: shop.deliveryRadiusKm || 6,
        maxDeliveryDistanceKm: shop.maxDeliveryDistanceKm || 15,
        location: shop.location,
        pincode: shop.pincode,
        city: shop.city,
        state: shop.state,
        serviceablePincodes: shop.serviceablePincodes || [],
        serviceAreaConfigs: shop.serviceAreaConfigs || [],
        restrictedPincodes: settings.restrictedPincodes || [],
        customServiceAreas: settings.customServiceAreas || [],
        adminPolicy: policy,
      });
    })
  );

  router.put(
    '/service-areas',
    validate(
      z.object({
        deliveryRadiusKm: z.number().min(0.5).max(200).optional(),
        serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
        restrictedPincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
        customServiceAreas: z
          .array(
            z.object({
              name: z.string().min(2),
              city: z.string().default(''),
              pincode: z.string().regex(/^\d{6}$/),
              isActive: z.boolean().default(true),
            })
          )
          .optional(),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const policy = await getAdminDeliveryPolicy();
      if (req.body.deliveryRadiusKm && req.body.deliveryRadiusKm > policy.maxDeliveryRadiusKm) {
        throw new AppError(
          400,
          `Delivery radius cannot exceed Admin platform cap of ${policy.maxDeliveryRadiusKm} km.`,
          'EXCEEDS_ADMIN_RADIUS_POLICY'
        );
      }

      if (typeof req.body.deliveryRadiusKm === 'number') shop.deliveryRadiusKm = req.body.deliveryRadiusKm;
      if (req.body.serviceablePincodes) shop.serviceablePincodes = req.body.serviceablePincodes;
      if (typeof req.body.lat === 'number' && typeof req.body.lng === 'number') {
        shop.location = { type: 'Point', coordinates: [req.body.lng, req.body.lat] };
        shop.addressVerifiedCoordinates = true;
      }
      await shop.save();

      const settings = await getOrCreateRetailerDeliverySettings(shop._id);
      if (req.body.restrictedPincodes) settings.restrictedPincodes = req.body.restrictedPincodes;
      if (req.body.customServiceAreas) settings.customServiceAreas = req.body.customServiceAreas;
      settings.updatedBy = req.user!._id;
      await settings.save();

      return ok(res, { shopRadiusKm: shop.deliveryRadiusKm, serviceablePincodes: shop.serviceablePincodes, settings }, 'Service areas updated');
    })
  );

  // 12. Pickup Orders Management & Code Verification
  router.get(
    '/pickup-orders',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const orders = await Order.find({
        orderType: 'b2c',
        sellerType: 'shop',
        sellerId: shop._id,
        fulfillmentType: 'store_pickup',
      })
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();

      const proofs = await RetailerDeliveryProof.find({
        orderId: { $in: orders.map((o) => o._id) },
      })
        .select('-otpHash')
        .lean();
      const proofMap = new Map(proofs.map((p) => [String(p.orderId), p]));

      return ok(
        res,
        orders.map((o) => ({
          ...o,
          proof: proofMap.get(String(o._id)) || null,
        }))
      );
    })
  );

  router.post(
    '/pickup-orders/:orderId/ready',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await generateAndNotifyPickupReady({
        shop,
        orderId: String(req.params.orderId),
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, result, 'Store pickup order marked Ready & Pickup Code sent to customer');
    })
  );

  router.post(
    '/pickup-orders/:orderId/verify-collect',
    validate(
      z.object({
        pickupCode: z.string().min(4).max(10),
        collectorName: z.string().max(100).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await verifyAndCompleteStorePickup({
        shop,
        orderId: String(req.params.orderId),
        pickupCode: req.body.pickupCode,
        collectorName: req.body.collectorName,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, result, 'Store pickup verified and marked Collected');
    })
  );

  // 13. Delivery Tracking Overview (Strict Store Isolation)
  router.get(
    '/tracking',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const deliveries = await Delivery.find({ sellerId: shop._id, orderType: 'b2c' })
        .populate('orderId', 'orderNumber status totalPaise paymentMode deliveryAddress deliverySlotWindow deliveredAt dispatchedAt')
        .populate('deliveryPartnerId', 'fullName mobile vehicleType vehicleNumber availabilityStatus')
        .sort({ updatedAt: -1 })
        .limit(100)
        .lean();
      return ok(res, deliveries);
    })
  );

  // 14. Proof of Delivery & Hashed OTP Verification
  router.get(
    '/pod',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const [proofs, activeDeliveries] = await Promise.all([
        RetailerDeliveryProof.find({ shopId: shop._id })
          .select('-otpHash')
          .populate('deliveryPartnerId', 'fullName vehicleNumber')
          .sort({ updatedAt: -1 })
          .limit(100)
          .lean(),
        Order.find({
          orderType: 'b2c',
          sellerId: shop._id,
          fulfillmentType: { $ne: 'store_pickup' },
          status: { $in: ['packed', 'ready_for_pickup', 'ready_for_dispatch', 'dispatched', 'out_for_delivery'] },
        })
          .select('orderNumber status totalPaise paymentMode deliveryAddress createdAt')
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
      ]);
      return ok(res, { proofs, activeDeliveries });
    })
  );

  router.post(
    '/pod/:orderId/generate-otp',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await generateSecureDeliveryOtp({
        shopId: shop._id,
        orderId: String(req.params.orderId),
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, result, 'Encrypted Delivery OTP generated and dispatched to customer');
    })
  );

  router.post(
    '/pod/:orderId/verify',
    validate(
      z.object({
        verificationMethod: z.enum(['customer_otp', 'delivery_photo', 'customer_signature', 'authorized_recipient', 'authorized_staff']).default('customer_otp'),
        otpCode: z.string().optional(),
        proofImageUrl: z.string().optional(),
        signatureDataUrl: z.string().optional(),
        recipientName: z.string().optional(),
        notes: z.string().max(300).optional(),
        collectedCodAmountPaise: z.number().int().min(0).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await verifyProofAndCompleteDelivery({
        orderId: String(req.params.orderId),
        shopId: shop._id,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: 'shopkeeper',
        ...req.body,
      });
      return ok(res, result, 'Proof of Delivery verified and order delivered');
    })
  );

  // 15. Failed & Returned Deliveries
  router.get(
    '/failed-returns',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const rows = await RetailerDeliveryReturn.find({ shopId: shop._id })
        .populate('deliveryPartnerId', 'fullName mobile vehicleNumber')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      return ok(res, rows);
    })
  );

  router.post(
    '/failed-returns/:orderId/fail',
    validate(
      z.object({
        failureReason: z.enum([
          'customer_unavailable',
          'incorrect_address',
          'customer_refused',
          'customer_not_reachable',
          'area_inaccessible',
          'other',
        ]),
        failureNotes: z.string().max(300).optional(),
        failureProofUrl: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const result = await recordDeliveryFailureAndCreateReturn({
        orderId: String(req.params.orderId),
        shopId: shop._id,
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, result, 'Delivery failure recorded');
    })
  );

  router.patch(
    '/failed-returns/:returnId/progress',
    validate(
      z.object({
        decision: z.enum(['retry', 'reschedule', 'cancel', 'return']).optional(),
        returnStatus: z.enum(['return_in_transit', 'returned_to_store', 'inventory_review', 'return_completed']).optional(),
        rescheduledDate: z.string().optional(),
        rescheduledSlotKey: z.string().optional(),
        inventoryReviewPassed: z.boolean().optional(),
        note: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
      const updated = await progressFailedOrReturnDelivery({
        shop,
        returnId: String(req.params.returnId),
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, updated, 'Return / failed delivery workflow updated');
    })
  );

  // 16. Delivery Performance Analytics (11 KPIs + Staff Breakdown + Filters)
  router.get(
    '/performance',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const window = resolveDeliveryDateWindow(
        String(req.query.preset || 'this_month'),
        req.query.startDate ? String(req.query.startDate) : undefined,
        req.query.endDate ? String(req.query.endDate) : undefined
      );
      const staffFilter = req.query.staffId ? String(req.query.staffId) : undefined;
      const areaFilter = req.query.pincode ? String(req.query.pincode) : undefined;
      const methodFilter = req.query.fulfillmentType ? String(req.query.fulfillmentType) : undefined;

      const orderQuery: Record<string, unknown> = {
        orderType: 'b2c',
        sellerId: shop._id,
        createdAt: { $gte: window.from, $lte: window.to },
      };
      if (areaFilter) orderQuery['deliveryAddress.pincode'] = areaFilter;
      if (methodFilter && methodFilter !== 'all') orderQuery.fulfillmentType = methodFilter;

      const delivQuery: Record<string, unknown> = {
        sellerId: shop._id,
        orderType: 'b2c',
        createdAt: { $gte: window.from, $lte: window.to },
      };
      if (staffFilter && Types.ObjectId.isValid(staffFilter)) delivQuery.deliveryPartnerId = new Types.ObjectId(staffFilter);
      if (areaFilter) delivQuery.pincode = areaFilter;

      const [staff, orders, deliveries, assignments, returns, settings] = await Promise.all([
        listStoreDeliveryStaff({ shopId: shop._id, filter: 'all' }),
        Order.find(orderQuery).select('status fulfillmentType deliveryFeePaise dispatchedAt deliveredAt createdAt').lean(),
        Delivery.find(delivQuery).lean(),
        RetailerDeliveryAssignment.find({ shopId: shop._id, createdAt: { $gte: window.from, $lte: window.to } }).lean(),
        RetailerDeliveryReturn.find({ shopId: shop._id, createdAt: { $gte: window.from, $lte: window.to } }).lean(),
        getOrCreateRetailerDeliverySettings(shop._id),
      ]);

      const completed = deliveries.filter((d) => d.status === 'delivered');
      const failed = deliveries.filter((d) => d.status === 'failed');
      const returned = returns.filter((r) => r.returnStatus !== 'none').length;
      const acceptedCount = assignments.filter((a) => ['accepted', 'completed'].includes(a.status)).length;
      const slaMins = settings.slaDeliveryMins || 45;

      let onTimeCount = 0;
      const durations: number[] = [];
      for (const d of completed) {
        const start = d.pickedUpAt || d.assignedAt || (d as unknown as { createdAt?: Date }).createdAt;
        const end = d.deliveredAt;
        if (start && end) {
          const mins = Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
          durations.push(mins);
          if (mins <= slaMins) onTimeCount += 1;
        }
      }
      const avgDeliveryTimeMins = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
      const onTimeDeliveryRatePct = completed.length ? Math.round((onTimeCount / completed.length) * 100) : 0;
      const assignmentAcceptanceRatePct = assignments.length ? Math.round((acceptedCount / assignments.length) * 100) : 0;
      const deliveryCompletionRatePct = deliveries.length ? Math.round((completed.length / deliveries.length) * 100) : 0;
      const busyOrActiveCount = staff.filter((s) => s.availabilityStatus === 'busy').length;
      const staffUtilizationPct = staff.length ? Math.round((busyOrActiveCount / staff.length) * 100) : 0;
      const pickupCompleted = orders.filter((o) => o.fulfillmentType === 'store_pickup' && o.status === 'delivered').length;
      const totalDeliveryChargesPaise = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + (o.deliveryFeePaise || 0), 0);

      const staffBreakdown = staff.map((s) => {
        const sDelivs = deliveries.filter((d) => String(d.deliveryPartnerId) === String(s._id));
        const sDone = sDelivs.filter((d) => d.status === 'delivered');
        const sFailed = sDelivs.filter((d) => d.status === 'failed');
        let sOnTime = 0;
        const sDur: number[] = [];
        for (const d of sDone) {
          const start = d.pickedUpAt || d.assignedAt || (d as unknown as { createdAt?: Date }).createdAt;
          if (start && d.deliveredAt) {
            const m = Math.max(1, Math.round((new Date(d.deliveredAt).getTime() - new Date(start).getTime()) / 60000));
            sDur.push(m);
            if (m <= slaMins) sOnTime += 1;
          }
        }
        return {
          staffId: String(s._id),
          staffName: s.fullName,
          assignedDeliveries: sDelivs.length,
          completedDeliveries: sDone.length,
          failedDeliveries: sFailed.length,
          avgDeliveryTimeMins: sDur.length ? Math.round(sDur.reduce((a, b) => a + b, 0) / sDur.length) : 0,
          onTimeRatePct: sDone.length ? Math.round((sOnTime / sDone.length) * 100) : 0,
          availabilityStatus: s.availabilityStatus,
        };
      });

      return ok(res, {
        window,
        summary: {
          totalAssignedDeliveries: deliveries.length,
          completedDeliveries: completed.length,
          failedDeliveries: failed.length,
          returnedDeliveries: returned,
          avgDeliveryTimeMins,
          onTimeDeliveryRatePct,
          assignmentAcceptanceRatePct,
          deliveryCompletionRatePct,
          deliveryStaffUtilizationPct: staffUtilizationPct,
          totalDeliveryChargesPaise,
          pickupOrdersCompleted: pickupCompleted,
        },
        staffBreakdown,
      });
    })
  );

  // 17. Delivery Notifications Feed
  router.get(
    '/notifications',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const notifications = await Notification.find({
        userId: req.user!._id,
        category: 'delivery',
      })
        .sort({ createdAt: -1 })
        .limit(80)
        .lean();
      return ok(res, notifications);
    })
  );

  // 18. Delivery Settings (Enforcing Admin Platform Ceilings)
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.view');
      const [settings, policy] = await Promise.all([
        getOrCreateRetailerDeliverySettings(shop._id),
        getAdminDeliveryPolicy(),
      ]);
      return ok(res, { settings, adminPolicy: policy });
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        autoAssignEnabled: z.boolean().optional(),
        autoAssignMethod: z.enum(['nearest_available', 'lowest_workload']).optional(),
        requireAssignmentAcceptance: z.boolean().optional(),
        requireDeliveryOtp: z.boolean().optional(),
        requireProofPhoto: z.boolean().optional(),
        requirePickupVerification: z.boolean().optional(),
        maxConcurrentDeliveriesPerRider: z.number().int().min(1).max(10).optional(),
        pickupFeePaise: z.number().int().min(0).optional(),
        allowPickupOrders: z.boolean().optional(),
        slaDeliveryMins: z.number().int().min(10).max(480).optional(),
        notifyOnAssignment: z.boolean().optional(),
        notifyOnFailure: z.boolean().optional(),
        notifyOnCompletion: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'settings.manage');
      const [settings, policy] = await Promise.all([
        getOrCreateRetailerDeliverySettings(shop._id),
        getAdminDeliveryPolicy(),
      ]);
      if (typeof req.body.pickupFeePaise === 'number' && !policy.allowPickupFee && req.body.pickupFeePaise > 0) {
        throw new AppError(400, 'Admin policy does not allow charging pickup fees.', 'EXCEEDS_ADMIN_FEE_POLICY');
      }
      if (typeof req.body.pickupFeePaise === 'number' && req.body.pickupFeePaise > policy.maxDeliveryFeePaise) {
        throw new AppError(400, 'Pickup fee exceeds Admin maximum delivery fee policy.', 'EXCEEDS_ADMIN_FEE_POLICY');
      }
      Object.assign(settings, req.body, { updatedBy: req.user!._id });
      await settings.save();
      if (typeof req.body.allowPickupOrders === 'boolean') {
        shop.pickupAvailable = req.body.allowPickupOrders;
        await shop.save();
      }
      return ok(res, settings, 'Delivery settings saved');
    })
  );

  return router;
}
