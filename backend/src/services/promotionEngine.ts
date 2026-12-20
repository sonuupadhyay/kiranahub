import mongoose, { ClientSession, Types } from 'mongoose';
import { Coupon, ICoupon } from '../models/Platform.js';
import { PromotionCampaign } from '../models/EnterpriseGovernance.js';
import { Order, IOrder } from '../models/Orders.js';
import { User } from '../models/User.js';
import { PincodeServiceArea } from '../models/Business.js';
import { WalletTransaction } from '../models/Finance.js';
import {
  CouponRedemption,
  DiscountRule,
  FlashSale,
  FlashSaleProduct,
  ILoyaltyAccount,
  LoyaltyAccount,
  LoyaltyCampaign,
  LoyaltyTransaction,
  PromotionalBanner,
  PromotionAuditLog,
  PromotionEvent,
  PromotionGlobalSettings,
  PromotionalNotification,
  ReferralCampaign,
  ReferralCode,
  ReferralTransaction,
} from '../models/CustomerPromotions.js';
import { AppError } from '../utils/errors.js';
import { applyBps } from '../utils/money.js';
import { generateRef } from '../utils/crypto.js';
import { notificationService } from './notifications.js';
import { publishDomainEvent } from './events.js';

let lastLifecycleSyncMs = 0;

export async function getOrCreatePromoSettings() {
  const existing = await PromotionGlobalSettings.findOne({ key: 'default' }).lean();
  if (existing) return existing;
  const created = await PromotionGlobalSettings.create({ key: 'default' });
  return created.toObject();
}

