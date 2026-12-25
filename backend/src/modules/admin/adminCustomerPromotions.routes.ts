import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop } from '../../models/Business.js';
import { Category, Product } from '../../models/Catalog.js';
import { Order } from '../../models/Orders.js';
import { Coupon, Notification } from '../../models/Platform.js';
import { NotificationLog } from '../../models/Enterprise.js';
import { User } from '../../models/User.js';
import {
  CouponRedemption,
  DiscountRule,
  FlashSale,
  FlashSaleProduct,
  LoyaltyAccount,
  LoyaltyCampaign,
  LoyaltyTransaction,
  PromotionalBanner,
  PromotionAuditLog,
  PromotionEvent,
  PromotionGlobalSettings,
  PromotionalNotification,
  ReferralCampaign,
  ReferralTransaction,
} from '../../models/CustomerPromotions.js';
import {
  getOrCreateLoyaltyAccount,
  getOrCreatePromoSettings,
  recordPromotionAudit,
  syncPromotionLifecycles,
} from '../../services/promotionEngine.js';
import { notificationService, NotificationChannel } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { generateRef } from '../../utils/crypto.js';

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

function mapCampaignTypeEvent(action: string, aggregateType: string, aggregateId: string) {
  return publishDomainEvent({
    eventType: 'PROMOTION_UPDATED',
    aggregateType,
    aggregateId,
    payload: { action },
    targetRoles: ['super_admin', 'admin', 'customer'],
  });
}

// ---------------------------------------------------------------------------
// 1. SIDEBAR COUNTS FOR ALL 14 SUBMENUS
// ---------------------------------------------------------------------------
router.get(
  '/sidebar-counts',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncPromotionLifecycles();
    const [
      coupons,
      discountRules,
      flashSales,
      banners,
      referralCampaigns,
      loyaltyCampaigns,
      notifications,
      activeCoupons,
      activeRules,
      activeFlash,
      activeBanners,
      activeReferrals,
      activeLoyalty,
      schedCoupons,
      schedRules,
      schedFlash,
      schedBanners,
      schedReferrals,
      schedLoyalty,
      schedNotifs,
      expCoupons,
      expRules,
      expFlash,
      expBanners,
      expReferrals,
      expLoyalty,
      draftCoupons,
      draftRules,
      draftFlash,
      draftBanners,
      draftReferrals,
      draftLoyalty,
      draftNotifs,
    ] = await Promise.all([
      Coupon.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      DiscountRule.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      FlashSale.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      PromotionalBanner.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      ReferralCampaign.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      LoyaltyCampaign.countDocuments({ lifecycleStatus: { $ne: 'archived' } }),
      PromotionalNotification.countDocuments({}),
      Coupon.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      DiscountRule.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      FlashSale.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      PromotionalBanner.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      ReferralCampaign.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      LoyaltyCampaign.countDocuments({ lifecycleStatus: 'active', isActive: true }),
      Coupon.countDocuments({ lifecycleStatus: 'scheduled' }),
      DiscountRule.countDocuments({ lifecycleStatus: 'scheduled' }),
      FlashSale.countDocuments({ lifecycleStatus: 'scheduled' }),
      PromotionalBanner.countDocuments({ lifecycleStatus: 'scheduled' }),
      ReferralCampaign.countDocuments({ lifecycleStatus: 'scheduled' }),
      LoyaltyCampaign.countDocuments({ lifecycleStatus: 'scheduled' }),
      PromotionalNotification.countDocuments({ lifecycleStatus: 'scheduled' }),
      Coupon.countDocuments({ lifecycleStatus: 'expired' }),
      DiscountRule.countDocuments({ lifecycleStatus: 'expired' }),
      FlashSale.countDocuments({ lifecycleStatus: 'expired' }),
      PromotionalBanner.countDocuments({ lifecycleStatus: 'expired' }),
      ReferralCampaign.countDocuments({ lifecycleStatus: 'expired' }),
      LoyaltyCampaign.countDocuments({ lifecycleStatus: 'expired' }),
      Coupon.countDocuments({ lifecycleStatus: 'draft' }),
      DiscountRule.countDocuments({ lifecycleStatus: 'draft' }),
      FlashSale.countDocuments({ lifecycleStatus: 'draft' }),
      PromotionalBanner.countDocuments({ lifecycleStatus: 'draft' }),
      ReferralCampaign.countDocuments({ lifecycleStatus: 'draft' }),
      LoyaltyCampaign.countDocuments({ lifecycleStatus: 'draft' }),
      PromotionalNotification.countDocuments({ lifecycleStatus: 'draft' }),
    ]);

    const totalPromotions = coupons + discountRules + flashSales + banners + referralCampaigns + loyaltyCampaigns + notifications;
    const activePromotions = activeCoupons + activeRules + activeFlash + activeBanners + activeReferrals + activeLoyalty;
    const scheduledPromotions = schedCoupons + schedRules + schedFlash + schedBanners + schedReferrals + schedLoyalty + schedNotifs;
    const expiredPromotions = expCoupons + expRules + expFlash + expBanners + expReferrals + expLoyalty;
    const draftPromotions = draftCoupons + draftRules + draftFlash + draftBanners + draftReferrals + draftLoyalty + draftNotifs;

    return ok(res, {
      'cust-promo-dashboard': totalPromotions,
      'cust-promo-coupons': coupons,
      'cust-promo-discount-rules': discountRules,
      'cust-promo-flash-sales': flashSales,
      'cust-promo-banners': banners,
      'cust-promo-referrals': referralCampaigns,
      'cust-promo-loyalty': loyaltyCampaigns,
      'cust-promo-notifications': notifications,
      'cust-promo-active': activePromotions,
      'cust-promo-scheduled': scheduledPromotions,
      'cust-promo-expired': expiredPromotions,
      'cust-promo-draft': draftPromotions,
      'cust-promo-analytics': totalPromotions,
      'cust-promo-settings': 1,
    });
  })
);

// ---------------------------------------------------------------------------
// 2. LOOKUPS FOR ADMIN TARGETING & BUILDER FORMS
// ---------------------------------------------------------------------------
router.get(
  '/lookups',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    const [categories, products, pincodes, customers] = await Promise.all([
      Category.find({ isActive: true }).select('name nameI18n slug').sort({ displayOrder: 1, name: 1 }).limit(100).lean(),
      Product.find({ isActive: true, sellerType: 'shop' })
        .select('name nameI18n brand sku categoryId sellerId mrpPaise sellingPricePaise images')
        .sort({ isBestSeller: -1, createdAt: -1 })
        .limit(120)
        .lean(),
      PincodeServiceArea.find({ isServiceable: true }).select('pincode areaName city state').sort({ pincode: 1 }).limit(200).lean(),
      User.find({ roles: 'customer', status: 'active' }).select('fullName mobile deliveryLocation.pincode').sort({ createdAt: -1 }).limit(100).lean(),
    ]);

    const brandSet = new Set<string>(products.map((p) => p.brand).filter(Boolean));
    const citySet = new Set<string>(pincodes.map((p) => p.city).filter(Boolean));

    return ok(res, {
      categories,
      products,
      brands: Array.from(brandSet).sort(),
      pincodes,
      cities: Array.from(citySet).sort(),
      customers,
      customerGroups: ['all', 'new', 'existing', 'vip', 'returning'],
    });
  })
);

