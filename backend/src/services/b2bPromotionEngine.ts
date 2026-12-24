import mongoose, { ClientSession, Types } from 'mongoose';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  B2BPromotionalBanner,
  B2BPromotionAuditLog,
  B2BPromotionGlobalSettings,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
  WholesalerMinOrderCondition,
  WholesalerPromotionSettings,
} from '../models/B2BPromotions.js';
import { BusinessProfile, Shop } from '../models/Business.js';
import { PromotionCampaign } from '../models/EnterpriseGovernance.js';
import { IOrder, Order } from '../models/Orders.js';
import { AppError } from '../utils/errors.js';
import { applyBps } from '../utils/money.js';
import { publishDomainEvent } from './events.js';

let lastB2BSyncMs = 0;

function getIstClock(now: Date) {
  const ist = new Date(now.getTime() + 330 * 60000);
  const day = ist.getUTCDay(); // 0..6
  const hhmm = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
  return { day, hhmm };
}

function isWithinScheduleWindow(doc: { applicableDays?: number[]; startTime?: string; endTime?: string }, now: Date): boolean {
  const { day, hhmm } = getIstClock(now);
  if (doc.applicableDays && doc.applicableDays.length > 0 && !doc.applicableDays.includes(day)) return false;
  if (doc.startTime && doc.startTime.trim() && hhmm < doc.startTime.trim()) return false;
  if (doc.endTime && doc.endTime.trim() && hhmm > doc.endTime.trim()) return false;
  return true;
}

export async function getOrCreateB2BPromoSettings() {
  const existing = await B2BPromotionGlobalSettings.findOne({ key: 'default' }).lean();
  if (existing) return existing;
  try {
    const doc = await B2BPromotionGlobalSettings.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: { key: 'default' } },
      { upsert: true, new: true }
    ).lean();
    if (doc) return doc;
  } catch {
    const retry = await B2BPromotionGlobalSettings.findOne({ key: 'default' }).lean();
    if (retry) return retry;
  }
  const created = await B2BPromotionGlobalSettings.create({ key: 'default' });
  return created.toObject();
}

export async function getOrCreateWholesalerPromotionSettings(wholesalerId: Types.ObjectId | string) {
  const wId = new Types.ObjectId(String(wholesalerId));
  const existing = await WholesalerPromotionSettings.findOne({ wholesalerId: wId }).lean();
  if (existing) return existing;
  try {
    const doc = await WholesalerPromotionSettings.findOneAndUpdate(
      { wholesalerId: wId },
      { $setOnInsert: { wholesalerId: wId } },
      { upsert: true, new: true }
    ).lean();
    if (doc) return doc;
  } catch {
    const retry = await WholesalerPromotionSettings.findOne({ wholesalerId: wId }).lean();
    if (retry) return retry;
  }
  const created = await WholesalerPromotionSettings.create({ wholesalerId: wId });
  return created.toObject();
}

