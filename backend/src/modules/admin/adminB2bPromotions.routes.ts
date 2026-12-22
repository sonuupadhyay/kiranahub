import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { BusinessProfile, PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Product } from '../../models/Catalog.js';
import { Order } from '../../models/Orders.js';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  B2BPromotionalBanner,
  B2BPromotionAuditLog,
  B2BPromotionEvent,
  B2BPromotionGlobalSettings,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
} from '../../models/B2BPromotions.js';
import {
  getOrCreateB2BPromoSettings,
  recordB2BPromotionAudit,
  syncB2BPromotionLifecycles,
} from '../../services/b2bPromotionEngine.js';
import { publishDomainEvent } from '../../services/events.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveDateRange(q: Record<string, unknown>) {
  const range = String(q.range || 'all');
  let from: Date | undefined;
  let to: Date | undefined;
  const now = new Date();
  if (range === '7d') from = new Date(now.getTime() - 7 * 86400000);
  else if (range === '30d') from = new Date(now.getTime() - 30 * 86400000);
  else if (range === '90d') from = new Date(now.getTime() - 90 * 86400000);
  if (q.from) {
    const d = new Date(String(q.from));
    if (!Number.isNaN(d.getTime())) from = d;
  }
  if (q.to) {
    const d = new Date(String(q.to));
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      to = d;
    }
  }
  return { from, to };
}

function deriveInitialLifecycle(startsAt: Date, endsAt: Date, requestedStatus?: string) {
  const now = new Date();
  if (endsAt <= now) return { lifecycleStatus: 'expired' as const, isActive: false };
  if (requestedStatus === 'draft') return { lifecycleStatus: 'draft' as const, isActive: false };
  if (requestedStatus === 'paused') return { lifecycleStatus: 'paused' as const, isActive: false };
  if (requestedStatus === 'cancelled') return { lifecycleStatus: 'cancelled' as const, isActive: false };
  if (startsAt > now) return { lifecycleStatus: 'scheduled' as const, isActive: false };
  return { lifecycleStatus: 'active' as const, isActive: true };
}

function emitB2BPromoEvent(action: string, aggregateType: string, aggregateId: string) {
  return publishDomainEvent({
    eventType: 'B2B_PROMOTION_UPDATED',
    aggregateType,
    aggregateId,
    payload: { action },
    targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'business_buyer', 'wholesaler'],
  });
}

function validateNonOverlappingSlabs(slabs: Array<{ minQty: number; maxQty?: number }>) {
  const sorted = [...slabs].sort((a, b) => a.minQty - b.minQty);
  for (let i = 0; i < sorted.length - 1; i++) {
    const cur = sorted[i];
    const next = sorted[i + 1];
    if (!cur.maxQty || cur.maxQty >= next.minQty) {
      throw new AppError(
        400,
        `Overlapping bulk discount slabs detected near quantity ${next.minQty}. Each slab must define a non-overlapping range.`,
        'OVERLAPPING_SLABS'
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 1. SIDEBAR COUNTS FOR ALL 14 B2B PROMO SUBMENUS
// ---------------------------------------------------------------------------
router.get(
  '/sidebar-counts',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const [
      coupons,
      bulkDiscounts,
      retailerOffers,
      productPromos,
      categoryOffers,
      flashSales,
      banners,
      aCoupons,
      aBulk,
      aRet,
      aProd,
      aCat,
      aFlash,
      aBan,
      sCoupons,
      sBulk,
      sRet,
      sProd,
      sCat,
      sFlash,
      sBan,
      eCoupons,
      eBulk,
      eRet,
      eProd,
      eCat,
      eFlash,
      eBan,
      dCoupons,
      dBulk,
      dRet,
      dProd,
      dCat,
      dFlash,
      dBan,
    ] = await Promise.all([
      WholesaleCoupon.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      BulkDiscountRule.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      RetailerSpecificOffer.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      B2BProductPromotion.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      B2BCategoryOffer.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      B2BFlashSale.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      B2BPromotionalBanner.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      WholesaleCoupon.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      BulkDiscountRule.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      RetailerSpecificOffer.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      B2BProductPromotion.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      B2BCategoryOffer.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      B2BFlashSale.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      B2BPromotionalBanner.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      WholesaleCoupon.countDocuments({ lifecycleStatus: 'scheduled' }),
      BulkDiscountRule.countDocuments({ lifecycleStatus: 'scheduled' }),
      RetailerSpecificOffer.countDocuments({ lifecycleStatus: 'scheduled' }),
      B2BProductPromotion.countDocuments({ lifecycleStatus: 'scheduled' }),
      B2BCategoryOffer.countDocuments({ lifecycleStatus: 'scheduled' }),
      B2BFlashSale.countDocuments({ lifecycleStatus: 'scheduled' }),
      B2BPromotionalBanner.countDocuments({ lifecycleStatus: 'scheduled' }),
      WholesaleCoupon.countDocuments({ lifecycleStatus: 'expired' }),
      BulkDiscountRule.countDocuments({ lifecycleStatus: 'expired' }),
      RetailerSpecificOffer.countDocuments({ lifecycleStatus: 'expired' }),
      B2BProductPromotion.countDocuments({ lifecycleStatus: 'expired' }),
      B2BCategoryOffer.countDocuments({ lifecycleStatus: 'expired' }),
      B2BFlashSale.countDocuments({ lifecycleStatus: 'expired' }),
      B2BPromotionalBanner.countDocuments({ lifecycleStatus: 'expired' }),
      WholesaleCoupon.countDocuments({ lifecycleStatus: 'draft' }),
      BulkDiscountRule.countDocuments({ lifecycleStatus: 'draft' }),
      RetailerSpecificOffer.countDocuments({ lifecycleStatus: 'draft' }),
      B2BProductPromotion.countDocuments({ lifecycleStatus: 'draft' }),
      B2BCategoryOffer.countDocuments({ lifecycleStatus: 'draft' }),
      B2BFlashSale.countDocuments({ lifecycleStatus: 'draft' }),
      B2BPromotionalBanner.countDocuments({ lifecycleStatus: 'draft' }),
    ]);

    const total = coupons + bulkDiscounts + retailerOffers + productPromos + categoryOffers + flashSales + banners;
    const active = aCoupons + aBulk + aRet + aProd + aCat + aFlash + aBan;
    const scheduled = sCoupons + sBulk + sRet + sProd + sCat + sFlash + sBan;
    const expired = eCoupons + eBulk + eRet + eProd + eCat + eFlash + eBan;
    const draft = dCoupons + dBulk + dRet + dProd + dCat + dFlash + dBan;

    return ok(res, {
      'b2b-promo-dashboard': total,
      'b2b-promo-coupons': coupons,
      'b2b-promo-bulk-discounts': bulkDiscounts,
      'b2b-promo-retailer-offers': retailerOffers,
      'b2b-promo-product-offers': productPromos,
      'b2b-promo-category-offers': categoryOffers,
      'b2b-promo-flash-sales': flashSales,
      'b2b-promo-banners': banners,
      'b2b-promo-active': active,
      'b2b-promo-scheduled': scheduled,
      'b2b-promo-expired': expired,
      'b2b-promo-draft': draft,
      'b2b-promo-analytics': total,
      'b2b-promo-settings': 1,
    });
  })
);

// ---------------------------------------------------------------------------
// 2. LOOKUPS FOR B2B TARGETING & FORMS
// ---------------------------------------------------------------------------
router.get(
  '/lookups',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    const [categories, wholesalers, shops, businessProfiles, products, pincodes] = await Promise.all([
      Category.find({ isActive: true }).select('name nameI18n slug parentId').sort({ displayOrder: 1, name: 1 }).limit(120).lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('companyName wholesalerCode pincode serviceablePincodes category').sort({ companyName: 1 }).limit(100).lean(),
      Shop.find({ approvalStatus: 'approved' }).select('name ownerId pincode category').sort({ name: 1 }).limit(100).lean(),
      BusinessProfile.find({ verificationStatus: 'approved' }).select('businessName userId pincode businessType').sort({ businessName: 1 }).limit(100).lean(),
      Product.find({ isActive: true, sellerType: 'wholesaler' })
        .select('name nameI18n brand sku sellerId categoryId unit packSize wholesalePricePaise bulkPricePaise mrpPaise moq masterProductId')
        .sort({ createdAt: -1 })
        .limit(150)
        .lean(),
      PincodeServiceArea.find({ isServiceable: true }).select('pincode areaName city state').sort({ pincode: 1 }).limit(200).lean(),
    ]);

    const retailers = [
      ...shops.map((s) => ({ userId: String(s.ownerId), label: `${s.name} (${s.pincode})`, kind: 'retail_shopkeeper', pincode: s.pincode })),
      ...businessProfiles.map((b) => ({ userId: String(b.userId), label: `${b.businessName} (${b.pincode})`, kind: b.businessType || 'business_buyer', pincode: b.pincode })),
    ];

    return ok(res, {
      categories,
      wholesalers,
      retailers,
      products,
      pincodes,
    });
  })
);