// ---------------------------------------------------------------------------
// 3. PROMOTION DASHBOARD (ALL 15 REAL KPIs + CHARTS)
// ---------------------------------------------------------------------------
router.get(
  '/dashboard',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const { from, to } = resolveDateRange(req.query);
    const campaignType = req.query.campaignType ? String(req.query.campaignType) : 'all';

    const dateFilter = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};

    const [
      coupons,
      rules,
      flashSales,
      banners,
      referralCampaigns,
      loyaltyCampaigns,
      notifications,
      redemptions,
      promoOrders,
      promoEvents,
      referralTxns,
      loyaltyTxns,
    ] = await Promise.all([
      Coupon.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      DiscountRule.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      FlashSale.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      PromotionalBanner.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      ReferralCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      LoyaltyCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
      PromotionalNotification.find({}).lean(),
      CouponRedemption.find({ status: 'applied', ...dateFilter }).lean(),
      Order.find({
        orderType: 'b2c',
        status: { $nin: ['cancelled', 'rejected'] },
        ...dateFilter,
        $or: [
          { couponCode: { $exists: true, $ne: null } },
          { discountPaise: { $gt: 0 } },
          { flashSaleDiscountPaise: { $gt: 0 } },
          { loyaltyDiscountPaise: { $gt: 0 } },
        ],
      })
        .select('orderNumber buyerId totalPaise discountPaise flashSaleDiscountPaise loyaltyDiscountPaise couponCode createdAt')
        .lean(),
      PromotionEvent.find(dateFilter).lean(),
      ReferralTransaction.find({ status: 'rewarded', ...dateFilter }).lean(),
      LoyaltyTransaction.find(dateFilter).lean(),
    ]);

    const allTyped = [
      ...coupons.map((c) => ({ type: 'coupon', status: c.lifecycleStatus || (c.isActive ? 'active' : 'paused'), createdAt: (c as unknown as { createdAt?: Date }).createdAt })),
      ...rules.map((r) => ({ type: 'discount_rule', status: r.lifecycleStatus, createdAt: (r as unknown as { createdAt?: Date }).createdAt })),
      ...flashSales.map((f) => ({ type: 'flash_sale', status: f.lifecycleStatus, createdAt: (f as unknown as { createdAt?: Date }).createdAt })),
      ...banners.map((b) => ({ type: 'banner', status: b.lifecycleStatus, createdAt: (b as unknown as { createdAt?: Date }).createdAt })),
      ...referralCampaigns.map((rf) => ({ type: 'referral', status: rf.lifecycleStatus, createdAt: (rf as unknown as { createdAt?: Date }).createdAt })),
      ...loyaltyCampaigns.map((lc) => ({ type: 'loyalty', status: lc.lifecycleStatus, createdAt: (lc as unknown as { createdAt?: Date }).createdAt })),
      ...notifications.map((n) => ({ type: 'notification', status: n.lifecycleStatus, createdAt: (n as unknown as { createdAt?: Date }).createdAt })),
    ].filter((x) => campaignType === 'all' || x.type === campaignType);

    const totalPromotions = allTyped.length;
    const activePromotions = allTyped.filter((x) => x.status === 'active').length;
    const scheduledPromotions = allTyped.filter((x) => x.status === 'scheduled').length;
    const expiredPromotions = allTyped.filter((x) => x.status === 'expired').length;
    const draftPromotions = allTyped.filter((x) => x.status === 'draft').length;

    const totalCouponsCreated = coupons.length;
    const couponsRedeemed = redemptions.length || coupons.reduce((s, c) => s + (c.usedCount || 0), 0);
    const totalCouponCapacity = coupons.reduce((s, c) => s + (c.usageLimit || 0), 0);
    const couponRedemptionRate =
      totalCouponCapacity > 0 ? Number(((couponsRedeemed / totalCouponCapacity) * 100).toFixed(2)) : 0;

    const activeFlashSales = flashSales.filter((f) => f.lifecycleStatus === 'active' && f.isActive).length;
    const activeReferralCampaigns = referralCampaigns.filter((r) => r.lifecycleStatus === 'active' && r.isActive).length;
    const activeLoyaltyCampaigns = loyaltyCampaigns.filter((l) => l.lifecycleStatus === 'active' && l.isActive).length;

    const customerReachSet = new Set<string>();
    for (const o of promoOrders) if (o.buyerId) customerReachSet.add(String(o.buyerId));
    for (const ev of promoEvents) if (ev.customerId) customerReachSet.add(String(ev.customerId));
    for (const rt of referralTxns) {
      customerReachSet.add(String(rt.referrerId));
      customerReachSet.add(String(rt.referredCustomerId));
    }

    const totalPromotionalDiscountsGivenPaise = promoOrders.reduce(
      (s, o) => s + Number(o.discountPaise || 0) + Number(o.flashSaleDiscountPaise || 0),
      0
    );
    const totalOrdersGeneratedThroughPromotions = promoOrders.length;
    const totalRevenueGeneratedThroughPromotionsPaise = promoOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);

    // Build chart data
    const typeBreakdown = [
      { type: 'Coupons', count: coupons.length, active: coupons.filter((c) => c.lifecycleStatus === 'active').length },
      { type: 'Discount Rules', count: rules.length, active: rules.filter((r) => r.lifecycleStatus === 'active').length },
      { type: 'Flash Sales', count: flashSales.length, active: activeFlashSales },
      { type: 'Banners', count: banners.length, active: banners.filter((b) => b.lifecycleStatus === 'active').length },
      { type: 'Referrals', count: referralCampaigns.length, active: activeReferralCampaigns },
      { type: 'Loyalty', count: loyaltyCampaigns.length, active: activeLoyaltyCampaigns },
      { type: 'Notifications', count: notifications.length, active: notifications.filter((n) => n.lifecycleStatus === 'sent').length },
    ];

    const loyaltyPointsIssued = loyaltyTxns.filter((t) => t.points > 0).reduce((s, t) => s + t.points, 0);
    const loyaltyPointsRedeemed = loyaltyTxns.filter((t) => t.type === 'redeem').reduce((s, t) => s + Math.abs(t.points), 0);

    return ok(res, {
      kpis: {
        totalPromotions,
        activePromotions,
        scheduledPromotions,
        expiredPromotions,
        draftPromotions,
        totalCouponsCreated,
        couponsRedeemed,
        couponRedemptionRate,
        activeFlashSales,
        activeReferralCampaigns,
        activeLoyaltyCampaigns,
        totalCustomersReached: customerReachSet.size,
        totalPromotionalDiscountsGivenPaise,
        totalOrdersGeneratedThroughPromotions,
        totalRevenueGeneratedThroughPromotionsPaise,
        loyaltyPointsIssued,
        loyaltyPointsRedeemed,
        referralConversions: referralTxns.length,
      },
      typeBreakdown,
      recentOrders: promoOrders.slice(0, 10),
    });
  })
);

// ---------------------------------------------------------------------------
// 4. COUPON MANAGEMENT (FULL ENTERPRISE TARGETING, RULES & REDEMPTION HISTORY)
// ---------------------------------------------------------------------------
const couponPayloadSchema = z.object({
  code: z.string().min(2).max(40),
  title: z.string().min(2).max(120),
  titleHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  descriptionHi: z.string().max(500).optional(),
  internalRef: z.string().max(80).optional(),
  imageUrl: z.string().max(500).optional(),
  discountType: z.enum(['flat', 'percentage']),
  discountValue: z.number().int().min(1),
  maxDiscountPaise: z.number().int().min(0).optional(),
  minOrderPaise: z.number().int().min(0).default(0),
  targetChannel: z.enum(['b2c', 'b2b', 'both']).default('b2c'),
  usageLimit: z.number().int().min(1).default(1000),
  perCustomerLimit: z.number().int().min(1).default(5),
  validFrom: z.string(),
  validUntil: z.string(),
  firstOrderOnly: z.boolean().default(false),
  singleUse: z.boolean().default(false),
  stackable: z.boolean().default(false),
  priority: z.number().int().min(1).max(10000).default(100),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  applicableProductIds: z.array(z.string()).default([]),
  applicableCategoryIds: z.array(z.string()).default([]),
  excludedProductIds: z.array(z.string()).default([]),
  excludedCategoryIds: z.array(z.string()).default([]),
  applicablePaymentModes: z.array(z.string()).default([]),
  customerTargeting: z
    .object({
      audience: z.enum(['all', 'new', 'existing', 'selected_customers', 'customer_groups', 'pincode_customers']).default('all'),
      customerIds: z.array(z.string()).default([]),
      customerGroups: z.array(z.string()).default([]),
      cities: z.array(z.string()).default([]),
    })
    .optional(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/coupons',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const { page, limit, skip } = parsePagination(req.query);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status) : 'all';

    const filter: Record<string, unknown> = { lifecycleStatus: { $ne: 'archived' } };
    if (status !== 'all') filter.lifecycleStatus = status;
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ code: rx }, { title: rx }, { internalRef: rx }];
    }

    const [items, total] = await Promise.all([
      Coupon.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Coupon.countDocuments(filter),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/coupons/:id',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const coupon = await Coupon.findById(req.params.id).lean();
    if (!coupon) throw new AppError(404, 'Coupon not found', 'NOT_FOUND');
    const redemptions = await CouponRedemption.find({ couponId: coupon._id })
      .populate('customerId', 'fullName mobile')
      .sort({ redeemedAt: -1 })
      .limit(50)
      .lean();
    return ok(res, { coupon, redemptions });
  })
);

