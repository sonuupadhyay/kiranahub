import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireAdminAccess, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop } from '../../models/Business.js';
import { Category, Product } from '../../models/Catalog.js';
import {
  DiscountRule,
  FlashSale,
  FlashSaleProduct,
  PromotionalBanner,
} from '../../models/CustomerPromotions.js';
import { CatalogTaxonomy } from '../../models/EnterpriseGovernance.js';
import {
  HOMEPAGE_SECTION_KEYS,
  HomepageActivityLog,
  HomepageAnalyticsEvent,
  HomepageConfig,
  HomepageSectionConfig,
  HomepageSectionKey,
} from '../../models/HomepageManagement.js';
import { Coupon } from '../../models/Platform.js';
import { CMS_MEDIA_STORAGE_DIR } from '../../services/cmsService.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  buildPublicCustomerHomepagePayload,
  ensureDefaultHomepageConfigAndSections,
} from '../../services/homepageService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

const ALLOWED_IMAGE_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const uploadBannerImg = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_EXT[file.mimetype]) {
      return cb(new AppError(400, 'Only JPG, JPEG, PNG, or WEBP images (max 5MB) are allowed', 'INVALID_IMAGE_TYPE'));
    }
    cb(null, true);
  },
});

async function writeHomepageAudit(params: {
  action: string;
  sectionKey?: string;
  summary: string;
  changes?: Record<string, unknown>;
  req: AuthenticatedRequest;
}) {
  await HomepageActivityLog.create({
    logRef: generateRef('HMLOG'),
    action: params.action,
    sectionKey: params.sectionKey,
    summary: params.summary,
    changes: params.changes,
    actorId: params.req.user!._id,
    actorName: params.req.user!.fullName,
    ipAddress: params.req.ip,
  });
  await recordAudit({
    actorId: params.req.user!._id,
    actorRole: params.req.user!.activeRole,
    action: `ADMIN_HOMEPAGE_${params.action.toUpperCase()}`,
    resourceType: 'HomepageConfig',
    resourceId: params.sectionKey || 'default',
    req: params.req,
    details: { summary: params.summary, ...(params.changes || {}) },
  });
}

router.use(authenticate, requireAdminAccess);

// 1. HOMEPAGE DASHBOARD (Real Database Counts + Real Event Metrics)
router.get(
  '/dashboard',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const config = await ensureDefaultHomepageConfigAndSections();
    const now = new Date();
    const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [
      sections,
      publishedBanners,
      scheduledBanners,
      featuredProducts,
      featuredBrands,
      activeCoupons,
      activeRules,
      activeFlashSales,
      eventCounts,
      recentActivity,
    ] = await Promise.all([
      HomepageSectionConfig.find().sort({ displayOrder: 1 }).lean(),
      PromotionalBanner.countDocuments({ isActive: true, lifecycleStatus: 'active', startsAt: { $lte: now }, endsAt: { $gt: now } }),
      PromotionalBanner.countDocuments({ lifecycleStatus: 'scheduled', startsAt: { $gt: now } }),
      Product.countDocuments({ sellerType: 'shop', isActive: true, isFeatured: true }),
      CatalogTaxonomy.countDocuments({ kind: 'brand', isActive: true, isFeatured: true }),
      Coupon.countDocuments({ isActive: true, targetChannel: { $in: ['b2c', 'both'] }, validUntil: { $gte: now } }),
      DiscountRule.countDocuments({ isActive: true, lifecycleStatus: 'active', endsAt: { $gte: now } }),
      FlashSale.countDocuments({ isActive: true, lifecycleStatus: 'active', startsAt: { $lte: now }, endsAt: { $gt: now } }),
      HomepageAnalyticsEvent.aggregate([
        { $match: { createdAt: { $gte: since7d } } },
        { $group: { _id: '$eventType', count: { $sum: 1 } } },
      ]),
      HomepageActivityLog.find().sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    const evtMap = new Map(eventCounts.map((r) => [String(r._id), Number(r.count || 0)]));
    const homepageViews = evtMap.get('homepage_view') || 0;
    const bannerImpressions = evtMap.get('banner_impression') || 0;
    const bannerClicks = evtMap.get('banner_click') || 0;
    const productClicks = evtMap.get('product_click') || 0;
    const addToCartEvents = evtMap.get('add_to_cart') || 0;
    const homepageClicks = bannerClicks + productClicks + (evtMap.get('shop_click') || 0);
    const conversionRatePct = homepageViews > 0 ? Number(((addToCartEvents / homepageViews) * 100).toFixed(2)) : 0;

    return ok(res, {
      config,
      kpis: {
        activeSections: sections.filter((s) => s.isEnabled).length,
        totalSections: sections.length,
        publishedBanners,
        scheduledBanners,
        featuredProducts,
        featuredBrands,
        activePromotions: activeCoupons + activeRules,
        activeFlashSales,
        homepageViews,
        homepageClicks,
        bannerImpressions,
        productClicks,
        addToCartEvents,
        conversionRatePct,
      },
      recentActivity,
    });
  })
);