// ---------------------------------------------------------------------------
// 3. B2B PROMOTION DASHBOARD (ALL 19 KPIs)
// ---------------------------------------------------------------------------
router.get(
  '/dashboard',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (req, res) => {
    await syncB2BPromotionLifecycles();
    const { from, to } = resolveDateRange(req.query);
    const campaignType = req.query.campaignType ? String(req.query.campaignType) : 'all';
    const retailerId = req.query.retailerId ? String(req.query.retailerId) : '';
    const wholesalerId = req.query.wholesalerId ? String(req.query.wholesalerId) : '';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : '';

    const dateMatch = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    const orderFilter: Record<string, unknown> = {
      orderType: 'b2b',
      status: { $nin: ['cancelled', 'rejected'] },
      $or: [{ discountPaise: { $gt: 0 } }, { couponCode: { $exists: true, $ne: null } }, { 'b2bPromotions.appliedPromotions.0': { $exists: true } }],
      ...dateMatch,
    };
    if (retailerId) orderFilter.buyerId = retailerId;
    if (wholesalerId) orderFilter.sellerId = wholesalerId;
    if (pincode) orderFilter['deliveryAddress.pincode'] = pincode;

    const [coupons, bulkRules, retailOffers, prodPromos, catOffers, flashSales, banners, redemptions, promoOrders] = await Promise.all([
      WholesaleCoupon.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      BulkDiscountRule.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      RetailerSpecificOffer.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      B2BProductPromotion.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      B2BCategoryOffer.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      B2BFlashSale.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      B2BPromotionalBanner.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      WholesaleCouponRedemption.find({ status: 'applied', ...dateMatch }).lean(),
      Order.find(orderFilter)
        .populate('buyerId', 'fullName')
        .select('orderNumber buyerId sellerId totalPaise subtotalPaise discountPaise platformFeePaise couponCode b2bPromotions createdAt')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const allTyped = [
      ...coupons.map((c) => ({ type: 'coupon', status: c.lifecycleStatus, retailers: c.targetRetailerIds, wholesalers: c.targetWholesalerIds })),
      ...bulkRules.map((b) => ({ type: 'bulk_discount', status: b.lifecycleStatus, retailers: b.eligibleRetailerIds, wholesalers: b.eligibleWholesalerIds })),
      ...retailOffers.map((r) => ({ type: 'retailer_offer', status: r.lifecycleStatus, retailers: r.retailerIds, wholesalers: r.wholesalerIds })),
      ...prodPromos.map((p) => ({ type: 'product_promotion', status: p.lifecycleStatus, retailers: p.eligibleRetailerIds, wholesalers: [p.wholesalerId] })),
      ...catOffers.map((c) => ({ type: 'category_offer', status: c.lifecycleStatus, retailers: c.retailerIds, wholesalers: c.wholesalerIds })),
      ...flashSales.map((f) => ({ type: 'flash_sale', status: f.lifecycleStatus, retailers: f.eligibleRetailerIds, wholesalers: f.wholesalerId ? [f.wholesalerId] : [] })),
      ...banners.map((bn) => ({ type: 'banner', status: bn.lifecycleStatus, retailers: [], wholesalers: [] })),
    ].filter((x) => campaignType === 'all' || x.type === campaignType);

    const targetedRetailerSet = new Set<string>();
    const targetedWholesalerSet = new Set<string>();
    for (const item of allTyped) {
      for (const rid of item.retailers || []) targetedRetailerSet.add(String(rid));
      for (const wid of item.wholesalers || []) targetedWholesalerSet.add(String(wid));
    }
    for (const o of promoOrders) {
      if (o.buyerId) targetedRetailerSet.add(String((o.buyerId as { _id?: unknown })._id || o.buyerId));
      if (o.sellerId) targetedWholesalerSet.add(String(o.sellerId));
    }

    const totalDiscountGivenPaise = promoOrders.reduce((s, o) => s + Number(o.discountPaise || 0), 0);
    const totalCommissionImpactPaise = promoOrders.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);

    return ok(res, {
      kpis: {
        totalB2BPromotions: allTyped.length,
        activePromotions: allTyped.filter((x) => x.status === 'active').length,
        scheduledPromotions: allTyped.filter((x) => x.status === 'scheduled').length,
        expiredPromotions: allTyped.filter((x) => x.status === 'expired').length,
        draftPromotions: allTyped.filter((x) => x.status === 'draft').length,
        totalWholesaleCoupons: coupons.length,
        redeemedWholesaleCoupons: redemptions.length || coupons.reduce((s, c) => s + (c.usedCount || 0), 0),
        activeBulkDiscounts: bulkRules.filter((b) => b.lifecycleStatus === 'active').length,
        retailerSpecificOffers: retailOffers.length,
        productPromotions: prodPromos.length,
        categoryOffers: catOffers.length,
        activeFlashSales: flashSales.filter((f) => f.lifecycleStatus === 'active').length,
        activeB2BBanners: banners.filter((bn) => bn.lifecycleStatus === 'active').length,
        totalRetailersTargeted: targetedRetailerSet.size,
        totalWholesalersTargeted: targetedWholesalerSet.size,
        totalB2BOrdersGenerated: promoOrders.length,
        totalWholesaleSalesThroughPromotionsPaise: promoOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0),
        totalDiscountGivenPaise,
        totalCommissionImpactPaise,
      },
      typeBreakdown: [
        { type: 'Wholesale Coupons', count: coupons.length, active: coupons.filter((c) => c.lifecycleStatus === 'active').length },
        { type: 'Bulk Discounts', count: bulkRules.length, active: bulkRules.filter((b) => b.lifecycleStatus === 'active').length },
        { type: 'Retailer Offers', count: retailOffers.length, active: retailOffers.filter((r) => r.lifecycleStatus === 'active').length },
        { type: 'Product Promos', count: prodPromos.length, active: prodPromos.filter((p) => p.lifecycleStatus === 'active').length },
        { type: 'Category Offers', count: catOffers.length, active: catOffers.filter((c) => c.lifecycleStatus === 'active').length },
        { type: 'Flash Sales', count: flashSales.length, active: flashSales.filter((f) => f.lifecycleStatus === 'active').length },
        { type: 'B2B Banners', count: banners.length, active: banners.filter((bn) => bn.lifecycleStatus === 'active').length },
      ],
      recentOrders: promoOrders.slice(0, 12),
    });
  })
);

