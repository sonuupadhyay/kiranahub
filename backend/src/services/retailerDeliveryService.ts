import crypto from 'crypto';
import { Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { env } from '../config/env.js';
import {
  DeliveryAvailabilityStatus,
  DeliveryPartner,
  IShop,
  Shop,
} from '../models/Business.js';
import { commitRetailerReservedStock } from './retailerInventoryService.js';
import { Delivery, Order } from '../models/Orders.js';
import { Notification, SystemSetting } from '../models/Platform.js';
import {
  RetailerDeliveryAssignment,
  RetailerDeliveryChargeRule,
  RetailerDeliveryProof,
  RetailerDeliveryReturn,
  RetailerDeliverySettings,
  RetailerDeliverySlot,
} from '../models/RetailerErp.js';
import { User, UserRole } from '../models/User.js';
import { generateOtpCode, generateRef, signHmac, verifyHmac } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { evaluateAndRecognizeOrderCommission } from './commissions.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { recordCodCollection, syncFinanceForOrder } from './financeAccounting.js';
import { checkLocationServiceability } from './locationService.js';
import { notificationService } from './notifications.js';
import { processOrderDeliveryPromotions } from './promotionEngine.js';

export type DeliveryDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom'
  | 'all';

export interface AdminDeliveryPolicy {
  maxDeliveryRadiusKm: number;
  maxDeliveryFeePaise: number;
  allowPickupFee: boolean;
  mandatoryOtpForHighValueAbovePaise: number;
  requireVerifiedRiderForAssignment: boolean;
}

const DEFAULT_ADMIN_POLICY: AdminDeliveryPolicy = {
  maxDeliveryRadiusKm: 50,
  maxDeliveryFeePaise: 50000,
  allowPickupFee: true,
  mandatoryOtpForHighValueAbovePaise: 50000,
  requireVerifiedRiderForAssignment: true,
};

export function resolveDeliveryDateWindow(
  preset?: string,
  startDate?: string,
  endDate?: string
): { from: Date; to: Date; preset: DeliveryDatePreset; label: string } {
  const now = new Date();
  const istOffsetMs = 5.5 * 3600000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();
  const startOfDay = (yr: number, mo: number, dy: number) =>
    new Date(Date.UTC(yr, mo, dy) - istOffsetMs);
  const endOfDay = (yr: number, mo: number, dy: number) =>
    new Date(Date.UTC(yr, mo, dy, 23, 59, 59, 999) - istOffsetMs);

  switch (preset) {
    case 'today':
      return { preset: 'today', from: startOfDay(y, m, d), to: now, label: 'Today' };
    case 'yesterday':
      return {
        preset: 'yesterday',
        from: startOfDay(y, m, d - 1),
        to: endOfDay(y, m, d - 1),
        label: 'Yesterday',
      };
    case 'last_7_days':
      return {
        preset: 'last_7_days',
        from: new Date(startOfDay(y, m, d).getTime() - 6 * 86400000),
        to: now,
        label: 'Last 7 Days',
      };
    case 'last_30_days':
      return {
        preset: 'last_30_days',
        from: new Date(startOfDay(y, m, d).getTime() - 29 * 86400000),
        to: now,
        label: 'Last 30 Days',
      };
    case 'last_month': {
      const prevY = m === 0 ? y - 1 : y;
      const prevM = m === 0 ? 11 : m - 1;
      return {
        preset: 'last_month',
        from: startOfDay(prevY, prevM, 1),
        to: new Date(startOfDay(y, m, 1).getTime() - 1),
        label: 'Last Month',
      };
    }
    case 'this_year':
      return {
        preset: 'this_year',
        from: startOfDay(y, 0, 1),
        to: now,
        label: 'This Year',
      };
    case 'all':
      return {
        preset: 'all',
        from: new Date(Date.UTC(2020, 0, 1)),
        to: now,
        label: 'All Time',
      };
    case 'custom': {
      const from = startDate ? new Date(startDate) : new Date(startOfDay(y, m, d).getTime() - 29 * 86400000);
      const to = endDate ? new Date(endDate) : now;
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        throw new AppError(400, 'Invalid custom date range');
      }
      if (endDate && endDate.length <= 10 && to.getUTCHours() === 0 && to.getUTCMinutes() === 0) {
        to.setUTCHours(23, 59, 59, 999);
      }
      return {
        preset: 'custom',
        from,
        to,
        label: `${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`,
      };
    }
    case 'this_month':
    default:
      return {
        preset: 'this_month',
        from: startOfDay(y, m, 1),
        to: now,
        label: 'This Month',
      };
  }
}

export async function emitDeliveryRealtimeEvent(
  eventType: DomainEventType,
  shopId: Types.ObjectId | string,
  payload: Record<string, unknown> = {},
  extraUserIds: string[] = []
) {
  const shop = await Shop.findById(shopId).select('ownerId').lean();
  const targetUserIds = new Set<string>(extraUserIds.filter(Boolean));
  if (shop?.ownerId) targetUserIds.add(String(shop.ownerId));
  await publishDomainEvent({
    eventType,
    aggregateType: 'Delivery',
    aggregateId: String(payload.orderId || payload.deliveryId || shopId),
    payload: { shopId: String(shopId), ...payload },
    targetRoles: ['super_admin', 'operations_manager'],
    targetUserIds: Array.from(targetUserIds),
  });
}

export async function getAdminDeliveryPolicy(): Promise<AdminDeliveryPolicy> {
  const setting = await SystemSetting.findOne({ key: 'admin_delivery_policy' }).lean();
  if (!setting || !setting.value || typeof setting.value !== 'object') {
    return { ...DEFAULT_ADMIN_POLICY };
  }
  return {
    ...DEFAULT_ADMIN_POLICY,
    ...(setting.value as Partial<AdminDeliveryPolicy>),
  };
}

export async function updateAdminDeliveryPolicy(
  patch: Partial<AdminDeliveryPolicy>,
  actorId: Types.ObjectId
): Promise<AdminDeliveryPolicy> {
  const current = await getAdminDeliveryPolicy();
  const next: AdminDeliveryPolicy = {
    maxDeliveryRadiusKm: Math.max(1, Math.min(200, Number(patch.maxDeliveryRadiusKm ?? current.maxDeliveryRadiusKm))),
    maxDeliveryFeePaise: Math.max(0, Number(patch.maxDeliveryFeePaise ?? current.maxDeliveryFeePaise)),
    allowPickupFee: patch.allowPickupFee ?? current.allowPickupFee,
    mandatoryOtpForHighValueAbovePaise: Math.max(
      0,
      Number(patch.mandatoryOtpForHighValueAbovePaise ?? current.mandatoryOtpForHighValueAbovePaise)
    ),
    requireVerifiedRiderForAssignment:
      patch.requireVerifiedRiderForAssignment ?? current.requireVerifiedRiderForAssignment,
  };
  await SystemSetting.findOneAndUpdate(
    { key: 'admin_delivery_policy' },
    { key: 'admin_delivery_policy', value: next, updatedBy: actorId },
    { upsert: true, new: true }
  );
  return next;
}

export async function getOrCreateRetailerDeliverySettings(shopId: Types.ObjectId | string) {
  let settings = await RetailerDeliverySettings.findOne({ shopId });
  if (!settings) {
    settings = await RetailerDeliverySettings.create({ shopId });
  }
  return settings;
}

export function calculateHaversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Dynamically validates serviceability, delivery radius, restricted pincodes, and computes backend-authoritative delivery charges.
 */