export async function syncPromotionLifecycles(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && nowMs - lastLifecycleSyncMs < 4000) return;
  lastLifecycleSyncMs = nowMs;

  const settings = await PromotionGlobalSettings.findOne({ key: 'default' }).select('autoLifecycleSyncEnabled').lean();
  if (settings && settings.autoLifecycleSyncEnabled === false && !force) return;

  const now = new Date(nowMs);
  await Promise.all([
    Coupon.updateMany(
      { lifecycleStatus: 'scheduled', validFrom: { $lte: now }, validUntil: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    Coupon.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, validUntil: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    DiscountRule.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    DiscountRule.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    FlashSale.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    FlashSale.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    PromotionalBanner.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    PromotionalBanner.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    ReferralCampaign.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    ReferralCampaign.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    LoyaltyCampaign.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    LoyaltyCampaign.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    PromotionCampaign.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    PromotionCampaign.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    PromotionalNotification.updateMany(
      { lifecycleStatus: 'scheduled', expiresAt: { $lte: now } },
      { $set: { lifecycleStatus: 'cancelled' } }
    ),
  ]);
}

export async function recordPromotionAudit(params: {
  entityType: string;
  entityId: Types.ObjectId | string;
  entityCode?: string;
  action: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName?: string;
  actorRole?: string;
  reason?: string;
}) {
  await PromotionAuditLog.create({
    entityType: params.entityType,
    entityId: params.entityId,
    entityCode: params.entityCode,
    action: params.action,
    previousState: params.previousState,
    newState: params.newState,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    reason: params.reason,
    timestamp: new Date(),
  });
}

export async function getCustomerContext(userId: Types.ObjectId | string, pincode?: string) {
  const [user, validOrderCount, cityFromPin] = await Promise.all([
    User.findById(userId).select('fullName mobile deliveryLocation status roles createdAt').lean(),
    Order.countDocuments({
      buyerId: userId,
      orderType: 'b2c',
      status: { $nin: ['cancelled', 'rejected'] },
    }),
    pincode
      ? PincodeServiceArea.findOne({ pincode }).select('city state').lean()
      : Promise.resolve(null),
  ]);

  const effectivePincode = pincode || user?.deliveryLocation?.pincode || '';
  const effectiveCity = (cityFromPin?.city || user?.deliveryLocation?.city || '').trim();
  const isNewCustomer = validOrderCount === 0;
  const segment = validOrderCount === 0 ? 'new' : validOrderCount >= 5 ? 'vip' : 'existing';

  return {
    userId: String(userId),
    user,
    validOrderCount,
    isNewCustomer,
    segment,
    pincode: effectivePincode,
    city: effectiveCity,
  };
}

export function matchesTargeting(params: {
  targetPincodes?: string[];
  targetCities?: string[];
  customerSegment?: string;
  targetCustomerIds?: Array<Types.ObjectId | string>;
  ctx: Awaited<ReturnType<typeof getCustomerContext>>;
}): { ok: boolean; reason?: string } {
  const { targetPincodes = [], targetCities = [], customerSegment = 'all', targetCustomerIds = [], ctx } = params;

  if (targetPincodes.length > 0) {
    if (!ctx.pincode || !targetPincodes.includes(ctx.pincode)) {
      return {
        ok: false,
        reason: `This offer is only valid for delivery pincodes: ${targetPincodes.slice(0, 4).join(', ')}`,
      };
    }
  }

  if (targetCities.length > 0 && ctx.city) {
    const cityMatch = targetCities.some((c) => c.trim().toLowerCase() === ctx.city.toLowerCase());
    if (!cityMatch) {
      return { ok: false, reason: `This offer is not valid in ${ctx.city}` };
    }
  }

  if (targetCustomerIds.length > 0) {
    const idSet = new Set(targetCustomerIds.map(String));
    if (!idSet.has(ctx.userId)) {
      return { ok: false, reason: 'This offer is restricted to selected customers' };
    }
  }

  if (customerSegment && customerSegment !== 'all') {
    if (customerSegment === 'new' && !ctx.isNewCustomer) {
      return { ok: false, reason: 'This offer is valid only for new/first-time customers' };
    }
    if (customerSegment === 'existing' && ctx.isNewCustomer) {
      return { ok: false, reason: 'This offer is valid only for existing customers' };
    }
    if (customerSegment === 'vip' && ctx.validOrderCount < 5) {
      return { ok: false, reason: 'This offer is exclusive to VIP customers (5+ orders)' };
    }
    if (customerSegment === 'returning' && ctx.validOrderCount < 2) {
      return { ok: false, reason: 'This offer is valid for returning customers' };
    }
  }

  return { ok: true };
}

export interface CartEvalItemInput {
  productId: Types.ObjectId | string;
  sellerId: Types.ObjectId | string;
  categoryId?: Types.ObjectId | string;
  brand?: string;
  name: string;
  quantity: number;
  baseUnitPricePaise: number;
}

export interface EvaluatedCartPromotions {
  items: Array<
    CartEvalItemInput & {
      effectiveUnitPricePaise: number;
      flashSaleDiscountPerUnitPaise: number;
      flashSaleDiscountTotalPaise: number;
      flashSaleId?: string;
      flashSaleProductId?: string;
      flashSaleName?: string;
    }
  >;
  baseSubtotalPaise: number;
  flashSaleDiscountPaise: number;
  effectiveSubtotalPaise: number;
  appliedDiscountRules: Array<{
    ruleId: string;
    code: string;
    name: string;
    nameHi?: string;
    discountPaise: number;
    stackWithCoupon: boolean;
  }>;
  rulesDiscountPaise: number;
  couponDiscountPaise: number;
  appliedCoupon: {
    couponId: string;
    code: string;
    title: string;
    titleHi?: string;
    discountPaise: number;
  } | null;
  couponError?: string;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountPaise: number;
  loyaltyError?: string;
  totalPromotionDiscountPaise: number;
}

export async function evaluateCartPromotions(params: {
  userId: Types.ObjectId | string;
  items: CartEvalItemInput[];
  pincode?: string;
  paymentMode?: string;
  couponCode?: string;
  redeemLoyaltyPoints?: number;
  strictCoupon?: boolean;
  strictLoyalty?: boolean;
}): Promise<EvaluatedCartPromotions> {
  await syncPromotionLifecycles();

  const now = new Date();
  const settings = await getOrCreatePromoSettings();
  const ctx = await getCustomerContext(params.userId, params.pincode);

  // 1. Active Flash Sales Check
  const activeFlashSales = await FlashSale.find({
    isActive: true,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  })
    .sort({ priority: 1, startsAt: 1 })
    .lean();

  const eligibleFlashIds = activeFlashSales
    .filter(
      (fs) =>
        matchesTargeting({
          targetPincodes: fs.targetPincodes,
          targetCities: fs.targetCities,
          customerSegment: fs.customerSegment,
          ctx,
        }).ok
    )
    .map((fs) => fs._id);

  const productIds = params.items.map((i) => i.productId);
  const flashProducts =
    eligibleFlashIds.length > 0 && productIds.length > 0
      ? await FlashSaleProduct.find({
          flashSaleId: { $in: eligibleFlashIds },
          productId: { $in: productIds },
          isActive: true,
          remainingPromoQty: { $gt: 0 },
        }).lean()
      : [];

  const flashSaleMap = new Map(activeFlashSales.map((fs) => [String(fs._id), fs]));
  const flashByProduct = new Map<string, (typeof flashProducts)[number]>();
  for (const fp of flashProducts) {
    const pid = String(fp.productId);
    if (!flashByProduct.has(pid)) {
      flashByProduct.set(pid, fp);
    }
  }

  let baseSubtotalPaise = 0;
  let flashSaleDiscountPaise = 0;
  const evaluatedItems = [];
  let usedFlashSale = false;

  for (const item of params.items) {
    const lineBase = item.baseUnitPricePaise * item.quantity;
    baseSubtotalPaise += lineBase;

    const fp = flashByProduct.get(String(item.productId));
    const fs = fp ? flashSaleMap.get(String(fp.flashSaleId)) : undefined;

    if (fp && fs && fp.promotionalPricePaise < item.baseUnitPricePaise && fp.remainingPromoQty >= item.quantity) {
      // Check per-customer flash sale purchase limit (only counting flash-sale purchases since campaign start)
      const fsCreatedAt = (fs as { createdAt?: Date }).createdAt;
      const windowStart = fsCreatedAt && fsCreatedAt > fs.startsAt ? fsCreatedAt : fs.startsAt;
      const priorOrdered = await Order.aggregate([
        {
          $match: {
            buyerId: new mongoose.Types.ObjectId(String(params.userId)),
            status: { $nin: ['cancelled', 'rejected'] },
            createdAt: { $gte: windowStart },
          },
        },
        { $unwind: '$items' },
        {
          $match: {
            'items.productId': new mongoose.Types.ObjectId(String(item.productId)),
            'items.appliedPricingTier': 'flash_sale',
          },
        },
        { $group: { _id: null, qty: { $sum: '$items.quantity' } } },
      ]);
      const alreadyBought = Number(priorOrdered[0]?.qty || 0);
      const canBuyPromoQty = Math.max(0, Math.min(fp.remainingPromoQty, fp.perCustomerLimit - alreadyBought));

      if (canBuyPromoQty >= item.quantity) {
        const diffPerUnit = item.baseUnitPricePaise - fp.promotionalPricePaise;
        const totalDiff = diffPerUnit * item.quantity;
        flashSaleDiscountPaise += totalDiff;
        usedFlashSale = true;
        evaluatedItems.push({
          ...item,
          effectiveUnitPricePaise: fp.promotionalPricePaise,
          flashSaleDiscountPerUnitPaise: diffPerUnit,
          flashSaleDiscountTotalPaise: totalDiff,
          flashSaleId: String(fs._id),
          flashSaleProductId: String(fp._id),
          flashSaleName: fs.name,
        });
        continue;
      }
    }

    evaluatedItems.push({
      ...item,
      effectiveUnitPricePaise: item.baseUnitPricePaise,
      flashSaleDiscountPerUnitPaise: 0,
      flashSaleDiscountTotalPaise: 0,
    });
  }

  const effectiveSubtotalPaise = Math.max(0, baseSubtotalPaise - flashSaleDiscountPaise);

  // 2. Dynamic Discount Rules Engine
  const activeRules = await DiscountRule.find({
    isActive: true,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  })
    .sort({ priority: 1, createdAt: 1 })
    .lean();

  const appliedDiscountRules: EvaluatedCartPromotions['appliedDiscountRules'] = [];
  let rulesDiscountPaise = 0;
  let blockCouponFromRules = false;
  const currentHour = now.getHours();
  const currentDay = now.getDay();

  for (const rule of activeRules) {
    if (effectiveSubtotalPaise <= 0 || effectiveSubtotalPaise - rulesDiscountPaise <= 0) break;

    const tgt = matchesTargeting({
      targetPincodes: rule.targetPincodes,
      targetCities: rule.targetCities,
      customerSegment: rule.customerSegment,
      targetCustomerIds: rule.targetCustomerIds,
      ctx,
    });
    if (!tgt.ok) continue;
    if (rule.ruleType === 'first_order' && !ctx.isNewCustomer) continue;
    if (effectiveSubtotalPaise < (rule.minCartPaise || 0)) continue;

    if (rule.timeWindow && (rule.timeWindow.startHour !== undefined || rule.timeWindow.endHour !== undefined)) {
      const sh = rule.timeWindow.startHour ?? 0;
      const eh = rule.timeWindow.endHour ?? 23;
      if (currentHour < sh || currentHour > eh) continue;
    }
    if (rule.timeWindow?.daysOfWeek?.length && !rule.timeWindow.daysOfWeek.includes(currentDay)) continue;

    const totalQty = evaluatedItems.reduce((s, i) => s + i.quantity, 0);
    if (rule.minQuantity > 1 && totalQty < rule.minQuantity) continue;

    const targetProdSet = new Set((rule.targetProductIds || []).map(String));
    const targetCatSet = new Set((rule.targetCategoryIds || []).map(String));
    const targetBrandSet = new Set((rule.targetBrands || []).map((b) => b.trim().toLowerCase()));
    const excludedProdSet = new Set((rule.excludedProductIds || []).map(String));
    const excludedCatSet = new Set((rule.excludedCategoryIds || []).map(String));

    let ruleEligibleSubtotal = 0;
    for (const it of evaluatedItems) {
      const pid = String(it.productId);
      const cid = it.categoryId ? String(it.categoryId) : '';
      const br = (it.brand || '').trim().toLowerCase();
      if (excludedProdSet.has(pid) || (cid && excludedCatSet.has(cid))) continue;
      if (targetProdSet.size > 0 && !targetProdSet.has(pid)) continue;
      if (targetCatSet.size > 0 && (!cid || !targetCatSet.has(cid))) continue;
      if (targetBrandSet.size > 0 && (!br || !targetBrandSet.has(br))) continue;
      ruleEligibleSubtotal += it.effectiveUnitPricePaise * it.quantity;
    }
    if (ruleEligibleSubtotal <= 0) continue;

    let disc =
      rule.discountType === 'flat'
        ? rule.discountValue
        : applyBps(ruleEligibleSubtotal, rule.discountValue);
    if (rule.maxDiscountPaise) disc = Math.min(disc, rule.maxDiscountPaise);
    const remainingPayable = Math.max(0, effectiveSubtotalPaise - rulesDiscountPaise);
    disc = Math.min(disc, remainingPayable);
    if (disc <= 0) continue;

    appliedDiscountRules.push({
      ruleId: String(rule._id),
      code: rule.code,
      name: rule.name,
      nameHi: rule.nameHi,
      discountPaise: disc,
      stackWithCoupon: rule.stackWithCoupon !== false,
    });
    rulesDiscountPaise += disc;
    if (rule.stackWithCoupon === false) blockCouponFromRules = true;
    if (!rule.stackable) break;
  }

  // 3. Strict Coupon Validation
  let appliedCoupon: EvaluatedCartPromotions['appliedCoupon'] = null;
  let couponDiscountPaise = 0;
  let couponError: string | undefined;

  if (params.couponCode && effectiveSubtotalPaise > 0) {
    const code = params.couponCode.trim().toUpperCase();
    const coupon: ICoupon | null = await Coupon.findOne({ code });

    const failCoupon = (msg: string, errCode: string) => {
      if (params.strictCoupon) throw new AppError(400, msg, errCode);
      couponError = msg;
    };

    if (!coupon) {
      failCoupon(`Coupon ${code} does not exist`, 'COUPON_NOT_FOUND');
    } else if (!coupon.isActive || (coupon.lifecycleStatus && coupon.lifecycleStatus !== 'active')) {
      failCoupon(`Coupon ${code} is currently ${coupon.lifecycleStatus || 'inactive'}`, 'COUPON_INACTIVE');
    } else if (coupon.validFrom > now) {
      failCoupon(`Coupon ${code} starts on ${coupon.validFrom.toISOString()}`, 'COUPON_NOT_STARTED');
    } else if (coupon.validUntil < now) {
      failCoupon(`Coupon ${code} has expired`, 'COUPON_EXPIRED');
    } else if (coupon.targetChannel === 'b2b') {
      failCoupon(`Coupon ${code} is restricted to B2B orders`, 'COUPON_CHANNEL_MISMATCH');
    } else if (coupon.usedCount >= coupon.usageLimit) {
      failCoupon(`Coupon ${code} has reached its maximum total redemption limit`, 'COUPON_LIMIT_EXHAUSTED');
    } else if (usedFlashSale && settings.allowFlashSaleWithCoupon === false && !coupon.stackable) {
      failCoupon(`Coupon ${code} cannot be combined with Flash Sale pricing`, 'COUPON_FLASH_STACK_BLOCKED');
    } else if (
      appliedDiscountRules.length > 0 &&
      (settings.allowCouponWithDiscountRules === false || blockCouponFromRules) &&
      !coupon.stackable
    ) {
      failCoupon(`Coupon ${code} cannot be stacked with active automatic discount rules`, 'COUPON_STACK_BLOCKED');
    } else if (
      coupon.applicablePaymentModes?.length &&
      params.paymentMode &&
      !coupon.applicablePaymentModes.includes(params.paymentMode)
    ) {
      failCoupon(
        `Coupon ${code} is valid only for ${coupon.applicablePaymentModes.join(', ')} payment methods`,
        'COUPON_PAYMENT_METHOD_INELIGIBLE'
      );
    } else {
      const custRedemptions = await CouponRedemption.countDocuments({
        couponId: coupon._id,
        customerId: params.userId,
        status: 'applied',
      });
      const perCustLimit = coupon.singleUse ? 1 : Math.max(1, coupon.perCustomerLimit || 5);
      if (custRedemptions >= perCustLimit) {
        failCoupon(
          coupon.singleUse
            ? `Coupon ${code} is single-use and already redeemed`
            : `You have already used coupon ${code} the maximum ${perCustLimit} time(s)`,
          'COUPON_CUSTOMER_LIMIT_EXCEEDED'
        );
      } else if (coupon.firstOrderOnly && !ctx.isNewCustomer) {
        failCoupon(`Coupon ${code} is valid only on your first order`, 'COUPON_FIRST_ORDER_ONLY');
      } else {
        const tgt = matchesTargeting({
          targetPincodes: coupon.targetPincodes,
          targetCities: coupon.targetCities?.length ? coupon.targetCities : coupon.customerTargeting?.cities,
          customerSegment: coupon.customerTargeting?.audience,
          targetCustomerIds: coupon.customerTargeting?.customerIds,
          ctx,
        });
        if (!tgt.ok) {
          failCoupon(tgt.reason || `Coupon ${code} is not eligible for your account or location`, 'COUPON_INELIGIBLE');
        } else {
          // Product / category eligibility & exclusions
          const appProd = new Set((coupon.applicableProductIds || []).map(String));
          const appCat = new Set([
            ...(coupon.applicableCategoryIds || []).map(String),
            ...(coupon.targetCategoryId ? [String(coupon.targetCategoryId)] : []),
          ]);
          const excProd = new Set((coupon.excludedProductIds || []).map(String));
          const excCat = new Set((coupon.excludedCategoryIds || []).map(String));

          let eligibleCartAmount = 0;
          for (const it of evaluatedItems) {
            const pid = String(it.productId);
            const cid = it.categoryId ? String(it.categoryId) : '';
            if (excProd.has(pid) || (cid && excCat.has(cid))) continue;
            if (appProd.size > 0 && !appProd.has(pid)) continue;
            if (appCat.size > 0 && (!cid || !appCat.has(cid))) continue;
            eligibleCartAmount += it.effectiveUnitPricePaise * it.quantity;
          }

          if (eligibleCartAmount <= 0) {
            failCoupon(`None of the items in your cart qualify for coupon ${code}`, 'COUPON_PRODUCT_INELIGIBLE');
          } else if (eligibleCartAmount < (coupon.minOrderPaise || 0)) {
            failCoupon(
              `Minimum eligible cart amount of ₹${((coupon.minOrderPaise || 0) / 100).toFixed(0)} required for ${code}`,
              'COUPON_MIN_CART_NOT_MET'
            );
          } else {
            let disc =
              coupon.discountType === 'flat'
                ? coupon.discountValue
                : applyBps(eligibleCartAmount, coupon.discountValue);
            if (coupon.maxDiscountPaise) {
              disc = Math.min(disc, coupon.maxDiscountPaise);
            }
            const afterRulesPayable = Math.max(0, effectiveSubtotalPaise - rulesDiscountPaise);
            disc = Math.min(disc, afterRulesPayable);
            if (disc > 0) {
              couponDiscountPaise = disc;
              appliedCoupon = {
                couponId: String(coupon._id),
                code: coupon.code,
                title: coupon.title,
                titleHi: coupon.titleHi,
                discountPaise: disc,
              };
            }
          }
        }
      }
    }
  }

  // 4. Loyalty Redemption Evaluation
  let loyaltyPointsRedeemed = 0;
  let loyaltyDiscountPaise = 0;
  let loyaltyError: string | undefined;
  const reqPts = Math.max(0, Math.floor(Number(params.redeemLoyaltyPoints || 0)));

  if (reqPts > 0 && effectiveSubtotalPaise > 0) {
    const activeLoyalty = await LoyaltyCampaign.findOne({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .lean();
    const acct = await LoyaltyAccount.findOne({ customerId: params.userId }).lean();

    const failLoyalty = (msg: string) => {
      if (params.strictLoyalty) throw new AppError(400, msg, 'LOYALTY_REDEMPTION_INVALID');
      loyaltyError = msg;
    };

    if (!activeLoyalty) {
      failLoyalty('No active loyalty redemption campaign is currently running');
    } else if (!acct || acct.availablePoints < reqPts) {
      failLoyalty(`Insufficient loyalty points (available: ${acct?.availablePoints || 0})`);
    } else if (reqPts < activeLoyalty.minRedemptionPoints) {
      failLoyalty(`Minimum ${activeLoyalty.minRedemptionPoints} loyalty points required to redeem`);
    } else if (effectiveSubtotalPaise < activeLoyalty.minOrderPaise) {
      failLoyalty(`Minimum order of ₹${(activeLoyalty.minOrderPaise / 100).toFixed(0)} required for loyalty redemption`);
    } else {
      const cappedPts = Math.min(reqPts, activeLoyalty.maxRedemptionPerOrderPoints, acct.availablePoints);
      const afterCouponPayable = Math.max(0, effectiveSubtotalPaise - rulesDiscountPaise - couponDiscountPaise);
      const rawDiscountPaise = cappedPts * activeLoyalty.pointValuePaise;
      loyaltyDiscountPaise = Math.min(rawDiscountPaise, afterCouponPayable);
      loyaltyPointsRedeemed =
        activeLoyalty.pointValuePaise > 0 ? Math.floor(loyaltyDiscountPaise / activeLoyalty.pointValuePaise) : 0;
      loyaltyDiscountPaise = loyaltyPointsRedeemed * activeLoyalty.pointValuePaise;
    }
  }

  // Enforce global max discount cap %
  const maxAllowedDiscount = applyBps(baseSubtotalPaise, (settings.maxStackableDiscountPct || 60) * 100);
  let totalCombined = flashSaleDiscountPaise + rulesDiscountPaise + couponDiscountPaise + loyaltyDiscountPaise;
  if (totalCombined > maxAllowedDiscount && baseSubtotalPaise > 0) {
    // Trim loyalty then coupon/rules excess cleanly if global cap exceeded
    const excess = totalCombined - maxAllowedDiscount;
    let remainingExcess = excess;
    if (loyaltyDiscountPaise > 0 && remainingExcess > 0) {
      const cut = Math.min(loyaltyDiscountPaise, remainingExcess);
      loyaltyDiscountPaise -= cut;
      remainingExcess -= cut;
    }
    if (couponDiscountPaise > 0 && remainingExcess > 0) {
      const cut = Math.min(couponDiscountPaise, remainingExcess);
      couponDiscountPaise -= cut;
      remainingExcess -= cut;
      if (appliedCoupon) appliedCoupon.discountPaise = couponDiscountPaise;
    }
    if (rulesDiscountPaise > 0 && remainingExcess > 0) {
      const cut = Math.min(rulesDiscountPaise, remainingExcess);
      rulesDiscountPaise -= cut;
      remainingExcess -= cut;
    }
    totalCombined = flashSaleDiscountPaise + rulesDiscountPaise + couponDiscountPaise + loyaltyDiscountPaise;
  }

  return {
    items: evaluatedItems,
    baseSubtotalPaise,
    flashSaleDiscountPaise,
    effectiveSubtotalPaise,
    appliedDiscountRules,
    rulesDiscountPaise,
    couponDiscountPaise,
    appliedCoupon,
    couponError,
    loyaltyPointsRedeemed,
    loyaltyDiscountPaise,
    loyaltyError,
    totalPromotionDiscountPaise: totalCombined,
  };
}

export async function reserveFlashSaleStockAtomic(params: {
  flashSaleProductId: Types.ObjectId | string;
  qty: number;
  session?: ClientSession | null;
}) {
  const updated = await FlashSaleProduct.findOneAndUpdate(
    {
      _id: params.flashSaleProductId,
      isActive: true,
      remainingPromoQty: { $gte: params.qty },
    },
    { $inc: { remainingPromoQty: -params.qty, soldQty: params.qty } },
    { new: true, session: params.session ?? undefined }
  );
  if (!updated) {
    throw new AppError(409, 'Flash sale promotional stock exhausted', 'FLASH_SALE_OUT_OF_STOCK');
  }
  return updated;
}

export async function releaseFlashSaleStockAtomic(params: {
  flashSaleProductId: Types.ObjectId | string;
  qty: number;
  session?: ClientSession | null;
}) {
  await FlashSaleProduct.updateOne(
    { _id: params.flashSaleProductId, soldQty: { $gte: params.qty } },
    { $inc: { remainingPromoQty: params.qty, soldQty: -params.qty } },
    { session: params.session ?? undefined }
  );
}

export async function getOrCreateLoyaltyAccount(customerId: Types.ObjectId | string, session?: ClientSession | null): Promise<ILoyaltyAccount> {
  let acct = await LoyaltyAccount.findOne({ customerId }).session(session ?? null);
  if (!acct) {
    const [created] = await LoyaltyAccount.create([{ customerId }], { session: session ?? undefined });
    acct = created;
  }
  return acct;
}

export function computeLoyaltyTier(lifetimePoints: number, thresholds?: { silver?: number; gold?: number; platinum?: number }): 'bronze' | 'silver' | 'gold' | 'platinum' {
  const p = thresholds?.platinum ?? 5000;
  const g = thresholds?.gold ?? 2000;
  const s = thresholds?.silver ?? 500;
  if (lifetimePoints >= p) return 'platinum';
  if (lifetimePoints >= g) return 'gold';
  if (lifetimePoints >= s) return 'silver';
  return 'bronze';
}

export async function deductLoyaltyPointsAtomic(params: {
  customerId: Types.ObjectId | string;
  points: number;
  valuePaise: number;
  orderId: Types.ObjectId;
  orderNumber: string;
  session?: ClientSession | null;
}) {
  if (params.points <= 0) return null;
  await getOrCreateLoyaltyAccount(params.customerId, params.session);
  const updated = await LoyaltyAccount.findOneAndUpdate(
    { customerId: params.customerId, availablePoints: { $gte: params.points } },
    { $inc: { availablePoints: -params.points, lifetimeRedeemedPoints: params.points }, $set: { lastActivityAt: new Date() } },
    { new: true, session: params.session ?? undefined }
  );
  if (!updated) {
    throw new AppError(400, 'Insufficient loyalty points balance for redemption', 'INSUFFICIENT_LOYALTY_POINTS');
  }
  await LoyaltyTransaction.create(
    [
      {
        accountId: updated._id,
        customerId: params.customerId,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        type: 'redeem',
        points: -params.points,
        balanceBefore: updated.availablePoints + params.points,
        balanceAfter: updated.availablePoints,
        valuePaise: params.valuePaise,
        description: `Redeemed ${params.points} loyalty points on order ${params.orderNumber}`,
        idempotencyKey: `redeem_${String(params.orderId)}`,
      },
    ],
    { session: params.session ?? undefined }
  );
  await PromotionEvent.create([
    {
      entityType: 'loyalty',
      entityId: updated._id,
      code: params.orderNumber,
      eventType: 'redeem',
      customerId: params.customerId,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      discountPaise: params.valuePaise,
      metadata: { points: params.points },
    },
  ]);
  return updated;
}

export async function processOrderDeliveryPromotions(order: IOrder): Promise<void> {
  if (!order || order.orderType !== 'b2c' || order.status !== 'delivered') return;

  await syncPromotionLifecycles();
  const now = new Date();
  const buyer = await User.findById(order.buyerId).select('referredBy referralCode deliveryLocation fullName').lean();
  if (!buyer) return;

  // 1. Loyalty Points Earning (idempotent per order)
  const existingEarn = await LoyaltyTransaction.findOne({ idempotencyKey: `earn_${String(order._id)}` }).lean();
  if (!existingEarn) {
    const activeLoyalty = await LoyaltyCampaign.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .lean();

    const ctx = await getCustomerContext(order.buyerId, order.deliveryAddress?.pincode);
    const matchingLoyalty = activeLoyalty.find(
      (c) =>
        order.totalPaise >= (c.minOrderPaise || 0) &&
        matchesTargeting({
          targetPincodes: c.targetPincodes,
          targetCities: c.targetCities,
          customerSegment: c.customerSegment,
          ctx,
        }).ok
    );

    if (matchingLoyalty) {
      const priorDelivered = await Order.countDocuments({
        buyerId: order.buyerId,
        orderType: 'b2c',
        status: 'delivered',
        _id: { $ne: order._id },
      });
      const spendUnit = Math.max(100, matchingLoyalty.spendUnitPaise || 10000);
      const basePts = Math.floor(order.totalPaise / spendUnit) * matchingLoyalty.pointsPerPurchase;
      const firstBonus = priorDelivered === 0 ? matchingLoyalty.firstOrderBonusPoints || 0 : 0;
      const totalPts = basePts + (matchingLoyalty.bonusPoints || 0) + firstBonus;

      if (totalPts > 0) {
        const acct = await getOrCreateLoyaltyAccount(order.buyerId);
        const before = acct.availablePoints;
        acct.availablePoints += totalPts;
        acct.lifetimeEarnedPoints += totalPts;
        acct.tier = computeLoyaltyTier(acct.lifetimeEarnedPoints, matchingLoyalty.tierThresholds);
        acct.lastActivityAt = now;
        await acct.save();

        await LoyaltyTransaction.create({
          accountId: acct._id,
          customerId: order.buyerId,
          campaignId: matchingLoyalty._id,
          orderId: order._id,
          orderNumber: order.orderNumber,
          type: firstBonus > 0 && basePts === 0 ? 'first_order_bonus' : 'earn',
          points: totalPts,
          balanceBefore: before,
          balanceAfter: acct.availablePoints,
          valuePaise: totalPts * (matchingLoyalty.pointValuePaise || 100),
          description: `Earned ${totalPts} points for delivered order ${order.orderNumber}`,
          expiresAt: new Date(now.getTime() + (matchingLoyalty.expiryDays || 365) * 86400000),
          idempotencyKey: `earn_${String(order._id)}`,
        });

        await PromotionEvent.create({
          entityType: 'loyalty',
          entityId: matchingLoyalty._id,
          code: matchingLoyalty.code,
          eventType: 'conversion',
          customerId: order.buyerId,
          orderId: order._id,
          orderNumber: order.orderNumber,
          orderValuePaise: order.totalPaise,
          metadata: { pointsEarned: totalPts },
        });
      }
    }
  }

  // 2. Referral Reward Verification & Credit
  if (buyer.referredBy && String(buyer.referredBy) !== String(order.buyerId)) {
    const activeReferralCampaigns = await ReferralCampaign.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .lean();

    const ctx = await getCustomerContext(order.buyerId, order.deliveryAddress?.pincode);
    for (const camp of activeReferralCampaigns) {
      if (camp.usedCount >= camp.totalUsageLimit) continue;
      if (order.totalPaise < (camp.minQualifyingOrderPaise || 0)) continue;
      if (
        !matchesTargeting({
          targetPincodes: camp.targetPincodes,
          targetCities: camp.targetCities,
          customerSegment: camp.targetCustomerGroup,
          ctx,
        }).ok
      ) {
        continue;
      }

      // Prevent duplicate referral rewards for this customer on this campaign
      const existingTxn = await ReferralTransaction.findOne({
        campaignId: camp._id,
        referredCustomerId: order.buyerId,
      }).lean();
      if (existingTxn) continue;

      const referrerRewardCount = await ReferralTransaction.countDocuments({
        campaignId: camp._id,
        referrerId: buyer.referredBy,
        status: 'rewarded',
      });
      if (referrerRewardCount >= camp.maxReferralsPerCustomer) continue;

      const referrer = await User.findById(buyer.referredBy).select('fullName referralCode').lean();
      if (!referrer) continue;

      const calcReward = (val: number) => {
        if (camp.rewardValueType === 'percentage') {
          let amt = applyBps(order.totalPaise, val);
          if (camp.maxRewardPaise) amt = Math.min(amt, camp.maxRewardPaise);
          return amt;
        }
        return val;
      };

      const referrerVal = calcReward(camp.referrerRewardValue);
      const referredVal = calcReward(camp.referredRewardValue);

      const refTxn = await ReferralTransaction.create({
        campaignId: camp._id,
        referralCode: referrer.referralCode || camp.code,
        referrerId: buyer.referredBy,
        referredCustomerId: order.buyerId,
        qualifyingOrderId: order._id,
        qualifyingOrderNumber: order.orderNumber,
        orderAmountPaise: order.totalPaise,
        referrerRewardPaise: camp.rewardType === 'wallet_credit' ? referrerVal : 0,
        referredRewardPaise: camp.rewardType === 'wallet_credit' ? referredVal : 0,
        referrerRewardPoints: camp.rewardType === 'loyalty_points' ? camp.referrerRewardValue : 0,
        referredRewardPoints: camp.rewardType === 'loyalty_points' ? camp.referredRewardValue : 0,
        status: 'rewarded',
        rewardedAt: now,
      });

      if (camp.rewardType === 'wallet_credit') {
        if (referrerVal > 0) {
          const lastW = await WalletTransaction.findOne({ userId: buyer.referredBy }).sort({ createdAt: -1 }).lean();
          const before = lastW?.balanceAfterPaise ?? 0;
          const wt = await WalletTransaction.create({
            userId: buyer.referredBy,
            type: 'referral',
            amountPaise: referrerVal,
            balanceBeforePaise: before,
            balanceAfterPaise: before + referrerVal,
            reference: generateRef('REFW'),
            description: `Referral reward for ${buyer.fullName}'s qualifying order ${order.orderNumber}`,
            orderId: order._id,
          });
          refTxn.rewardWalletTxnId = wt._id;
        }
        if (referredVal > 0) {
          const lastW2 = await WalletTransaction.findOne({ userId: order.buyerId }).sort({ createdAt: -1 }).lean();
          const before2 = lastW2?.balanceAfterPaise ?? 0;
          const wt2 = await WalletTransaction.create({
            userId: order.buyerId,
            type: 'referral',
            amountPaise: referredVal,
            balanceBeforePaise: before2,
            balanceAfterPaise: before2 + referredVal,
            reference: generateRef('REFU'),
            description: `Welcome referral reward on order ${order.orderNumber}`,
            orderId: order._id,
          });
          refTxn.referredWalletTxnId = wt2._id;
        }
        await refTxn.save();
      } else if (camp.rewardType === 'loyalty_points') {
        if (camp.referrerRewardValue > 0) {
          const acct1 = await getOrCreateLoyaltyAccount(buyer.referredBy);
          const before1 = acct1.availablePoints;
          acct1.availablePoints += camp.referrerRewardValue;
          acct1.lifetimeEarnedPoints += camp.referrerRewardValue;
          await acct1.save();
          await LoyaltyTransaction.create({
            accountId: acct1._id,
            customerId: buyer.referredBy,
            orderId: order._id,
            orderNumber: order.orderNumber,
            type: 'bonus',
            points: camp.referrerRewardValue,
            balanceBefore: before1,
            balanceAfter: acct1.availablePoints,
            valuePaise: camp.referrerRewardValue * 100,
            description: `Referral loyalty bonus from ${buyer.fullName}`,
            idempotencyKey: `ref_pts_referrer_${String(refTxn._id)}`,
          });
        }
        if (camp.referredRewardValue > 0) {
          const acct2 = await getOrCreateLoyaltyAccount(order.buyerId);
          const before2 = acct2.availablePoints;
          acct2.availablePoints += camp.referredRewardValue;
          acct2.lifetimeEarnedPoints += camp.referredRewardValue;
          await acct2.save();
          await LoyaltyTransaction.create({
            accountId: acct2._id,
            customerId: order.buyerId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            type: 'bonus',
            points: camp.referredRewardValue,
            balanceBefore: before2,
            balanceAfter: acct2.availablePoints,
            valuePaise: camp.referredRewardValue * 100,
            description: `Welcome referral loyalty bonus`,
            idempotencyKey: `ref_pts_referred_${String(refTxn._id)}`,
          });
        }
      }

      await Promise.all([
        ReferralCampaign.updateOne({ _id: camp._id }, { $inc: { usedCount: 1 } }),
        ReferralCode.updateOne(
          { customerId: buyer.referredBy, code: referrer.referralCode || camp.code },
          {
            $setOnInsert: { campaignId: camp._id, customerId: buyer.referredBy, code: referrer.referralCode || camp.code },
            $inc: { usesCount: 1, totalEarnedPaise: referrerVal },
          },
          { upsert: true }
        ),
        PromotionEvent.create({
          entityType: 'referral',
          entityId: camp._id,
          code: camp.code,
          eventType: 'conversion',
          customerId: buyer.referredBy,
          orderId: order._id,
          orderNumber: order.orderNumber,
          orderValuePaise: order.totalPaise,
          discountPaise: referrerVal + referredVal,
        }),
        notificationService.dispatch({
          userId: buyer.referredBy,
          event: 'REFERRAL_REWARD_CREDITED',
          title: 'Referral Reward Credited!',
          titleHi: 'रेफ़रल इनाम प्राप्त हुआ!',
          message: `You earned ${camp.rewardType === 'wallet_credit' ? `₹${(referrerVal / 100).toFixed(0)} wallet credit` : `${camp.referrerRewardValue} loyalty points`} for referring ${buyer.fullName}.`,
          messageHi: `${buyer.fullName} के ऑर्डर पूर्ण होने पर आपको रेफ़रल इनाम प्राप्त हुआ।`,
        }),
        notificationService.dispatch({
          userId: order.buyerId,
          event: 'REFERRAL_WELCOME_REWARD',
          title: 'Welcome Referral Reward Unlocked!',
          titleHi: 'स्वागत रेफ़रल इनाम अनलॉक हुआ!',
          message: `Your referral bonus has been credited for completing order ${order.orderNumber}.`,
          messageHi: `ऑर्डर ${order.orderNumber} पूर्ण करने पर आपका स्वागत रेफ़रल इनाम जमा हो गया है।`,
        }),
        publishDomainEvent({
          eventType: 'REFERRAL_REWARDED',
          aggregateType: 'ReferralTransaction',
          aggregateId: String(refTxn._id),
          payload: { orderNumber: order.orderNumber, referrerId: String(buyer.referredBy) },
          targetUserIds: [String(buyer.referredBy), String(order.buyerId)],
          targetRoles: ['super_admin', 'admin'],
        }),
      ]);
      break;
    }
  }
}

export async function reverseOrderPromotions(order: IOrder, reason: string): Promise<void> {
  if (!order) return;
  const settings = await getOrCreatePromoSettings();

  // 0. Restore flash-sale promotional stock if pre-dispatch cancellation
  if (order.status === 'cancelled') {
    for (const item of order.items || []) {
      if (item.appliedPricingTier === 'flash_sale') {
        const fsProd = await FlashSaleProduct.findOne({ productId: item.productId, soldQty: { $gte: item.quantity } });
        if (fsProd) {
          await releaseFlashSaleStockAtomic({ flashSaleProductId: fsProd._id, qty: item.quantity });
        }
      }
    }
  }

  // 1. Reverse applied coupon redemption
  const redemptions = await CouponRedemption.find({ orderId: order._id, status: 'applied' });
  for (const r of redemptions) {
    r.status = 'reversed';
    r.reversedAt = new Date();
    await r.save();
    await Coupon.updateOne({ _id: r.couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  }

  // 2. Restore redeemed loyalty points if deducted on checkout
  const redeemTxn = await LoyaltyTransaction.findOne({ idempotencyKey: `redeem_${String(order._id)}` }).lean();
  const alreadyRefundedRedeem = await LoyaltyTransaction.findOne({ idempotencyKey: `refund_redeem_${String(order._id)}` }).lean();
  if (redeemTxn && !alreadyRefundedRedeem && redeemTxn.points < 0) {
    const restorePts = Math.abs(redeemTxn.points);
    const acct = await getOrCreateLoyaltyAccount(order.buyerId);
    const before = acct.availablePoints;
    acct.availablePoints += restorePts;
    acct.lifetimeRedeemedPoints = Math.max(0, acct.lifetimeRedeemedPoints - restorePts);
    await acct.save();
    await LoyaltyTransaction.create({
      accountId: acct._id,
      customerId: order.buyerId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      type: 'adjust',
      points: restorePts,
      balanceBefore: before,
      balanceAfter: acct.availablePoints,
      valuePaise: redeemTxn.valuePaise,
      description: `Restored ${restorePts} redeemed loyalty points (${reason})`,
      idempotencyKey: `refund_redeem_${String(order._id)}`,
    });
  }

  // 3. Reverse earned loyalty points if order was delivered and later refunded
  if (settings.reverseLoyaltyOnCancelOrRefund !== false) {
    const earnTxn = await LoyaltyTransaction.findOne({ idempotencyKey: `earn_${String(order._id)}` }).lean();
    const alreadyReversed = await LoyaltyTransaction.findOne({ idempotencyKey: `reverse_${String(order._id)}` }).lean();
    if (earnTxn && !alreadyReversed && earnTxn.points > 0) {
      const acct = await getOrCreateLoyaltyAccount(order.buyerId);
      const deductPts = Math.min(acct.availablePoints, earnTxn.points);
      const before = acct.availablePoints;
      acct.availablePoints = Math.max(0, acct.availablePoints - deductPts);
      acct.reversedPoints += deductPts;
      await acct.save();
      await LoyaltyTransaction.create({
        accountId: acct._id,
        customerId: order.buyerId,
        campaignId: earnTxn.campaignId,
        orderId: order._id,
        orderNumber: order.orderNumber,
        type: 'reverse',
        points: -deductPts,
        balanceBefore: before,
        balanceAfter: acct.availablePoints,
        valuePaise: earnTxn.valuePaise,
        description: `Reversed ${deductPts} earned points (${reason})`,
        idempotencyKey: `reverse_${String(order._id)}`,
      });
    }
  }
}