// 2. HERO & PROMOTIONAL BANNERS
router.post(
  '/banners/upload-image',
  requirePermission('cms.manage'),
  uploadBannerImg.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Please upload a valid JPG, PNG, or WEBP image', 'FILE_REQUIRED');
    const ext = ALLOWED_IMAGE_MIME_EXT[req.file.mimetype];
    fs.mkdirSync(CMS_MEDIA_STORAGE_DIR, { recursive: true });
    const fileKey = `hm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(CMS_MEDIA_STORAGE_DIR, fileKey), req.file.buffer);
    return ok(res, { fileKey, url: `/api/cms/media/${encodeURIComponent(fileKey)}` }, 'Banner image uploaded', 201);
  })
);

router.get(
  '/banners',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const banners = await PromotionalBanner.find().sort({ displayPriority: 1, createdAt: -1 }).lean();
    return ok(res, banners);
  })
);

router.post(
  '/banners',
  requirePermission('cms.manage'),
  validate(
    z.object({
      title: z.string().min(2).max(160),
      titleHi: z.string().max(160).optional(),
      subtitle: z.string().max(300).optional(),
      subtitleHi: z.string().max(300).optional(),
      desktopImageUrl: z.string().min(1),
      mobileImageUrl: z.string().optional(),
      ctaText: z.string().max(60).default('Shop Now'),
      ctaTextHi: z.string().max(60).default('अभी खरीदें'),
      ctaDestination: z.string().default('/marketplace'),
      displayPosition: z
        .enum(['hero', 'top_strip', 'mid_banner', 'category_spotlight', 'flash_section', 'checkout_banner'])
        .default('hero'),
      displayPriority: z.number().int().min(1).max(9999).default(10),
      customerSegment: z.string().default('all'),
      targetPincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
      startsAt: z.string().optional(),
      endsAt: z.string(),
      isActive: z.boolean().default(true),
      linkedCouponCode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const startsAt = req.body.startsAt ? new Date(req.body.startsAt) : new Date();
    const endsAt = new Date(req.body.endsAt);
    if (endsAt <= startsAt) throw new AppError(400, 'End date must be after start date', 'VALIDATION_ERROR');
    const now = new Date();
    const lifecycleStatus = !req.body.isActive
      ? 'paused'
      : startsAt > now
      ? 'scheduled'
      : 'active';

    const created = await PromotionalBanner.create({
      code: generateRef('BNR'),
      ...req.body,
      startsAt,
      endsAt,
      lifecycleStatus,
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });

    await writeHomepageAudit({
      action: 'BANNER_CREATED',
      sectionKey: 'hero_banners',
      summary: `Created promotional banner "${created.title}" (${lifecycleStatus})`,
      changes: { bannerId: String(created._id), lifecycleStatus },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'PromotionalBanner',
      aggregateId: String(created._id),
      payload: { sectionKey: 'hero_banners', action: 'created' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, created, 'Promotional banner created', 201);
  })
);

router.patch(
  '/banners/:id',
  requirePermission('cms.manage'),
  validate(
    z.object({
      title: z.string().min(2).max(160).optional(),
      titleHi: z.string().max(160).optional(),
      subtitle: z.string().max(300).optional(),
      subtitleHi: z.string().max(300).optional(),
      desktopImageUrl: z.string().min(1).optional(),
      mobileImageUrl: z.string().optional(),
      ctaText: z.string().max(60).optional(),
      ctaTextHi: z.string().max(60).optional(),
      ctaDestination: z.string().optional(),
      displayPosition: z
        .enum(['hero', 'top_strip', 'mid_banner', 'category_spotlight', 'flash_section', 'checkout_banner'])
        .optional(),
      displayPriority: z.number().int().min(1).max(9999).optional(),
      targetPincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
      startsAt: z.string().optional(),
      endsAt: z.string().optional(),
      isActive: z.boolean().optional(),
      lifecycleStatus: z.enum(['draft', 'scheduled', 'active', 'paused', 'archived']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const banner = await PromotionalBanner.findById(req.params.id);
    if (!banner) throw new AppError(404, 'Banner not found', 'NOT_FOUND');

    Object.assign(banner, {
      ...req.body,
      startsAt: req.body.startsAt ? new Date(req.body.startsAt) : banner.startsAt,
      endsAt: req.body.endsAt ? new Date(req.body.endsAt) : banner.endsAt,
      updatedBy: req.user!._id,
    });
    if (req.body.isActive !== undefined && !req.body.lifecycleStatus) {
      const now = new Date();
      banner.lifecycleStatus = !banner.isActive
        ? 'paused'
        : banner.startsAt > now
        ? 'scheduled'
        : banner.endsAt <= now
        ? 'expired'
        : 'active';
    }
    await banner.save();

    await writeHomepageAudit({
      action: 'BANNER_UPDATED',
      sectionKey: 'hero_banners',
      summary: `Updated banner "${banner.title}"`,
      changes: { bannerId: String(banner._id), ...req.body },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'PromotionalBanner',
      aggregateId: String(banner._id),
      payload: { sectionKey: 'hero_banners', action: 'updated' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, banner, 'Banner updated');
  })
);

router.delete(
  '/banners/:id',
  requirePermission('cms.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const banner = await PromotionalBanner.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive: false, lifecycleStatus: 'archived', updatedBy: req.user!._id } },
      { new: true }
    );
    if (!banner) throw new AppError(404, 'Banner not found', 'NOT_FOUND');
    await writeHomepageAudit({
      action: 'BANNER_ARCHIVED',
      sectionKey: 'hero_banners',
      summary: `Archived banner "${banner.title}"`,
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'PromotionalBanner',
      aggregateId: String(banner._id),
      payload: { sectionKey: 'hero_banners', action: 'archived' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, banner, 'Banner archived');
  })
);

// 3. CATEGORIES (Central Admin Catalog)
router.get(
  '/categories',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const categories = await Category.find().sort({ displayOrder: 1, name: 1 }).lean();
    return ok(res, categories);
  })
);

router.patch(
  '/categories/:id',
  requirePermission('cms.manage'),
  validate(
    z.object({
      isActive: z.boolean().optional(),
      isVisible: z.boolean().optional(),
      displayOrder: z.number().int().min(0).max(9999).optional(),
      imageUrl: z.string().optional(),
      bannerUrl: z.string().optional(),
      icon: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await Category.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true });
    if (!updated) throw new AppError(404, 'Category not found', 'NOT_FOUND');
    await writeHomepageAudit({
      action: 'CATEGORY_UPDATED',
      sectionKey: 'categories',
      summary: `Updated homepage category "${updated.name}"`,
      changes: { categoryId: String(updated._id), ...req.body },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'Category',
      aggregateId: String(updated._id),
      payload: { sectionKey: 'categories' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, updated, 'Category updated');
  })
);

// 4. POPULAR BRANDS (Central CatalogTaxonomy kind: 'brand')
router.get(
  '/brands',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const brands = await CatalogTaxonomy.find({ kind: 'brand' })
      .sort({ isFeatured: -1, displayOrder: 1, name: 1 })
      .lean();
    return ok(res, brands);
  })
);

router.patch(
  '/brands/:id',
  requirePermission('cms.manage'),
  validate(
    z.object({
      isFeatured: z.boolean().optional(),
      isActive: z.boolean().optional(),
      displayOrder: z.number().int().min(0).max(9999).optional(),
      logoUrl: z.string().optional(),
      description: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const brand = await CatalogTaxonomy.findOneAndUpdate(
      { _id: req.params.id, kind: 'brand' },
      { $set: req.body },
      { new: true }
    );
    if (!brand) throw new AppError(404, 'Brand not found', 'NOT_FOUND');
    await writeHomepageAudit({
      action: 'BRAND_UPDATED',
      sectionKey: 'popular_brands',
      summary: `Updated featured brand "${brand.name}"`,
      changes: { brandId: String(brand._id), ...req.body },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'CatalogTaxonomy',
      aggregateId: String(brand._id),
      payload: { sectionKey: 'popular_brands' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, brand, 'Brand updated');
  })
);

// 5. FEATURED PRODUCTS
router.get(
  '/featured-products',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const products = await Product.find({ sellerType: 'shop', isActive: true, moderationStatus: 'approved' })
      .populate('categoryId', 'name')
      .sort({ isFeatured: -1, ratingAvg: -1 })
      .limit(80)
      .lean();
    return ok(res, products);
  })
);

router.patch(
  '/featured-products/:productId',
  requirePermission('cms.manage'),
  validate(z.object({ isFeatured: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const product = await Product.findByIdAndUpdate(
      req.params.productId,
      { $set: { isFeatured: req.body.isFeatured } },
      { new: true }
    );
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');
    await writeHomepageAudit({
      action: 'FEATURED_PRODUCT_TOGGLED',
      sectionKey: 'featured_products',
      summary: `${req.body.isFeatured ? 'Featured' : 'Unfeatured'} product "${product.name}"`,
      changes: { productId: String(product._id), isFeatured: req.body.isFeatured },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      payload: { sectionKey: 'featured_products' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, product, 'Product featured status updated');
  })
);

// 6. NEARBY SHOPS CONFIGURATION
router.get(
  '/nearby-shops',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const [shops, sec] = await Promise.all([
      Shop.find({ approvalStatus: 'approved' }).sort({ isFeatured: -1, ratingAvg: -1 }).limit(60).lean(),
      HomepageSectionConfig.findOne({ key: 'nearby_shops' }).lean(),
    ]);
    return ok(res, { shops, sectionConfig: sec });
  })
);

router.patch(
  '/nearby-shops/:shopId',
  requirePermission('cms.manage'),
  validate(z.object({ isFeatured: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findByIdAndUpdate(
      req.params.shopId,
      { $set: { isFeatured: req.body.isFeatured } },
      { new: true }
    );
    if (!shop) throw new AppError(404, 'Shop not found', 'NOT_FOUND');
    await writeHomepageAudit({
      action: 'NEARBY_SHOP_UPDATED',
      sectionKey: 'nearby_shops',
      summary: `${req.body.isFeatured ? 'Prioritized' : 'Unpinned'} nearby shop "${shop.name}"`,
      changes: { shopId: String(shop._id), isFeatured: req.body.isFeatured },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { sectionKey: 'nearby_shops' },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, shop, 'Nearby shop priority updated');
  })
);

// 7. OFFERS & FLASH SALES VISIBILITY LINKS
router.get(
  '/offers-flash',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const [coupons, discountRules, flashSales, flashSaleProducts] = await Promise.all([
      Coupon.find({ targetChannel: { $in: ['b2c', 'both'] } }).sort({ createdAt: -1 }).limit(25).lean(),
      DiscountRule.find().sort({ createdAt: -1 }).limit(25).lean(),
      FlashSale.find().sort({ startsAt: -1 }).limit(20).lean(),
      FlashSaleProduct.find().populate('productId', 'name brand sellingPricePaise mrpPaise').limit(50).lean(),
    ]);
    return ok(res, { coupons, discountRules, flashSales, flashSaleProducts });
  })
);

// 8. HOMEPAGE SECTIONS, LAYOUT ORDERING, SCHEDULING (Draft Stage)
router.get(
  '/sections',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const config = await ensureDefaultHomepageConfigAndSections();
    const sections = await HomepageSectionConfig.find().sort({ draftOrder: 1, displayOrder: 1 }).lean();
    return ok(res, { config, sections });
  })
);

router.patch(
  '/sections/:key',
  requirePermission('cms.manage'),
  validate(
    z.object({
      isEnabled: z.boolean().optional(),
      title: z.string().min(2).max(120).optional(),
      titleHi: z.string().max(120).optional(),
      subtitle: z.string().max(260).optional(),
      subtitleHi: z.string().max(260).optional(),
      itemLimit: z.number().int().min(1).max(32).optional(),
      rankingMethod: z.enum(['units_sold', 'revenue', 'rating', 'featured', 'personalized']).optional(),
      bestSellerDays: z.number().int().min(1).max(365).optional(),
      visibilityRule: z.enum(['all', 'authenticated', 'guest']).optional(),
      targetPincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
      startsAt: z.string().nullable().optional(),
      endsAt: z.string().nullable().optional(),
      customConfig: z.record(z.unknown()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const key = String(req.params.key) as HomepageSectionKey;
    if (!(HOMEPAGE_SECTION_KEYS as readonly string[]).includes(key)) {
      throw new AppError(400, 'Invalid homepage section key', 'INVALID_SECTION_KEY');
    }
    await ensureDefaultHomepageConfigAndSections();
    const sec = await HomepageSectionConfig.findOne({ key });
    if (!sec) throw new AppError(404, 'Section not found', 'NOT_FOUND');

    const patch: Record<string, unknown> = { ...req.body };
    if (req.body.startsAt !== undefined) patch.startsAt = req.body.startsAt ? new Date(req.body.startsAt) : null;
    if (req.body.endsAt !== undefined) patch.endsAt = req.body.endsAt ? new Date(req.body.endsAt) : null;

    Object.assign(sec.draft, patch);
    sec.updatedBy = req.user!._id;
    sec.updatedByName = req.user!.fullName;
    await sec.save();

    await HomepageConfig.updateOne(
      { configKey: 'default' },
      {
        $set: {
          hasUnpublishedChanges: true,
          lastDraftSavedAt: new Date(),
          updatedBy: req.user!._id,
          updatedByName: req.user!.fullName,
        },
      }
    );

    await writeHomepageAudit({
      action: 'SECTION_DRAFT_SAVED',
      sectionKey: key,
      summary: `Saved draft changes for homepage section "${sec.draft.title}"`,
      changes: patch,
      req,
    });
    return ok(res, sec, 'Draft saved for section');
  })
);

router.patch(
  '/layout/reorder',
  requirePermission('cms.manage'),
  validate(
    z.object({
      order: z.array(z.enum(HOMEPAGE_SECTION_KEYS)).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await ensureDefaultHomepageConfigAndSections();
    const uniqueOrder = Array.from(new Set(req.body.order)) as HomepageSectionKey[];
    const missing = HOMEPAGE_SECTION_KEYS.filter((k) => !uniqueOrder.includes(k));
    const fullOrder = [...uniqueOrder, ...missing];

    await Promise.all(
      fullOrder.map((k, idx) =>
        HomepageSectionConfig.updateOne({ key: k }, { $set: { draftOrder: idx } })
      )
    );
    const config = await HomepageConfig.findOneAndUpdate(
      { configKey: 'default' },
      {
        $set: {
          draftLayoutOrder: fullOrder,
          hasUnpublishedChanges: true,
          lastDraftSavedAt: new Date(),
          updatedBy: req.user!._id,
          updatedByName: req.user!.fullName,
        },
      },
      { new: true }
    );

    await writeHomepageAudit({
      action: 'LAYOUT_DRAFT_REORDERED',
      summary: `Reordered homepage section layout draft (${fullOrder.join(' -> ')})`,
      changes: { draftLayoutOrder: fullOrder },
      req,
    });
    return ok(res, config, 'Draft layout order saved');
  })
);

// 9. PREVIEW, PUBLISH & DISCARD DRAFT
router.get(
  '/preview',
  requirePermission('cms.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const payload = await buildPublicCustomerHomepagePayload({
      pincode,
      userId: req.user?._id,
      preview: true,
    });
    return ok(res, payload);
  })
);

router.post(
  '/publish',
  requirePermission('cms.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const config = await ensureDefaultHomepageConfigAndSections();
    const sections = await HomepageSectionConfig.find();

    for (const sec of sections) {
      sec.displayOrder = sec.draftOrder;
      sec.isEnabled = sec.draft.isEnabled;
      sec.title = sec.draft.title;
      sec.titleHi = sec.draft.titleHi;
      sec.subtitle = sec.draft.subtitle;
      sec.subtitleHi = sec.draft.subtitleHi;
      sec.itemLimit = sec.draft.itemLimit;
      sec.rankingMethod = sec.draft.rankingMethod;
      sec.bestSellerDays = sec.draft.bestSellerDays;
      sec.visibilityRule = sec.draft.visibilityRule;
      sec.targetPincodes = [...sec.draft.targetPincodes];
      sec.targetCities = [...sec.draft.targetCities];
      sec.startsAt = sec.draft.startsAt || null;
      sec.endsAt = sec.draft.endsAt || null;
      sec.customConfig = sec.draft.customConfig || {};
      sec.isPublished = true;
      sec.updatedBy = req.user!._id;
      sec.updatedByName = req.user!.fullName;
      await sec.save();
    }

    config.sectionLayoutOrder = [...config.draftLayoutOrder];
    config.hasUnpublishedChanges = false;
    config.lastPublishedAt = new Date();
    config.lastPublishedBy = req.user!._id;
    config.lastPublishedByName = req.user!.fullName;
    await config.save();

    await writeHomepageAudit({
      action: 'PUBLISHED',
      summary: 'Published drafted homepage layout & section settings live',
      changes: { layout: config.sectionLayoutOrder },
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'HomepageConfig',
      aggregateId: String(config._id),
      payload: { layout: config.sectionLayoutOrder, publishedAt: config.lastPublishedAt },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, { config, publishedAt: config.lastPublishedAt }, 'Homepage changes published live');
  })
);

router.post(
  '/discard-draft',
  requirePermission('cms.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const config = await ensureDefaultHomepageConfigAndSections();
    const sections = await HomepageSectionConfig.find();

    for (const sec of sections) {
      sec.draftOrder = sec.displayOrder;
      sec.draft = {
        isEnabled: sec.isEnabled,
        title: sec.title,
        titleHi: sec.titleHi,
        subtitle: sec.subtitle,
        subtitleHi: sec.subtitleHi,
        itemLimit: sec.itemLimit,
        rankingMethod: sec.rankingMethod,
        bestSellerDays: sec.bestSellerDays,
        visibilityRule: sec.visibilityRule,
        targetPincodes: [...sec.targetPincodes],
        targetCities: [...sec.targetCities],
        startsAt: sec.startsAt || null,
        endsAt: sec.endsAt || null,
        customConfig: sec.customConfig || {},
      };
      await sec.save();
    }
    config.draftLayoutOrder = [...config.sectionLayoutOrder];
    config.hasUnpublishedChanges = false;
    await config.save();

    await writeHomepageAudit({
      action: 'DRAFT_DISCARDED',
      summary: 'Discarded unpublished homepage draft changes',
      req,
    });
    return ok(res, config, 'Unpublished draft changes discarded');
  })
);

// 10. GLOBAL HOMEPAGE SETTINGS & ACTIVITY HISTORY
router.get(
  '/settings',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const config = await ensureDefaultHomepageConfigAndSections();
    return ok(res, config);
  })
);

router.patch(
  '/settings',
  requirePermission('cms.manage'),
  validate(
    z.object({
      defaultGuestPincode: z.string().regex(/^\d{6}$/).optional(),
      enableGuestCart: z.boolean().optional(),
      enableAnalyticsTracking: z.boolean().optional(),
      autoRefreshSeconds: z.number().int().min(5).max(300).optional(),
      defaultRankingWindowDays: z.number().int().min(1).max(365).optional(),
      heroAutoRotateMs: z.number().int().min(2000).max(20000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const config = await HomepageConfig.findOneAndUpdate(
      { configKey: 'default' },
      { $set: { ...req.body, updatedBy: req.user!._id, updatedByName: req.user!.fullName } },
      { upsert: true, new: true }
    );
    await writeHomepageAudit({
      action: 'SETTINGS_UPDATED',
      summary: `Updated global homepage settings (${Object.keys(req.body).join(', ')})`,
      changes: req.body,
      req,
    });
    await publishDomainEvent({
      eventType: 'HOMEPAGE_UPDATED',
      aggregateType: 'HomepageConfig',
      aggregateId: String(config._id),
      payload: { settingsUpdated: true },
      targetRoles: ['customer', 'admin', 'super_admin'],
    });
    return ok(res, config, 'Homepage settings saved');
  })
);

router.get(
  '/history',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const logs = await HomepageActivityLog.find().sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, logs);
  })
);

export default router;
