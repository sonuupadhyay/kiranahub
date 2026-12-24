import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { B2BProductPromotion, BulkDiscountRule, RetailerSpecificOffer } from '../models/B2BPromotions.js';
import {
  ContractPrice,
  IProduct,
  QuantityPriceSlab,
  WholesalePriceHistory,
  WholesalePriceSchedule,
} from '../models/Catalog.js';
import { RetailerRelationship, WholesalerPricingSettings, WholesalerRetailerPrice } from '../models/WholesalerErp.js';
import { AppError } from '../utils/errors.js';
import { applyBps, calculateGstPaise } from '../utils/money.js';
import { syncB2BPromotionLifecycles } from './b2bPromotionEngine.js';
import { publishDomainEvent } from './events.js';

export interface SlabInput {
  minQty: number;
  maxQty?: number | null;
  pricePaise: number;
}

let lastPricingLifecycleSyncMs = 0;

export function validateQuantitySlabs(slabs: SlabInput[], enforceContinuity = false): SlabInput[] {
  if (!slabs.length) return [];
  const sorted = [...slabs]
    .map((s) => ({
      minQty: Number(s.minQty),
      maxQty: s.maxQty === undefined || s.maxQty === null || s.maxQty === ('' as unknown as number) ? undefined : Number(s.maxQty),
      pricePaise: Math.round(Number(s.pricePaise)),
    }))
    .sort((a, b) => a.minQty - b.minQty);

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!Number.isInteger(cur.minQty) || cur.minQty < 1) {
      throw new AppError(400, `Slab #${i + 1}: minimum quantity must be an integer >= 1`, 'INVALID_SLAB_MIN_QTY');
    }
    if (cur.maxQty !== undefined && (!Number.isInteger(cur.maxQty) || cur.maxQty < cur.minQty)) {
      throw new AppError(
        400,
        `Slab #${i + 1}: maximum quantity (${cur.maxQty}) cannot be lower than minimum quantity (${cur.minQty})`,
        'INVALID_SLAB_RANGE'
      );
    }
    if (!Number.isFinite(cur.pricePaise) || cur.pricePaise <= 0) {
      throw new AppError(400, `Slab #${i + 1}: price must be a positive monetary amount`, 'INVALID_SLAB_PRICE');
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.maxQty === undefined) {
        throw new AppError(
          400,
          `Overlapping quantity slabs: unlimited upper range (${prev.minQty}+) must be the final slab`,
          'OVERLAPPING_QUANTITY_SLAB'
        );
      }
      if (cur.minQty === prev.minQty && cur.maxQty === prev.maxQty) {
        throw new AppError(400, `Duplicate quantity slab range (${cur.minQty}-${cur.maxQty ?? '+'})`, 'DUPLICATE_QUANTITY_SLAB');
      }
      if (cur.minQty <= prev.maxQty) {
        throw new AppError(
          400,
          `Overlapping quantity slabs: ${cur.minQty}-${cur.maxQty ?? '+'} overlaps with ${prev.minQty}-${prev.maxQty}`,
          'OVERLAPPING_QUANTITY_SLAB'
        );
      }
      if (enforceContinuity && cur.minQty !== prev.maxQty + 1) {
        throw new AppError(
          400,
          `Quantity slab gap detected between ${prev.minQty}-${prev.maxQty} and ${cur.minQty}. Expected ${prev.maxQty + 1}.`,
          'QUANTITY_SLAB_GAP'
        );
      }
    }
  }
  return sorted;
}