export async function calculateDynamicRetailerDeliveryFee(params: {
  shop: IShop | (Record<string, any> & { _id: Types.ObjectId });
  subtotalPaise: number;
  pincode?: string;
  areaName?: string;
  fulfillmentType?: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
  customerCoords?: { lat: number; lng: number } | null;
}) {
  const { shop, subtotalPaise, pincode, areaName, fulfillmentType = 'shop_delivery', customerCoords } = params;
  const now = new Date();
  const [settings, policy, rules] = await Promise.all([
    getOrCreateRetailerDeliverySettings(shop._id),
    getAdminDeliveryPolicy(),
    RetailerDeliveryChargeRule.find({ shopId: shop._id, isActive: true }).sort({ priority: 1, createdAt: -1 }).lean(),
  ]);

  const effectiveRadiusKm = Math.min(shop.deliveryRadiusKm || 6, policy.maxDeliveryRadiusKm);
  let distanceKm: number | null = null;
  if (
    customerCoords &&
    Number.isFinite(customerCoords.lat) &&
    Number.isFinite(customerCoords.lng) &&
    Array.isArray(shop.location?.coordinates) &&
    shop.location.coordinates.length === 2
  ) {
    const [shopLng, shopLat] = shop.location.coordinates;
    if (Number.isFinite(shopLat) && Number.isFinite(shopLng)) {
      distanceKm = calculateHaversineKm(shopLat, shopLng, customerCoords.lat, customerCoords.lng);
    }
  }

  if (fulfillmentType !== 'store_pickup') {
    if (pincode && settings.restrictedPincodes?.includes(pincode.trim())) {
      throw new AppError(400, `PIN code ${pincode} is restricted for delivery by ${shop.name}.`, 'RESTRICTED_SERVICE_AREA');
    }
    if (pincode && Array.isArray(shop.serviceablePincodes) && shop.serviceablePincodes.length > 0) {
      const customPinOk = (settings.customServiceAreas || []).some((a) => a.isActive && a.pincode === pincode.trim());
      if (!shop.serviceablePincodes.includes(pincode.trim()) && !customPinOk) {
        throw new AppError(400, `${shop.name} does not deliver to PIN code ${pincode}.`, 'OUTSIDE_SERVICE_AREA');
      }
    }
    if (distanceKm !== null && distanceKm > effectiveRadiusKm) {
      throw new AppError(
        400,
        `Delivery location is ${distanceKm.toFixed(1)} km away, outside store's ${effectiveRadiusKm} km delivery radius.`,
        'OUTSIDE_DELIVERY_RADIUS'
      );
    }
  }

  if (fulfillmentType === 'store_pickup') {
    if (settings.allowPickupOrders === false || shop.pickupAvailable === false) {
      throw new AppError(400, `${shop.name} is not currently accepting Store Pickup orders.`, 'PICKUP_UNAVAILABLE');
    }
    const pickupRule = rules.find(
      (r) =>
        r.chargeType === 'pickup_charge' &&
        (!r.effectiveFrom || new Date(r.effectiveFrom) <= now) &&
        (!r.effectiveTo || new Date(r.effectiveTo) >= now)
    );
    const pickupFee = policy.allowPickupFee
      ? Math.min(policy.maxDeliveryFeePaise, pickupRule ? pickupRule.baseChargePaise : settings.pickupFeePaise || 0)
      : 0;
    return {
      deliveryChargePaise: pickupFee,
      freeDeliveryApplied: pickupFee === 0,
      appliedRuleName: pickupFee === 0 ? 'Free Store Pickup' : pickupRule?.chargeName || 'Store Pickup Handling',
      distanceKm,
      effectiveRadiusKm,
      cappedByAdminPolicy: false,
    };
  }

  const activeDatedRules = rules.filter(
    (r) =>
      r.chargeType !== 'pickup_charge' &&
      (!r.effectiveFrom || new Date(r.effectiveFrom) <= now) &&
      (!r.effectiveTo || new Date(r.effectiveTo) >= now)
  );

  // If no custom charge rules exist, preserve exact legacy Shop fee / free threshold behavior
  if (activeDatedRules.length === 0) {
    const areaCfg = pincode
      ? (shop.serviceAreaConfigs || []).find((a: { pincode: string; isActive?: boolean }) => a.isActive !== false && a.pincode === pincode)
      : undefined;
    const baseFee = areaCfg?.deliveryChargePaise ?? shop.deliveryFeePaise ?? 0;
    const freeAbove = areaCfg?.freeDeliveryAbovePaise ?? shop.freeDeliveryAbovePaise ?? 0;
    const freeApplied = freeAbove > 0 && subtotalPaise >= freeAbove;
    const rawFee = freeApplied ? 0 : baseFee;
    const capped = Math.min(rawFee, policy.maxDeliveryFeePaise);
    return {
      deliveryChargePaise: capped,
      freeDeliveryApplied: freeApplied,
      appliedRuleName: freeApplied ? 'Free Delivery Threshold' : areaCfg ? `Area Fee (${pincode})` : 'Store Base Delivery Fee',
      distanceKm,
      effectiveRadiusKm,
      cappedByAdminPolicy: capped < rawFee,
    };
  }

  // Evaluate priority-ordered Module 14 Delivery Charge Rules
  // First check explicit free_above rules or threshold
  for (const r of activeDatedRules) {
    if (
      r.chargeType === 'free_above' ||
      (r.freeDeliveryThresholdPaise !== undefined && r.freeDeliveryThresholdPaise > 0 && subtotalPaise >= r.freeDeliveryThresholdPaise)
    ) {
      const thresh = r.freeDeliveryThresholdPaise ?? r.minOrderPaise;
      if (subtotalPaise >= thresh && (!r.pincode || r.pincode === pincode)) {
        return {
          deliveryChargePaise: 0,
          freeDeliveryApplied: true,
          appliedRuleName: r.chargeName,
          distanceKm,
          effectiveRadiusKm,
          cappedByAdminPolicy: false,
        };
      }
    }
  }

  for (const r of activeDatedRules) {
    if (r.chargeType === 'pincode_based' && (!r.pincode || r.pincode !== pincode)) continue;
    if (
      r.chargeType === 'area_based' &&
      (!r.areaName || !areaName || r.areaName.toLowerCase() !== areaName.trim().toLowerCase()) &&
      (!r.pincode || r.pincode !== pincode)
    ) {
      continue;
    }
    if (subtotalPaise < (r.minOrderPaise || 0)) continue;
    if (r.maxOrderPaise !== undefined && r.maxOrderPaise > 0 && subtotalPaise > r.maxOrderPaise) continue;

    if (r.chargeType === 'distance_based') {
      const dist = distanceKm ?? 1;
      if (r.minDistanceKm !== undefined && dist < r.minDistanceKm) continue;
      if (r.maxDistanceKm !== undefined && r.maxDistanceKm > 0 && dist > r.maxDistanceKm) continue;
      let fee = (r.baseChargePaise || 0) + Math.ceil(dist) * (r.perKmChargePaise || 0);
      fee = Math.max(r.minChargePaise || 0, fee);
      if (r.maxChargePaise !== undefined && r.maxChargePaise > 0) {
        fee = Math.min(r.maxChargePaise, fee);
      }
      const capped = Math.min(fee, policy.maxDeliveryFeePaise);
      return {
        deliveryChargePaise: capped,
        freeDeliveryApplied: capped === 0,
        appliedRuleName: r.chargeName,
        distanceKm,
        effectiveRadiusKm,
        cappedByAdminPolicy: capped < fee,
      };
    }

    if (['fixed', 'order_value_based', 'pincode_based', 'area_based'].includes(r.chargeType)) {
      let fee = r.baseChargePaise || 0;
      fee = Math.max(r.minChargePaise || 0, fee);
      if (r.maxChargePaise !== undefined && r.maxChargePaise > 0) {
        fee = Math.min(r.maxChargePaise, fee);
      }
      const capped = Math.min(fee, policy.maxDeliveryFeePaise);
      return {
        deliveryChargePaise: capped,
        freeDeliveryApplied: capped === 0,
        appliedRuleName: r.chargeName,
        distanceKm,
        effectiveRadiusKm,
        cappedByAdminPolicy: capped < fee,
      };
    }
  }

  // Fallback to Shop defaults if no rule matched this order slice
  const freeAbove = shop.freeDeliveryAbovePaise || 0;
  const freeApplied = freeAbove > 0 && subtotalPaise >= freeAbove;
  const rawFee = freeApplied ? 0 : shop.deliveryFeePaise || 0;
  const capped = Math.min(rawFee, policy.maxDeliveryFeePaise);
  return {
    deliveryChargePaise: capped,
    freeDeliveryApplied: freeApplied,
    appliedRuleName: freeApplied ? 'Free Delivery Threshold' : 'Store Base Delivery Fee',
    distanceKm,
    effectiveRadiusKm,
    cappedByAdminPolicy: capped < rawFee,
  };
}

export async function listStoreDeliveryStaff(params: {
  shopId: Types.ObjectId | string;
  filter?: 'all' | 'active' | 'inactive' | 'available' | 'suspended';
  search?: string;
}) {
  const query: Record<string, unknown> = { shopId: params.shopId };
  if (params.filter === 'active') query.employmentStatus = 'active';
  else if (params.filter === 'inactive') query.employmentStatus = 'inactive';
  else if (params.filter === 'suspended') query.employmentStatus = 'suspended';
  else if (params.filter === 'available') {
    query.employmentStatus = 'active';
    query.availabilityStatus = 'available';
  }

  const rows = await DeliveryPartner.find(query)
    .populate('userId', 'fullName mobile email isActive')
    .sort({ employmentStatus: 1, availabilityStatus: 1, createdAt: -1 })
    .lean();

  const searchQ = params.search?.trim().toLowerCase();
  return rows
    .filter((r) => {
      if (!searchQ) return true;
      const u = r.userId as unknown as { fullName?: string; mobile?: string } | undefined;
      return (
        String(r.fullName || u?.fullName || '').toLowerCase().includes(searchQ) ||
        String(r.mobile || u?.mobile || '').toLowerCase().includes(searchQ) ||
        String(r.vehicleNumber || '').toLowerCase().includes(searchQ) ||
        String(r.staffCode || '').toLowerCase().includes(searchQ)
      );
    })
    .map((r) => {
      const u = r.userId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string; email?: string } | undefined;
      return {
        ...r,
        fullName: r.fullName || u?.fullName || 'Rider',
        mobile: r.mobile || u?.mobile || '',
        email: r.email || u?.email || '',
        userId: u?._id || r.userId,
      };
    });
}