router.post(
  '/coupons',
  requirePermission('promotions.create'),
  validate(couponPayloadSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const validFrom = new Date(body.validFrom);
    const validUntil = new Date(body.validUntil);
    if (Number.isNaN(validFrom.getTime()) || Number.isNaN(validUntil.getTime()) || validUntil <= validFrom) {
      throw new AppError(400, 'End date/time must be after start date/time', 'INVALID_DATES');
    }
    if (body.discountType === 'percentage' && body.discountValue > 10000) {
      throw new AppError(400, 'Percentage discount cannot exceed 100% (10000 bps)', 'INVALID_DISCOUNT');
    }
    const code = body.code.trim().toUpperCase();
    const dup = await Coupon.findOne({ code }).lean();
    if (dup) throw new AppError(409, `Coupon code ${code} already exists`, 'COUPON_EXISTS');

    const { lifecycleStatus, isActive } = deriveInitialLifecycle(validFrom, validUntil, body.lifecycleStatus);
    const doc = await Coupon.create({
      ...body,
      code,
      validFrom,
      validUntil,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });

    await recordPromotionAudit({
      entityType: 'coupon',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'COUPON_CREATED',
      newState: { lifecycleStatus, discountType: doc.discountType, discountValue: doc.discountValue },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PROMO_COUPON_CREATED',
      resourceType: 'Coupon',
      resourceId: doc.code,
      req,
    });
    await mapCampaignTypeEvent('COUPON_CREATED', 'Coupon', String(doc._id));
    return ok(res, doc, 'Coupon created', 201);
  })
);

router.patch(
  '/coupons/:id',
  requirePermission('promotions.edit'),
  validate(couponPayloadSchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await Coupon.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Coupon not found', 'NOT_FOUND');

    const prevState = { lifecycleStatus: doc.lifecycleStatus, discountValue: doc.discountValue, isActive: doc.isActive };
    const body = req.body;
    if (body.validFrom) doc.validFrom = new Date(body.validFrom);
    if (body.validUntil) doc.validUntil = new Date(body.validUntil);
    if (doc.validUntil <= doc.validFrom) {
      throw new AppError(400, 'End date/time must be after start date/time', 'INVALID_DATES');
    }
    Object.assign(doc, { ...body, validFrom: doc.validFrom, validUntil: doc.validUntil, updatedBy: req.user!._id });
    if (body.lifecycleStatus) {
      const derived = deriveInitialLifecycle(doc.validFrom, doc.validUntil, body.lifecycleStatus);
      doc.lifecycleStatus = derived.lifecycleStatus;
      doc.isActive = derived.isActive;
    }
    await doc.save();

    await recordPromotionAudit({
      entityType: 'coupon',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'COUPON_UPDATED',
      previousState: prevState,
      newState: { lifecycleStatus: doc.lifecycleStatus, discountValue: doc.discountValue, isActive: doc.isActive },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('COUPON_UPDATED', 'Coupon', String(doc._id));
    return ok(res, doc, 'Coupon updated');
  })
);

router.post(
  '/coupons/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await Coupon.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Coupon not found', 'NOT_FOUND');
    const prev = doc.lifecycleStatus;
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.validUntil <= new Date()) throw new AppError(400, 'Cannot activate an expired coupon; extend validUntil first', 'COUPON_EXPIRED');
      doc.lifecycleStatus = doc.validFrom > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else if (act === 'pause') {
      doc.lifecycleStatus = 'paused';
      doc.isActive = false;
    } else if (act === 'cancel') {
      doc.lifecycleStatus = 'cancelled';
      doc.isActive = false;
    } else if (act === 'archive') {
      doc.lifecycleStatus = 'archived';
      doc.isActive = false;
      doc.archivedAt = new Date();
    }
    doc.updatedBy = req.user!._id;
    await doc.save();

    await recordPromotionAudit({
      entityType: 'coupon',
      entityId: doc._id,
      entityCode: doc.code,
      action: `COUPON_${act.toUpperCase()}`,
      previousState: { lifecycleStatus: prev },
      newState: { lifecycleStatus: doc.lifecycleStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await mapCampaignTypeEvent(`COUPON_${act.toUpperCase()}`, 'Coupon', String(doc._id));
    return ok(res, doc, `Coupon ${act} completed`);
  })
);

// ---------------------------------------------------------------------------
// 5. DISCOUNT RULES ENGINE CRUD
// ---------------------------------------------------------------------------
const discountRuleSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  descriptionHi: z.string().max(500).optional(),
  ruleType: z.enum(['cart_value', 'product', 'category', 'brand', 'first_order', 'customer_segment', 'pincode', 'quantity', 'time_window']),
  discountType: z.enum(['flat', 'percentage']),
  discountValue: z.number().int().min(1),
  maxDiscountPaise: z.number().int().min(0).optional(),
  minCartPaise: z.number().int().min(0).default(0),
  minQuantity: z.number().int().min(1).default(1),
  targetProductIds: z.array(z.string()).default([]),
  targetCategoryIds: z.array(z.string()).default([]),
  targetBrands: z.array(z.string()).default([]),
  excludedProductIds: z.array(z.string()).default([]),
  excludedCategoryIds: z.array(z.string()).default([]),
  customerSegment: z.enum(['all', 'new', 'existing', 'vip', 'returning', 'selected_customers']).default('all'),
  targetCustomerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  timeWindow: z.object({ startHour: z.number().int().min(0).max(23).optional(), endHour: z.number().int().min(0).max(23).optional(), daysOfWeek: z.array(z.number().int().min(0).max(6)).optional() }).optional(),
  priority: z.number().int().min(1).max(10000).default(100),
  stackable: z.boolean().default(false),
  stackWithCoupon: z.boolean().default(true),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/discount-rules',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const status = req.query.status ? String(req.query.status) : 'all';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const filter: Record<string, unknown> = { lifecycleStatus: { $ne: 'archived' } };
    if (status !== 'all') filter.lifecycleStatus = status;
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ code: rx }, { name: rx }, { ruleType: rx }];
    }
    const items = await DiscountRule.find(filter).sort({ priority: 1, createdAt: -1 }).lean();
    return ok(res, items);
  })
);

router.post(
  '/discount-rules',
  requirePermission('promotions.create'),
  validate(discountRuleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    }
    const code = body.code.trim().toUpperCase();
    if (await DiscountRule.findOne({ code }).lean()) {
      throw new AppError(409, `Discount rule code ${code} already exists`, 'RULE_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await DiscountRule.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await recordPromotionAudit({
      entityType: 'discount_rule',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'DISCOUNT_RULE_CREATED',
      newState: { lifecycleStatus, ruleType: doc.ruleType },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('DISCOUNT_RULE_CREATED', 'DiscountRule', String(doc._id));
    return ok(res, doc, 'Discount rule created', 201);
  })
);

router.patch(
  '/discount-rules/:id',
  requirePermission('promotions.edit'),
  validate(discountRuleSchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await DiscountRule.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Discount rule not found', 'NOT_FOUND');
    const body = req.body;
    if (body.startsAt) doc.startsAt = new Date(body.startsAt);
    if (body.endsAt) doc.endsAt = new Date(body.endsAt);
    if (doc.endsAt <= doc.startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    Object.assign(doc, { ...body, startsAt: doc.startsAt, endsAt: doc.endsAt, updatedBy: req.user!._id });
    if (body.lifecycleStatus) {
      const derived = deriveInitialLifecycle(doc.startsAt, doc.endsAt, body.lifecycleStatus);
      doc.lifecycleStatus = derived.lifecycleStatus;
      doc.isActive = derived.isActive;
    }
    await doc.save();
    await mapCampaignTypeEvent('DISCOUNT_RULE_UPDATED', 'DiscountRule', String(doc._id));
    return ok(res, doc, 'Discount rule updated');
  })
);