// ---------------------------------------------------------------------------
// 4. WHOLESALE COUPONS CRUD
// ---------------------------------------------------------------------------
const wholesaleCouponSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  couponType: z.enum(['wholesale_order', 'bulk_tier', 'supplier_specific', 'category_specific']).default('wholesale_order'),
  discountType: z.enum(['flat', 'percentage']),
  discountValue: z.number().int().min(1),
  maxDiscountPaise: z.number().int().min(0).optional(),
  minPurchasePaise: z.number().int().min(0).default(0),
  minProductQty: z.number().int().min(0).default(0),
  minOrderQty: z.number().int().min(0).default(0),
  usageLimit: z.number().int().min(1).default(1000),
  perRetailerLimit: z.number().int().min(1).default(5),
  perWholesalerLimit: z.number().int().min(1).default(500),
  retailerScope: z.enum(['all', 'selected']).default('all'),
  targetRetailerIds: z.array(z.string()).default([]),
  wholesalerScope: z.enum(['all', 'selected']).default('all'),
  targetWholesalerIds: z.array(z.string()).default([]),
  targetProductIds: z.array(z.string()).default([]),
  targetCategoryIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  targetBusinessSegments: z.array(z.string()).default([]),
  stackable: z.boolean().default(false),
  priority: z.number().int().min(1).max(10000).default(100),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/coupons',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (req, res) => {
    await syncB2BPromotionLifecycles();
    const status = req.query.status ? String(req.query.status) : 'all';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const filter: Record<string, unknown> = { lifecycleStatus: { $ne: 'archived' } };
    if (status !== 'all') filter.lifecycleStatus = status;
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ code: rx }, { name: rx }];
    }
    const items = await WholesaleCoupon.find(filter).sort({ createdAt: -1 }).lean();
    return ok(res, items);
  })
);