export async function syncScheduledPricingLifecycles(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && env.NODE_ENV !== 'test' && nowMs - lastPricingLifecycleSyncMs < 3000) return;
  lastPricingLifecycleSyncMs = nowMs;
  const now = new Date(nowMs);

  // 1. Activate due WholesalePriceSchedule records
  const dueSchedules = await WholesalePriceSchedule.find({
    status: 'scheduled',
    isActive: true,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  });
  for (const sch of dueSchedules) {
    sch.status = 'active';
    sch.executedAt = now;
    await sch.save();
    await WholesalePriceHistory.create({
      wholesalerId: sch.wholesalerId,
      productId: sch.productId,
      variantId: sch.variantId,
      priceType: 'scheduled',
      previousPricePaise: sch.pricePaise,
      newPricePaise: sch.pricePaise,
      effectiveFrom: sch.startsAt,
      effectiveTo: sch.endsAt,
      reason: `Scheduled rule activated automatically: ${sch.title}`,
      changedBy: sch.createdBy,
    }).catch(() => {});
    await publishDomainEvent({
      eventType: 'SCHEDULED_PRICE_ACTIVATED',
      aggregateType: 'WholesalePriceSchedule',
      aggregateId: String(sch._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(sch.wholesalerId), productId: String(sch.productId), scheduleId: String(sch._id) },
    }).catch(() => {});
  }

  // 2. Expire elapsed WholesalePriceSchedule records
  const expiredSchedules = await WholesalePriceSchedule.find({
    status: { $in: ['scheduled', 'active'] },
    endsAt: { $lte: now },
  }).lean();
  if (expiredSchedules.length > 0) {
    await WholesalePriceSchedule.updateMany(
      { _id: { $in: expiredSchedules.map((s) => s._id) } },
      { $set: { status: 'expired', isActive: false } }
    );
    for (const s of expiredSchedules) {
      await publishDomainEvent({
        eventType: 'SCHEDULED_PRICE_EXPIRED',
        aggregateType: 'WholesalePriceSchedule',
        aggregateId: String(s._id),
        targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper'],
        payload: { wholesalerId: String(s.wholesalerId), productId: String(s.productId), scheduleId: String(s._id) },
      }).catch(() => {});
    }
  }

  // 3. Expire Contracts past validUntil / effectiveTo
  const expiredContracts = await ContractPrice.find({
    status: { $in: ['active', 'submitted'] },
    isActive: true,
    $or: [{ effectiveTo: { $lte: now } }, { validUntil: { $lte: now } }],
  }).lean();
  if (expiredContracts.length > 0) {
    await ContractPrice.updateMany(
      { _id: { $in: expiredContracts.map((c) => c._id) } },
      { $set: { status: 'expired', isActive: false } }
    );
    for (const c of expiredContracts) {
      await publishDomainEvent({
        eventType: 'CONTRACT_PRICE_EXPIRED',
        aggregateType: 'ContractPrice',
        aggregateId: String(c._id),
        targetUserIds: [String(c.buyerId)],
        targetRoles: ['wholesaler'],
        payload: { wholesalerId: String(c.wholesalerId), productId: String(c.productId), contractId: String(c._id) },
      }).catch(() => {});
    }
  }

  // 4. Activate & Expire scheduled Retailer-Specific Prices & Slabs
  await Promise.all([
    WholesalerRetailerPrice.updateMany(
      {
        status: 'scheduled',
        effectiveFrom: { $lte: now },
        $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }],
      },
      { $set: { status: 'active', isActive: true } }
    ),
    WholesalerRetailerPrice.updateMany(
      { status: { $in: ['active', 'scheduled'] }, effectiveTo: { $lte: now } },
      { $set: { status: 'expired', isActive: false } }
    ),
    QuantityPriceSlab.updateMany(
      { status: 'active', effectiveTo: { $lte: now } },
      { $set: { status: 'expired', isActive: false } }
    ),
    syncB2BPromotionLifecycles(force),
  ]);
}

export interface AuthoritativeQuoteResult {
  productId: string;
  variantId?: string;
  wholesalerId: string;
  applicableRuleId?: string;
  pricingType: 'contract' | 'retailer_specific' | 'promotional' | 'scheduled' | 'quantity_slab' | 'wholesale_base';
  appliedPricingTier: string;
  requestedQuantity: number;
  baseUnitPricePaise: number;
  unitPricePaise: number;
  finalUnitPricePaise: number;
  discountPaisePerUnit: number;
  totalDiscountPaise: number;
  discountDetails: Array<{ source: string; ruleId: string; label: string; amountPaise: number }>;
  subtotalPaise: number;
  taxBps: number;
  taxPaise: number;
  totalPaise: number;
  mrpPaise: number;
  savingsVsMrpPaise: number;
  slabs: Array<{ minQty: number; maxQty?: number; pricePaise: number }>;
  currentSlab: { minQty: number; maxQty?: number; pricePaise: number } | null;
  nextSlab: {
    minQty: number;
    maxQty?: number;
    pricePaise: number;
    qtyNeeded: number;
    savingsPerUnitPaise: number;
  } | null;
  contractPricePaise: number | null;
  contractRef?: string;
  effectivePeriod?: { startsAt?: Date; endsAt?: Date };
  currency: 'INR';
  snapshot: {
    pricingRuleId?: string;
    pricingType: string;
    variantId?: string;
    baseUnitPricePaise: number;
    finalUnitPricePaise: number;
    slabLabel?: string;
    contractRef?: string;
    promotionRef?: string;
    discountPaise: number;
    effectiveFrom?: Date;
    effectiveTo?: Date;
  };
}