router.post(
  '/discount-rules/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await DiscountRule.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Discount rule not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Extend end date before activating expired rule', 'EXPIRED');
      doc.lifecycleStatus = doc.startsAt > new Date() ? 'scheduled' : 'active';
      doc.isActive = doc.lifecycleStatus === 'active';
    } else if (act === 'pause') {
      doc.lifecycleStatus = 'paused';
      doc.isActive = false;
    } else if (act === 'cancel') {
      doc.lifecycleStatus = 'cancelled';
      doc.isActive = false;
    } else if (act === 'archive') {
      doc.lifecycleStatus = 'archived';
      doc.isActive = false;
    }
    doc.updatedBy = req.user!._id;
    await doc.save();
    await recordPromotionAudit({
      entityType: 'discount_rule',
      entityId: doc._id,
      entityCode: doc.code,
      action: `DISCOUNT_RULE_${act.toUpperCase()}`,
      newState: { lifecycleStatus: doc.lifecycleStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await mapCampaignTypeEvent(`DISCOUNT_RULE_${act.toUpperCase()}`, 'DiscountRule', String(doc._id));
    return ok(res, doc, 'Discount rule status updated');
  })
);

// ---------------------------------------------------------------------------
// 6. FLASH SALES & ATOMIC PROMO PRODUCT INVENTORY
// ---------------------------------------------------------------------------
const flashSaleSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  descriptionHi: z.string().max(500).optional(),
  bannerImageUrl: z.string().optional(),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  customerSegment: z.string().default('all'),
  startsAt: z.string(),
  endsAt: z.string(),
  priority: z.number().int().min(1).max(1000).default(10),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
  products: z
    .array(
      z.object({
        productId: z.string(),
        promotionalPricePaise: z.number().int().min(100),
        totalPromoQty: z.number().int().min(1),
        perCustomerLimit: z.number().int().min(1).default(5),
      })
    )
    .default([]),
});

router.get(
  '/flash-sales',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const status = req.query.status ? String(req.query.status) : 'all';
    const filter: Record<string, unknown> = { lifecycleStatus: { $ne: 'archived' } };
    if (status !== 'all') filter.lifecycleStatus = status;

    const sales = await FlashSale.find(filter).sort({ priority: 1, createdAt: -1 }).lean();
    const saleIds = sales.map((s) => s._id);
    const products = saleIds.length
      ? await FlashSaleProduct.find({ flashSaleId: { $in: saleIds } })
          .populate('productId', 'name nameI18n brand sku sellingPricePaise mrpPaise images')
          .lean()
      : [];

    return ok(
      res,
      sales.map((s) => ({
        ...s,
        products: products.filter((p) => String(p.flashSaleId) === String(s._id)),
      }))
    );
  })
);

router.post(
  '/flash-sales',
  requirePermission('promotions.create'),
  validate(flashSaleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'Flash sale end time must be after start time', 'INVALID_DATES');
    }
    const code = body.code.trim().toUpperCase();
    if (await FlashSale.findOne({ code }).lean()) {
      throw new AppError(409, `Flash sale code ${code} already exists`, 'FLASH_SALE_EXISTS');
    }

    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const flashSale = await FlashSale.create({
      code,
      name: body.name,
      nameHi: body.nameHi,
      description: body.description,
      descriptionHi: body.descriptionHi,
      bannerImageUrl: body.bannerImageUrl,
      targetPincodes: body.targetPincodes,
      targetCities: body.targetCities,
      customerSegment: body.customerSegment,
      startsAt,
      endsAt,
      priority: body.priority,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });

    const createdProducts = [];
    for (const item of body.products) {
      const prod = await Product.findById(item.productId).select('sellingPricePaise categoryId sellerId').lean();
      if (!prod) continue;
      if (item.promotionalPricePaise >= prod.sellingPricePaise) {
        throw new AppError(400, 'Flash sale price must be strictly lower than original selling price', 'INVALID_FLASH_PRICE');
      }
      const fsp = await FlashSaleProduct.create({
        flashSaleId: flashSale._id,
        productId: prod._id,
        categoryId: prod.categoryId,
        sellerId: prod.sellerId,
        originalPricePaise: prod.sellingPricePaise,
        promotionalPricePaise: item.promotionalPricePaise,
        discountType: 'fixed_price',
        discountValue: prod.sellingPricePaise - item.promotionalPricePaise,
        totalPromoQty: item.totalPromoQty,
        remainingPromoQty: item.totalPromoQty,
        soldQty: 0,
        perCustomerLimit: item.perCustomerLimit,
        isActive: true,
      });
      createdProducts.push(fsp);
    }

    await recordPromotionAudit({
      entityType: 'flash_sale',
      entityId: flashSale._id,
      entityCode: flashSale.code,
      action: 'FLASH_SALE_CREATED',
      newState: { lifecycleStatus, productCount: createdProducts.length },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('FLASH_SALE_CREATED', 'FlashSale', String(flashSale._id));
    return ok(res, { ...flashSale.toObject(), products: createdProducts }, 'Flash sale created', 201);
  })
);

router.post(
  '/flash-sales/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await FlashSale.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Flash sale not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Cannot activate expired flash sale', 'EXPIRED');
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
    await recordPromotionAudit({
      entityType: 'flash_sale',
      entityId: doc._id,
      entityCode: doc.code,
      action: `FLASH_SALE_${act.toUpperCase()}`,
      newState: { lifecycleStatus: doc.lifecycleStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await mapCampaignTypeEvent(`FLASH_SALE_${act.toUpperCase()}`, 'FlashSale', String(doc._id));
    return ok(res, doc, 'Flash sale updated');
  })
);

// ---------------------------------------------------------------------------
// 7. BANNER MANAGEMENT (DESKTOP/MOBILE UPLOAD, PRIORITY REORDER & TRACKING)
// ---------------------------------------------------------------------------
const bannerSchema = z.object({
  code: z.string().min(2).max(40),
  title: z.string().min(2).max(120),
  titleHi: z.string().max(120).optional(),
  subtitle: z.string().max(240).optional(),
  subtitleHi: z.string().max(240).optional(),
  description: z.string().max(500).optional(),
  desktopImageUrl: z.string().min(5),
  mobileImageUrl: z.string().optional(),
  thumbnailUrl: z.string().optional(),
  ctaText: z.string().max(60).default('Shop Now'),
  ctaTextHi: z.string().max(60).default('अभी खरीदें'),
  ctaDestination: z.string().min(1).default('/marketplace'),
  linkedProductId: z.string().optional(),
  linkedCategoryId: z.string().optional(),
  linkedCouponCode: z.string().optional(),
  displayPosition: z.enum(['hero', 'top_strip', 'mid_banner', 'category_spotlight', 'flash_section', 'checkout_banner']).default('hero'),
  displayPriority: z.number().int().min(1).max(10000).default(100),
  customerSegment: z.string().default('all'),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/banners',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const status = req.query.status ? String(req.query.status) : 'all';
    const filter: Record<string, unknown> = { lifecycleStatus: { $ne: 'archived' } };
    if (status !== 'all') filter.lifecycleStatus = status;
    const banners = await PromotionalBanner.find(filter).sort({ displayPriority: 1, createdAt: -1 }).lean();
    return ok(res, banners);
  })
);

router.post(
  '/banners',
  requirePermission('promotions.create'),
  validate(bannerSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'Banner end date must be after start date', 'INVALID_DATES');
    if (!body.ctaDestination.startsWith('/') && !/^https?:\/\//i.test(body.ctaDestination)) {
      throw new AppError(400, 'CTA destination must start with / or http(s)://', 'INVALID_DESTINATION');
    }
    const code = body.code.trim().toUpperCase();
    if (await PromotionalBanner.findOne({ code }).lean()) {
      throw new AppError(409, `Banner code ${code} already exists`, 'BANNER_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await PromotionalBanner.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await recordPromotionAudit({
      entityType: 'banner',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'BANNER_CREATED',
      newState: { lifecycleStatus, displayPosition: doc.displayPosition },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('BANNER_CREATED', 'PromotionalBanner', String(doc._id));
    return ok(res, doc, 'Promotional banner created', 201);
  })
);

router.patch(
  '/banners/reorder',
  requirePermission('promotions.edit'),
  validate(z.object({ items: z.array(z.object({ id: z.string(), displayPriority: z.number().int().min(1) })) })),
  asyncHandler(async (req, res) => {
    for (const item of req.body.items) {
      await PromotionalBanner.updateOne({ _id: item.id }, { $set: { displayPriority: item.displayPriority } });
    }
    await mapCampaignTypeEvent('BANNER_REORDERED', 'PromotionalBanner', 'batch');
    return ok(res, { reordered: req.body.items.length }, 'Banner display priority updated');
  })
);