router.post(
  '/coupons',
  requirePermission('b2b_promotions.create'),
  validate(wholesaleCouponSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date/time must be after start date/time', 'INVALID_DATES');
    if (body.discountType === 'percentage' && body.discountValue > 10000) {
      throw new AppError(400, 'Percentage discount cannot exceed 100%', 'INVALID_DISCOUNT');
    }
    const code = body.code.trim().toUpperCase();
    if (await WholesaleCoupon.findOne({ code }).lean()) {
      throw new AppError(409, `Wholesale coupon ${code} already exists`, 'COUPON_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await WholesaleCoupon.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await recordB2BPromotionAudit({
      entityType: 'wholesale_coupon',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'WHOLESALE_COUPON_CREATED',
      newState: { lifecycleStatus, discountType: doc.discountType, discountValue: doc.discountValue },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await emitB2BPromoEvent('COUPON_CREATED', 'WholesaleCoupon', String(doc._id));
    return ok(res, doc, 'Wholesale coupon created', 201);
  })
);

router.post(
  '/coupons/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await WholesaleCoupon.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Wholesale coupon not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Extend end date before activating expired coupon', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else if (act === 'pause') {
      doc.lifecycleStatus = 'paused';
      doc.isActive = false;
    } else if (act === 'cancel') {
      doc.lifecycleStatus = 'cancelled';
      doc.isActive = false;
    } else {
      doc.lifecycleStatus = 'archived';
      doc.isActive = false;
      doc.archivedAt = new Date();
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await recordB2BPromotionAudit({
      entityType: 'wholesale_coupon',
      entityId: doc._id,
      entityCode: doc.code,
      action: `WHOLESALE_COUPON_${act.toUpperCase()}`,
      newState: { lifecycleStatus: doc.lifecycleStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await emitB2BPromoEvent(`COUPON_${act.toUpperCase()}`, 'WholesaleCoupon', String(doc._id));
    return ok(res, doc, 'Wholesale coupon updated');
  })
);

// ---------------------------------------------------------------------------
// 5. BULK PURCHASE DISCOUNTS (QUANTITY SLABS)
// ---------------------------------------------------------------------------
const bulkRuleSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  scope: z.enum(['product', 'category', 'all_wholesale']).default('product'),
  productId: z.string().optional(),
  categoryId: z.string().optional(),
  eligibleWholesalerIds: z.array(z.string()).default([]),
  eligibleRetailerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  applicableUnit: z.string().optional(),
  packagingType: z.string().optional(),
  unitConversionFactor: z.number().int().min(1).default(1),
  slabs: z
    .array(
      z.object({
        minQty: z.number().int().min(1),
        maxQty: z.number().int().min(1).optional(),
        discountType: z.enum(['flat', 'percentage']),
        discountValue: z.number().int().min(1),
        maxDiscountPaise: z.number().int().min(0).optional(),
      })
    )
    .min(1),
  priority: z.number().int().min(1).max(1000).default(50),
  stackable: z.boolean().default(false),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/bulk-discounts',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const items = await BulkDiscountRule.find({ lifecycleStatus: { $ne: 'archived' } })
      .populate('productId', 'name sku unit')
      .populate('categoryId', 'name')
      .sort({ priority: 1, createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/bulk-discounts',
  requirePermission('b2b_promotions.create'),
  validate(bulkRuleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    validateNonOverlappingSlabs(body.slabs);
    const code = body.code.trim().toUpperCase();
    if (await BulkDiscountRule.findOne({ code }).lean()) {
      throw new AppError(409, `Bulk discount rule ${code} already exists`, 'RULE_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await BulkDiscountRule.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await emitB2BPromoEvent('BULK_DISCOUNT_CREATED', 'BulkDiscountRule', String(doc._id));
    return ok(res, doc, 'Bulk purchase discount rule created', 201);
  })
);

router.post(
  '/bulk-discounts/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await BulkDiscountRule.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Bulk discount rule not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Rule is expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else if (act === 'pause') {
      doc.lifecycleStatus = 'paused';
      doc.isActive = false;
    } else if (act === 'cancel') {
      doc.lifecycleStatus = 'cancelled';
      doc.isActive = false;
    } else {
      doc.lifecycleStatus = 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('BULK_DISCOUNT_UPDATED', 'BulkDiscountRule', String(doc._id));
    return ok(res, doc, 'Bulk discount rule updated');
  })
);

// ---------------------------------------------------------------------------
// 6. RETAILER-SPECIFIC OFFERS
// ---------------------------------------------------------------------------
const retailerOfferSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  retailerIds: z.array(z.string()).default([]),
  retailerGroups: z.array(z.string()).default([]),
  wholesalerIds: z.array(z.string()).default([]),
  productIds: z.array(z.string()).default([]),
  categoryIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  discountType: z.enum(['flat', 'percentage', 'negotiated_price']).default('percentage'),
  discountValue: z.number().int().min(0).default(0),
  negotiatedPricePaise: z.number().int().min(100).optional(),
  minPurchasePaise: z.number().int().min(0).default(0),
  minQuantity: z.number().int().min(1).default(1),
  maxDiscountPaise: z.number().int().min(0).optional(),
  usageLimit: z.number().int().min(1).default(500),
  stackable: z.boolean().default(false),
  priority: z.number().int().min(1).max(1000).default(30),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/retailer-offers',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const items = await RetailerSpecificOffer.find({ lifecycleStatus: { $ne: 'archived' } })
      .populate('retailerIds', 'fullName mobile')
      .populate('wholesalerIds', 'companyName')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/retailer-offers',
  requirePermission('b2b_promotions.create'),
  validate(retailerOfferSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    const code = body.code.trim().toUpperCase();
    if (await RetailerSpecificOffer.findOne({ code }).lean()) {
      throw new AppError(409, `Retailer offer ${code} already exists`, 'OFFER_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await RetailerSpecificOffer.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await emitB2BPromoEvent('RETAILER_OFFER_CREATED', 'RetailerSpecificOffer', String(doc._id));
    return ok(res, doc, 'Retailer-specific offer created', 201);
  })
);

router.post(
  '/retailer-offers/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await RetailerSpecificOffer.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Retailer offer not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Offer expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else {
      doc.lifecycleStatus = act === 'pause' ? 'paused' : act === 'cancel' ? 'cancelled' : 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('RETAILER_OFFER_UPDATED', 'RetailerSpecificOffer', String(doc._id));
    return ok(res, doc, 'Retailer offer updated');
  })
);

// ---------------------------------------------------------------------------
// 7. PRODUCT PROMOTIONS (WHOLESALER LISTING + ATOMIC PROMO STOCK)
// ---------------------------------------------------------------------------
const productPromoSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  productId: z.string(),
  wholesalerId: z.string(),
  eligibleRetailerGroups: z.array(z.string()).default(['all']),
  eligibleRetailerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  discountType: z.enum(['fixed_price', 'flat', 'percentage']).default('fixed_price'),
  promotionalPricePaise: z.number().int().min(100),
  discountValue: z.number().int().min(0).default(0),
  minPurchaseQty: z.number().int().min(1).default(1),
  maxPurchaseQty: z.number().int().min(1).default(1000),
  totalPromoStock: z.number().int().min(1),
  stackable: z.boolean().default(false),
  priority: z.number().int().min(1).max(1000).default(20),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/product-promotions',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const items = await B2BProductPromotion.find({ lifecycleStatus: { $ne: 'archived' } })
      .populate('productId', 'name sku unit wholesalePricePaise')
      .populate('wholesalerId', 'companyName')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/product-promotions',
  requirePermission('b2b_promotions.create'),
  validate(productPromoSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    const prod = await Product.findOne({ _id: body.productId, sellerType: 'wholesaler', sellerId: body.wholesalerId }).lean();
    if (!prod) throw new AppError(404, 'Wholesale product listing not found for selected wholesaler', 'PRODUCT_NOT_FOUND');
    const originalPrice = prod.wholesalePricePaise ?? prod.sellingPricePaise;
    if (body.discountType === 'fixed_price' && body.promotionalPricePaise >= originalPrice) {
      throw new AppError(400, 'Promotional price must be lower than original wholesale price', 'INVALID_PROMO_PRICE');
    }
    const code = body.code.trim().toUpperCase();
    if (await B2BProductPromotion.findOne({ code }).lean()) {
      throw new AppError(409, `Product promotion ${code} already exists`, 'PROMO_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await B2BProductPromotion.create({
      ...body,
      code,
      masterProductId: prod.masterProductId,
      originalWholesalePricePaise: originalPrice,
      remainingPromoStock: body.totalPromoStock,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await emitB2BPromoEvent('PRODUCT_PROMOTION_CREATED', 'B2BProductPromotion', String(doc._id));
    return ok(res, doc, 'Product promotion created', 201);
  })
);

router.post(
  '/product-promotions/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BProductPromotion.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Product promotion not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Promotion expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else {
      doc.lifecycleStatus = act === 'pause' ? 'paused' : act === 'cancel' ? 'cancelled' : 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('PRODUCT_PROMOTION_UPDATED', 'B2BProductPromotion', String(doc._id));
    return ok(res, doc, 'Product promotion updated');
  })
);