function pickMatchingSlab(
  slabs: Array<{ minQty: number; maxQty?: number | null; pricePaise: number }>,
  quantity: number
): { minQty: number; maxQty?: number; pricePaise: number } | null {
  if (!slabs.length) return null;
  const sorted = [...slabs].sort((a, b) => a.minQty - b.minQty);
  for (const s of sorted) {
    if (quantity >= s.minQty && (s.maxQty === undefined || s.maxQty === null || quantity <= s.maxQty)) {
      return { minQty: s.minQty, maxQty: s.maxQty ?? undefined, pricePaise: s.pricePaise };
    }
  }
  const lower = sorted.filter((s) => quantity >= s.minQty);
  if (lower.length > 0) {
    const picked = lower[lower.length - 1];
    return { minQty: picked.minQty, maxQty: picked.maxQty ?? undefined, pricePaise: picked.pricePaise };
  }
  return null;
}

export async function resolveAuthoritativeWholesaleQuote(params: {
  product: Pick<
    IProduct,
    | 'categoryId'
    | 'sellerId'
    | 'wholesalePricePaise'
    | 'bulkPricePaise'
    | 'sellingPricePaise'
    | 'mrpPaise'
    | 'moq'
    | 'gstBps'
    | 'variants'
  > & { _id: Types.ObjectId };
  buyerId?: Types.ObjectId | string;
  variantId?: string;
  quantity: number;
  pincode?: string;
  includePromoAndBulkRules?: boolean;
}): Promise<AuthoritativeQuoteResult> {
  await syncScheduledPricingLifecycles();

  const includePromoAndBulk = params.includePromoAndBulkRules !== false;

  const now = new Date();
  const qty = Math.max(1, Math.floor(params.quantity || 1));
  const variant = params.variantId
    ? (params.product.variants || []).find((v) => v.variantId === params.variantId)
    : undefined;

  const defaultUnitPrice =
    variant?.wholesalePricePaise ?? params.product.wholesalePricePaise ?? params.product.sellingPricePaise;
  const effectiveMrpPaise = variant?.mrpPaise ?? params.product.mrpPaise;
  const effectiveMoq = variant?.moq ?? params.product.moq ?? 1;

  const [wsPricingSettings, slabDocs, scheduleDocs, promoDocs, bulkRules, relDoc] = await Promise.all([
    WholesalerPricingSettings.findOne({ wholesalerId: params.product.sellerId }).lean(),
    QuantityPriceSlab.find({
      productId: params.product._id,
      isActive: { $ne: false },
      status: { $nin: ['inactive', 'expired'] },
      $and: [
        { $or: [{ effectiveFrom: { $exists: false } }, { effectiveFrom: null }, { effectiveFrom: { $lte: now } }] },
        { $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }] },
        ...(params.variantId ? [{ $or: [{ variantId: params.variantId }, { variantId: { $exists: false } }, { variantId: '' }] }] : []),
      ],
    })
      .sort({ minQty: 1 })
      .lean(),
    WholesalePriceSchedule.find({
      wholesalerId: params.product.sellerId,
      productId: params.product._id,
      isActive: true,
      status: { $in: ['active', 'scheduled'] },
      startsAt: { $lte: now },
      endsAt: { $gt: now },
      minQty: { $lte: qty },
      $and: [
        {
          $or: [
            { retailerId: { $exists: false } },
            { retailerId: null },
            ...(params.buyerId ? [{ retailerId: params.buyerId }] : []),
          ],
        },
        ...(params.variantId ? [{ $or: [{ variantId: params.variantId }, { variantId: { $exists: false } }, { variantId: '' }] }] : []),
      ],
    })
      .sort({ pricePaise: 1 })
      .lean(),
    includePromoAndBulk
      ? B2BProductPromotion.find({
          wholesalerId: params.product.sellerId,
          productId: params.product._id,
          isActive: true,
          lifecycleStatus: 'active',
          startsAt: { $lte: now },
          endsAt: { $gt: now },
          minPurchaseQty: { $lte: qty },
          maxPurchaseQty: { $gte: qty },
          remainingPromoStock: { $gt: 0 },
        })
          .sort({ priority: 1 })
          .lean()
      : Promise.resolve([]),
    includePromoAndBulk
      ? BulkDiscountRule.find({
          isActive: true,
          lifecycleStatus: 'active',
          startsAt: { $lte: now },
          endsAt: { $gt: now },
          $and: [
            { $or: [{ productId: params.product._id }, { scope: 'all_wholesale' }, { categoryId: params.product.categoryId }] },
            { $or: [{ eligibleWholesalerIds: { $size: 0 } }, { eligibleWholesalerIds: params.product.sellerId }] },
          ],
        })
          .sort({ priority: 1 })
          .lean()
      : Promise.resolve([]),
    params.buyerId
      ? RetailerRelationship.findOne({ wholesalerId: params.product.sellerId, buyerId: params.buyerId })
          .select('status')
          .lean()
      : Promise.resolve(null),
  ]);

  const buyerEligible = Boolean(
    params.buyerId && (!relDoc || ['approved', 'active'].includes(relDoc.status))
  );

  let contractDoc: {
    _id: Types.ObjectId;
    contractNumber?: string;
    contractPricePaise: number;
    slabs?: Array<{ minQty: number; maxQty?: number; pricePaise: number }>;
    minPurchaseQty?: number;
    maxPurchaseQty?: number | null;
    effectiveFrom?: Date;
    effectiveTo?: Date;
    validUntil?: Date;
  } | null = null;

  let retailerPriceDoc: {
    _id: Types.ObjectId;
    unitPricePaise: number;
    slabs?: Array<{ minQty: number; maxQty?: number; pricePaise: number }>;
    minOrderQty?: number;
    maxOrderQty?: number | null;
    effectiveFrom?: Date;
    effectiveTo?: Date;
  } | null = null;

  let retailerNegotiatedOffer: {
    _id: Types.ObjectId;
    code: string;
    negotiatedPricePaise?: number;
    startsAt?: Date;
    endsAt?: Date;
  } | null = null;

  if (buyerEligible && params.buyerId) {
    const [cDoc, rpDoc, roDoc] = await Promise.all([
      ContractPrice.findOne({
        wholesalerId: params.product.sellerId,
        buyerId: params.buyerId,
        productId: params.product._id,
        isActive: true,
        status: { $nin: ['draft', 'submitted', 'expired', 'terminated'] },
        $and: [
          { $or: [{ effectiveFrom: { $exists: false } }, { effectiveFrom: null }, { effectiveFrom: { $lte: now } }] },
          { $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }] },
          { $or: [{ validUntil: { $exists: false } }, { validUntil: null }, { validUntil: { $gt: now } }] },
        ],
      }).lean(),
      WholesalerRetailerPrice.findOne({
        wholesalerId: params.product.sellerId,
        buyerId: params.buyerId,
        productId: params.product._id,
        isActive: true,
        status: 'active',
        effectiveFrom: { $lte: now },
        $and: [
          { $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }] },
          { $or: [{ variantId: params.variantId || '' }, { variantId: '' }] },
        ],
      }).lean(),
      RetailerSpecificOffer.findOne({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        retailerIds: params.buyerId,
        discountType: 'negotiated_price',
        minQuantity: { $lte: qty },
        $or: [{ productIds: { $size: 0 } }, { productIds: params.product._id }],
      }).lean(),
    ]);

    if (
      cDoc &&
      qty >= (cDoc.minPurchaseQty || 1) &&
      (cDoc.maxPurchaseQty === undefined || cDoc.maxPurchaseQty === null || qty <= cDoc.maxPurchaseQty)
    ) {
      contractDoc = cDoc;
    }
    if (
      rpDoc &&
      qty >= (rpDoc.minOrderQty || 1) &&
      (rpDoc.maxOrderQty === undefined || rpDoc.maxOrderQty === null || qty <= rpDoc.maxOrderQty)
    ) {
      retailerPriceDoc = rpDoc;
    }
    retailerNegotiatedOffer = roDoc;
  }

  const publicSlabs = slabDocs.map((s) => ({
    minQty: s.minQty,
    maxQty: s.maxQty,
    pricePaise: s.pricePaise,
  }));
  const currentPublicSlab = pickMatchingSlab(publicSlabs, qty);
  const nextSlabRaw = publicSlabs.find((s) => s.minQty > qty) || null;

  // Mutually exclusive base-price resolution strictly following precedence order
  let pricingType: AuthoritativeQuoteResult['pricingType'] = 'wholesale_base';
  let appliedPricingTier = 'wholesale_base';
  let baseUnitPricePaise = defaultUnitPrice;
  let applicableRuleId: string | undefined;
  let contractRef: string | undefined;
  let promotionRef: string | undefined;
  let slabLabel: string | undefined;
  let effectivePeriod: { startsAt?: Date; endsAt?: Date } | undefined;

  if (contractDoc) {
    pricingType = 'contract';
    appliedPricingTier = 'contract';
    applicableRuleId = String(contractDoc._id);
    contractRef = contractDoc.contractNumber || String(contractDoc._id);
    const cSlab = contractDoc.slabs?.length ? pickMatchingSlab(contractDoc.slabs, qty) : null;
    baseUnitPricePaise = cSlab ? cSlab.pricePaise : contractDoc.contractPricePaise;
    if (cSlab) slabLabel = `${cSlab.minQty}-${cSlab.maxQty ?? '+'}`;
    effectivePeriod = { startsAt: contractDoc.effectiveFrom, endsAt: contractDoc.effectiveTo || contractDoc.validUntil };
  } else if (retailerPriceDoc) {
    pricingType = 'retailer_specific';
    appliedPricingTier = 'retailer_specific';
    applicableRuleId = String(retailerPriceDoc._id);
    const rSlab = retailerPriceDoc.slabs?.length ? pickMatchingSlab(retailerPriceDoc.slabs, qty) : null;
    baseUnitPricePaise = rSlab ? rSlab.pricePaise : retailerPriceDoc.unitPricePaise;
    if (rSlab) slabLabel = `${rSlab.minQty}-${rSlab.maxQty ?? '+'}`;
    effectivePeriod = { startsAt: retailerPriceDoc.effectiveFrom, endsAt: retailerPriceDoc.effectiveTo };
  } else if (retailerNegotiatedOffer?.negotiatedPricePaise) {
    pricingType = 'retailer_specific';
    appliedPricingTier = 'retailer_specific';
    applicableRuleId = String(retailerNegotiatedOffer._id);
    baseUnitPricePaise = retailerNegotiatedOffer.negotiatedPricePaise;
    effectivePeriod = { startsAt: retailerNegotiatedOffer.startsAt, endsAt: retailerNegotiatedOffer.endsAt };
  } else if (
    includePromoAndBulk &&
    promoDocs.some(
      (p) =>
        (!p.eligibleRetailerIds?.length || (params.buyerId && p.eligibleRetailerIds.some((id) => String(id) === String(params.buyerId))))
    )
  ) {
    const p = promoDocs.find(
      (pr) =>
        !pr.eligibleRetailerIds?.length || (params.buyerId && pr.eligibleRetailerIds.some((id) => String(id) === String(params.buyerId)))
    )!;
    pricingType = 'promotional';
    appliedPricingTier = 'promotional';
    applicableRuleId = String(p._id);
    promotionRef = p.code || p.name;
    let promoUnit = p.promotionalPricePaise || defaultUnitPrice;
    if (p.discountType === 'flat' && p.discountValue > 0) {
      promoUnit = Math.max(100, defaultUnitPrice - p.discountValue);
    } else if (p.discountType === 'percentage' && p.discountValue > 0) {
      promoUnit = Math.max(100, defaultUnitPrice - applyBps(defaultUnitPrice, p.discountValue));
    }
    baseUnitPricePaise = Math.min(defaultUnitPrice, promoUnit);
    effectivePeriod = { startsAt: p.startsAt, endsAt: p.endsAt };
  } else if (scheduleDocs.length > 0) {
    const s = scheduleDocs[0];
    pricingType = s.scheduleType === 'promotional' ? 'promotional' : 'scheduled';
    appliedPricingTier = pricingType;
    applicableRuleId = String(s._id);
    promotionRef = s.title;
    baseUnitPricePaise = s.pricePaise;
    effectivePeriod = { startsAt: s.startsAt, endsAt: s.endsAt };
  } else if (currentPublicSlab) {
    pricingType = 'quantity_slab';
    appliedPricingTier = 'slab';
    baseUnitPricePaise = currentPublicSlab.pricePaise;
    slabLabel = `${currentPublicSlab.minQty}-${currentPublicSlab.maxQty ?? '+'}`;
  } else if (params.product.bulkPricePaise && qty >= Math.max(20, effectiveMoq * 3)) {
    pricingType = 'quantity_slab';
    appliedPricingTier = 'bulk';
    baseUnitPricePaise = params.product.bulkPricePaise;
  }

  // Evaluate eligible add-on Bulk Discount Rules (if not conflicting with private contract unless stacking allowed)
  let discountPaisePerUnit = 0;
  const discountDetails: AuthoritativeQuoteResult['discountDetails'] = [];
  const canApplyBulk =
    pricingType === 'wholesale_base' ||
    (pricingType === 'quantity_slab' && (wsPricingSettings?.allowBulkDiscountWithSlab ?? true)) ||
    Boolean(wsPricingSettings?.allowPromotionStacking);

  if (canApplyBulk && bulkRules.length > 0) {
    const eligibleRule = bulkRules.find((rule) => {
      if (rule.eligibleRetailerIds.length > 0 && (!params.buyerId || !rule.eligibleRetailerIds.some((id) => String(id) === String(params.buyerId)))) {
        return false;
      }
      return rule.slabs.some((s) => qty >= s.minQty && (!s.maxQty || qty <= s.maxQty));
    });
    if (eligibleRule) {
      const matchedDiscSlab = eligibleRule.slabs.find((s) => qty >= s.minQty && (!s.maxQty || qty <= s.maxQty));
      if (matchedDiscSlab) {
        let perUnitDisc =
          matchedDiscSlab.discountType === 'percentage'
            ? applyBps(baseUnitPricePaise, matchedDiscSlab.discountValue)
            : matchedDiscSlab.discountValue;
        if (matchedDiscSlab.maxDiscountPaise) {
          const maxPerUnit = Math.floor(matchedDiscSlab.maxDiscountPaise / qty);
          perUnitDisc = Math.min(perUnitDisc, maxPerUnit);
        }
        perUnitDisc = Math.min(Math.max(0, baseUnitPricePaise - 100), Math.max(0, perUnitDisc));
        if (perUnitDisc > 0) {
          discountPaisePerUnit = perUnitDisc;
          discountDetails.push({
            source: 'bulk_discount',
            ruleId: String(eligibleRule._id),
            label: eligibleRule.name,
            amountPaise: perUnitDisc * qty,
          });
        }
      }
    }
  }

  const finalUnitPricePaise = Math.max(100, baseUnitPricePaise - discountPaisePerUnit);
  const totalDiscountPaise = discountPaisePerUnit * qty;
  const subtotalPaise = finalUnitPricePaise * qty;
  const taxBps = params.product.gstBps || 0;
  const taxPaise = calculateGstPaise(subtotalPaise, taxBps);
  const totalPaise = subtotalPaise + taxPaise;

  const nextSlab = nextSlabRaw
    ? {
        minQty: nextSlabRaw.minQty,
        maxQty: nextSlabRaw.maxQty,
        pricePaise: nextSlabRaw.pricePaise,
        qtyNeeded: Math.max(0, nextSlabRaw.minQty - qty),
        savingsPerUnitPaise: Math.max(0, finalUnitPricePaise - nextSlabRaw.pricePaise),
      }
    : null;

  return {
    productId: String(params.product._id),
    variantId: params.variantId,
    wholesalerId: String(params.product.sellerId),
    applicableRuleId,
    pricingType,
    appliedPricingTier,
    requestedQuantity: qty,
    baseUnitPricePaise,
    unitPricePaise: finalUnitPricePaise,
    finalUnitPricePaise,
    discountPaisePerUnit,
    totalDiscountPaise,
    discountDetails,
    subtotalPaise,
    taxBps,
    taxPaise,
    totalPaise,
    mrpPaise: effectiveMrpPaise,
    savingsVsMrpPaise: Math.max(0, (effectiveMrpPaise - finalUnitPricePaise) * qty),
    slabs: publicSlabs,
    currentSlab: currentPublicSlab,
    nextSlab,
    contractPricePaise: contractDoc ? contractDoc.contractPricePaise : null,
    contractRef,
    effectivePeriod,
    currency: 'INR',
    snapshot: {
      pricingRuleId: applicableRuleId,
      pricingType,
      variantId: params.variantId,
      baseUnitPricePaise,
      finalUnitPricePaise,
      slabLabel,
      contractRef,
      promotionRef,
      discountPaise: totalDiscountPaise,
      effectiveFrom: effectivePeriod?.startsAt,
      effectiveTo: effectivePeriod?.endsAt,
    },
  };
}