router.post(
  '/banners/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await PromotionalBanner.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Banner not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Extend end date before activating expired banner', 'EXPIRED');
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
    await mapCampaignTypeEvent(`BANNER_${act.toUpperCase()}`, 'PromotionalBanner', String(doc._id));
    return ok(res, doc, 'Banner updated');
  })
);

// ---------------------------------------------------------------------------
// 8. REFERRAL CAMPAIGNS & TRANSACTIONS
// ---------------------------------------------------------------------------
const referralCampaignSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  descriptionHi: z.string().max(500).optional(),
  rewardType: z.enum(['wallet_credit', 'loyalty_points', 'coupon']).default('wallet_credit'),
  rewardValueType: z.enum(['flat', 'percentage']).default('flat'),
  referrerRewardValue: z.number().int().min(1),
  referredRewardValue: z.number().int().min(0),
  maxRewardPaise: z.number().int().min(0).optional(),
  minQualifyingOrderPaise: z.number().int().min(0).default(29900),
  qualifyingAction: z.enum(['first_delivered_order', 'first_paid_order']).default('first_delivered_order'),
  maxReferralsPerCustomer: z.number().int().min(1).default(25),
  totalUsageLimit: z.number().int().min(1).default(5000),
  targetCustomerGroup: z.string().default('all'),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/referrals/campaigns',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncPromotionLifecycles();
    const campaigns = await ReferralCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).sort({ createdAt: -1 }).lean();
    return ok(res, campaigns);
  })
);

router.post(
  '/referrals/campaigns',
  requirePermission('promotions.create'),
  validate(referralCampaignSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    const code = body.code.trim().toUpperCase();
    if (await ReferralCampaign.findOne({ code }).lean()) {
      throw new AppError(409, `Referral campaign ${code} already exists`, 'REFERRAL_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await ReferralCampaign.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await recordPromotionAudit({
      entityType: 'referral',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'REFERRAL_CAMPAIGN_CREATED',
      newState: { lifecycleStatus, rewardType: doc.rewardType },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('REFERRAL_CAMPAIGN_CREATED', 'ReferralCampaign', String(doc._id));
    return ok(res, doc, 'Referral campaign created', 201);
  })
);

router.post(
  '/referrals/campaigns/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await ReferralCampaign.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Referral campaign not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Extend end date before activating expired campaign', 'EXPIRED');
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
    return ok(res, doc, 'Referral campaign updated');
  })
);

router.get(
  '/referrals/transactions',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const [items, total] = await Promise.all([
      ReferralTransaction.find()
        .populate('campaignId', 'code name')
        .populate('referrerId', 'fullName mobile')
        .populate('referredCustomerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ReferralTransaction.countDocuments(),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

// ---------------------------------------------------------------------------
// 9. LOYALTY CAMPAIGNS & AUDITABLE LEDGER
// ---------------------------------------------------------------------------
const loyaltyCampaignSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameHi: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  descriptionHi: z.string().max(500).optional(),
  pointsPerPurchase: z.number().int().min(0).default(1),
  spendUnitPaise: z.number().int().min(100).default(10000),
  minOrderPaise: z.number().int().min(0).default(10000),
  pointValuePaise: z.number().int().min(1).default(100),
  bonusPoints: z.number().int().min(0).default(0),
  firstOrderBonusPoints: z.number().int().min(0).default(0),
  birthdayBonusPoints: z.number().int().min(0).default(0),
  expiryDays: z.number().int().min(1).default(365),
  minRedemptionPoints: z.number().int().min(1).default(25),
  maxRedemptionPerOrderPoints: z.number().int().min(1).default(500),
  customerSegment: z.string().default('all'),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  startsAt: z.string(),
  endsAt: z.string(),
  lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
});

router.get(
  '/loyalty/campaigns',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    await syncPromotionLifecycles();
    return ok(res, await LoyaltyCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).sort({ createdAt: -1 }).lean());
  })
);

router.post(
  '/loyalty/campaigns',
  requirePermission('promotions.create'),
  validate(loyaltyCampaignSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'INVALID_DATES');
    const code = body.code.trim().toUpperCase();
    if (await LoyaltyCampaign.findOne({ code }).lean()) {
      throw new AppError(409, `Loyalty campaign ${code} already exists`, 'LOYALTY_EXISTS');
    }
    const { lifecycleStatus, isActive } = deriveInitialLifecycle(startsAt, endsAt, body.lifecycleStatus);
    const doc = await LoyaltyCampaign.create({
      ...body,
      code,
      startsAt,
      endsAt,
      lifecycleStatus,
      isActive,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    await recordPromotionAudit({
      entityType: 'loyalty',
      entityId: doc._id,
      entityCode: doc.code,
      action: 'LOYALTY_CAMPAIGN_CREATED',
      newState: { lifecycleStatus, pointsPerPurchase: doc.pointsPerPurchase },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, doc, 'Loyalty campaign created', 201);
  })
);

router.post(
  '/loyalty/campaigns/:id/status',
  requirePermission('promotions.pause'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'cancel', 'archive']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await LoyaltyCampaign.findById(req.params.id);
    if (!doc) throw new AppError(404, 'Loyalty campaign not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (doc.endsAt <= new Date()) throw new AppError(400, 'Extend end date before activating expired campaign', 'EXPIRED');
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
    return ok(res, doc, 'Loyalty campaign updated');
  })
);

router.get(
  '/loyalty/ledger',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    const [accounts, transactions] = await Promise.all([
      LoyaltyAccount.find().populate('customerId', 'fullName mobile deliveryLocation.pincode').sort({ availablePoints: -1 }).limit(50).lean(),
      LoyaltyTransaction.find().populate('customerId', 'fullName mobile').sort({ createdAt: -1 }).limit(80).lean(),
    ]);
    return ok(res, { accounts, transactions });
  })
);

router.post(
  '/loyalty/adjust',
  requirePermission('promotions.edit'),
  validate(z.object({ customerId: z.string(), pointsDelta: z.number().int().refine((v) => v !== 0), reason: z.string().min(4) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { customerId, pointsDelta, reason } = req.body;
    const acct = await getOrCreateLoyaltyAccount(customerId);
    const before = acct.availablePoints;
    const after = before + pointsDelta;
    if (after < 0) throw new AppError(400, 'Resulting loyalty balance cannot be negative', 'NEGATIVE_BALANCE');
    acct.availablePoints = after;
    if (pointsDelta > 0) acct.lifetimeEarnedPoints += pointsDelta;
    acct.lastActivityAt = new Date();
    await acct.save();

    const txn = await LoyaltyTransaction.create({
      accountId: acct._id,
      customerId,
      type: 'adjust',
      points: pointsDelta,
      balanceBefore: before,
      balanceAfter: after,
      valuePaise: Math.abs(pointsDelta) * 100,
      description: `Admin adjustment by ${req.user!.fullName}: ${reason}`,
      createdBy: req.user!._id,
    });
    await recordPromotionAudit({
      entityType: 'loyalty_account',
      entityId: acct._id,
      action: 'LOYALTY_POINTS_ADJUSTED',
      previousState: { availablePoints: before },
      newState: { availablePoints: after },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason,
    });
    return ok(res, { account: acct, transaction: txn }, 'Loyalty balance adjusted');
  })
);

// ---------------------------------------------------------------------------
// 10. PROMOTIONAL NOTIFICATIONS (TEST SEND, CONSENT CHECK, REAL PROVIDER RESULTS)
// ---------------------------------------------------------------------------
const promoNotifSchema = z.object({
  code: z.string().min(2).max(40).optional(),
  campaignName: z.string().min(2).max(120),
  title: z.string().min(2).max(150),
  titleHi: z.string().max(150).optional(),
  message: z.string().min(4).max(1000),
  messageHi: z.string().max(1000).optional(),
  imageUrl: z.string().optional(),
  ctaText: z.string().max(60).optional(),
  ctaDestination: z.string().optional(),
  linkedCouponCode: z.string().optional(),
  channels: z.array(z.enum(['push', 'in_app', 'sms', 'email'])).min(1).default(['in_app']),
  targetCustomerGroup: z.string().default('all'),
  selectedCustomerIds: z.array(z.string()).default([]),
  targetPincodes: z.array(z.string()).default([]),
  targetCities: z.array(z.string()).default([]),
  scheduledAt: z.string().optional(),
  expiresAt: z.string().optional(),
});

router.get(
  '/notifications',
  requirePermission('promotions.notifications'),
  asyncHandler(async (_req, res) => {
    const items = await PromotionalNotification.find().sort({ createdAt: -1 }).lean();
    return ok(res, items);
  })
);

router.post(
  '/notifications',
  requirePermission('promotions.notifications'),
  validate(promoNotifSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const code = (body.code || generateRef('PNTF')).trim().toUpperCase();
    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : undefined;
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : undefined;
    const lifecycleStatus = scheduledAt && scheduledAt > new Date() ? 'scheduled' : 'draft';

    const doc = await PromotionalNotification.create({
      ...body,
      code,
      scheduledAt,
      expiresAt,
      lifecycleStatus,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });
    return ok(res, doc, 'Promotional notification campaign saved', 201);
  })
);