// ---------------------------------------------------------------------------
// 8. CATEGORY OFFERS
// ---------------------------------------------------------------------------
const categoryOfferSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  categoryIds: z.array(z.string()).default([]),
  subcategoryIds: z.array(z.string()).default([]),
  wholesalerIds: z.array(z.string()).default([]),
  retailerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  discountType: z.enum(['flat', 'percentage']),
  discountValue: z.number().int().min(1),
  minPurchasePaise: z.number().int().min(0).default(0),
  minQuantity: z.number().int().min(1).default(1),
  maxDiscountPaise: z.number().int().min(0).optional(),
  priority: z.number().int().min(1).max(1000).default(60),
  stackable: z.boolean().default(false),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/category-offers',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const items = await B2BCategoryOffer.find({ lifecycleStatus: { $ne: 'archived' } })
      .populate('categoryIds', 'name')
      .populate('wholesalerIds', 'companyName')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/category-offers',
  requirePermission('b2b_promotions.create'),
  validate(categoryOfferSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    const code = body.code.trim().toUpperCase();
    if (await B2BCategoryOffer.findOne({ code }).lean()) {
      throw new AppError(409, `Category offer ${code} already exists`, 'OFFER_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await B2BCategoryOffer.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await emitB2BPromoEvent('CATEGORY_OFFER_CREATED', 'B2BCategoryOffer', String(doc._id));
    return ok(res, doc, 'B2B Category offer created', 201);
  })
);

router.post(
  '/category-offers/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BCategoryOffer.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Category offer not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Offer expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else {
      doc.lifecycleStatus = act === 'pause' ? 'paused' : act === 'cancel' ? 'cancelled' : 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('CATEGORY_OFFER_UPDATED', 'B2BCategoryOffer', String(doc._id));
    return ok(res, doc, 'Category offer updated');
  })
);

// ---------------------------------------------------------------------------
// 9. B2B FLASH SALES
// ---------------------------------------------------------------------------
const b2bFlashSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  wholesalerId: z.string().optional(),
  targetCategoryIds: z.array(z.string()).default([]),
  eligibleRetailerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  startsAt: z.string(),
  endsAt: z.string(),
  priority: z.number().int().min(1).max(1000).default(10),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
  products: z
    .array(
      z.object({
        productId: z.string(),
        promotionalWholesalePricePaise: z.number().int().min(100),
        totalPromoQty: z.number().int().min(1),
        perRetailerLimit: z.number().int().min(1).default(100),
      })
    )
    .default([]),
});