export async function registerRetailerDeliveryStaff(params: {
  shop: IShop;
  actorId: Types.ObjectId;
  fullName: string;
  mobile: string;
  email?: string;
  password?: string;
  profilePhotoUrl?: string;
  gender?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  emergencyContact?: string;
  vehicleType: 'bike' | 'scooter' | 'mini_truck' | 'tempo' | 'bicycle' | 'van';
  vehicleNumber: string;
  licenseNumber: string;
  licenseExpiryDate?: string;
  serviceablePincodes: string[];
  autoApproveForStore?: boolean;
}) {
  const cleanMobile = params.mobile.trim();
  const cleanEmail = params.email?.trim().toLowerCase() || undefined;
  let user = await User.findOne({ mobile: cleanMobile });
  if (!user) {
    const bcrypt = (await import('bcryptjs')).default;
    const hashed = await bcrypt.hash(params.password || `Rider@${cleanMobile.slice(-4)}`, 10);
    user = await User.create({
      fullName: params.fullName.trim(),
      mobile: cleanMobile,
      email: cleanEmail,
      passwordHash: hashed,
      roles: ['delivery_partner'],
      activeRole: 'delivery_partner',
      status: 'active',
    });
  } else {
    if (!user.roles.includes('delivery_partner')) {
      user.roles.push('delivery_partner');
    }
    if (params.fullName.trim()) user.fullName = params.fullName.trim();
    if (cleanEmail && !user.email) user.email = cleanEmail;
    await user.save();
  }

  const existingPartner = await DeliveryPartner.findOne({ userId: user._id });
  if (existingPartner && existingPartner.shopId && String(existingPartner.shopId) !== String(params.shop._id)) {
    throw new AppError(409, 'This delivery rider is already registered with another retailer store.', 'STAFF_BELONGS_TO_OTHER_STORE');
  }

  const approvalStatus = params.autoApproveForStore !== false ? 'approved' : 'pending';
  await UserRole.findOneAndUpdate(
    { userId: user._id, role: 'delivery_partner' },
    { userId: user._id, role: 'delivery_partner', approvalStatus },
    { upsert: true, new: true }
  );

  const partner = await DeliveryPartner.findOneAndUpdate(
    { userId: user._id },
    {
      $set: {
        shopId: params.shop._id,
        staffCode: existingPartner?.staffCode || generateRef('RDS'),
        fullName: params.fullName.trim(),
        mobile: cleanMobile,
        email: cleanEmail,
        profilePhotoUrl: params.profilePhotoUrl,
        gender: params.gender,
        address: params.address?.trim(),
        city: params.city?.trim() || params.shop.city || 'Bhopal',
        state: params.state?.trim() || params.shop.state || 'Madhya Pradesh',
        pincode: params.pincode?.trim() || params.shop.pincode,
        emergencyContact: params.emergencyContact?.trim(),
        vehicleType: params.vehicleType,
        vehicleNumber: params.vehicleNumber.trim().toUpperCase(),
        licenseNumber: params.licenseNumber.trim().toUpperCase(),
        licenseExpiryDate: params.licenseExpiryDate ? new Date(params.licenseExpiryDate) : undefined,
        serviceablePincodes: params.serviceablePincodes.length ? params.serviceablePincodes : params.shop.serviceablePincodes || [params.shop.pincode],
        verificationStatus: approvalStatus,
        employmentStatus: 'active',
        availabilityStatus: existingPartner?.availabilityStatus || 'available',
        availabilityUpdatedAt: new Date(),
        isAvailable: true,
        lastActiveAt: new Date(),
        createdBy: params.actorId,
      },
    },
    { upsert: true, new: true }
  );

  await emitDeliveryRealtimeEvent(
    'delivery:staff-created',
    params.shop._id,
    { staffId: String(partner._id), fullName: partner.fullName, availabilityStatus: partner.availabilityStatus },
    [String(user._id)]
  );

  return partner;
}

export async function updateRetailerDeliveryStaff(params: {
  shopId: Types.ObjectId;
  staffId: string;
  patch: Record<string, unknown>;
}) {
  const partner = await DeliveryPartner.findById(params.staffId);
  if (!partner) throw new AppError(404, 'Delivery staff not found', 'STAFF_NOT_FOUND');
  if (!partner.shopId || String(partner.shopId) !== String(params.shopId)) {
    throw new AppError(403, 'You cannot modify delivery staff belonging to another retailer store.', 'FORBIDDEN');
  }

  const allowedFields = [
    'fullName',
    'email',
    'profilePhotoUrl',
    'gender',
    'address',
    'city',
    'state',
    'pincode',
    'emergencyContact',
    'vehicleType',
    'vehicleNumber',
    'licenseNumber',
    'licenseExpiryDate',
    'serviceablePincodes',
    'employmentStatus',
    'availabilityStatus',
    'suspensionReason',
  ];
  for (const k of allowedFields) {
    if (params.patch[k] !== undefined) {
      (partner as unknown as Record<string, unknown>)[k] = params.patch[k];
    }
  }

  if (partner.employmentStatus === 'inactive') {
    partner.availabilityStatus = 'inactive';
    partner.isAvailable = false;
  } else if (partner.employmentStatus === 'suspended') {
    partner.availabilityStatus = 'suspended';
    partner.isAvailable = false;
  } else if (params.patch.availabilityStatus) {
    partner.availabilityUpdatedAt = new Date();
    partner.isAvailable = partner.availabilityStatus === 'available';
  } else if (params.patch.employmentStatus === 'active' && ['inactive', 'suspended'].includes(partner.availabilityStatus || '')) {
    partner.availabilityStatus = 'available';
    partner.isAvailable = true;
    partner.availabilityUpdatedAt = new Date();
  }

  partner.lastActiveAt = new Date();
  await partner.save();

  if (params.patch.fullName) {
    await User.updateOne({ _id: partner.userId }, { $set: { fullName: String(params.patch.fullName).trim() } });
  }

  await emitDeliveryRealtimeEvent(
    params.patch.availabilityStatus ? 'delivery:staff-availability-updated' : 'delivery:staff-updated',
    params.shopId,
    {
      staffId: String(partner._id),
      employmentStatus: partner.employmentStatus,
      availabilityStatus: partner.availabilityStatus,
    },
    [String(partner.userId)]
  );

  return partner;
}