router.post(
  '/notifications/:id/test',
  requirePermission('promotions.notifications'),
  validate(z.object({ testUserId: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const notif = await PromotionalNotification.findById(req.params.id);
    if (!notif) throw new AppError(404, 'Notification campaign not found', 'NOT_FOUND');

    const targetId = req.body.testUserId || req.user!._id;
    const mappedChannels: NotificationChannel[] = notif.channels.map((c) => (c === 'push' ? 'in_app' : c));
    const dedupeKey = `test_${String(notif._id)}_${Date.now()}`;

    await notificationService.dispatch({
      userId: targetId,
      event: `PROMO_TEST_${notif.code}`,
      title: `[TEST] ${notif.title}`,
      titleHi: notif.titleHi ? `[परीक्षण] ${notif.titleHi}` : undefined,
      message: notif.message,
      messageHi: notif.messageHi,
      channels: Array.from(new Set(mappedChannels)),
      metadata: { linkedCouponCode: notif.linkedCouponCode, ctaDestination: notif.ctaDestination, imageUrl: notif.imageUrl },
      dedupeKey,
    });

    const logs = await NotificationLog.find({ dedupeKey: { $regex: `^${escapeRegex(dedupeKey)}` } }).lean();
    return ok(res, { testedUserId: targetId, providerLogs: logs }, 'Test notification dispatched');
  })
);

router.post(
  '/notifications/:id/send',
  requirePermission('promotions.notifications'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const notif = await PromotionalNotification.findById(req.params.id);
    if (!notif) throw new AppError(404, 'Notification campaign not found', 'NOT_FOUND');
    if (['sent', 'sending', 'paused', 'cancelled'].includes(notif.lifecycleStatus)) {
      throw new AppError(409, `Cannot send notification campaign in "${notif.lifecycleStatus}" status`, 'INVALID_CAMPAIGN_STATE');
    }
    if (notif.expiresAt && notif.expiresAt <= new Date()) {
      throw new AppError(400, 'Notification campaign has expired', 'NOTIFICATION_EXPIRED');
    }

    const custFilter: Record<string, unknown> = { roles: 'customer', status: 'active' };
    if (notif.selectedCustomerIds?.length) {
      custFilter._id = { $in: notif.selectedCustomerIds };
    } else {
      if (notif.targetPincodes?.length) custFilter['deliveryLocation.pincode'] = { $in: notif.targetPincodes };
      if (notif.targetCities?.length) {
        custFilter['deliveryLocation.city'] = { $in: notif.targetCities.map((c) => new RegExp(`^${escapeRegex(c)}$`, 'i')) };
      }
    }

    let targetUsers = await User.find(custFilter).select('_id notificationPrefs').limit(500).lean();
    if (notif.targetCustomerGroup === 'new' || notif.targetCustomerGroup === 'existing') {
      const orderCounts = await Order.aggregate([
        { $match: { orderType: 'b2c', status: { $nin: ['cancelled', 'rejected'] } } },
        { $group: { _id: '$buyerId', count: { $sum: 1 } } },
      ]);
      const orderMap = new Map(orderCounts.map((o) => [String(o._id), Number(o.count)]));
      targetUsers = targetUsers.filter((u) => {
        const cnt = orderMap.get(String(u._id)) || 0;
        return notif.targetCustomerGroup === 'new' ? cnt === 0 : cnt > 0;
      });
    }

    notif.lifecycleStatus = 'sending';
    await notif.save();

    const mappedChannels: NotificationChannel[] = Array.from(
      new Set(notif.channels.map((c) => (c === 'push' ? 'in_app' : c)))
    );

    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;
    const providerCounters = new Map<string, { channel: string; status: 'delivered' | 'sandbox' | 'failed' | 'skipped'; count: number; error?: string }>();
    const errs: string[] = [];

    for (const u of targetUsers) {
      const dedupeKey = `promo_${String(notif._id)}_${String(u._id)}`;
      try {
        await notificationService.dispatch({
          userId: u._id,
          event: `PROMO_${notif.code}`,
          title: notif.title,
          titleHi: notif.titleHi,
          message: notif.message,
          messageHi: notif.messageHi,
          channels: mappedChannels,
          metadata: {
            promoNotificationId: String(notif._id),
            linkedCouponCode: notif.linkedCouponCode,
            ctaDestination: notif.ctaDestination,
            ctaText: notif.ctaText,
            imageUrl: notif.imageUrl,
          },
          dedupeKey,
        });
        sentCount += 1;
        const userLogs = await NotificationLog.find({ dedupeKey: { $regex: `^${escapeRegex(dedupeKey)}:` } }).lean();
        for (const lg of userLogs) {
          const key = `${lg.channel}:${lg.status}`;
          const prev = providerCounters.get(key) || { channel: lg.channel, status: lg.status === 'retrying' ? 'failed' : lg.status, count: 0 };
          prev.count += 1;
          if (lg.lastError) prev.error = lg.lastError;
          providerCounters.set(key, prev);
          if (lg.status === 'delivered') deliveredCount += 1;
          else if (lg.status === 'failed') {
            failedCount += 1;
            if (lg.lastError) errs.push(lg.lastError);
          }
        }
      } catch (e) {
        failedCount += 1;
        errs.push(e instanceof Error ? e.message : 'Delivery error');
      }
    }

    notif.stats.targetedCount = targetUsers.length;
    notif.stats.sentCount = sentCount;
    notif.stats.deliveredCount = deliveredCount;
    notif.stats.failedCount = failedCount;
    notif.providerResults = Array.from(providerCounters.values());
    notif.lastError = errs[0];
    notif.sentAt = new Date();
    notif.lifecycleStatus = failedCount > 0 && deliveredCount === 0 && sentCount === 0 ? 'failed' : failedCount > 0 ? 'partially_failed' : 'sent';
    await notif.save();

    await recordPromotionAudit({
      entityType: 'promotional_notification',
      entityId: notif._id,
      entityCode: notif.code,
      action: 'PROMO_NOTIFICATION_SENT',
      newState: { targetedCount: targetUsers.length, sentCount, deliveredCount, failedCount, status: notif.lifecycleStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await mapCampaignTypeEvent('PROMO_NOTIFICATION_SENT', 'PromotionalNotification', String(notif._id));

    return ok(res, notif, `Dispatched to ${targetUsers.length} customer(s) (${deliveredCount} provider-confirmed, ${failedCount} failed)`);
  })
);

router.patch(
  '/notifications/:id/pause',
  requirePermission('promotions.notifications'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const notif = await PromotionalNotification.findById(req.params.id);
    if (!notif) throw new AppError(404, 'Notification campaign not found', 'NOT_FOUND');
    if (['sent', 'cancelled'].includes(notif.lifecycleStatus)) {
      throw new AppError(400, `Cannot pause campaign in "${notif.lifecycleStatus}" status`, 'INVALID_STATE');
    }
    notif.lifecycleStatus = 'paused';
    notif.updatedBy = req.user!._id;
    await notif.save();
    await recordPromotionAudit({
      entityType: 'promotional_notification',
      entityId: notif._id,
      entityCode: notif.code,
      action: 'PROMO_NOTIFICATION_PAUSED',
      newState: { lifecycleStatus: 'paused' },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, notif, 'Promotional notification campaign paused');
  })
);

router.post(
  '/notifications/:id/cancel',
  requirePermission('promotions.notifications'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const notif = await PromotionalNotification.findById(req.params.id);
    if (!notif) throw new AppError(404, 'Notification campaign not found', 'NOT_FOUND');
    if (notif.lifecycleStatus === 'sent') {
      throw new AppError(400, 'Sent campaigns cannot be cancelled', 'ALREADY_SENT');
    }
    notif.lifecycleStatus = 'cancelled';
    notif.updatedBy = req.user!._id;
    await notif.save();
    await recordPromotionAudit({
      entityType: 'promotional_notification',
      entityId: notif._id,
      entityCode: notif.code,
      action: 'PROMO_NOTIFICATION_CANCELLED',
      newState: { lifecycleStatus: 'cancelled' },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, notif, 'Promotional notification campaign cancelled');
  })
);

// ---------------------------------------------------------------------------
// 11. UNIFIED LIFECYCLE LISTING (ACTIVE / SCHEDULED / EXPIRED / DRAFT)
// ---------------------------------------------------------------------------
router.get(
  '/campaigns',
  requirePermission('promotions.view'),
  asyncHandler(async (req, res) => {
    await syncPromotionLifecycles();
    const statusFilter = req.query.status ? String(req.query.status) : 'all';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    const matchStatus = statusFilter === 'all' ? { lifecycleStatus: { $ne: 'archived' } } : { lifecycleStatus: statusFilter };

    const [coupons, rules, flashSales, banners, referrals, loyalty] = await Promise.all([
      Coupon.find(matchStatus).lean(),
      DiscountRule.find(matchStatus).lean(),
      FlashSale.find(matchStatus).lean(),
      PromotionalBanner.find(matchStatus).lean(),
      ReferralCampaign.find(matchStatus).lean(),
      LoyaltyCampaign.find(matchStatus).lean(),
    ]);

    const unified = [
      ...coupons.map((c) => ({
        _id: String(c._id),
        kind: 'coupon',
        code: c.code,
        name: c.title,
        lifecycleStatus: c.lifecycleStatus || (c.isActive ? 'active' : 'paused'),
        startsAt: c.validFrom,
        endsAt: c.validUntil,
        targetPincodes: c.targetPincodes || [],
        usedCount: c.usedCount || 0,
        usageLimit: c.usageLimit || 0,
      })),
      ...rules.map((r) => ({
        _id: String(r._id),
        kind: 'discount_rule',
        code: r.code,
        name: r.name,
        lifecycleStatus: r.lifecycleStatus,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        targetPincodes: r.targetPincodes || [],
        usedCount: r.usedCount || 0,
        usageLimit: null,
      })),
      ...flashSales.map((f) => ({
        _id: String(f._id),
        kind: 'flash_sale',
        code: f.code,
        name: f.name,
        lifecycleStatus: f.lifecycleStatus,
        startsAt: f.startsAt,
        endsAt: f.endsAt,
        targetPincodes: f.targetPincodes || [],
        usedCount: null,
        usageLimit: null,
      })),
      ...banners.map((b) => ({
        _id: String(b._id),
        kind: 'banner',
        code: b.code,
        name: b.title,
        lifecycleStatus: b.lifecycleStatus,
        startsAt: b.startsAt,
        endsAt: b.endsAt,
        targetPincodes: b.targetPincodes || [],
        usedCount: b.clicks,
        usageLimit: null,
      })),
      ...referrals.map((rf) => ({
        _id: String(rf._id),
        kind: 'referral',
        code: rf.code,
        name: rf.name,
        lifecycleStatus: rf.lifecycleStatus,
        startsAt: rf.startsAt,
        endsAt: rf.endsAt,
        targetPincodes: rf.targetPincodes || [],
        usedCount: rf.usedCount || 0,
        usageLimit: rf.totalUsageLimit || 0,
      })),
      ...loyalty.map((lc) => ({
        _id: String(lc._id),
        kind: 'loyalty',
        code: lc.code,
        name: lc.name,
        lifecycleStatus: lc.lifecycleStatus,
        startsAt: lc.startsAt,
        endsAt: lc.endsAt,
        targetPincodes: lc.targetPincodes || [],
        usedCount: null,
        usageLimit: null,
      })),
    ].filter((row) => !search || row.code.toLowerCase().includes(search) || row.name.toLowerCase().includes(search) || row.kind.includes(search));

    return ok(res, unified);
  })
);

router.get(
  '/audit-logs',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    const logs = await PromotionAuditLog.find().sort({ timestamp: -1 }).limit(100).lean();
    return ok(res, logs);
  })
);

// ---------------------------------------------------------------------------
// 12. PROMOTION ANALYTICS & CSV/EXCEL EXPORTS
// ---------------------------------------------------------------------------
async function computePromotionAnalytics(query: Record<string, unknown>) {
  await syncPromotionLifecycles();
  const { from, to } = resolveDateRange(query);
  const typeFilter = query.type ? String(query.type) : 'all';
  const pincodeFilter = query.pincode ? String(query.pincode).trim() : '';

  const eventDateMatch = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
  const [coupons, rules, flashSales, banners, referrals, loyalty, redemptions, events, promoOrders] = await Promise.all([
    Coupon.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    DiscountRule.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    FlashSale.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    PromotionalBanner.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    ReferralCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    LoyaltyCampaign.find({ lifecycleStatus: { $ne: 'archived' } }).lean(),
    CouponRedemption.find({ status: 'applied', ...(pincodeFilter ? { pincode: pincodeFilter } : {}), ...eventDateMatch }).lean(),
    PromotionEvent.find({ ...(pincodeFilter ? { pincode: pincodeFilter } : {}), ...eventDateMatch }).lean(),
    Order.find({
      orderType: 'b2c',
      status: { $nin: ['cancelled', 'rejected'] },
      ...(pincodeFilter ? { 'deliveryAddress.pincode': pincodeFilter } : {}),
      ...eventDateMatch,
    })
      .select('buyerId couponCode appliedDiscountRules subtotalPaise discountPaise flashSaleDiscountPaise loyaltyDiscountPaise totalPaise')
      .lean(),
  ]);

  const rows: Array<{
    campaignId: string;
    campaignName: string;
    code: string;
    promotionType: string;
    lifecycleStatus: string;
    impressions: number | null;
    clicks: number | null;
    ctrPct: number | null;
    couponRedemptions: number | null;
    uniqueCustomersReached: number;
    ordersGenerated: number;
    grossOrderValuePaise: number;
    totalDiscountGivenPaise: number;
    netRevenuePaise: number;
    conversionRatePct: number | null;
  }> = [];

  for (const c of coupons) {
    const cRed = redemptions.filter((r) => String(r.couponId) === String(c._id));
    const cOrd = promoOrders.filter((o) => o.couponCode === c.code);
    const cEvents = events.filter((e) => String(e.entityId) === String(c._id));
    const uniq = new Set<string>([...cRed.map((r) => String(r.customerId)), ...cOrd.map((o) => String(o.buyerId))]);
    const gross = cOrd.reduce((s, o) => s + (o.subtotalPaise || 0), 0);
    const disc = cRed.reduce((s, r) => s + (r.discountPaise || 0), 0) || cOrd.reduce((s, o) => s + (o.discountPaise || 0), 0);
    const net = cOrd.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const imp = cEvents.filter((e) => e.eventType === 'impression').length;
    const clk = cEvents.filter((e) => e.eventType === 'click' || e.eventType === 'apply').length;
    rows.push({
      campaignId: String(c._id),
      campaignName: c.title,
      code: c.code,
      promotionType: 'coupon',
      lifecycleStatus: c.lifecycleStatus || (c.isActive ? 'active' : 'paused'),
      impressions: imp > 0 ? imp : null,
      clicks: clk,
      ctrPct: imp > 0 ? Number(((clk / imp) * 100).toFixed(2)) : null,
      couponRedemptions: cRed.length,
      uniqueCustomersReached: uniq.size,
      ordersGenerated: cOrd.length,
      grossOrderValuePaise: gross,
      totalDiscountGivenPaise: disc,
      netRevenuePaise: net,
      conversionRatePct: clk > 0 ? Number(((cOrd.length / clk) * 100).toFixed(2)) : null,
    });
  }

  for (const r of rules) {
    const rOrd = promoOrders.filter((o) => (o.appliedDiscountRules || []).some((adr) => String(adr.ruleId) === String(r._id)));
    const uniq = new Set<string>(rOrd.map((o) => String(o.buyerId)));
    const gross = rOrd.reduce((s, o) => s + (o.subtotalPaise || 0), 0);
    const disc = rOrd.reduce(
      (s, o) => s + (o.appliedDiscountRules || []).filter((adr) => String(adr.ruleId) === String(r._id)).reduce((x, y) => x + y.discountPaise, 0),
      0
    );
    const net = rOrd.reduce((s, o) => s + (o.totalPaise || 0), 0);
    rows.push({
      campaignId: String(r._id),
      campaignName: r.name,
      code: r.code,
      promotionType: 'discount_rule',
      lifecycleStatus: r.lifecycleStatus,
      impressions: null,
      clicks: null,
      ctrPct: null,
      couponRedemptions: null,
      uniqueCustomersReached: uniq.size,
      ordersGenerated: rOrd.length,
      grossOrderValuePaise: gross,
      totalDiscountGivenPaise: disc,
      netRevenuePaise: net,
      conversionRatePct: null,
    });
  }

  for (const b of banners) {
    const imp = b.impressions || 0;
    const clk = b.clicks || 0;
    rows.push({
      campaignId: String(b._id),
      campaignName: b.title,
      code: b.code,
      promotionType: 'banner',
      lifecycleStatus: b.lifecycleStatus,
      impressions: imp,
      clicks: clk,
      ctrPct: imp > 0 ? Number(((clk / imp) * 100).toFixed(2)) : 0,
      couponRedemptions: null,
      uniqueCustomersReached: events.filter((e) => String(e.entityId) === String(b._id) && e.customerId).length,
      ordersGenerated: 0,
      grossOrderValuePaise: 0,
      totalDiscountGivenPaise: 0,
      netRevenuePaise: 0,
      conversionRatePct: null,
    });
  }

  for (const f of flashSales) {
    rows.push({
      campaignId: String(f._id),
      campaignName: f.name,
      code: f.code,
      promotionType: 'flash_sale',
      lifecycleStatus: f.lifecycleStatus,
      impressions: events.filter((e) => String(e.entityId) === String(f._id) && e.eventType === 'impression').length || null,
      clicks: events.filter((e) => String(e.entityId) === String(f._id) && e.eventType === 'click').length || null,
      ctrPct: null,
      couponRedemptions: null,
      uniqueCustomersReached: new Set(promoOrders.filter((o) => (o.flashSaleDiscountPaise || 0) > 0).map((o) => String(o.buyerId))).size,
      ordersGenerated: promoOrders.filter((o) => (o.flashSaleDiscountPaise || 0) > 0).length,
      grossOrderValuePaise: promoOrders.filter((o) => (o.flashSaleDiscountPaise || 0) > 0).reduce((s, o) => s + (o.subtotalPaise || 0), 0),
      totalDiscountGivenPaise: promoOrders.reduce((s, o) => s + (o.flashSaleDiscountPaise || 0), 0),
      netRevenuePaise: promoOrders.filter((o) => (o.flashSaleDiscountPaise || 0) > 0).reduce((s, o) => s + (o.totalPaise || 0), 0),
      conversionRatePct: null,
    });
  }

  for (const rf of referrals) {
    const evs = events.filter((e) => String(e.entityId) === String(rf._id));
    rows.push({
      campaignId: String(rf._id),
      campaignName: rf.name,
      code: rf.code,
      promotionType: 'referral',
      lifecycleStatus: rf.lifecycleStatus,
      impressions: null,
      clicks: null,
      ctrPct: null,
      couponRedemptions: null,
      uniqueCustomersReached: new Set(evs.map((e) => String(e.customerId)).filter(Boolean)).size,
      ordersGenerated: evs.filter((e) => e.eventType === 'conversion').length,
      grossOrderValuePaise: evs.reduce((s, e) => s + (e.orderValuePaise || 0), 0),
      totalDiscountGivenPaise: evs.reduce((s, e) => s + (e.discountPaise || 0), 0),
      netRevenuePaise: evs.reduce((s, e) => s + (e.orderValuePaise || 0), 0),
      conversionRatePct: null,
    });
  }

  for (const lc of loyalty) {
    const evs = events.filter((e) => String(e.entityId) === String(lc._id));
    rows.push({
      campaignId: String(lc._id),
      campaignName: lc.name,
      code: lc.code,
      promotionType: 'loyalty',
      lifecycleStatus: lc.lifecycleStatus,
      impressions: null,
      clicks: null,
      ctrPct: null,
      couponRedemptions: null,
      uniqueCustomersReached: new Set(evs.map((e) => String(e.customerId)).filter(Boolean)).size,
      ordersGenerated: evs.filter((e) => e.eventType === 'conversion').length,
      grossOrderValuePaise: evs.reduce((s, e) => s + (e.orderValuePaise || 0), 0),
      totalDiscountGivenPaise: promoOrders.reduce((s, o) => s + (o.loyaltyDiscountPaise || 0), 0),
      netRevenuePaise: evs.reduce((s, e) => s + (e.orderValuePaise || 0), 0),
      conversionRatePct: null,
    });
  }

  const filtered = rows.filter((r) => typeFilter === 'all' || r.promotionType === typeFilter);
  return filtered;
}

router.get(
  '/analytics',
  requirePermission('promotions.analytics'),
  asyncHandler(async (req, res) => {
    const rows = await computePromotionAnalytics(req.query);
    return ok(res, { campaigns: rows });
  })
);

router.get(
  '/analytics/export',
  requirePermission('promotions.export'),
  asyncHandler(async (req, res) => {
    const rows = await computePromotionAnalytics(req.query);
    const format = req.query.format === 'excel' ? 'excel' : 'csv';
    const headers = [
      'Code',
      'Campaign Name',
      'Type',
      'Status',
      'Impressions',
      'Clicks',
      'CTR (%)',
      'Coupon Redemptions',
      'Unique Customers',
      'Orders Generated',
      'Gross Order Value (INR)',
      'Discount Given (INR)',
      'Net Revenue (INR)',
    ];
    const lines = rows.map((r) => [
      r.code,
      `"${String(r.campaignName || '').replace(/"/g, '""')}"`,
      r.promotionType,
      r.lifecycleStatus,
      r.impressions ?? 'N/A',
      r.clicks ?? 'N/A',
      r.ctrPct ?? 'N/A',
      r.couponRedemptions ?? 'N/A',
      r.uniqueCustomersReached,
      r.ordersGenerated,
      (r.grossOrderValuePaise / 100).toFixed(2),
      (r.totalDiscountGivenPaise / 100).toFixed(2),
      (r.netRevenuePaise / 100).toFixed(2),
    ]);
    const csv = [headers.join(','), ...lines.map((l) => l.join(','))].join('\n');
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="promotion-analytics.${format === 'excel' ? 'xls' : 'csv'}"`
    );
    return res.status(200).send(csv);
  })
);

// ---------------------------------------------------------------------------
// 13. GLOBAL PROMOTION SETTINGS
// ---------------------------------------------------------------------------
router.get(
  '/settings',
  requirePermission('promotions.view'),
  asyncHandler(async (_req, res) => {
    const settings = await getOrCreatePromoSettings();
    return ok(res, settings);
  })
);

router.put(
  '/settings',
  requirePermission('promotions.manage'),
  validate(
    z.object({
      allowCouponWithDiscountRules: z.boolean().optional(),
      maxStackableDiscountPct: z.number().int().min(1).max(100).optional(),
      autoLifecycleSyncEnabled: z.boolean().optional(),
      defaultPointValuePaise: z.number().int().min(1).optional(),
      defaultLoyaltyExpiryDays: z.number().int().min(1).optional(),
      defaultMaxReferralsPerCustomer: z.number().int().min(1).optional(),
      couponAttemptLimitPerMinute: z.number().int().min(1).optional(),
      allowFlashSaleWithCoupon: z.boolean().optional(),
      reverseLoyaltyOnCancelOrRefund: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await PromotionGlobalSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: { ...req.body, updatedBy: req.user!._id } },
      { upsert: true, new: true }
    );
    await recordPromotionAudit({
      entityType: 'settings',
      entityId: settings._id,
      entityCode: 'DEFAULT',
      action: 'PROMOTION_SETTINGS_UPDATED',
      newState: req.body,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, settings, 'Promotion settings saved');
  })
);

export default router;