router.get(
  '/flash-sales',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const sales = await B2BFlashSale.find({ lifecycleStatus: { $ne: 'archived' } })
      .populate('wholesalerId', 'companyName')
      .sort({ priority: 1, createdAt: -1 })
      .lean();
    const ids = sales.map((s) => s._id);
    const prods = ids.length
      ? await B2BFlashSaleProduct.find({ flashSaleId: { $in: ids } })
          .populate('productId', 'name sku unit wholesalePricePaise')
          .lean()
      : [];
    return ok(
      res,
      sales.map((s) => ({
        ...s,
        products: prods.filter((p) => String(p.flashSaleId) === String(s._id)),
      }))
    );
  })
);

router.post(
  '/flash-sales',
  requirePermission('b2b_promotions.create'),
  validate(b2bFlashSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End time must be after start time', 'INVALID_DATES');
    const code = body.code.trim().toUpperCase();
    if (await B2BFlashSale.findOne({ code }).lean()) {
      throw new AppError(409, `B2B flash sale ${code} already exists`, 'FLASH_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const fs = await B2BFlashSale.create({
      code,
      name: body.name,
      nameHi: body.nameHi,
      description: body.description,
      wholesalerId: body.wholesalerId || undefined,
      targetCategoryIds: body.targetCategoryIds,
      eligibleRetailerIds: body.eligibleRetailerIds,
      targetPincodes: body.targetPincodes,
      startsAt,
      endsAt,
      priority: body.priority,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });

    const createdProds = [];
    for (const item of body.products) {
      const prod = await Product.findOne({ _id: item.productId, sellerType: 'wholesaler' }).lean();
      if (!prod) continue;
      const orig = prod.wholesalePricePaise ?? prod.sellingPricePaise;
      if (item.promotionalWholesalePricePaise >= orig) {
        throw new AppError(400, 'Flash sale wholesale price must be lower than original wholesale price', 'INVALID_FLASH_PRICE');
      }
      const fsp = await B2BFlashSaleProduct.create({
        flashSaleId: fs._id,
        productId: prod._id,
        wholesalerId: prod.sellerId,
        originalWholesalePricePaise: orig,
        promotionalWholesalePricePaise: item.promotionalWholesalePricePaise,
        discountType: 'fixed_price',
        discountValue: orig - item.promotionalWholesalePricePaise,
        totalPromoQty: item.totalPromoQty,
        remainingPromoQty: item.totalPromoQty,
        perRetailerLimit: item.perRetailerLimit,
      });
      createdProds.push(fsp);
    }

    await emitB2BPromoEvent('B2B_FLASH_SALE_CREATED', 'B2BFlashSale', String(fs._id));
    return ok(res, { ...fs.toObject(), products: createdProds }, 'B2B flash sale created', 201);
  })
);

router.post(
  '/flash-sales/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BFlashSale.findById(req.params.id);
    if (!doc) throw new AppError(404, 'B2B Flash sale not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Flash sale expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else {
      doc.lifecycleStatus = act === 'pause' ? 'paused' : act === 'cancel' ? 'cancelled' : 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('B2B_FLASH_SALE_UPDATED', 'B2BFlashSale', String(doc._id));
    return ok(res, doc, 'B2B Flash sale updated');
  })
);

// ---------------------------------------------------------------------------
// 10. B2B BANNER MANAGEMENT
// ---------------------------------------------------------------------------
const b2bBannerSchema = z.object({
  code: z.string().min(2).max(40),
  title: z.string().min(2).max(120),
  titleHi: z.string().max(120).optional(),
  subtitle: z.string().max(240).optional(),
  description: z.string().max(500).optional(),
  desktopImageUrl: z.string().min(5),
  mobileImageUrl: z.string().optional(),
  thumbnailUrl: z.string().optional(),
  ctaText: z.string().max(60).default('Explore B2B Offer'),
  ctaTextHi: z.string().max(60).default('B2B ऑफ़र देखें'),
  ctaDestination: z.string().min(1).default('/b2b'),
  linkedPromotionCode: z.string().optional(),
  linkedProductId: z.string().optional(),
  linkedCategoryId: z.string().optional(),
  targetPortal: z.enum(['retailer', 'wholesaler', 'both']).default('both'),
  targetRetailerGroup: z.string().default('all'),
  targetWholesalerGroup: z.string().default('all'),
  targetPincodes: z.array(z.string()).default([]),
  displayPosition: z.enum(['hero', 'top_strip', 'mid_banner', 'flash_section', 'checkout_banner']).default('hero'),
  displayPriority: z.number().int().min(1).max(10000).default(100),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/banners',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncB2BPromotionLifecycles();
    const banners = await B2BPromotionalBanner.find({ lifecycleStatus: { $ne: 'archived' } })
      .sort({ displayPriority: 1, createdAt: -1 })
      .lean();
    return ok(res, banners);
  })
);