export async function assignOrderToDeliveryStaff(params: {
  shop: IShop;
  orderId: string;
  deliveryPartnerId: string;
  assignmentMethod?: 'manual' | 'suggested' | 'auto';
  notes?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const { shop, orderId, deliveryPartnerId, assignmentMethod = 'manual', notes, actorId, actorName } = params;
  const [order, settings, policy] = await Promise.all([
    Order.findOne({ _id: orderId, orderType: 'b2c', sellerType: 'shop', sellerId: shop._id }),
    getOrCreateRetailerDeliverySettings(shop._id),
    getAdminDeliveryPolicy(),
  ]);
  if (!order) throw new AppError(404, 'B2C order not found for this store', 'ORDER_NOT_FOUND');
  if (order.fulfillmentType === 'store_pickup') {
    throw new AppError(400, 'Store Pickup orders cannot be assigned to delivery staff.', 'STORE_PICKUP_NO_RIDER');
  }
  if (!['accepted', 'processing', 'packed', 'ready_for_pickup', 'ready_for_dispatch'].includes(order.status)) {
    throw new AppError(
      400,
      `Order must be accepted, packed, or ready for dispatch before delivery assignment (current: ${order.status}).`,
      'INVALID_ORDER_STATE'
    );
  }

  const partner = await DeliveryPartner.findById(deliveryPartnerId).populate('userId', 'fullName mobile');
  if (!partner) throw new AppError(404, 'Delivery staff member not found', 'STAFF_NOT_FOUND');
  if (partner.shopId && String(partner.shopId) !== String(shop._id)) {
    throw new AppError(403, 'Selected delivery staff belongs to another retailer store.', 'FORBIDDEN');
  }
  if (policy.requireVerifiedRiderForAssignment && partner.verificationStatus !== 'approved') {
    throw new AppError(400, 'Delivery staff must be approved/verified before assignment.', 'STAFF_NOT_VERIFIED');
  }
  if (partner.employmentStatus && partner.employmentStatus !== 'active') {
    throw new AppError(400, `Cannot assign delivery to ${partner.employmentStatus} staff.`, 'STAFF_INACTIVE');
  }
  if (['inactive', 'suspended', 'offline', 'on_break'].includes(partner.availabilityStatus || '')) {
    throw new AppError(
      400,
      `Selected delivery staff is currently ${partner.availabilityStatus} and cannot receive assignments.`,
      'STAFF_UNAVAILABLE'
    );
  }

  const activeJobsCount = await RetailerDeliveryAssignment.countDocuments({
    deliveryPartnerId: partner._id,
    status: { $in: ['assigned', 'accepted'] },
  });
  const maxConcurrent = Math.max(1, settings.maxConcurrentDeliveriesPerRider || 1);
  if (activeJobsCount >= maxConcurrent) {
    throw new AppError(
      409,
      `Delivery staff is busy with ${activeJobsCount} active delivery assignment(s).`,
      'STAFF_BUSY'
    );
  }

  const existingActive = await RetailerDeliveryAssignment.findOne({
    orderId: order._id,
    status: { $in: ['assigned', 'accepted'] },
  });
  if (existingActive) {
    throw new AppError(409, 'Order already has an active delivery assignment. Use Reassign instead.', 'DUPLICATE_ASSIGNMENT');
  }

  const partnerUser = partner.userId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string };
  const partnerDisplayName = partner.fullName || partnerUser?.fullName || 'Delivery Rider';
  const now = new Date();

  let delivery = await Delivery.findOne({ orderId: order._id });
  if (!delivery) {
    delivery = await Delivery.create({
      deliveryRef: generateRef('DLV'),
      orderId: order._id,
      orderType: 'b2c',
      sellerId: shop._id,
      buyerId: order.buyerId,
      deliveryPartnerId: partner._id,
      status: 'assigned',
      assignmentStatus: 'assigned',
      pickupAddress: `${shop.name}, ${shop.address}`.trim(),
      dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} ${order.deliveryAddress?.pincode || ''}`.trim(),
      pincode: order.deliveryAddress?.pincode || shop.pincode || '',
      deliveryChargePaise: order.deliveryFeePaise || 0,
      partnerEarningPaise: Math.max(2500, order.deliveryFeePaise || 2500),
      assignedAt: now,
      timeline: [{ status: 'assigned', timestamp: now, note: notes || `Assigned to ${partnerDisplayName}` }],
    });
  } else {
    delivery.deliveryPartnerId = partner._id;
    delivery.status = 'assigned';
    delivery.assignmentStatus = 'assigned';
    delivery.assignedAt = now;
    delivery.timeline.push({ status: 'assigned', timestamp: now, note: notes || `Assigned to ${partnerDisplayName}` });
    await delivery.save();
  }

  const assignment = await RetailerDeliveryAssignment.create({
    assignmentRef: generateRef('ASG'),
    orderId: order._id,
    orderNumber: order.orderNumber,
    deliveryId: delivery._id,
    shopId: shop._id,
    deliveryPartnerId: partner._id,
    assignmentMethod,
    status: 'assigned',
    notes,
    assignedBy: actorId,
    assignedByName: actorName,
    assignedAt: now,
    history: [
      {
        action: 'assigned',
        partnerId: partner._id,
        reason: notes || `Assigned via ${assignmentMethod}`,
        actorId,
        actorName,
        timestamp: now,
      },
    ],
  });

  // Update rider availability synchronously
  const nextActiveCount = activeJobsCount + 1;
  partner.currentDeliveryId = delivery._id;
  partner.currentOrderId = order._id;
  partner.availabilityStatus = nextActiveCount >= maxConcurrent ? 'busy' : 'available';
  partner.isAvailable = nextActiveCount < maxConcurrent;
  partner.availabilityUpdatedAt = now;
  await partner.save();

  order.deliveryVerification = {
    ...(order.deliveryVerification || {}),
    deliveryPartnerId: partner._id,
    deliveryPartnerName: partnerDisplayName,
    otpVerified: Boolean(order.deliveryVerification?.otpVerified),
  };
  order.statusHistory.push({
    previousStatus: order.status,
    status: order.status,
    timestamp: now,
    updatedBy: actorId,
    actorName,
    actorRole: 'shopkeeper',
    note: `Delivery staff assigned: ${partnerDisplayName} (${partner.vehicleNumber})`,
  });
  await order.save();

  await notificationService.dispatch({
    userId: partner.userId,
    event: 'DELIVERY_ASSIGNED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `New Delivery Assignment (${order.orderNumber})`,
    titleHi: `नया डिलीवरी कार्य (${order.orderNumber})`,
    message: `Pick up ${order.orderNumber} from ${shop.name} and deliver to ${order.deliveryAddress?.pincode}.`,
  }).catch(() => undefined);

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'DELIVERY_ASSIGNED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `Delivery Partner Assigned (${order.orderNumber})`,
    titleHi: `डिलीवरी पार्टनर नियुक्त (${order.orderNumber})`,
    message: `${partnerDisplayName} (${partner.vehicleNumber}) has been assigned to deliver your order.`,
  }).catch(() => undefined);

  await emitDeliveryRealtimeEvent(
    'delivery:assignment-created',
    shop._id,
    {
      assignmentRef: assignment.assignmentRef,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      deliveryId: String(delivery._id),
      deliveryPartnerId: String(partner._id),
      partnerName: partnerDisplayName,
    },
    [String(partner.userId), String(order.buyerId)]
  );
  await emitDeliveryRealtimeEvent('delivery:staff-availability-updated', shop._id, {
    staffId: String(partner._id),
    availabilityStatus: partner.availabilityStatus,
  });

  return { assignment, delivery, order, partner };
}

export async function reassignOrderDeliveryStaff(params: {
  shop: IShop;
  orderId: string;
  newDeliveryPartnerId: string;
  reason: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const { shop, orderId, newDeliveryPartnerId, reason, actorId, actorName } = params;
  if (!reason || reason.trim().length < 3) {
    throw new AppError(400, 'A reassignment reason is required.', 'REASON_REQUIRED');
  }

  const active = await RetailerDeliveryAssignment.findOne({
    orderId,
    shopId: shop._id,
    status: { $in: ['assigned', 'accepted'] },
  });
  if (!active) {
    throw new AppError(404, 'No active delivery assignment found on this order to reassign.', 'ASSIGNMENT_NOT_FOUND');
  }

  const prevPartnerId = active.deliveryPartnerId;
  if (String(prevPartnerId) === String(newDeliveryPartnerId)) {
    throw new AppError(400, 'New delivery staff must differ from currently assigned staff.', 'SAME_PARTNER');
  }

  const now = new Date();
  active.previousPartnerId = prevPartnerId;
  active.status = 'reassigned';
  active.reassignmentReason = reason.trim();
  active.history.push({
    action: 'reassigned',
    previousPartnerId: prevPartnerId,
    partnerId: new Types.ObjectId(newDeliveryPartnerId),
    reason: reason.trim(),
    actorId,
    actorName,
    timestamp: now,
  });
  await active.save();

  // Release previous partner availability if no other active assignments remain
  const prevActiveCount = await RetailerDeliveryAssignment.countDocuments({
    deliveryPartnerId: prevPartnerId,
    status: { $in: ['assigned', 'accepted'] },
  });
  const prevPartner = await DeliveryPartner.findById(prevPartnerId);
  if (prevPartner && prevActiveCount === 0 && prevPartner.employmentStatus === 'active') {
    prevPartner.availabilityStatus = 'available';
    prevPartner.isAvailable = true;
    prevPartner.currentDeliveryId = undefined;
    prevPartner.currentOrderId = undefined;
    prevPartner.availabilityUpdatedAt = now;
    await prevPartner.save();
  }

  const assigned = await assignOrderToDeliveryStaff({
    shop,
    orderId,
    deliveryPartnerId: newDeliveryPartnerId,
    assignmentMethod: 'manual',
    notes: `Reassigned: ${reason.trim()}`,
    actorId,
    actorName,
  });

  assigned.assignment.previousPartnerId = prevPartnerId;
  assigned.assignment.history.push({
    action: 'reassigned_from_previous',
    previousPartnerId: prevPartnerId,
    partnerId: new Types.ObjectId(newDeliveryPartnerId),
    reason: reason.trim(),
    actorId,
    actorName,
    timestamp: now,
  });
  await assigned.assignment.save();

  await emitDeliveryRealtimeEvent(
    'delivery:assignment-reassigned',
    shop._id,
    {
      orderId: String(orderId),
      previousPartnerId: String(prevPartnerId),
      newPartnerId: String(newDeliveryPartnerId),
      reason: reason.trim(),
    },
    [prevPartner ? String(prevPartner.userId) : '', String(assigned.partner.userId)]
  );

  return assigned;
}

export async function cancelOrderDeliveryAssignment(params: {
  shopId: Types.ObjectId;
  orderId: string;
  reason: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const active = await RetailerDeliveryAssignment.findOne({
    orderId: params.orderId,
    shopId: params.shopId,
    status: { $in: ['assigned', 'accepted'] },
  });
  if (!active) throw new AppError(404, 'No active delivery assignment found', 'ASSIGNMENT_NOT_FOUND');

  const now = new Date();
  active.status = 'cancelled';
  active.history.push({
    action: 'cancelled',
    partnerId: active.deliveryPartnerId,
    reason: params.reason,
    actorId: params.actorId,
    actorName: params.actorName,
    timestamp: now,
  });
  await active.save();

  await Delivery.updateOne(
    { orderId: params.orderId },
    {
      $set: { status: 'unassigned', assignmentStatus: 'awaiting_assignment', deliveryPartnerId: undefined },
      $push: { timeline: { status: 'unassigned', timestamp: now, note: `Assignment cancelled: ${params.reason}` } },
    }
  );

  const partner = await DeliveryPartner.findById(active.deliveryPartnerId);
  if (partner) {
    partner.cancelledAssignments = (partner.cancelledAssignments || 0) + 1;
    const left = await RetailerDeliveryAssignment.countDocuments({
      deliveryPartnerId: partner._id,
      status: { $in: ['assigned', 'accepted'] },
    });
    if (left === 0 && partner.employmentStatus === 'active') {
      partner.availabilityStatus = 'available';
      partner.isAvailable = true;
      partner.currentDeliveryId = undefined;
      partner.currentOrderId = undefined;
    }
    await partner.save();
  }

  return active;
}

export async function suggestBestDeliveryStaffForOrder(shop: IShop, orderId: string) {
  const order = await Order.findOne({ _id: orderId, sellerId: shop._id }).select('deliveryAddress').lean();
  const pincode = order?.deliveryAddress?.pincode || shop.pincode;
  const staff = await listStoreDeliveryStaff({ shopId: shop._id, filter: 'available' });

  const scored = await Promise.all(
    staff.map(async (s) => {
      const activeWorkload = await RetailerDeliveryAssignment.countDocuments({
        deliveryPartnerId: s._id,
        status: { $in: ['assigned', 'accepted'] },
      });
      const pinMatch = (s.serviceablePincodes || []).includes(pincode) ? 10 : 0;
      const ratingBonus = Number(s.ratingAvg || 4.5);
      const score = pinMatch + ratingBonus - activeWorkload * 5;
      return { ...s, activeWorkload, pinMatch: pinMatch > 0, suggestionScore: Math.round(score * 10) / 10 };
    })
  );

  return scored.sort((a, b) => b.suggestionScore - a.suggestionScore);
}

/**
 * Generates an expiring salted-HMAC Delivery OTP and stores ONLY its cryptographic hash in RetailerDeliveryProof.
 * Never persists or returns plaintext OTP in database proofs.
 */
export async function generateSecureDeliveryOtp(params: {
  shopId: Types.ObjectId;
  orderId: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const order = await Order.findOne({ _id: params.orderId, orderType: 'b2c', sellerId: params.shopId });
  if (!order) throw new AppError(404, 'Order not found for store', 'ORDER_NOT_FOUND');
  if (order.status === 'delivered') {
    throw new AppError(409, 'Order is already delivered and verified.', 'ALREADY_DELIVERED');
  }

  const delivery = await Delivery.findOne({ orderId: order._id });
  const rawOtp = generateOtpCode();
  const otpHash = signHmac(`${String(order._id)}:${rawOtp}`, env.JWT_ACCESS_SECRET);
  const now = new Date();
  const otpExpiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000); // 2 hours expiry

  let proof = await RetailerDeliveryProof.findOne({ orderId: order._id });
  if (!proof) {
    proof = await RetailerDeliveryProof.create({
      proofRef: generateRef('POD'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      deliveryId: delivery?._id,
      shopId: params.shopId,
      deliveryPartnerId: delivery?.deliveryPartnerId,
      verificationMethod: 'customer_otp',
      otpHash,
      otpExpiresAt,
      otpAttempts: 0,
      otpMaxAttempts: 5,
      verificationStatus: 'pending',
    });
  } else {
    proof.otpHash = otpHash;
    proof.otpExpiresAt = otpExpiresAt;
    proof.otpAttempts = 0;
    proof.otpUsedAt = undefined;
    proof.verificationStatus = 'pending';
    await proof.save();
  }

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'DELIVERY_OTP_GENERATED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `Delivery Verification OTP (${order.orderNumber})`,
    titleHi: `डिलीवरी सत्यापन OTP (${order.orderNumber})`,
    message: `Share OTP ${rawOtp} with your delivery partner to confirm receipt of order ${order.orderNumber}. Valid for 2 hours.`,
    metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
  });

  await emitDeliveryRealtimeEvent('delivery:proof-submitted', params.shopId, {
    orderId: String(order._id),
    proofRef: proof.proofRef,
    otpGenerated: true,
  });

  return {
    proofRef: proof.proofRef,
    otpExpiresAt,
    otpDispatchedToCustomer: true,
  };
}

/**
 * Verifies Proof of Delivery (hashed OTP, expiry, attempt ceiling, photo requirement) and atomically completes delivery.
 */
export async function verifyProofAndCompleteDelivery(params: {
  orderId: string;
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: 'shopkeeper' | 'delivery_partner' | 'admin';
  shopId?: Types.ObjectId;
  deliveryPartnerId?: Types.ObjectId;
  verificationMethod?: 'customer_otp' | 'delivery_photo' | 'customer_signature' | 'authorized_recipient' | 'authorized_staff';
  otpCode?: string;
  proofImageUrl?: string;
  signatureDataUrl?: string;
  recipientName?: string;
  notes?: string;
  collectedCodAmountPaise?: number;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  if (params.shopId && String(order.sellerId) !== String(params.shopId)) {
    throw new AppError(403, 'Order does not belong to your store.', 'FORBIDDEN');
  }
  if (order.status === 'delivered') {
    throw new AppError(409, 'Delivery confirmation already completed for this order.', 'DUPLICATE_DELIVERY_CONFIRMATION');
  }

  const [settings, delivery, proofDoc] = await Promise.all([
    getOrCreateRetailerDeliverySettings(order.sellerId),
    Delivery.findOne({ orderId: order._id }),
    RetailerDeliveryProof.findOne({ orderId: order._id }),
  ]);

  if (params.deliveryPartnerId && delivery?.deliveryPartnerId && String(delivery.deliveryPartnerId) !== String(params.deliveryPartnerId)) {
    throw new AppError(403, 'You are not assigned to deliver this order.', 'FORBIDDEN');
  }

  const now = new Date();
  const method = params.verificationMethod || 'customer_otp';

  if (settings.requireProofPhoto && !params.proofImageUrl?.trim()) {
    throw new AppError(400, 'Delivery confirmation photo is required by store policy.', 'PROOF_PHOTO_REQUIRED');
  }

  const requireOtpNow =
    method === 'customer_otp' ||
    (settings.requireDeliveryOtp && order.fulfillmentType !== 'store_pickup' && method !== 'authorized_staff');

  if (requireOtpNow) {
    if (!proofDoc || !proofDoc.otpHash) {
      throw new AppError(400, 'Delivery OTP has not been generated for this order yet.', 'OTP_NOT_GENERATED');
    }
    if (proofDoc.otpUsedAt || proofDoc.verificationStatus === 'verified') {
      throw new AppError(409, 'Delivery OTP has already been used.', 'OTP_ALREADY_USED');
    }
    if (proofDoc.otpAttempts >= (proofDoc.otpMaxAttempts || 5)) {
      throw new AppError(429, 'Maximum delivery OTP verification attempts exceeded.', 'OTP_ATTEMPTS_EXCEEDED');
    }
    if (!proofDoc.otpExpiresAt || proofDoc.otpExpiresAt < now) {
      throw new AppError(400, 'Delivery verification OTP has expired.', 'OTP_EXPIRED');
    }

    const candidateOtp = String(params.otpCode || '').trim();
    const matched = verifyHmac(`${String(order._id)}:${candidateOtp}`, proofDoc.otpHash, env.JWT_ACCESS_SECRET);
    proofDoc.otpAttempts += 1;
    proofDoc.attemptsLog.push({
      method: 'customer_otp',
      success: matched,
      reason: matched ? 'OTP matched' : 'Invalid OTP provided',
      actorId: params.actorId,
      timestamp: now,
    });
    if (!matched) {
      await proofDoc.save();
      throw new AppError(400, 'Invalid delivery OTP. Please confirm code with customer.', 'INVALID_DELIVERY_OTP');
    }
    proofDoc.otpUsedAt = now;
  }

  const finalProof =
    proofDoc ||
    new RetailerDeliveryProof({
      proofRef: generateRef('POD'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      deliveryId: delivery?._id,
      shopId: order.sellerId,
      deliveryPartnerId: delivery?.deliveryPartnerId,
      verificationMethod: method,
    });

  finalProof.verificationMethod = method;
  finalProof.proofImageUrl = params.proofImageUrl?.trim() || finalProof.proofImageUrl;
  finalProof.signatureDataUrl = params.signatureDataUrl?.trim() || finalProof.signatureDataUrl;
  finalProof.recipientName = params.recipientName?.trim() || order.deliveryAddress?.recipientName;
  finalProof.notes = params.notes?.trim();
  finalProof.verificationStatus = 'verified';
  finalProof.verifiedBy = params.actorId;
  finalProof.verifiedByName = params.actorName;
  finalProof.verifiedAt = now;
  await finalProof.save();

  // Atomically mark order + inventory + delivery + assignment completed
  await withTransactionOrFallback(async (session) => {
    if (order.stockStatus !== 'committed') {
      for (const item of order.items) {
        await commitRetailerReservedStock({
          shopId: order.sellerId,
          productId: item.productId,
          variantId: item.variantId,
          qty: item.quantity,
          orderId: order._id,
          orderNumber: order.orderNumber,
          actorId: params.actorId,
          actorName: params.actorName,
          referenceType: 'PODVerifiedDelivery',
          session: session ?? undefined,
        });
      }
      order.stockStatus = 'committed';
    }

    const prevStatus = order.status;
    order.status = 'delivered';
    order.deliveredAt = now;
    if (!order.invoiceNumber) {
      order.invoiceNumber = generateRef('INV');
      order.invoiceGeneratedAt = now;
    }
    order.deliveryVerification = {
      ...(order.deliveryVerification || {}),
      otpVerified: requireOtpNow ? true : Boolean(order.deliveryVerification?.otpVerified),
      proofUrl: finalProof.proofImageUrl,
      recipientName: finalProof.recipientName,
      deliveredAt: now,
      notes: finalProof.notes,
    };
    if (order.paymentMode === 'cash') {
      order.paymentStatus = 'paid';
      order.codCollectedPaise = params.collectedCodAmountPaise ?? order.totalPaise;
      order.codCollectedAt = now;
      order.codCollectedBy = params.actorId;
    }
    order.statusHistory.push({
      previousStatus: prevStatus,
      status: 'delivered',
      timestamp: now,
      updatedBy: params.actorId,
      actorName: params.actorName,
      actorRole: params.actorRole,
      note: `POD Verified (${method}): ${finalProof.proofRef}`,
    });
    await order.save({ session: session ?? undefined });

    if (delivery) {
      delivery.status = 'delivered';
      delivery.assignmentStatus = 'delivered';
      delivery.deliveredAt = now;
      delivery.otpVerified = true;
      if (finalProof.proofImageUrl) delivery.proofUrl = finalProof.proofImageUrl;
      delivery.timeline.push({ status: 'delivered', timestamp: now, note: `Verified (${finalProof.proofRef})` });
      await delivery.save({ session: session ?? undefined });
    }

    await RetailerDeliveryAssignment.updateMany(
      { orderId: order._id, status: { $in: ['assigned', 'accepted'] } },
      { $set: { status: 'completed', completedAt: now } },
      { session: session ?? undefined }
    );
  });

  if (delivery?.deliveryPartnerId) {
    const partner = await DeliveryPartner.findById(delivery.deliveryPartnerId);
    if (partner) {
      const dispatchTs = delivery.pickedUpAt || delivery.assignedAt || order.dispatchedAt || (delivery as unknown as { createdAt?: Date }).createdAt || now;
      const durationMins = Math.max(1, Math.round((now.getTime() - new Date(dispatchTs).getTime()) / 60000));
      const prevTotal = partner.totalDeliveries || 0;
      const newAvg = prevTotal === 0 ? durationMins : Math.round(((partner.avgDeliveryTimeMins || 0) * prevTotal + durationMins) / (prevTotal + 1));

      partner.totalDeliveries = prevTotal + 1;
      partner.totalEarningsPaise = (partner.totalEarningsPaise || 0) + (delivery.partnerEarningPaise || 2500);
      partner.avgDeliveryTimeMins = newAvg;
      const activeLeft = await RetailerDeliveryAssignment.countDocuments({
        deliveryPartnerId: partner._id,
        status: { $in: ['assigned', 'accepted'] },
      });
      if (activeLeft === 0 && partner.employmentStatus === 'active') {
        partner.availabilityStatus = 'available';
        partner.isAvailable = true;
        partner.currentDeliveryId = undefined;
        partner.currentOrderId = undefined;
      }
      partner.lastActiveAt = now;
      await partner.save();
    }
  }

  // Trigger Finance & Commission recognition cleanly
  await processOrderDeliveryPromotions(order);
  await evaluateAndRecognizeOrderCommission({
    orderId: order._id,
    eventType: 'order_delivered',
    actorId: params.actorId,
    actorName: params.actorName,
  });
  if (order.paymentMode === 'cash') {
    await recordCodCollection({
      orderId: order._id,
      collectedAmountPaise: order.totalPaise,
      deliveryPartnerId: params.actorId,
      deliveryPartnerName: params.actorName,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } else {
    await syncFinanceForOrder(order._id);
  }

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'ORDER_DELIVERED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `Delivered (${order.orderNumber})`,
    titleHi: `डिलीवर हो गया (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} has been delivered and verified (${finalProof.proofRef}).`,
  }).catch(() => undefined);

  await emitDeliveryRealtimeEvent(
    'delivery:proof-verified',
    order.sellerId,
    { orderId: String(order._id), proofRef: finalProof.proofRef, verificationStatus: 'verified' },
    [String(order.buyerId)]
  );
  await emitDeliveryRealtimeEvent(
    'delivery:completed',
    order.sellerId,
    { orderId: String(order._id), orderNumber: order.orderNumber },
    [String(order.buyerId)]
  );

  return { order, delivery, proof: finalProof };
}

export async function generateAndNotifyPickupReady(params: {
  shop: IShop;
  orderId: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const order = await Order.findOne({ _id: params.orderId, orderType: 'b2c', sellerId: params.shop._id });
  if (!order) throw new AppError(404, 'Pickup order not found', 'ORDER_NOT_FOUND');
  if (order.fulfillmentType !== 'store_pickup') {
    throw new AppError(400, 'Order is not a Store Pickup order', 'NOT_PICKUP_ORDER');
  }
  if (order.status === 'delivered') {
    throw new AppError(409, 'Pickup order already collected', 'ALREADY_COLLECTED');
  }

  const rawCode = generateOtpCode();
  const codeHash = signHmac(`PICKUP:${String(order._id)}:${rawCode}`, env.JWT_ACCESS_SECRET);
  const now = new Date();

  let proof = await RetailerDeliveryProof.findOne({ orderId: order._id });
  if (!proof) {
    proof = await RetailerDeliveryProof.create({
      proofRef: generateRef('PKP'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      shopId: params.shop._id,
      verificationMethod: 'authorized_recipient',
      otpHash: codeHash,
      otpExpiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
      otpAttempts: 0,
      otpMaxAttempts: 5,
      verificationStatus: 'pending',
    });
  } else {
    proof.otpHash = codeHash;
    proof.otpExpiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    proof.otpAttempts = 0;
    proof.otpUsedAt = undefined;
    proof.verificationStatus = 'pending';
    await proof.save();
  }

  const prev = order.status;
  order.status = 'ready_for_pickup';
  order.pickupVerification = {
    ...(order.pickupVerification || {}),
    codeGeneratedAt: now,
  };
  order.statusHistory.push({
    previousStatus: prev,
    status: 'ready_for_pickup',
    timestamp: now,
    updatedBy: params.actorId,
    actorName: params.actorName,
    actorRole: 'shopkeeper',
    note: 'Order packed and ready for customer store pickup',
  });
  await order.save();

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'PICKUP_READY',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `Ready for Store Pickup (${order.orderNumber})`,
    titleHi: `स्टोर पिकअप के लिए तैयार (${order.orderNumber})`,
    message: `Your order ${order.orderNumber} is ready at ${params.shop.name}. Share Pickup Code ${rawCode} at counter.`,
  });

  await emitDeliveryRealtimeEvent(
    'delivery:pickup-ready',
    params.shop._id,
    { orderId: String(order._id), orderNumber: order.orderNumber, proofRef: proof.proofRef },
    [String(order.buyerId)]
  );

  return { order, proofRef: proof.proofRef, codeExpiresAt: proof.otpExpiresAt };
}

export async function verifyAndCompleteStorePickup(params: {
  shop: IShop;
  orderId: string;
  pickupCode: string;
  collectorName?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const order = await Order.findOne({ _id: params.orderId, orderType: 'b2c', sellerId: params.shop._id });
  if (!order) throw new AppError(404, 'Pickup order not found', 'ORDER_NOT_FOUND');
  if (order.fulfillmentType !== 'store_pickup') {
    throw new AppError(400, 'Order is not a Store Pickup order', 'NOT_PICKUP_ORDER');
  }
  if (order.status === 'delivered') {
    throw new AppError(409, 'Store pickup has already been verified and collected.', 'DUPLICATE_PICKUP_CONFIRMATION');
  }

  const proof = await RetailerDeliveryProof.findOne({ orderId: order._id });
  if (!proof || !proof.otpHash) {
    throw new AppError(400, 'Pickup code has not been generated for this order yet.', 'PICKUP_CODE_NOT_GENERATED');
  }
  if (proof.otpUsedAt || proof.verificationStatus === 'verified') {
    throw new AppError(409, 'Pickup code already redeemed.', 'PICKUP_CODE_USED');
  }
  const now = new Date();
  if (!proof.otpExpiresAt || proof.otpExpiresAt < now) {
    throw new AppError(400, 'Pickup verification code has expired.', 'PICKUP_CODE_EXPIRED');
  }
  if (proof.otpAttempts >= (proof.otpMaxAttempts || 5)) {
    throw new AppError(429, 'Too many invalid pickup code attempts.', 'PICKUP_ATTEMPTS_EXCEEDED');
  }

  const okCode = verifyHmac(`PICKUP:${String(order._id)}:${params.pickupCode.trim()}`, proof.otpHash, env.JWT_ACCESS_SECRET);
  proof.otpAttempts += 1;
  proof.attemptsLog.push({
    method: 'pickup_code',
    success: okCode,
    reason: okCode ? 'Pickup code verified' : 'Invalid pickup code',
    actorId: params.actorId,
    timestamp: now,
  });
  if (!okCode) {
    await proof.save();
    throw new AppError(400, 'Invalid store pickup verification code.', 'INVALID_PICKUP_CODE');
  }

  proof.otpUsedAt = now;
  proof.verificationStatus = 'verified';
  proof.recipientName = params.collectorName?.trim() || order.deliveryAddress?.recipientName;
  proof.verifiedBy = params.actorId;
  proof.verifiedByName = params.actorName;
  proof.verifiedAt = now;
  await proof.save();

  const prev = order.status;
  order.status = 'delivered';
  order.deliveredAt = now;
  if (order.paymentMode === 'cash') {
    order.paymentStatus = 'paid';
    order.codCollectedPaise = order.totalPaise;
    order.codCollectedAt = now;
    order.codCollectedBy = params.actorId;
  }
  order.pickupVerification = {
    ...(order.pickupVerification || {}),
    verifiedAt: now,
    verifiedBy: params.actorId,
    collectorName: proof.recipientName,
  };
  order.statusHistory.push({
    previousStatus: prev,
    status: 'delivered',
    timestamp: now,
    updatedBy: params.actorId,
    actorName: params.actorName,
    actorRole: 'shopkeeper',
    note: `Store pickup collected by ${proof.recipientName || 'Customer'} (${proof.proofRef})`,
  });
  await order.save();

  await evaluateAndRecognizeOrderCommission({
    orderId: order._id,
    eventType: 'order_delivered',
    actorId: params.actorId,
    actorName: params.actorName,
  });
  await syncFinanceForOrder(order._id);

  await emitDeliveryRealtimeEvent(
    'delivery:pickup-collected',
    params.shop._id,
    { orderId: String(order._id), orderNumber: order.orderNumber, collectorName: proof.recipientName },
    [String(order.buyerId)]
  );

  return { order, proof };
}

export async function recordDeliveryFailureAndCreateReturn(params: {
  orderId: string;
  shopId?: Types.ObjectId;
  deliveryPartnerId?: Types.ObjectId;
  failureReason: 'customer_unavailable' | 'incorrect_address' | 'customer_refused' | 'customer_not_reachable' | 'area_inaccessible' | 'other';
  failureNotes?: string;
  failureProofUrl?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  if (params.shopId && String(order.sellerId) !== String(params.shopId)) {
    throw new AppError(403, 'Unauthorized for this order', 'FORBIDDEN');
  }
  if (order.status === 'delivered') {
    throw new AppError(400, 'Delivered orders cannot be marked failed.', 'ALREADY_DELIVERED');
  }

  const delivery = await Delivery.findOne({ orderId: order._id });
  if (params.deliveryPartnerId && delivery?.deliveryPartnerId && String(delivery.deliveryPartnerId) !== String(params.deliveryPartnerId)) {
    throw new AppError(403, 'You are not assigned to this delivery.', 'FORBIDDEN');
  }

  const now = new Date();
  if (delivery) {
    delivery.status = 'failed';
    delivery.assignmentStatus = 'delivery_failed';
    delivery.failureReason = params.failureReason;
    delivery.failureNotes = params.failureNotes;
    delivery.returnStatus = 'return_initiated';
    delivery.timeline.push({
      status: 'failed',
      timestamp: now,
      note: `Failed: ${params.failureReason}${params.failureNotes ? ` — ${params.failureNotes}` : ''}`,
    });
    await delivery.save();
  }

  const ret = await RetailerDeliveryReturn.create({
    returnRef: generateRef('DRT'),
    orderId: order._id,
    orderNumber: order.orderNumber,
    deliveryId: delivery?._id,
    shopId: order.sellerId,
    deliveryPartnerId: delivery?.deliveryPartnerId || params.deliveryPartnerId,
    failureReason: params.failureReason,
    failureNotes: params.failureNotes?.trim(),
    failureProofUrl: params.failureProofUrl?.trim(),
    resolutionDecision: 'pending',
    returnStatus: 'return_initiated',
    history: [
      {
        status: 'delivery_failed',
        note: `Reason: ${params.failureReason}`,
        actorId: params.actorId,
        actorName: params.actorName,
        timestamp: now,
      },
    ],
  });

  if (delivery?.deliveryPartnerId) {
    const partner = await DeliveryPartner.findById(delivery.deliveryPartnerId);
    if (partner) {
      partner.failedDeliveries = (partner.failedDeliveries || 0) + 1;
      await RetailerDeliveryAssignment.updateMany(
        { orderId: order._id, status: { $in: ['assigned', 'accepted'] } },
        { $set: { status: 'cancelled' } }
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
      }
      await partner.save();
    }
  }

  order.statusHistory.push({
    previousStatus: order.status,
    status: order.status,
    timestamp: now,
    updatedBy: params.actorId,
    actorName: params.actorName,
    actorRole: 'delivery_partner',
    note: `Delivery failed (${params.failureReason}): ${ret.returnRef}`,
  });
  await order.save();

  await notificationService.dispatch({
    userId: order.buyerId,
    event: 'DELIVERY_FAILED',
    category: 'delivery',
    entityType: 'Order',
    entityId: String(order._id),
    title: `Delivery Attempt Failed (${order.orderNumber})`,
    titleHi: `डिलीवरी प्रयास विफल (${order.orderNumber})`,
    message: `Delivery attempt for ${order.orderNumber} was unsuccessful (${params.failureReason.replace(/_/g, ' ')}). Store team will contact or reschedule.`,
  }).catch(() => undefined);

  await emitDeliveryRealtimeEvent(
    'delivery:failed',
    order.sellerId,
    { orderId: String(order._id), returnRef: ret.returnRef, failureReason: params.failureReason },
    [String(order.buyerId)]
  );

  return { returnRecord: ret, delivery };
}

export async function progressFailedOrReturnDelivery(params: {
  shop: IShop;
  returnId: string;
  decision?: 'retry' | 'reschedule' | 'cancel' | 'return';
  returnStatus?: 'return_in_transit' | 'returned_to_store' | 'inventory_review' | 'return_completed';
  rescheduledDate?: string;
  rescheduledSlotKey?: string;
  inventoryReviewPassed?: boolean;
  note?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const ret = await RetailerDeliveryReturn.findOne({ _id: params.returnId, shopId: params.shop._id });
  if (!ret) throw new AppError(404, 'Failed/return delivery record not found', 'RETURN_NOT_FOUND');

  const now = new Date();
  if (params.decision) {
    ret.resolutionDecision = params.decision;
    if (params.decision === 'retry' || params.decision === 'reschedule') {
      ret.rescheduledDate = params.rescheduledDate;
      ret.rescheduledSlotKey = params.rescheduledSlotKey;
      ret.returnStatus = 'none';
      await Delivery.updateOne(
        { orderId: ret.orderId },
        {
          $set: { status: 'unassigned', assignmentStatus: 'awaiting_assignment', returnStatus: 'none' },
          $push: { timeline: { status: 'unassigned', timestamp: now, note: `Scheduled for ${params.decision}` } },
        }
      );
    } else if (params.decision === 'return') {
      ret.returnStatus = params.returnStatus || 'return_in_transit';
    }
  }

  if (params.returnStatus) {
    // Do NOT allow return_completed or inventory restock unless physical inspection passed
    if (params.returnStatus === 'return_completed' && !ret.inventoryReviewPassed && !params.inventoryReviewPassed) {
      throw new AppError(400, 'Physical inventory verification is required before completing return.', 'INVENTORY_REVIEW_REQUIRED');
    }
    ret.returnStatus = params.returnStatus;
    if (params.inventoryReviewPassed) {
      ret.inventoryReviewPassed = true;
      ret.inventoryReviewedBy = params.actorId;
      ret.inventoryReviewedAt = now;
    }
    await Delivery.updateOne(
      { orderId: ret.orderId },
      { $set: { returnStatus: params.returnStatus, assignmentStatus: params.returnStatus === 'return_completed' ? 'returned' : 'delivery_failed' } }
    );
  }

  ret.history.push({
    status: params.returnStatus || params.decision || ret.returnStatus,
    note: params.note || 'Return/failure workflow updated',
    actorId: params.actorId,
    actorName: params.actorName,
    timestamp: now,
  });
  await ret.save();

  await emitDeliveryRealtimeEvent('delivery:returned', params.shop._id, {
    returnRef: ret.returnRef,
    orderId: String(ret.orderId),
    returnStatus: ret.returnStatus,
    decision: ret.resolutionDecision,
  });

  return ret;
}

export async function getDeliveryDashboardSnapshot(params: {
  shop: IShop;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const window = resolveDeliveryDateWindow(params.preset, params.startDate, params.endDate);
  const [staff, ordersInWindow, deliveriesInWindow, returnsInWindow] = await Promise.all([
    listStoreDeliveryStaff({ shopId: params.shop._id, filter: 'all' }),
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: params.shop._id,
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .select('orderNumber status fulfillmentType paymentStatus deliveryFeePaise totalPaise dispatchedAt deliveredAt createdAt deliveryAddress')
      .sort({ createdAt: -1 })
      .lean(),
    Delivery.find({
      sellerId: params.shop._id,
      orderType: 'b2c',
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .populate('deliveryPartnerId', 'fullName vehicleNumber')
      .lean(),
    RetailerDeliveryReturn.find({
      shopId: params.shop._id,
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
  ]);

  const activeStaff = staff.filter((s) => s.employmentStatus === 'active');
  const inactiveStaff = staff.filter((s) => s.employmentStatus === 'inactive');
  const availableStaff = activeStaff.filter((s) => s.availabilityStatus === 'available');
  const busyStaff = activeStaff.filter((s) => s.availabilityStatus === 'busy');

  const homeOrders = ordersInWindow.filter((o) => o.fulfillmentType !== 'store_pickup' && !['cancelled', 'rejected'].includes(o.status));
  const pickupOrders = ordersInWindow.filter((o) => o.fulfillmentType === 'store_pickup');
  const deliveredOrders = homeOrders.filter((o) => o.status === 'delivered');

  const assignmentByOrderId = new Map(deliveriesInWindow.map((d) => [String(d.orderId), d]));
  const ordersAwaitingAssignment = homeOrders.filter((o) => {
    const d = assignmentByOrderId.get(String(o._id));
    return ['accepted', 'processing', 'packed', 'ready_for_pickup', 'ready_for_dispatch'].includes(o.status) && (!d || d.status === 'unassigned');
  }).length;
  const ordersAssigned = deliveriesInWindow.filter((d) => ['assigned', 'accepted'].includes(d.status)).length;
  const ordersReadyForPickup = pickupOrders.filter((o) => o.status === 'ready_for_pickup').length;
  const ordersPickedUp = deliveriesInWindow.filter((d) => d.status === 'picked_up').length;
  const ordersOutForDelivery = deliveriesInWindow.filter((d) => d.status === 'in_transit').length + homeOrders.filter((o) => o.status === 'out_for_delivery' && !assignmentByOrderId.get(String(o._id))).length;

  const failedDeliveries = deliveriesInWindow.filter((d) => d.status === 'failed').length;
  const returnedDeliveries = returnsInWindow.filter((r) => r.returnStatus !== 'none').length;
  const totalDeliveryChargesPaise = homeOrders.reduce((s, o) => s + (o.deliveryFeePaise || 0), 0);

  // Genuine average delivery time from dispatchedAt / createdAt to deliveredAt (non-cancelled delivered orders only)
  const durationsMins: number[] = [];
  for (const o of deliveredOrders) {
    if (o.deliveredAt) {
      const startTs = o.dispatchedAt || o.createdAt;
      if (startTs) {
        durationsMins.push(Math.max(1, Math.round((new Date(o.deliveredAt).getTime() - new Date(startTs).getTime()) / 60000)));
      }
    }
  }
  const avgDeliveryTimeMins = durationsMins.length
    ? Math.round(durationsMins.reduce((s, v) => s + v, 0) / durationsMins.length)
    : 0;

  // Build 8 charts
  const dailyMap = new Map<string, { date: string; delivered: number; failed: number; chargesPaise: number; avgMinsSum: number; avgCount: number }>();
  const weeklyMap = new Map<string, { week: string; delivered: number; failed: number }>();
  const monthlyMap = new Map<string, { month: string; delivered: number; failed: number }>();

  for (const o of homeOrders) {
    const dt = new Date(o.createdAt || new Date());
    const ist = new Date(dt.getTime() + 5.5 * 3600000);
    const dKey = ist.toISOString().slice(0, 10);
    const mKey = ist.toISOString().slice(0, 7);
    const wDate = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
    const day = wDate.getUTCDay() || 7;
    wDate.setUTCDate(wDate.getUTCDate() - day + 1);
    const wKey = wDate.toISOString().slice(0, 10);

    const dEntry = dailyMap.get(dKey) || { date: dKey, delivered: 0, failed: 0, chargesPaise: 0, avgMinsSum: 0, avgCount: 0 };
    const wEntry = weeklyMap.get(wKey) || { week: wKey, delivered: 0, failed: 0 };
    const mEntry = monthlyMap.get(mKey) || { month: mKey, delivered: 0, failed: 0 };

    const dRec = assignmentByOrderId.get(String(o._id));
    if (o.status === 'delivered') {
      dEntry.delivered += 1;
      wEntry.delivered += 1;
      mEntry.delivered += 1;
      dEntry.chargesPaise += o.deliveryFeePaise || 0;
      if (o.deliveredAt && (o.dispatchedAt || o.createdAt)) {
        dEntry.avgMinsSum += Math.max(1, Math.round((new Date(o.deliveredAt).getTime() - new Date(o.dispatchedAt || o.createdAt!).getTime()) / 60000));
        dEntry.avgCount += 1;
      }
    } else if (dRec?.status === 'failed') {
      dEntry.failed += 1;
      wEntry.failed += 1;
      mEntry.failed += 1;
    }

    dailyMap.set(dKey, dEntry);
    weeklyMap.set(wKey, wEntry);
    monthlyMap.set(mKey, mEntry);
  }

  const dailySorted = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const staffPerformance = staff.map((s) => ({
    staffId: String(s._id),
    name: s.fullName,
    completed: s.totalDeliveries || 0,
    failed: s.failedDeliveries || 0,
    avgTimeMins: s.avgDeliveryTimeMins || 0,
    availabilityStatus: s.availabilityStatus,
  }));

  const statusDistribution = [
    { status: 'Delivered', count: deliveredOrders.length },
    { status: 'Out for Delivery', count: ordersOutForDelivery },
    { status: 'Assigned / Accepted', count: ordersAssigned },
    { status: 'Awaiting Assignment', count: ordersAwaitingAssignment },
    { status: 'Failed', count: failedDeliveries },
  ].filter((x) => x.count > 0);

  return {
    window,
    kpis: {
      totalDeliveryStaff: staff.length,
      activeDeliveryStaff: activeStaff.length,
      inactiveDeliveryStaff: inactiveStaff.length,
      availableDeliveryStaff: availableStaff.length,
      busyDeliveryStaff: busyStaff.length,
      ordersAwaitingAssignment,
      ordersAssigned,
      ordersReadyForPickup,
      ordersPickedUp,
      ordersOutForDelivery,
      successfullyDeliveredOrders: deliveredOrders.length,
      failedDeliveries,
      returnedDeliveries,
      customerPickupOrders: pickupOrders.length,
      totalDeliveryChargesPaise,
      avgDeliveryTimeMins,
    },
    charts: {
      dailyDeliveries: dailySorted,
      weeklyDeliveries: Array.from(weeklyMap.values()).sort((a, b) => a.week.localeCompare(b.week)),
      monthlyDeliveries: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      successVsFailed: dailySorted.map((d) => ({ date: d.date, delivered: d.delivered, failed: d.failed })),
      staffPerformance,
      statusDistribution,
      deliveryChargesCollection: dailySorted.map((d) => ({ date: d.date, chargesPaise: d.chargesPaise })),
      avgDeliveryCompletionTime: dailySorted.map((d) => ({
        date: d.date,
        avgMins: d.avgCount ? Math.round(d.avgMinsSum / d.avgCount) : 0,
      })),
    },
  };
}