export async function syncB2BPromotionLifecycles(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && nowMs - lastB2BSyncMs < 4000) return;
  lastB2BSyncMs = nowMs;

  const settings = await B2BPromotionGlobalSettings.findOne({ key: 'default' }).select('autoLifecycleSyncEnabled').lean();
  if (settings && settings.autoLifecycleSyncEnabled === false && !force) return;

  const now = new Date(nowMs);
  const [dueCoupons, expCoupons, dueFlash, expFlash, dueProd, expProd] = await Promise.all([
    WholesaleCoupon.find({ lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } }).select('_id code ownerWholesalerId').lean(),
    WholesaleCoupon.find({ lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } }).select('_id code ownerWholesalerId').lean(),
    B2BFlashSale.find({ lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } }).select('_id code wholesalerId').lean(),
    B2BFlashSale.find({ lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } }).select('_id code wholesalerId').lean(),
    B2BProductPromotion.find({ lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } }).select('_id code wholesalerId').lean(),
    B2BProductPromotion.find({ lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } }).select('_id code wholesalerId').lean(),
  ]);

  await Promise.all([
    WholesaleCoupon.updateMany(
      { lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    WholesaleCoupon.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    BulkDiscountRule.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    BulkDiscountRule.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    RetailerSpecificOffer.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    RetailerSpecificOffer.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    B2BProductPromotion.updateMany(
      { lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    B2BProductPromotion.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    B2BCategoryOffer.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    B2BCategoryOffer.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    B2BFlashSale.updateMany(
      { lifecycleStatus: 'scheduled', autoActivate: { $ne: false }, startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    B2BFlashSale.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, autoExpire: { $ne: false }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    B2BPromotionalBanner.updateMany(
      { lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    B2BPromotionalBanner.updateMany(
      { lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
    PromotionCampaign.updateMany(
      { channel: 'b2b', lifecycleStatus: 'scheduled', startsAt: { $lte: now }, endsAt: { $gt: now } },
      { $set: { lifecycleStatus: 'active', isActive: true } }
    ),
    PromotionCampaign.updateMany(
      { channel: 'b2b', lifecycleStatus: { $in: ['active', 'scheduled'] }, endsAt: { $lte: now } },
      { $set: { lifecycleStatus: 'expired', isActive: false } }
    ),
  ]);

  const activated = [...dueCoupons, ...dueFlash, ...dueProd];
  const expired = [...expCoupons, ...expFlash, ...expProd];
  for (const a of activated) {
    await publishDomainEvent({
      eventType: 'promotion.activated',
      aggregateType: 'B2BPromotion',
      aggregateId: String(a._id),
      payload: { code: a.code },
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
    }).catch(() => {});
  }
  for (const ex of expired) {
    await publishDomainEvent({
      eventType: 'promotion.expired',
      aggregateType: 'B2BPromotion',
      aggregateId: String(ex._id),
      payload: { code: ex.code },
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
    }).catch(() => {});
  }
}

export async function recordB2BPromotionAudit(params: {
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
  await B2BPromotionAuditLog.create({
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

export async function getRetailerContext(buyerId: Types.ObjectId | string, pincode?: string) {
  const [shop, business] = await Promise.all([
    Shop.findOne({ ownerId: buyerId }).select('_id pincode city approvalStatus').lean(),
    BusinessProfile.findOne({ userId: buyerId }).select('_id businessType pincode city verificationStatus').lean(),
  ]);
  const segment = business?.businessType || (shop ? 'retail_shopkeeper' : 'business_buyer');
  const effectivePincode = pincode || shop?.pincode || business?.pincode || '';
  return {
    buyerId: String(buyerId),
    shopId: shop ? String(shop._id) : undefined,
    businessProfileId: business ? String(business._id) : undefined,
    segment,
    pincode: effectivePincode,
  };
}

export interface B2BEvalItemInput {
  productId: Types.ObjectId | string;
  categoryId?: Types.ObjectId | string;
  subcategoryId?: Types.ObjectId | string;
  brand?: string;
  name: string;
  quantity: number;
  baseUnitPricePaise: number;
  appliedPricingTier?: string;
}

export interface EvaluatedB2BPromotions {
  items: Array<
    B2BEvalItemInput & {
      effectiveUnitPricePaise: number;
      flashSaleDiscountPaise: number;
      productPromoDiscountPaise: number;
      bulkDiscountPaise: number;
      categoryDiscountPaise: number;
      retailerOfferDiscountPaise: number;
      selectionReason?: string;
      flashSaleId?: string;
      flashSaleProductId?: string;
      productPromotionId?: string;
      bulkRuleId?: string;
    }
  >;
  originalSubtotalPaise: number;
  flashSaleDiscountPaise: number;
  productDiscountPaise: number;
  bulkDiscountPaise: number;
  categoryDiscountPaise: number;
  retailerOfferDiscountPaise: number;
  couponDiscountPaise: number;
  effectiveSubtotalPaise: number;
  appliedCoupon: { couponId: string; code: string; name: string; discountPaise: number } | null;
  couponError?: string;
  appliedPromotions: Array<{ kind: string; id: string; code: string; name: string; discountPaise: number }>;
  rejectedPromotions: Array<{ kind: string; code: string; name: string; reason: string }>;
  totalDiscountPaise: number;
}

export async function evaluateB2BCartPromotions(params: {
  buyerId: Types.ObjectId | string;
  wholesalerId: Types.ObjectId | string;
  items: B2BEvalItemInput[];
  pincode?: string;
  couponCode?: string;
  strictCoupon?: boolean;
}): Promise<EvaluatedB2BPromotions> {
  await syncB2BPromotionLifecycles();
  const now = new Date();
  const [globalSettings, wsSettings, rCtx, priorBuyerOrderCount] = await Promise.all([
    getOrCreateB2BPromoSettings(),
    getOrCreateWholesalerPromotionSettings(params.wholesalerId),
    getRetailerContext(params.buyerId, params.pincode),
    Order.countDocuments({
      buyerId: params.buyerId,
      sellerId: params.wholesalerId,
      orderType: 'b2b',
      status: { $nin: ['cancelled', 'rejected'] },
    }),
  ]);
  const settings = {
    allowCouponWithBulkDiscounts:
      wsSettings?.allowCouponWithBulkDiscounts ?? globalSettings.allowCouponWithBulkDiscounts,
    allowCouponWithCategoryOffers:
      wsSettings?.allowCouponWithCategoryOffers ?? globalSettings.allowCouponWithCategoryOffers,
    allowFlashSaleWithCoupon:
      wsSettings?.allowFlashSaleWithCoupon ?? globalSettings.allowFlashSaleWithCoupon,
    allowStackWithContractPricing:
      wsSettings?.allowStackWithContractPricing ?? globalSettings.allowStackWithContractPricing,
    maxCombinedB2BDiscountPct:
      wsSettings?.maxCombinedDiscountPct ?? globalSettings.maxCombinedB2BDiscountPct,
  };
  const wsIdStr = String(params.wholesalerId);
  const productIds = params.items.map((i) => i.productId);
  const rejectedPromotions: EvaluatedB2BPromotions['rejectedPromotions'] = [];

  const [flashSales, prodPromos, bulkRules, retailerOffers, categoryOffers] = await Promise.all([
    B2BFlashSale.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
      $or: [{ wholesalerId: { $exists: false } }, { wholesalerId: null }, { wholesalerId: params.wholesalerId }],
    })
      .sort({ priority: 1 })
      .lean(),
    B2BProductPromotion.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
      wholesalerId: params.wholesalerId,
      productId: { $in: productIds },
      remainingPromoStock: { $gt: 0 },
    })
      .sort({ priority: 1 })
      .lean(),
    BulkDiscountRule.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    })
      .sort({ priority: 1 })
      .lean(),
    RetailerSpecificOffer.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
      $expr: { $lt: ['$usedCount', '$usageLimit'] },
    })
      .sort({ priority: 1 })
      .lean(),
    B2BCategoryOffer.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    })
      .sort({ priority: 1 })
      .lean(),
  ]);

  const eligibleFlashIds = flashSales
    .filter((fs) => {
    if (fs.targetPincodes?.length && (!rCtx.pincode || !fs.targetPincodes.includes(rCtx.pincode))) {
      rejectedPromotions.push({ kind: 'flash_sale', code: fs.code, name: fs.name, reason: `Not valid for PIN ${rCtx.pincode || '-'}` });
      return false;
    }
    if (fs.eligibleRetailerIds?.length && !fs.eligibleRetailerIds.map(String).includes(rCtx.buyerId)) return false;
    if (!isWithinScheduleWindow(fs, now)) {
      rejectedPromotions.push({ kind: 'flash_sale', code: fs.code, name: fs.name, reason: 'Outside scheduled day/time window' });
      return false;
    }
    return true;
    })
    .map((fs) => fs._id);

  const flashProds =
    eligibleFlashIds.length && productIds.length
      ? await B2BFlashSaleProduct.find({
          flashSaleId: { $in: eligibleFlashIds },
          productId: { $in: productIds },
          wholesalerId: params.wholesalerId,
          isActive: true,
          remainingPromoQty: { $gt: 0 },
        }).lean()
      : [];

  const flashMap = new Map(flashSales.map((f) => [String(f._id), f]));
  const flashByProd = new Map<string, (typeof flashProds)[number]>();
  for (const fp of flashProds) {
    const k = String(fp.productId);
    if (!flashByProd.has(k)) flashByProd.set(k, fp);
  }

  let originalSubtotalPaise = 0;
  let flashSaleDiscountPaise = 0;
  let productDiscountPaise = 0;
  let bulkDiscountPaise = 0;
  let categoryDiscountPaise = 0;
  let retailerOfferDiscountPaise = 0;

  const appliedPromotions: EvaluatedB2BPromotions['appliedPromotions'] = [];
  const evalItems: EvaluatedB2BPromotions['items'] = [];

  const isContractBlocked = (tier?: string) => tier === 'contract' && settings.allowStackWithContractPricing === false;

  for (const item of params.items) {
    const lineOrig = item.baseUnitPricePaise * item.quantity;
    originalSubtotalPaise += lineOrig;

    let currentLinePayable = lineOrig;
    let itemFlashDisc = 0;
    let itemProdDisc = 0;
    let itemBulkDisc = 0;
    let flashSaleId: string | undefined;
    let flashSaleProductId: string | undefined;
    let productPromotionId: string | undefined;
    let bulkRuleId: string | undefined;
    let itemLocked = isContractBlocked(item.appliedPricingTier);

    // 1. B2B Flash Sale
    if (!itemLocked) {
      const fp = flashByProd.get(String(item.productId));
      const fs = fp ? flashMap.get(String(fp.flashSaleId)) : undefined;
      if (fp && fs && fp.remainingPromoQty >= item.quantity && fp.promotionalWholesalePricePaise < item.baseUnitPricePaise) {
        const fsCreatedAt = (fs as { createdAt?: Date }).createdAt;
        const winStart = fsCreatedAt && fsCreatedAt > fs.startsAt ? fsCreatedAt : fs.startsAt;
        const priorAgg = await Order.aggregate([
          {
            $match: {
              buyerId: new mongoose.Types.ObjectId(rCtx.buyerId),
              orderType: 'b2b',
              status: { $nin: ['cancelled', 'rejected'] },
              createdAt: { $gte: winStart },
            },
          },
          { $unwind: '$items' },
          {
            $match: {
              'items.productId': new mongoose.Types.ObjectId(String(item.productId)),
              'items.appliedPricingTier': 'b2b_flash_sale',
            },
          },
          { $group: { _id: null, qty: { $sum: '$items.quantity' } } },
        ]);
        const priorQty = Number(priorAgg[0]?.qty || 0);
        if (fp.perRetailerLimit - priorQty >= item.quantity) {
          itemFlashDisc = (item.baseUnitPricePaise - fp.promotionalWholesalePricePaise) * item.quantity;
          currentLinePayable -= itemFlashDisc;
          flashSaleDiscountPaise += itemFlashDisc;
          flashSaleId = String(fs._id);
          flashSaleProductId = String(fp._id);
          itemLocked = true; // Flash sale locks line against conflicting stacking
          appliedPromotions.push({
            kind: 'flash_sale',
            id: String(fs._id),
            code: fs.code,
            name: fs.name,
            discountPaise: itemFlashDisc,
          });
        }
      }
    }

    // 2. B2B Product Promotion
    if (!itemLocked) {
      const pp = prodPromos.find((p) => {
        if (String(p.productId) !== String(item.productId)) return false;
        if (item.quantity < p.minPurchaseQty || item.quantity > p.maxPurchaseQty) return false;
        if (p.remainingPromoStock < item.quantity) return false;
        if (p.targetPincodes?.length && (!rCtx.pincode || !p.targetPincodes.includes(rCtx.pincode))) return false;
        if (p.eligibleRetailerIds?.length && !p.eligibleRetailerIds.map(String).includes(rCtx.buyerId)) return false;
        if (p.eligibleRetailerGroups?.length && !p.eligibleRetailerGroups.includes('all') && !p.eligibleRetailerGroups.includes(rCtx.segment)) return false;
        return true;
      });
      if (pp) {
        let disc = 0;
        if (pp.discountType === 'fixed_price' && pp.promotionalPricePaise < item.baseUnitPricePaise) {
          disc = (item.baseUnitPricePaise - pp.promotionalPricePaise) * item.quantity;
        } else if (pp.discountType === 'flat') {
          disc = pp.discountValue * item.quantity;
        } else if (pp.discountType === 'percentage') {
          disc = applyBps(currentLinePayable, pp.discountValue);
        }
        if (pp.maxDiscountPaise) disc = Math.min(disc, pp.maxDiscountPaise);
        disc = Math.min(disc, currentLinePayable);
        if (disc > 0) {
          itemProdDisc = disc;
          currentLinePayable -= disc;
          productDiscountPaise += disc;
          productPromotionId = String(pp._id);
          if (!pp.stackable) itemLocked = true;
          appliedPromotions.push({
            kind: 'product_promotion',
            id: String(pp._id),
            code: pp.code,
            name: pp.name,
            discountPaise: disc,
          });
        }
      }
    }

    // 3. Bulk Purchase Discounts (Quantity Slabs + Unit Conversion)
    if (!itemLocked && currentLinePayable > 0) {
      const matchingRule = bulkRules.find((r) => {
        if (r.eligibleWholesalerIds?.length && !r.eligibleWholesalerIds.map(String).includes(wsIdStr)) return false;
        if (r.eligibleRetailerIds?.length && !r.eligibleRetailerIds.map(String).includes(rCtx.buyerId)) return false;
        if (r.targetPincodes?.length && (!rCtx.pincode || !r.targetPincodes.includes(rCtx.pincode))) return false;
        if (r.scope === 'product' && String(r.productId) !== String(item.productId)) return false;
        if (r.scope === 'category' && String(r.categoryId) !== String(item.categoryId)) return false;
        return true;
      });

      if (matchingRule && matchingRule.slabs?.length) {
        const effectiveQty = item.quantity * Math.max(1, matchingRule.unitConversionFactor || 1);
        const sortedSlabs = [...matchingRule.slabs].sort((a, b) => b.minQty - a.minQty);
        const matchedSlab = sortedSlabs.find(
          (s) => effectiveQty >= s.minQty && (!s.maxQty || effectiveQty <= s.maxQty)
        );
        if (matchedSlab) {
          let disc =
            matchedSlab.discountType === 'flat'
              ? matchedSlab.discountValue * item.quantity
              : applyBps(currentLinePayable, matchedSlab.discountValue);
          if (matchedSlab.maxDiscountPaise) disc = Math.min(disc, matchedSlab.maxDiscountPaise);
          disc = Math.min(disc, currentLinePayable);
          if (disc > 0) {
            itemBulkDisc = disc;
            currentLinePayable -= disc;
            bulkDiscountPaise += disc;
            bulkRuleId = String(matchingRule._id);
            appliedPromotions.push({
              kind: 'bulk_discount',
              id: String(matchingRule._id),
              code: matchingRule.code,
              name: matchingRule.name,
              discountPaise: disc,
            });
          }
        }
      }
    }

    evalItems.push({
      ...item,
      effectiveUnitPricePaise: Math.max(0, Math.round(currentLinePayable / item.quantity)),
      flashSaleDiscountPaise: itemFlashDisc,
      productPromoDiscountPaise: itemProdDisc,
      bulkDiscountPaise: itemBulkDisc,
      categoryDiscountPaise: 0,
      retailerOfferDiscountPaise: 0,
      flashSaleId,
      flashSaleProductId,
      productPromotionId,
      bulkRuleId,
    });
  }

  let runningSubtotal = Math.max(0, originalSubtotalPaise - flashSaleDiscountPaise - productDiscountPaise - bulkDiscountPaise);
  const totalOrderQty = evalItems.reduce((s, i) => s + i.quantity, 0);

  // 4. Retailer-Specific Exclusive Offer (best single matching non-stackable offer or stackable offers)
  for (const offer of retailerOffers) {
    if (runningSubtotal <= 0) break;
    if (offer.wholesalerIds?.length && !offer.wholesalerIds.map(String).includes(wsIdStr)) continue;
    if (offer.targetPincodes?.length && (!rCtx.pincode || !offer.targetPincodes.includes(rCtx.pincode))) continue;

    const idAllowed = offer.retailerIds?.map(String).includes(rCtx.buyerId);
    const groupAllowed = offer.retailerGroups?.includes('all') || offer.retailerGroups?.includes(rCtx.segment);
    if ((offer.retailerIds?.length || offer.retailerGroups?.length) && !idAllowed && !groupAllowed) continue;
    if (offer.retailerIds?.length && !offer.retailerGroups?.length && !idAllowed) continue;

    const eligibleLines = evalItems.filter((it) => {
      if (isContractBlocked(it.appliedPricingTier)) return false;
      if (offer.productIds?.length && !offer.productIds.map(String).includes(String(it.productId))) return false;
      if (offer.categoryIds?.length && !offer.categoryIds.map(String).includes(String(it.categoryId))) return false;
      return true;
    });
    const eligAmt = eligibleLines.reduce((s, it) => s + it.effectiveUnitPricePaise * it.quantity, 0);
    const eligQty = eligibleLines.reduce((s, it) => s + it.quantity, 0);
    if (eligAmt <= 0 || eligAmt < offer.minPurchasePaise || eligQty < offer.minQuantity) continue;

    let disc = 0;
    if (offer.discountType === 'negotiated_price' && offer.negotiatedPricePaise) {
      for (const it of eligibleLines) {
        if (offer.negotiatedPricePaise < it.effectiveUnitPricePaise) {
          disc += (it.effectiveUnitPricePaise - offer.negotiatedPricePaise) * it.quantity;
        }
      }
    } else if (offer.discountType === 'flat') {
      disc = offer.discountValue;
    } else {
      disc = applyBps(eligAmt, offer.discountValue);
    }
    if (offer.maxDiscountPaise) disc = Math.min(disc, offer.maxDiscountPaise);
    disc = Math.min(disc, runningSubtotal);
    if (disc > 0) {
      retailerOfferDiscountPaise += disc;
      runningSubtotal -= disc;
      appliedPromotions.push({
        kind: 'retailer_offer',
        id: String(offer._id),
        code: offer.code,
        name: offer.name,
        discountPaise: disc,
      });
      if (!offer.stackable) break;
    }
  }

  // 5. B2B Category Offers (only lines without locked flash/product promos so category & product offers don't unintentionally duplicate)
  for (const catOffer of categoryOffers) {
    if (runningSubtotal <= 0) break;
    if (catOffer.wholesalerIds?.length && !catOffer.wholesalerIds.map(String).includes(wsIdStr)) continue;
    if (catOffer.retailerIds?.length && !catOffer.retailerIds.map(String).includes(rCtx.buyerId)) continue;
    if (catOffer.targetPincodes?.length && (!rCtx.pincode || !catOffer.targetPincodes.includes(rCtx.pincode))) continue;

    const eligLines = evalItems.filter((it) => {
      if (it.flashSaleId || it.productPromotionId || isContractBlocked(it.appliedPricingTier)) return false;
      const catIdStr = it.categoryId ? String(it.categoryId) : '';
      const subIdStr = it.subcategoryId ? String(it.subcategoryId) : '';
      const catMatch =
        catOffer.categoryIds.length === 0 ||
        catOffer.categoryIds.map(String).includes(catIdStr) ||
        catOffer.subcategoryIds.map(String).includes(subIdStr);
      return catMatch;
    });
    const eligAmt = eligLines.reduce((s, it) => s + it.effectiveUnitPricePaise * it.quantity, 0);
    const eligQty = eligLines.reduce((s, it) => s + it.quantity, 0);
    if (eligAmt <= 0 || eligAmt < catOffer.minPurchasePaise || eligQty < catOffer.minQuantity) continue;

    let disc = catOffer.discountType === 'flat' ? catOffer.discountValue : applyBps(eligAmt, catOffer.discountValue);
    if (catOffer.maxDiscountPaise) disc = Math.min(disc, catOffer.maxDiscountPaise);
    disc = Math.min(disc, runningSubtotal);
    if (disc > 0) {
      categoryDiscountPaise += disc;
      runningSubtotal -= disc;
      appliedPromotions.push({
        kind: 'category_offer',
        id: String(catOffer._id),
        code: catOffer.code,
        name: catOffer.name,
        discountPaise: disc,
      });
      if (!catOffer.stackable) break;
    }
  }

  // 6. Wholesale Coupon Validation & Calculation
  let appliedCoupon: EvaluatedB2BPromotions['appliedCoupon'] = null;
  let couponDiscountPaise = 0;
  let couponError: string | undefined;

  if (params.couponCode && runningSubtotal > 0) {
    const code = params.couponCode.trim().toUpperCase();
    const coupon = await WholesaleCoupon.findOne({ code });

    const failCoupon = (msg: string, errCode: string) => {
      if (params.strictCoupon) throw new AppError(400, msg, errCode);
      couponError = msg;
    };

    if (!coupon) {
      failCoupon(`Wholesale coupon ${code} does not exist`, 'WHOLESALE_COUPON_NOT_FOUND');
    } else if (!coupon.isActive || coupon.lifecycleStatus !== 'active') {
      failCoupon(`Wholesale coupon ${code} is currently ${coupon.lifecycleStatus}`, 'WHOLESALE_COUPON_INACTIVE');
    } else if (coupon.startsAt > now || coupon.endsAt < now || !isWithinScheduleWindow(coupon, now)) {
      failCoupon(`Wholesale coupon ${code} is expired or outside its validity window`, 'WHOLESALE_COUPON_EXPIRED');
    } else if (coupon.firstOrderOnly && priorBuyerOrderCount > 0) {
      failCoupon(`Wholesale coupon ${code} is restricted to first-time B2B orders only`, 'B2B_COUPON_FIRST_ORDER_ONLY');
    } else if ((coupon.minPriorOrdersCount || 0) > priorBuyerOrderCount) {
      failCoupon(`Wholesale coupon ${code} requires at least ${coupon.minPriorOrdersCount} prior order(s)`, 'B2B_COUPON_MIN_ORDERS_NOT_MET');
    } else if ((coupon.minDistinctProducts || 0) > new Set(evalItems.map((i) => String(i.productId))).size) {
      failCoupon(`Wholesale coupon ${code} requires at least ${coupon.minDistinctProducts} distinct products in order`, 'B2B_COUPON_MIN_PRODUCTS');
    } else if (coupon.usedCount >= coupon.usageLimit) {
      failCoupon(`Wholesale coupon ${code} total redemption limit reached`, 'WHOLESALE_COUPON_LIMIT_EXHAUSTED');
    } else if (flashSaleDiscountPaise > 0 && settings.allowFlashSaleWithCoupon === false && !coupon.stackable) {
      failCoupon(`Wholesale coupon ${code} cannot be combined with B2B Flash Sale pricing`, 'B2B_COUPON_FLASH_BLOCKED');
    } else if (bulkDiscountPaise > 0 && settings.allowCouponWithBulkDiscounts === false && !coupon.stackable) {
      failCoupon(`Wholesale coupon ${code} cannot be stacked with bulk slab discounts`, 'B2B_COUPON_BULK_BLOCKED');
    } else if (categoryDiscountPaise > 0 && settings.allowCouponWithCategoryOffers === false && !coupon.stackable) {
      failCoupon(`Wholesale coupon ${code} cannot be stacked with category offers`, 'B2B_COUPON_CATEGORY_BLOCKED');
    } else if (coupon.retailerScope === 'selected' && !coupon.targetRetailerIds.map(String).includes(rCtx.buyerId)) {
      failCoupon(`Wholesale coupon ${code} is restricted to selected retailers`, 'B2B_COUPON_RETAILER_INELIGIBLE');
    } else if (coupon.wholesalerScope === 'selected' && !coupon.targetWholesalerIds.map(String).includes(wsIdStr)) {
      failCoupon(`Wholesale coupon ${code} is not valid for this wholesaler`, 'B2B_COUPON_WHOLESALER_INELIGIBLE');
    } else if (coupon.targetPincodes?.length && (!rCtx.pincode || !coupon.targetPincodes.includes(rCtx.pincode))) {
      failCoupon(`Wholesale coupon ${code} is not valid for delivery pincode ${rCtx.pincode}`, 'B2B_COUPON_PINCODE_INELIGIBLE');
    } else if (coupon.targetBusinessSegments?.length && !coupon.targetBusinessSegments.includes(rCtx.segment)) {
      failCoupon(`Wholesale coupon ${code} is restricted to specific business segments`, 'B2B_COUPON_SEGMENT_INELIGIBLE');
    } else {
      const [retCount, wsCount] = await Promise.all([
        WholesaleCouponRedemption.countDocuments({ couponId: coupon._id, retailerUserId: params.buyerId, status: 'applied' }),
        WholesaleCouponRedemption.countDocuments({ couponId: coupon._id, wholesalerId: params.wholesalerId, status: 'applied' }),
      ]);
      if (retCount >= coupon.perRetailerLimit) {
        failCoupon(`You have reached the per-retailer redemption limit for ${code}`, 'B2B_COUPON_RETAILER_LIMIT');
      } else if (wsCount >= coupon.perWholesalerLimit) {
        failCoupon(`Wholesaler limit reached for coupon ${code}`, 'B2B_COUPON_WHOLESALER_LIMIT');
      } else {
        const eligLines = evalItems.filter((it) => {
          if (coupon.targetProductIds?.length && !coupon.targetProductIds.map(String).includes(String(it.productId))) return false;
          if (coupon.targetCategoryIds?.length && !coupon.targetCategoryIds.map(String).includes(String(it.categoryId))) return false;
          if (coupon.applicableBrands?.length && (!it.brand || !coupon.applicableBrands.includes(it.brand))) return false;
          return true;
        });
        const eligAmt = eligLines.reduce((s, it) => s + it.effectiveUnitPricePaise * it.quantity, 0);
        const eligQty = eligLines.reduce((s, it) => s + it.quantity, 0);
        if (eligAmt <= 0) {
          failCoupon(`No items in this supplier order qualify for coupon ${code}`, 'B2B_COUPON_PRODUCT_INELIGIBLE');
        } else if (eligAmt < coupon.minPurchasePaise) {
          failCoupon(`Minimum purchase of ₹${(coupon.minPurchasePaise / 100).toFixed(0)} required for ${code}`, 'B2B_COUPON_MIN_PURCHASE');
        } else if (eligQty < coupon.minProductQty || totalOrderQty < coupon.minOrderQty) {
          failCoupon(`Minimum quantity requirement not met for coupon ${code}`, 'B2B_COUPON_MIN_QTY');
        } else {
          let disc = coupon.discountType === 'flat' ? coupon.discountValue : applyBps(eligAmt, coupon.discountValue);
          if (coupon.maxDiscountPaise) disc = Math.min(disc, coupon.maxDiscountPaise);
          disc = Math.min(disc, runningSubtotal);
          if (disc > 0) {
            couponDiscountPaise = disc;
            runningSubtotal -= disc;
            appliedCoupon = {
              couponId: String(coupon._id),
              code: coupon.code,
              name: coupon.name,
              discountPaise: disc,
            };
            appliedPromotions.push({
              kind: 'coupon',
              id: String(coupon._id),
              code: coupon.code,
              name: coupon.name,
              discountPaise: disc,
            });
          }
        }
      }
    }
  }

  // Enforce global combined discount cap
  const maxAllowed = applyBps(originalSubtotalPaise, (settings.maxCombinedB2BDiscountPct || 50) * 100);
  let totalDiscountPaise =
    flashSaleDiscountPaise +
    productDiscountPaise +
    bulkDiscountPaise +
    retailerOfferDiscountPaise +
    categoryDiscountPaise +
    couponDiscountPaise;

  if (totalDiscountPaise > maxAllowed && originalSubtotalPaise > 0) {
    let excess = totalDiscountPaise - maxAllowed;
    if (couponDiscountPaise > 0 && excess > 0) {
      const cut = Math.min(couponDiscountPaise, excess);
      couponDiscountPaise -= cut;
      excess -= cut;
      if (appliedCoupon) appliedCoupon.discountPaise = couponDiscountPaise;
    }
    if (categoryDiscountPaise > 0 && excess > 0) {
      const cut = Math.min(categoryDiscountPaise, excess);
      categoryDiscountPaise -= cut;
      excess -= cut;
    }
    if (retailerOfferDiscountPaise > 0 && excess > 0) {
      const cut = Math.min(retailerOfferDiscountPaise, excess);
      retailerOfferDiscountPaise -= cut;
      excess -= cut;
    }
    totalDiscountPaise =
      flashSaleDiscountPaise +
      productDiscountPaise +
      bulkDiscountPaise +
      retailerOfferDiscountPaise +
      categoryDiscountPaise +
      couponDiscountPaise;
  }

  const effectiveSubtotalPaise = Math.max(0, originalSubtotalPaise - totalDiscountPaise);

  if (couponError) {
    rejectedPromotions.push({
      kind: 'coupon',
      code: String(params.couponCode || '').toUpperCase(),
      name: String(params.couponCode || '').toUpperCase(),
      reason: couponError,
    });
  }

  return {
    items: evalItems,
    originalSubtotalPaise,
    flashSaleDiscountPaise,
    productDiscountPaise,
    bulkDiscountPaise,
    categoryDiscountPaise,
    retailerOfferDiscountPaise,
    couponDiscountPaise,
    effectiveSubtotalPaise,
    appliedCoupon,
    couponError,
    appliedPromotions,
    rejectedPromotions,
    totalDiscountPaise,
  };
}

export async function reserveB2BPromoStockAtomic(params: {
  flashSaleProductId?: string;
  productPromotionId?: string;
  qty: number;
  session?: ClientSession | null;
}) {
  if (params.flashSaleProductId) {
    const updated = await B2BFlashSaleProduct.findOneAndUpdate(
      { _id: params.flashSaleProductId, isActive: true, remainingPromoQty: { $gte: params.qty } },
      { $inc: { remainingPromoQty: -params.qty, soldQty: params.qty } },
      { new: true, session: params.session ?? undefined }
    );
    if (!updated) throw new AppError(409, 'B2B flash sale stock exhausted', 'B2B_FLASH_SALE_OUT_OF_STOCK');
  }
  if (params.productPromotionId) {
    const updated = await B2BProductPromotion.findOneAndUpdate(
      { _id: params.productPromotionId, isActive: true, remainingPromoStock: { $gte: params.qty } },
      { $inc: { remainingPromoStock: -params.qty, soldPromoQty: params.qty } },
      { new: true, session: params.session ?? undefined }
    );
    if (!updated) throw new AppError(409, 'B2B product promotional stock exhausted', 'B2B_PRODUCT_PROMO_OUT_OF_STOCK');
  }
}

export async function releaseB2BPromoStockAtomic(params: {
  flashSaleProductId?: string;
  productPromotionId?: string;
  qty: number;
  session?: ClientSession | null;
}) {
  if (params.flashSaleProductId) {
    await B2BFlashSaleProduct.updateOne(
      { _id: params.flashSaleProductId, soldQty: { $gte: params.qty } },
      { $inc: { remainingPromoQty: params.qty, soldQty: -params.qty } },
      { session: params.session ?? undefined }
    );
  }
  if (params.productPromotionId) {
    await B2BProductPromotion.updateOne(
      { _id: params.productPromotionId, soldPromoQty: { $gte: params.qty } },
      { $inc: { remainingPromoStock: params.qty, soldPromoQty: -params.qty } },
      { session: params.session ?? undefined }
    );
  }
}

export async function reverseB2BOrderPromotions(order: IOrder): Promise<void> {
  if (!order || order.orderType !== 'b2b') return;

  const redemptions = await WholesaleCouponRedemption.find({ orderId: order._id, status: 'applied' });
  for (const r of redemptions) {
    r.status = 'reversed';
    r.reversedAt = new Date();
    await r.save();
    await WholesaleCoupon.updateOne({ _id: r.couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  }

  await B2BPromotionUsage.updateMany({ orderId: order._id, status: 'applied' }, { $set: { status: 'reversed' } });

  for (const it of order.items || []) {
    if (it.appliedPricingTier === 'b2b_flash_sale') {
      const fsp = await B2BFlashSaleProduct.findOne({ productId: it.productId, wholesalerId: order.sellerId, soldQty: { $gte: it.quantity } });
      if (fsp) await releaseB2BPromoStockAtomic({ flashSaleProductId: String(fsp._id), qty: it.quantity });
    }
    const pp = await B2BProductPromotion.findOne({ productId: it.productId, wholesalerId: order.sellerId, soldPromoQty: { $gte: it.quantity } });
    if (pp && order.b2bPromotions?.appliedPromotions?.some((ap) => ap.id === String(pp._id))) {
      await releaseB2BPromoStockAtomic({ productPromotionId: String(pp._id), qty: it.quantity });
    }
  }

  if (redemptions.length > 0 || (order.b2bPromotions?.appliedPromotions?.length || 0) > 0) {
    await publishDomainEvent({
      eventType: 'promotion.redemption_reversed',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: {
        orderNumber: order.orderNumber,
        wholesalerId: String(order.sellerId),
        reversedCoupons: redemptions.map((r) => r.couponCode),
      },
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      targetUserIds: [String(order.buyerId)],
    }).catch(() => {});
  }
}

export async function evaluateWholesalerMinCondition(params: {
  conditionId?: string;
  wholesalerId: Types.ObjectId | string;
  buyerId: Types.ObjectId | string;
  items: B2BEvalItemInput[];
  subtotalPaise: number;
}): Promise<{ satisfied: boolean; unmetReasons: string[] }> {
  if (!params.conditionId) return { satisfied: true, unmetReasons: [] };
  const cond = await WholesalerMinOrderCondition.findOne({
    _id: params.conditionId,
    wholesalerId: params.wholesalerId,
    isActive: true,
  }).lean();
  if (!cond) return { satisfied: true, unmetReasons: [] };

  const checks: Array<{ label: string; ok: boolean }> = [];
  if (cond.minOrderValuePaise > 0) {
    checks.push({
      label: `Minimum order value ₹${(cond.minOrderValuePaise / 100).toFixed(0)}`,
      ok: params.subtotalPaise >= cond.minOrderValuePaise,
    });
  }
  const totalQty = params.items.reduce((s, i) => s + i.quantity, 0);
  if (cond.minProductQty > 0) {
    checks.push({ label: `Minimum ${cond.minProductQty} total units`, ok: totalQty >= cond.minProductQty });
  }
  if (cond.minDistinctProducts > 0) {
    const distinct = new Set(params.items.map((i) => String(i.productId))).size;
    checks.push({ label: `Minimum ${cond.minDistinctProducts} distinct SKUs`, ok: distinct >= cond.minDistinctProducts });
  }
  if (cond.minCategoryQty > 0 && cond.selectedCategoryIds?.length) {
    const catSet = new Set(cond.selectedCategoryIds.map(String));
    const catQty = params.items
      .filter((i) => i.categoryId && catSet.has(String(i.categoryId)))
      .reduce((s, i) => s + i.quantity, 0);
    checks.push({ label: `Minimum ${cond.minCategoryQty} units from eligible categories`, ok: catQty >= cond.minCategoryQty });
  }
  if (cond.firstOrderOnly) {
    const prior = await Order.countDocuments({
      buyerId: params.buyerId,
      sellerId: params.wholesalerId,
      orderType: 'b2b',
      status: { $nin: ['cancelled', 'rejected'] },
    });
    checks.push({ label: 'First order only with this wholesaler', ok: prior === 0 });
  }

  if (checks.length === 0) return { satisfied: true, unmetReasons: [] };
  const satisfied =
    cond.conditionOperator === 'OR' ? checks.some((c) => c.ok) : checks.every((c) => c.ok);
  return {
    satisfied,
    unmetReasons: checks.filter((c) => !c.ok).map((c) => c.label),
  };
}