router.post(
  '/banners',
  requirePermission('b2b_promotions.create'),
  validate(b2bBannerSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    if (!body.ctaDestination.startsWith('/') && !/^https?:\/\//i.test(body.ctaDestination)) {
      throw new AppError(400, 'CTA destination must start with / or http(s)://', 'INVALID_DESTINATION');
    }
    const code = body.code.trim().toUpperCase();
    if (await B2BPromotionalBanner.findOne({ code }).lean()) {
      throw new AppError(409, `B2B banner ${code} already exists`, 'BANNER_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await B2BPromotionalBanner.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await emitB2BPromoEvent('B2B_BANNER_CREATED', 'B2BPromotionalBanner', String(doc._id));
    return ok(res, doc, 'B2B banner created', 201);
  })
);

router.post(
  '/banners/:id/status',
  requirePermission('b2b_promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BPromotionalBanner.findById(req.params.id);
    if (!doc) throw new AppError(404, 'B2B banner not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Banner expired', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else {
      doc.lifecycleStatus = act === 'pause' ? 'paused' : act === 'cancel' ? 'cancelled' : 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await emitB2BPromoEvent('B2B_BANNER_UPDATED', 'B2BPromotionalBanner', String(doc._id));
    return ok(res, doc, 'B2B banner updated');
  })
);

// ---------------------------------------------------------------------------
// 11. UNIFIED LIFECYCLE LISTING (ACTIVE / SCHEDULED / EXPIRED / DRAFT)
// ---------------------------------------------------------------------------
router.get(
  '/campaigns',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (req, res) => {
    await syncB2BPromotionLifecycles();
    const status = req.query.status ? String(req.query.status) : 'all';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const match = status === 'all' ? { lifecycleStatus: { $ne: 'archived' } } : { lifecycleStatus: status };

    const [coupons, bulk, retail, prod, cat, flash, banners] = await Promise.all([
      WholesaleCoupon.find(match).lean(),
      BulkDiscountRule.find(match).lean(),
      RetailerSpecificOffer.find(match).lean(),
      B2BProductPromotion.find(match).lean(),
      B2BCategoryOffer.find(match).lean(),
      B2BFlashSale.find(match).lean(),
      B2BPromotionalBanner.find(match).lean(),
    ]);

    const rows = [
      ...coupons.map((x) => ({ _id: String(x._id), kind: 'coupon', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.usedCount, lifecycleStatus: x.lifecycleStatus })),
      ...bulk.map((x) => ({ _id: String(x._id), kind: 'bulk_discount', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.usedCount, lifecycleStatus: x.lifecycleStatus })),
      ...retail.map((x) => ({ _id: String(x._id), kind: 'retailer_offer', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.usedCount, lifecycleStatus: x.lifecycleStatus })),
      ...prod.map((x) => ({ _id: String(x._id), kind: 'product_promotion', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.soldPromoQty, lifecycleStatus: x.lifecycleStatus })),
      ...cat.map((x) => ({ _id: String(x._id), kind: 'category_offer', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.usedCount, lifecycleStatus: x.lifecycleStatus })),
      ...flash.map((x) => ({ _id: String(x._id), kind: 'flash_sale', code: x.code, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: null, lifecycleStatus: x.lifecycleStatus })),
      ...banners.map((x) => ({ _id: String(x._id), kind: 'banner', code: x.code, name: x.title, startsAt: x.startsAt, endsAt: x.endsAt, targetPincodes: x.targetPincodes, usedCount: x.clicks, lifecycleStatus: x.lifecycleStatus })),
    ].filter((r) => !search || r.code.toLowerCase().includes(search) || r.name.toLowerCase().includes(search));

    return ok(res, rows);
  })
);

// ---------------------------------------------------------------------------
// 12. ANALYTICS & CSV/EXCEL EXPORT
// ---------------------------------------------------------------------------
async function computeB2BPromoAnalytics(query: Record<string, unknown>) {
  await syncB2BPromotionLifecycles();
  const { from, to } = resolveDateRange(query);
  const typeFilter = query.type ? String(query.type) : 'all';
  const pincode = query.pincode ? String(query.pincode).trim() : '';

  const dateFilter = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
  const [coupons, bulk, retail, prod, cat, flash, banners, usages, events, orders] = await Promise.all([
    WholesaleCoupon.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    BulkDiscountRule.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    RetailerSpecificOffer.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    B2BProductPromotion.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    B2BCategoryOffer.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    B2BFlashSale.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    B2BPromotionalBanner.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    B2BPromotionUsage.find({ status: 'applied', ...(pincode ? { pincode } : {}), ...dateFilter }).lean(),
    B2BPromotionEvent.find({ ...(pincode ? { pincode } : {}), ...dateFilter }).lean(),
    Order.find({
      orderType: 'b2b',
      status: { $nin: ['cancelled', 'rejected'] },
      ...(pincode ? { 'deliveryAddress.pincode': pincode } : {}),
      ...dateFilter,
    })
      .select('buyerId sellerId totalPaise subtotalPaise discountPaise couponCode b2bPromotions')
      .lean(),
  ]);

  const buildRow = (
    id: string,
    code: string,
    name: string,
    promotionType: string,
    lifecycleStatus: string,
    startsAt: Date,
    endsAt: Date,
    targetRetailersCount: number,
    targetWholesalersCount: number,
    impressions: number | null,
    clicks: number | null,
    couponRedemptions: number | null
  ) => {
    const uList = usages.filter((u) => String(u.promotionId) === id);
    const matchingOrders = orders.filter(
      (o) => o.couponCode === code || (o.b2bPromotions?.appliedPromotions || []).some((ap) => ap.id === id)
    );
    const qtySold = uList.reduce((s, u) => s + (u.quantity || 0), 0);
    const gross = matchingOrders.reduce((s, o) => s + (o.b2bPromotions?.originalSubtotalPaise || o.subtotalPaise || 0), 0);
    const disc = uList.reduce((s, u) => s + (u.discountPaise || 0), 0);
    const net = matchingOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const evClicks = events.filter((e) => String(e.entityId) === id && (e.eventType === 'click' || e.eventType === 'apply')).length;
    const effClicks = clicks !== null ? clicks : evClicks > 0 ? evClicks : null;
    const convRate = effClicks && effClicks > 0 ? Number(((matchingOrders.length / effClicks) * 100).toFixed(2)) : null;

    return {
      campaignId: id,
      code,
      campaignName: name,
      promotionType,
      lifecycleStatus,
      targetRetailersCount,
      targetWholesalersCount,
      impressions,
      clicks: effClicks,
      couponRedemptions,
      quantitySoldThroughPromotion: qtySold,
      b2bOrdersGenerated: matchingOrders.length,
      grossOrderValuePaise: gross,
      totalDiscountGivenPaise: disc,
      netOrderValuePaise: net,
      conversionRatePct: convRate,
      startsAt,
      endsAt,
    };
  };

  const allRows = [
    ...coupons.map((c) =>
      buildRow(
        String(c._id),
        c.code,
        c.name,
        'wholesale_coupon',
        c.lifecycleStatus,
        c.startsAt,
        c.endsAt,
        c.targetRetailerIds.length,
        c.targetWholesalerIds.length,
        null,
        null,
        c.usedCount
      )
    ),
    ...bulk.map((b) =>
      buildRow(
        String(b._id),
        b.code,
        b.name,
        'bulk_discount',
        b.lifecycleStatus,
        b.startsAt,
        b.endsAt,
        b.eligibleRetailerIds.length,
        b.eligibleWholesalerIds.length,
        null,
        null,
        null
      )
    ),
    ...retail.map((r) =>
      buildRow(
        String(r._id),
        r.code,
        r.name,
        'retailer_offer',
        r.lifecycleStatus,
        r.startsAt,
        r.endsAt,
        r.retailerIds.length,
        r.wholesalerIds.length,
        null,
        null,
        null
      )
    ),
    ...prod.map((p) =>
      buildRow(
        String(p._id),
        p.code,
        p.name,
        'product_promotion',
        p.lifecycleStatus,
        p.startsAt,
        p.endsAt,
        p.eligibleRetailerIds.length,
        1,
        null,
        null,
        null
      )
    ),
    ...cat.map((c) =>
      buildRow(
        String(c._id),
        c.code,
        c.name,
        'category_offer',
        c.lifecycleStatus,
        c.startsAt,
        c.endsAt,
        c.retailerIds.length,
        c.wholesalerIds.length,
        null,
        null,
        null
      )
    ),
    ...flash.map((f) =>
      buildRow(
        String(f._id),
        f.code,
        f.name,
        'flash_sale',
        f.lifecycleStatus,
        f.startsAt,
        f.endsAt,
        f.eligibleRetailerIds.length,
        f.wholesalerId ? 1 : 0,
        null,
        null,
        null
      )
    ),
    ...banners.map((bn) =>
      buildRow(
        String(bn._id),
        bn.code,
        bn.title,
        'banner',
        bn.lifecycleStatus,
        bn.startsAt,
        bn.endsAt,
        0,
        0,
        bn.impressions,
        bn.clicks,
        null
      )
    ),
  ];

  return allRows.filter((r) => typeFilter === 'all' || r.promotionType === typeFilter);
}

router.get(
  '/analytics',
  requirePermission('b2b_promotions.analytics'),
  asyncHandler(async (req, res) => {
    return ok(res, { campaigns: await computeB2BPromoAnalytics(req.query) });
  })
);

router.get(
  '/analytics/export',
  requirePermission('b2b_promotions.export'),
  asyncHandler(async (req, res) => {
    const rows = await computeB2BPromoAnalytics(req.query);
    const format = req.query.format === 'excel' ? 'excel' : 'csv';
    const headers = [
      'Code',
      'Campaign Name',
      'Type',
      'Status',
      'Impressions',
      'Clicks',
      'Redemptions',
      'Qty Sold',
      'B2B Orders',
      'Gross Order Value (INR)',
      'Discount Given (INR)',
      'Net Order Value (INR)',
    ];
    const lines = rows.map((r) => [
      r.code,
      `"${String(r.campaignName || '').replace(/"/g, '""')}"`,
      r.promotionType,
      r.lifecycleStatus,
      r.impressions ?? 'N/A',
      r.clicks ?? 'N/A',
      r.couponRedemptions ?? 'N/A',
      r.quantitySoldThroughPromotion,
      r.b2bOrdersGenerated,
      (r.grossOrderValuePaise / 100).toFixed(2),
      (r.totalDiscountGivenPaise / 100).toFixed(2),
      (r.netOrderValuePaise / 100).toFixed(2),
    ]);
    const csv = [headers.join(','), ...lines.map((l) => l.join(','))].join('\n');
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="b2b-promotion-analytics.${format === 'excel' ? 'xls' : 'csv'}"`);
    return res.status(200).send(csv);
  })
);

// ---------------------------------------------------------------------------
// 13. B2B PROMOTION SETTINGS
// ---------------------------------------------------------------------------
router.get(
  '/settings',
  requirePermission('b2b_promotions.view'),
  asyncHandler(async (_req, res) => ok(res, await getOrCreateB2BPromoSettings()))
);

router.put(
  '/settings',
  requirePermission('b2b_promotions.manage'),
  validate(
    z.object({
      allowCouponWithBulkDiscounts: z.boolean().optional(),
      allowCouponWithCategoryOffers: z.boolean().optional(),
      allowFlashSaleWithCoupon: z.boolean().optional(),
      allowStackWithContractPricing: z.boolean().optional(),
      maxCombinedB2BDiscountPct: z.number().int().min(1).max(100).optional(),
      autoLifecycleSyncEnabled: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BPromotionGlobalSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: { ...req.body, updatedBy: req.user!._id } },
      { upsert: true, new: true }
    );
    await recordB2BPromotionAudit({
      entityType: 'b2b_settings',
      entityId: doc._id,
      entityCode: 'DEFAULT',
      action: 'B2B_PROMO_SETTINGS_UPDATED',
      newState: req.body,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, doc, 'B2B promotion settings saved');
  })
);

export default router;
