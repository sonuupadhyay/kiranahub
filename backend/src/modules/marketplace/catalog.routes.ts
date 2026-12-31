import { Router } from 'express';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { z } from 'zod';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Inventory, MasterProduct, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { CMSPage, ContactEnquiry, Coupon, FAQ, Review } from '../../models/Platform.js';
import { CMSContentVersion } from '../../models/CmsManagement.js';
import { AdCampaign } from '../../models/Enterprise.js';
import { CatalogTaxonomy, CatalogueSettings, PromotionCampaign } from '../../models/EnterpriseGovernance.js';
import {
  DiscountRule,
  FlashSale,
  FlashSaleProduct,
  PromotionalBanner,
  PromotionEvent,
} from '../../models/CustomerPromotions.js';
import { syncPromotionLifecycles } from '../../services/promotionEngine.js';
import {
  CMS_MEDIA_STORAGE_DIR,
  ensureDefaultCmsPagesAndSettings,
  processDueScheduledPublications,
  sanitizeCmsHtml,
} from '../../services/cmsService.js';
import { Order } from '../../models/Orders.js';
import { ShopkeeperCreditAccount, ShopkeeperCreditRequest } from '../../models/Finance.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { logger } from '../../config/logger.js';
import { calculateDiscountPct } from '../../utils/money.js';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { otpLimiter, validate } from '../../middleware/security.js';
import { generateRef } from '../../utils/crypto.js';
import { publishDomainEvent } from '../../services/events.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import { HomepageAnalyticsEvent } from '../../models/HomepageManagement.js';
import { computeUnitPriceDisplay, sanitizePublicProductView } from '../../services/productListingHelper.js';
import { buildPublicCustomerHomepagePayload } from '../../services/homepageService.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import {
  buildEligibleShopFilter,
  doesShopServePincode,
  evaluateShopEligibility,
  findShopByIdOrSlug,
  getEligibleProductCountsByShop,
  sanitizePublicShop,
} from '../../services/shopDiscoveryService.js';
import {
  buildCustomerVisibleProductFilter,
  computeRetailerProductEffectivePrice,
  hasPurchasableVariantAndStock,
  isRetailerProductCustomerEligible,
  resolveProductDisplayImages,
} from '../../services/retailerCataloguePricing.js';
import { User } from '../../models/User.js';

const router = Router();

router.get(
  '/pincodes',
  asyncHandler(async (_req, res) => {
    const areas = await PincodeServiceArea.find({ isServiceable: true }).sort({ pincode: 1 });
    return ok(res, areas);
  })
);

router.get(
  '/pincodes/check',
  asyncHandler(async (req, res) => {
    const pincode = String(req.query.pincode || '').trim();
    if (!/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit pincode', 'INVALID_PINCODE');
    }
    const portalParam = req.query.portal === 'b2c' || req.query.portal === 'b2b' ? req.query.portal : 'all';
    const fulfillmentType = req.query.fulfillmentType ? String(req.query.fulfillmentType) : undefined;
    const svc = await checkLocationServiceability({ pincode, portal: portalParam, fulfillmentType });
    const area = await PincodeServiceArea.findOne({ pincode, isServiceable: true }).lean();
    return ok(res, {
      ...svc,
      area: area || svc.area,
      shopCount: svc.retailersCount,
      wholesalerCount: svc.wholesalersCount,
    });
  })
);

router.get(
  '/locations/active-zones',
  asyncHandler(async (req, res) => {
    const city = req.query.city ? String(req.query.city).trim() : undefined;
    const portal = req.query.portal ? String(req.query.portal) : 'all';
    const filter: Record<string, unknown> = { level: 'zone', isActive: true };
    if (city) filter.city = new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (portal === 'b2c') filter.b2cAvailable = true;
    else if (portal === 'b2b') filter.b2bAvailable = true;
    const zones = await LocationNode.find(filter).sort({ priority: 1, name: 1 }).lean();
    return ok(res, zones);
  })
);

router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const rawMode = String(req.query.mode || 'b2c');
    const sellerType = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;

    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }

    const categories = await Category.find({ isActive: true, isVisible: { $ne: false } })
      .sort({ displayOrder: 1, name: 1 })
      .lean();

    const prodFilter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: { $nin: ['rejected', 'draft'] },
    };
    if (sellerType !== 'all') prodFilter.sellerType = sellerType;
    if (pincode || shopId) {
      const { sellerIds } = await resolveEligibleSellerIds(sellerType, pincode, shopId);
      if (sellerIds !== null) {
        prodFilter.sellerId = { $in: sellerIds };
      }
    }

    const [catCounts, subCounts] = await Promise.all([
      Product.aggregate([
        { $match: prodFilter },
        { $group: { _id: '$categoryId', count: { $sum: 1 } } },
      ]),
      Product.aggregate([
        { $match: { ...prodFilter, subcategory: { $nin: [null, ''] } } },
        { $group: { _id: { categoryId: '$categoryId', sub: '$subcategory' }, count: { $sum: 1 } } },
      ]),
    ]);

    const countByCat = new Map(catCounts.map((r) => [String(r._id), Number(r.count || 0)]));
    const childCatsByParent = new Map<string, typeof categories>();
    for (const c of categories) {
      if (c.parentCategoryId) {
        const pid = String(c.parentCategoryId);
        const list = childCatsByParent.get(pid) || [];
        list.push(c);
        childCatsByParent.set(pid, list);
      }
    }
    const textSubsByCat = new Map<string, Array<{ name: string; count: number }>>();
    for (const row of subCounts) {
      const cid = String(row._id?.categoryId || '');
      const subName = String(row._id?.sub || '').trim();
      if (!cid || !subName) continue;
      const list = textSubsByCat.get(cid) || [];
      list.push({ name: subName, count: Number(row.count || 0) });
      textSubsByCat.set(cid, list);
    }

    const enriched = categories.map((c) => {
      const cid = String(c._id);
      const childCategories = (childCatsByParent.get(cid) || []).map((sc) => ({
        _id: sc._id,
        name: sc.name,
        nameI18n: sc.nameI18n,
        slug: sc.slug,
        description: sc.description,
        imageUrl: sc.imageUrl,
        icon: sc.icon,
        productCount: countByCat.get(String(sc._id)) || 0,
      }));
      const childCountSum = childCategories.reduce((s, sc) => s + sc.productCount, 0);
      const directCount = countByCat.get(cid) || 0;
      const textSubcategories = (textSubsByCat.get(cid) || []).sort((a, b) => b.count - a.count);
      return {
        ...c,
        productCount: directCount + childCountSum,
        availableInPincode: !pincode || directCount + childCountSum > 0,
        subcategories: childCategories,
        textSubcategories,
      };
    });

    return ok(res, enriched);
  })
);

router.get(
  '/brands',
  asyncHandler(async (req, res) => {
    const rawMode = String(req.query.mode || 'b2c');
    const sellerType = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const categorySlug = req.query.categorySlug ? String(req.query.categorySlug).trim() : undefined;

    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }

    const prodFilter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: { $nin: ['rejected', 'draft'] },
    };
    if (sellerType !== 'all') prodFilter.sellerType = sellerType;
    if (pincode || shopId) {
      const { sellerIds } = await resolveEligibleSellerIds(sellerType, pincode, shopId);
      if (sellerIds !== null) prodFilter.sellerId = { $in: sellerIds };
    }
    if (categorySlug) {
      const cat = await Category.findOne({ slug: categorySlug }).select('_id').lean();
      if (cat) prodFilter.categoryId = cat._id;
      else prodFilter.categoryId = { $in: [] };
    }

    const [taxBrands, prodBrandAgg] = await Promise.all([
      CatalogTaxonomy.find({ kind: 'brand', isActive: true })
        .sort({ isFeatured: -1, displayOrder: 1, name: 1 })
        .lean(),
      Product.aggregate([
        { $match: prodFilter },
        { $group: { _id: '$brand', count: { $sum: 1 } } },
      ]),
    ]);

    const countByBrandLower = new Map<string, { name: string; count: number }>();
    for (const row of prodBrandAgg) {
      const bName = String(row._id || '').trim();
      if (!bName) continue;
      countByBrandLower.set(bName.toLowerCase(), { name: bName, count: Number(row.count || 0) });
    }

    const merged: Array<{
      _id: string;
      name: string;
      slug: string;
      logoUrl?: string;
      description?: string;
      isFeatured?: boolean;
      productCount: number;
    }> = [];
    const seen = new Set<string>();

    for (const tb of taxBrands) {
      const key = tb.name.trim().toLowerCase();
      seen.add(key);
      const hit = countByBrandLower.get(key);
      const cnt = hit?.count || 0;
      if ((pincode || shopId || categorySlug) && cnt === 0) continue;
      if (search && !key.includes(search)) continue;
      merged.push({
        _id: String(tb._id),
        name: tb.name,
        slug: (tb as { slug?: string; code?: string }).slug || tb.code?.toLowerCase() || key.replace(/[^a-z0-9]+/g, '-'),
        logoUrl: tb.logoUrl,
        description: tb.description,
        isFeatured: Boolean(tb.isFeatured),
        productCount: cnt,
      });
    }

    for (const [key, info] of countByBrandLower.entries()) {
      if (seen.has(key)) continue;
      if (search && !key.includes(search)) continue;
      merged.push({
        _id: key,
        name: info.name,
        slug: key.replace(/[^a-z0-9]+/g, '-'),
        logoUrl: '',
        description: '',
        isFeatured: false,
        productCount: info.count,
      });
    }

    return ok(res, merged);
  })
);

async function discoverEligibleShops(params: {
  pincode?: string;
  search?: string;
  lat?: number;
  lng?: number;
  openNow?: boolean;
  deliverable?: boolean;
  khataOnly?: boolean;
  minRating?: number;
  maxDeliveryFeePaise?: number;
  maxMinOrderPaise?: number;
  sort?: string;
  page?: number;
  limit?: number;
}) {
  if (params.pincode && !/^\d{6}$/.test(params.pincode)) {
    throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
  }

  const filter = buildEligibleShopFilter({
    pincode: params.pincode,
    openNow: params.openNow,
    deliverable: params.deliverable,
    khataOnly: params.khataOnly,
    minRating: params.minRating,
    maxDeliveryFeePaise: params.maxDeliveryFeePaise,
    maxMinOrderPaise: params.maxMinOrderPaise,
  });
  if (params.search?.trim()) {
    const rx = { $regex: escapeRegex(params.search.trim()), $options: 'i' };
    filter.$and = [
      ...(Array.isArray(filter.$and) ? (filter.$and as Record<string, unknown>[]) : []),
      {
        $or: [
          { name: rx },
          { businessName: rx },
          { pincode: rx },
          { areaName: rx },
          { address: rx },
          { city: rx },
        ],
      },
    ];
  }

  const effectiveQueryLimit = Math.min(500, Math.max(120, params.limit || 120));
  let rawShops: Array<Record<string, unknown>> = [];
  if (
    params.lat !== undefined &&
    params.lng !== undefined &&
    !Number.isNaN(params.lat) &&
    !Number.isNaN(params.lng)
  ) {
    rawShops = (await Shop.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [params.lng, params.lat] },
          distanceField: 'distanceMeters',
          spherical: true,
          query: filter,
        },
      },
      { $limit: effectiveQueryLimit },
    ])) as Array<Record<string, unknown>>;
  } else {
    rawShops = (await Shop.find(filter).sort({ isFeatured: -1, ratingAvg: -1 }).limit(effectiveQueryLimit).lean()) as Array<Record<string, unknown>>;
  }

  const shopObjectIds = rawShops.map((s) => new mongoose.Types.ObjectId(String(s._id)));
  const countMap = await getEligibleProductCountsByShop(shopObjectIds);

  let sanitized = rawShops.map((s) =>
    sanitizePublicShop(s as Parameters<typeof sanitizePublicShop>[0], {
      pincode: params.pincode,
      lat: params.lat,
      lng: params.lng,
      eligibleProductCount: countMap.get(String(s._id)) || 0,
    })
  );

  // Exclude shops whose PIN serviceAreaConfig marked deliveryAvailable: false or isActive: false
  if (params.pincode) {
    sanitized = sanitized.filter((s) => s.availabilityStatus !== 'out_of_range' && s.availabilityStatus !== 'unavailable');
  }
  if (params.maxDeliveryFeePaise !== undefined && !Number.isNaN(params.maxDeliveryFeePaise)) {
    sanitized = sanitized.filter((s) => (s.deliveryFeePaise ?? 0) <= params.maxDeliveryFeePaise!);
  }
  if (params.maxMinOrderPaise !== undefined && !Number.isNaN(params.maxMinOrderPaise)) {
    sanitized = sanitized.filter((s) => (s.minOrderPaise ?? 0) <= params.maxMinOrderPaise!);
  }

  const sortKey = params.sort || 'featured';
  sanitized.sort((a, b) => {
    if (sortKey === 'distance') {
      const da = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
      const db = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
    } else if (sortKey === 'rating') {
      if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
    } else if (sortKey === 'delivery_fee') {
      if (a.deliveryFeePaise !== b.deliveryFeePaise) return a.deliveryFeePaise - b.deliveryFeePaise;
    } else if (sortKey === 'min_order') {
      if (a.minOrderPaise !== b.minOrderPaise) return a.minOrderPaise - b.minOrderPaise;
    } else if (sortKey === 'eta') {
      if (a.estimatedDeliveryMins !== b.estimatedDeliveryMins) return a.estimatedDeliveryMins - b.estimatedDeliveryMins;
    }
    if (a.canSelect !== b.canSelect) return a.canSelect ? -1 : 1;
    if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
    return b.ratingAvg - a.ratingAvg;
  });

  const total = sanitized.length;
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(200, Math.max(1, params.limit || 24));
  const skip = (page - 1) * limit;
  const paged = sanitized.slice(skip, skip + limit);

  return {
    items: paged,
    total,
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function listPublicStoresHandler(req: AuthenticatedRequest, res: any) {
  const rawPin = req.query.pincode ?? req.query.pinCode;
  const pincode = rawPin ? String(rawPin).trim() : undefined;
  const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : undefined;
  const result = await discoverEligibleShops({
    pincode,
    search: req.query.search ? String(req.query.search) : undefined,
    lat,
    lng,
    openNow: req.query.openNow === 'true',
    deliverable: req.query.deliverable === 'true',
    khataOnly: req.query.khataOnly === 'true',
    minRating: req.query.minRating ? Number(req.query.minRating) : undefined,
    maxDeliveryFeePaise: req.query.maxDeliveryFeePaise ? Number(req.query.maxDeliveryFeePaise) : undefined,
    maxMinOrderPaise: req.query.maxMinOrderPaise ? Number(req.query.maxMinOrderPaise) : undefined,
    sort: req.query.sort ? String(req.query.sort) : 'featured',
    page: req.query.page ? Number(req.query.page) : 1,
    limit: req.query.limit ? Number(req.query.limit) : 24,
  });

  let recentlyVisitedStores: unknown[] = [];
  if (req.user) {
    const userDoc = await User.findById(req.user._id).select('recentlyVisitedShopIds').lean();
    const recentIds = (userDoc?.recentlyVisitedShopIds || []).slice(0, 8);
    if (recentIds.length > 0) {
      const recentRaw = await Shop.find({
        _id: { $in: recentIds },
        approvalStatus: 'approved',
        $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }],
        discoveryVisible: { $ne: false },
      }).lean();
      const cntMap = await getEligibleProductCountsByShop(recentRaw.map((s) => s._id));
      const byId = new Map(recentRaw.map((s) => [String(s._id), s]));
      recentlyVisitedStores = recentIds
        .map((rid) => byId.get(String(rid)))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .map((s) =>
          sanitizePublicShop(s as Parameters<typeof sanitizePublicShop>[0], {
            pincode,
            lat,
            lng,
            eligibleProductCount: cntMap.get(String(s._id)) || 0,
          })
        );
    }
  }

  return ok(res, {
    pincode: pincode || null,
    totalEligible: result.total,
    items: result.items,
    recentlyVisitedStores,
    pagination: result.pagination,
  });
}

router.get('/shops/discover', optionalAuth, asyncHandler(listPublicStoresHandler));
router.get('/stores/nearby', optionalAuth, asyncHandler(listPublicStoresHandler));
router.get('/stores', optionalAuth, asyncHandler(listPublicStoresHandler));

router.get(
  '/shops',
  asyncHandler(async (req, res) => {
    const rawPin = req.query.pincode ?? req.query.pinCode;
    const pincode = rawPin ? String(rawPin).trim() : undefined;
    const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : undefined;
    const result = await discoverEligibleShops({
      pincode,
      search: req.query.search ? String(req.query.search) : undefined,
      lat,
      lng,
      openNow: req.query.openNow === 'true',
      deliverable: req.query.deliverable === 'true',
      khataOnly: req.query.khataOnly === 'true',
      minRating: req.query.minRating ? Number(req.query.minRating) : undefined,
      maxDeliveryFeePaise: req.query.maxDeliveryFeePaise ? Number(req.query.maxDeliveryFeePaise) : undefined,
      maxMinOrderPaise: req.query.maxMinOrderPaise ? Number(req.query.maxMinOrderPaise) : undefined,
      sort: req.query.sort ? String(req.query.sort) : 'featured',
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 30,
    });
    return ok(res, result.items);
  })
);

router.get(
  '/shops/:idOrSlug/availability',
  asyncHandler(async (req, res) => {
    const shop = await findShopByIdOrSlug(String(req.params.idOrSlug));
    if (!shop) throw new AppError(404, 'Shop not found', 'NOT_FOUND');
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }
    const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : undefined;
    const countMap = await getEligibleProductCountsByShop([shop._id]);
    const sanitized = sanitizePublicShop(shop as Parameters<typeof sanitizePublicShop>[0], {
      pincode,
      lat,
      lng,
      eligibleProductCount: countMap.get(String(shop._id)) || 0,
    });
    const evalInfo = evaluateShopEligibility(shop, pincode);
    return ok(res, {
      ...sanitized,
      ...evalInfo,
    });
  })
);

async function assertDiscoverablePublicShop(key: string) {
  const shop = await findShopByIdOrSlug(key);
  if (!shop) throw new AppError(404, 'Shop not found', 'NOT_FOUND');
  if (
    shop.approvalStatus !== 'approved' ||
    ['blocked', 'suspended', 'inactive'].includes(String(shop.accountStatus || 'active')) ||
    shop.verificationStatus === 'rejected'
  ) {
    throw new AppError(404, 'This store is currently unavailable', 'SHOP_UNAVAILABLE');
  }
  return shop;
}

async function buildStoreCatalogSummary(params: {
  shopId: mongoose.Types.ObjectId;
  pincode?: string;
}) {
  const inactiveMasterIds = await MasterProduct.distinct('_id', {
    $or: [
      { isActive: false },
      { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
    ],
  });
  const now = new Date();
  const baseProdFilter = buildCustomerVisibleProductFilter({
    sellerType: 'shop',
    sellerId: params.shopId,
    inactiveMasterIds,
    now,
  });

  const offerPinClause = params.pincode
    ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: params.pincode }] }
    : {};

  const [rawStoreDocs, allStoreProds, invRows, couponsRaw, rulesRaw] = await Promise.all([
    Product.find({ sellerType: 'shop', sellerId: params.shopId })
      .select('_id isActive isAvailableForOrder moderationStatus approvalStatus status masterProductId')
      .lean(),
    Product.find(baseProdFilter)
      .populate('categoryId', 'name nameI18n slug')
      .select('_id categoryId brand subcategory unit sellingPricePaise mrpPaise variants')
      .lean(),
    Inventory.find({ sellerType: 'shop', sellerId: params.shopId }).select('productId availableStock').lean(),
    Coupon.find({
      isActive: true,
      targetChannel: { $in: ['b2c', 'both'] },
      validFrom: { $lte: now },
      validUntil: { $gte: now },
      $expr: { $lt: ['$usedCount', '$usageLimit'] },
      $or: [{ scope: 'platform' }, { scope: 'shop', sellerId: params.shopId }],
      ...offerPinClause,
    })
      .select('code title titleHi description descriptionHi discountType discountValue maxDiscountPaise minOrderPaise validUntil scope')
      .sort({ priority: 1, createdAt: -1 })
      .limit(10)
      .lean(),
    DiscountRule.find({
      isActive: true,
      lifecycleStatus: 'active',
      startsAt: { $lte: now },
      endsAt: { $gt: now },
      $or: [{ sellerId: { $exists: false } }, { sellerId: null }, { sellerId: params.shopId }],
      ...offerPinClause,
    })
      .select('code name nameHi description discountType discountValue maxDiscountPaise minCartPaise endsAt')
      .sort({ priority: 1, createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  const invByProd = new Map(invRows.map((i) => [String(i.productId), Number(i.availableStock || 0)]));
  const catBuckets = new Map<
    string,
    { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string; count: number; inStockCount: number }
  >();
  const brandSet = new Set<string>();
  const subSet = new Set<string>();
  const unitSet = new Set<string>();
  let minPaise = Number.POSITIVE_INFINITY;
  let maxPaise = 0;
  let availableProducts = 0;

  const inactiveMasterSet = new Set(inactiveMasterIds.map(String));
  const eligibleIdSet = new Set(allStoreProds.map((p) => String(p._id)));
  const excludedReasons: Record<string, number> = {};
  for (const doc of rawStoreDocs) {
    if (eligibleIdSet.has(String(doc._id))) continue;
    let reason = 'other_ineligible';
    if (doc.status === 'rejected' || doc.approvalStatus === 'rejected') reason = 'rejected';
    else if (['pending', 'pending_approval', 'submitted', 'draft'].includes(String(doc.approvalStatus || doc.status || '')) || !['approved', 'published'].includes(String(doc.moderationStatus || ''))) reason = 'pending_approval_or_draft';
    else if (!doc.isActive || ['inactive', 'suspended', 'archived', 'discontinued'].includes(String(doc.status || ''))) reason = 'inactive_or_archived';
    else if (doc.isAvailableForOrder === false) reason = 'unavailable_for_order';
    else if (doc.masterProductId && inactiveMasterSet.has(String(doc.masterProductId))) reason = 'master_deactivated';
    excludedReasons[reason] = (excludedReasons[reason] || 0) + 1;
  }

  for (const p of allStoreProds) {
    const stock = invByProd.get(String(p._id)) ?? 0;
    const isInStock = hasPurchasableVariantAndStock(p as { variants?: Record<string, any>[] }, stock);
    if (isInStock) availableProducts += 1;
    if (p.brand) brandSet.add(p.brand);
    if (p.subcategory) subSet.add(p.subcategory);
    if (p.unit) unitSet.add(p.unit);
    const price = Number(p.sellingPricePaise || 0);
    if (price > 0) {
      if (price < minPaise) minPaise = price;
      if (price > maxPaise) maxPaise = price;
    }
    const cObj = p.categoryId as unknown as {
      _id?: mongoose.Types.ObjectId;
      name?: string;
      nameI18n?: { en?: string; hi?: string };
      slug?: string;
    } | null;
    if (cObj?._id && cObj?.name && cObj?.slug) {
      const ck = String(cObj._id);
      const cur = catBuckets.get(ck);
      if (cur) {
        cur.count += 1;
        if (isInStock) cur.inStockCount += 1;
      } else {
        catBuckets.set(ck, {
          _id: ck,
          name: cObj.name,
          nameI18n: cObj.nameI18n,
          slug: cObj.slug,
          count: 1,
          inStockCount: isInStock ? 1 : 0,
        });
      }
    }
  }

  const offers = [
    ...couponsRaw.map((c) => ({
      id: String(c._id),
      source: 'coupon' as const,
      code: c.code,
      title: c.title,
      titleHi: c.titleHi || c.title,
      description: c.description || '',
      descriptionHi: c.descriptionHi || c.description || '',
      discountType: c.discountType,
      discountValue: c.discountValue,
      maxDiscountPaise: c.maxDiscountPaise,
      minOrderPaise: c.minOrderPaise || 0,
      endsAt: c.validUntil,
    })),
    ...rulesRaw.map((r) => ({
      id: String(r._id),
      source: 'discount_rule' as const,
      code: r.code || '',
      title: r.name,
      titleHi: r.nameHi || r.name,
      description: r.description || '',
      descriptionHi: r.description || '',
      discountType: r.discountType,
      discountValue: r.discountValue,
      maxDiscountPaise: r.maxDiscountPaise,
      minOrderPaise: r.minCartPaise || 0,
      endsAt: r.endsAt,
    })),
  ];

  const categories = Array.from(catBuckets.values()).sort((a, b) => a.name.localeCompare(b.name));
  return {
    categories,
    facets: {
      brands: Array.from(brandSet).sort((a, b) => a.localeCompare(b)),
      subcategories: Array.from(subSet).sort((a, b) => a.localeCompare(b)),
      units: Array.from(unitSet),
      priceBounds: {
        minPaise: Number.isFinite(minPaise) ? minPaise : 0,
        maxPaise,
      },
    },
    offers,
    storeStats: {
      totalPublishedProducts: allStoreProds.length,
      availableProducts,
      totalCategories: categories.length,
      activeOffersCount: offers.length,
    },
    diagnostics: {
      totalStoreRecords: rawStoreDocs.length,
      excludedReasons,
    },
  };
}

async function buildStoreDetailPayload(params: {
  req: AuthenticatedRequest;
  key: string;
}) {
  const { req, key } = params;
  const shop = await assertDiscoverablePublicShop(key);

  const rawPin = req.query.pincode ?? req.query.pinCode;
  const pincode = rawPin ? String(rawPin).trim() : undefined;
  if (pincode && !/^\d{6}$/.test(pincode)) {
    throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
  }
  const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : undefined;

  if (req.user) {
    await User.updateOne(
      { _id: req.user._id },
      [
        {
          $set: {
            recentlyVisitedShopIds: {
              $slice: [
                {
                  $concatArrays: [
                    [shop._id],
                    {
                      $filter: {
                        input: { $ifNull: ['$recentlyVisitedShopIds', []] },
                        as: 'sid',
                        cond: { $ne: ['$$sid', shop._id] },
                      },
                    },
                  ],
                },
                8,
              ],
            },
          },
        },
      ]
    ).catch(() => undefined);
  }

  const evalInfo = evaluateShopEligibility(shop, pincode);
  const [summary, prodRes, reviews, creditFacility] = await Promise.all([
    buildStoreCatalogSummary({ shopId: shop._id, pincode }),
    queryProductsByLocation(
      {
        query: {
          ...req.query,
          ...(pincode ? { pincode } : {}),
          shopId: String(shop._id),
          mode: 'b2c',
        },
      },
      {
        ignoreSellerPincodeCheck: true,
        deliveryEligibleOverride: evalInfo.isServiceableForPincode,
      }
    ),
    Review.find({ targetType: 'shop', targetId: shop._id })
      .populate('authorId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(15)
      .lean(),
    req.user
      ? Promise.all([
          ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: req.user._id }).lean(),
          ShopkeeperCreditRequest.findOne({
            shopId: shop._id,
            customerId: req.user._id,
            status: { $in: ['pending', 'under_review', 'more_info_required'] },
          })
            .sort({ createdAt: -1 })
            .lean(),
        ]).then(([acct, openReq]) => ({ account: acct, openRequest: openReq }))
      : Promise.resolve(null),
  ]);

  const sanitizedShop = sanitizePublicShop(shop as Parameters<typeof sanitizePublicShop>[0], {
    pincode,
    lat,
    lng,
    eligibleProductCount: summary.storeStats.availableProducts,
  });

  logger.debug(
    {
      requestedStoreKey: key,
      resolvedShopId: String(shop._id),
      resolvedRetailerOwnerId: shop.ownerId ? String(shop.ownerId) : undefined,
      collectionQueried: 'products',
      totalStoreRecords: summary.diagnostics.totalStoreRecords,
      eligiblePublishedCount: summary.storeStats.totalPublishedProducts,
      availableProductsCount: summary.storeStats.availableProducts,
      excludedReasons: summary.diagnostics.excludedReasons,
      finalReturnedCount: prodRes.items.length,
    },
    'Customer storefront store-detail product query diagnostics'
  );

  return {
    shop: {
      ...sanitizedShop,
      isServiceableForPincode: evalInfo.isServiceableForPincode,
      creditPolicy: {
        creditEnabled: Boolean(shop.creditEnabled),
        creditPolicyText: shop.creditPolicyText || 'Interest-free monthly household Khata credit for verified shoppers.',
        creditMaxLimitPaise: shop.creditMaxLimitPaise ?? 5000000,
        creditMinOrderPaise: shop.creditMinOrderPaise ?? 0,
        creditMaxOrderPaise: shop.creditMaxOrderPaise ?? 2500000,
        creditDefaultTenureDays: shop.creditDefaultTenureDays ?? 15,
        creditDueDateRule: shop.creditDueDateRule || 'days_after_purchase',
        creditAllowPartialRepayment: shop.creditAllowPartialRepayment !== false,
        creditAllowCashRepayment: shop.creditAllowCashRepayment !== false,
        creditRequireDocs: Boolean(shop.creditRequireDocs),
      },
    },
    storeStats: {
      ...summary.storeStats,
      ratingAvg: sanitizedShop.ratingAvg,
      ratingCount: sanitizedShop.ratingCount,
    },
    customerCreditFacility: creditFacility,
    products: prodRes.items,
    pagination: prodRes.pagination,
    categories: summary.categories,
    facets: summary.facets,
    offers: summary.offers,
    reviews,
  };
}

router.get(
  '/shops/:idOrSlug',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payload = await buildStoreDetailPayload({ req, key: String(req.params.idOrSlug) });
    return ok(res, payload);
  })
);

router.get(
  '/stores/:idOrSlug',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payload = await buildStoreDetailPayload({ req, key: String(req.params.idOrSlug) });
    return ok(res, payload);
  })
);

router.get(
  ['/stores/:idOrSlug/categories', '/shops/:idOrSlug/categories'],
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await assertDiscoverablePublicShop(String(req.params.idOrSlug));
    const rawPin = req.query.pincode ?? req.query.pinCode;
    const pincode = rawPin ? String(rawPin).trim() : undefined;
    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }
    const summary = await buildStoreCatalogSummary({ shopId: shop._id, pincode });
    return ok(res, summary);
  })
);

router.get(
  ['/stores/:idOrSlug/products', '/stores/:idOrSlug/products/search', '/shops/:idOrSlug/products'],
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await assertDiscoverablePublicShop(String(req.params.idOrSlug));
    const rawPin = req.query.pincode ?? req.query.pinCode;
    const pincode = rawPin ? String(rawPin).trim() : undefined;
    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }
    const evalInfo = evaluateShopEligibility(shop, pincode);
    const [summary, prodRes] = await Promise.all([
      buildStoreCatalogSummary({ shopId: shop._id, pincode }),
      queryProductsByLocation(
        {
          query: {
            ...req.query,
            ...(pincode ? { pincode } : {}),
            shopId: String(shop._id),
            mode: 'b2c',
          },
        },
        {
          ignoreSellerPincodeCheck: true,
          deliveryEligibleOverride: evalInfo.isServiceableForPincode,
        }
      ),
    ]);
    const sanitizedShop = sanitizePublicShop(shop as Parameters<typeof sanitizePublicShop>[0], {
      pincode,
      eligibleProductCount: summary.storeStats.availableProducts,
    });
    logger.debug(
      {
        requestedStoreKey: String(req.params.idOrSlug),
        resolvedShopId: String(shop._id),
        resolvedRetailerOwnerId: shop.ownerId ? String(shop.ownerId) : undefined,
        collectionQueried: 'products',
        totalStoreRecords: summary.diagnostics.totalStoreRecords,
        eligiblePublishedCount: summary.storeStats.totalPublishedProducts,
        excludedReasons: summary.diagnostics.excludedReasons,
        finalReturnedCount: prodRes.items.length,
      },
      'Customer storefront /products query diagnostics'
    );
    return ok(res, {
      ...prodRes,
      shop: { ...sanitizedShop, isServiceableForPincode: evalInfo.isServiceableForPincode },
      categories: summary.categories,
      storeStats: {
        ...summary.storeStats,
        ratingAvg: sanitizedShop.ratingAvg,
        ratingCount: sanitizedShop.ratingCount,
      },
    });
  })
);

async function resolveEligibleSellerIds(
  sellerType: 'shop' | 'wholesaler' | 'all',
  pincode?: string,
  specificSellerId?: string
): Promise<{ sellerIds: unknown[] | null }> {
  if (!pincode) {
    return { sellerIds: specificSellerId ? [specificSellerId] : null };
  }
  if (!/^\d{6}$/.test(pincode)) {
    return { sellerIds: [] };
  }

  const eligibleIds: unknown[] = [];
  if (sellerType === 'shop' || sellerType === 'all') {
    const shops = await Shop.find(buildEligibleShopFilter({ pincode }))
      .select('_id')
      .lean();
    eligibleIds.push(...shops.map((s) => s._id));
  }
  if (sellerType === 'wholesaler' || sellerType === 'all') {
    const wholesalers = await Wholesaler.find({
      approvalStatus: 'approved',
      serviceablePincodes: pincode,
    })
      .select('_id')
      .lean();
    eligibleIds.push(...wholesalers.map((w) => w._id));
  }

  if (specificSellerId) {
    const matches = eligibleIds.filter((id) => String(id) === specificSellerId);
    return { sellerIds: matches };
  }
  return { sellerIds: eligibleIds };
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeUnitList(raw: unknown): string[] {
  if (!raw) return [];
  const alias: Record<string, string> = {
    gram: 'g',
    grams: 'g',
    litre: 'l',
    liter: 'l',
    litres: 'l',
    liters: 'l',
    millilitre: 'ml',
    milliliter: 'ml',
  };
  return String(raw)
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .map((u) => alias[u] || u)
    .filter(Boolean);
}

async function buildProductSearchOrClause(search: string) {
  const safe = escapeRegex(search);
  const regex = { $regex: safe, $options: 'i' };
  const matchingCats = await Category.find({
    isActive: true,
    $or: [{ name: regex }, { 'nameI18n.en': regex }, { 'nameI18n.hi': regex }, { slug: regex }],
  })
    .select('_id')
    .lean();
  const catIds = matchingCats.map((c) => c._id);
  const orList: Record<string, unknown>[] = [
    { name: regex },
    { 'nameI18n.en': regex },
    { 'nameI18n.hi': regex },
    { brand: regex },
    { subcategory: regex },
    { description: regex },
    { sku: regex },
    { barcode: regex },
  ];
  if (catIds.length > 0) {
    orList.push({ categoryId: { $in: catIds } });
  }
  return orList;
}

router.get(
  '/products/autocomplete',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const rawMode = String(req.query.mode || 'b2c');
    const mode = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;
    if (!q) return ok(res, []);

    const filter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      $or: await buildProductSearchOrClause(q),
    };
    if (mode !== 'all') {
      filter.sellerType = mode;
    }

    const { sellerIds } = await resolveEligibleSellerIds(mode, pincode, shopId);
    if (sellerIds !== null) {
      filter.sellerId = { $in: sellerIds };
    }

    const items = await Product.find(filter)
      .populate('categoryId', 'name nameI18n slug')
      .select('name nameI18n brand packSize unit mrpPaise sellingPricePaise wholesalePricePaise images sellerType sellerId isBestSeller ratingAvg')
      .limit(10)
      .lean();

    const invList = await Inventory.find({ productId: { $in: items.map((i) => i._id) } }).lean();
    const invMap = new Map(invList.map((i) => [`${i.sellerId}:${i.productId}`, i.availableStock]));

    return ok(
      res,
      items.map((p) => ({
        ...p,
        availableStock: invMap.get(`${p.sellerId}:${p._id}`) ?? 0,
        discountPct: calculateDiscountPct(
          p.mrpPaise,
          p.sellerType === 'wholesaler' ? p.wholesalePricePaise ?? p.sellingPricePaise : p.sellingPricePaise
        ),
      }))
    );
  })
);

router.get(
  '/products/suggestions',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const rawMode = String(req.query.mode || 'b2c');
    const mode = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;

    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }

    const inactiveMasterIds = await MasterProduct.distinct('_id', {
      $or: [
        { isActive: false },
        { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
      ],
    });
    const baseFilter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      ...(inactiveMasterIds.length > 0 ? { masterProductId: { $nin: inactiveMasterIds } } : {}),
    };
    if (mode !== 'all') baseFilter.sellerType = mode;

    const { sellerIds } = await resolveEligibleSellerIds(mode, pincode, shopId);
    if (sellerIds !== null) {
      baseFilter.sellerId = { $in: sellerIds };
    }

    const searchFilter = q ? { ...baseFilter, $or: await buildProductSearchOrClause(q) } : baseFilter;

    const [matches, totalMatches, trendingRaw, catDocs] = await Promise.all([
      q
        ? Product.find(searchFilter)
            .populate('categoryId', 'name nameI18n slug')
            .select('name nameI18n brand packSize unit mrpPaise sellingPricePaise wholesalePricePaise images sellerType sellerId ratingAvg')
            .sort({ isBestSeller: -1, ratingAvg: -1 })
            .limit(8)
            .lean()
        : Promise.resolve([]),
      q ? Product.countDocuments(searchFilter) : Promise.resolve(0),
      Product.find(baseFilter)
        .populate('categoryId', 'name nameI18n slug')
        .select('name nameI18n brand packSize unit mrpPaise sellingPricePaise wholesalePricePaise images sellerType sellerId isBestSeller ratingAvg')
        .sort({ isBestSeller: -1, isFeatured: -1, ratingAvg: -1 })
        .limit(8)
        .lean(),
      q
        ? Category.find({
            isActive: true,
            $or: [{ name: { $regex: escapeRegex(q), $options: 'i' } }, { 'nameI18n.hi': { $regex: escapeRegex(q), $options: 'i' } }],
          })
            .select('name nameI18n slug')
            .limit(5)
            .lean()
        : Category.find({ isActive: true }).sort({ displayOrder: 1 }).select('name nameI18n slug').limit(8).lean(),
    ]);

    const allIds = [...matches, ...trendingRaw].map((p) => p._id);
    const invList = allIds.length > 0 ? await Inventory.find({ productId: { $in: allIds } }).lean() : [];
    const invMap = new Map(invList.map((i) => [`${i.sellerId}:${i.productId}`, i.availableStock]));

    const enrichMini = (p: (typeof trendingRaw)[number]) => ({
      ...p,
      availableStock: invMap.get(`${p.sellerId}:${p._id}`) ?? 0,
      discountPct: calculateDiscountPct(
        p.mrpPaise,
        p.sellerType === 'wholesaler' ? p.wholesalePricePaise ?? p.sellingPricePaise : p.sellingPricePaise
      ),
    });

    const popularSet = new Set<string>();
    for (const c of catDocs) {
      if (c.name) popularSet.add(c.name.split('&')[0].trim());
    }
    for (const p of trendingRaw) {
      if (p.brand) popularSet.add(p.brand);
      if (popularSet.size >= 10) break;
    }

    return ok(res, {
      items: matches.map(enrichMini),
      totalMatches,
      trendingProducts: trendingRaw.slice(0, 6).map(enrichMini),
      matchingCategories: catDocs,
      popularSearches: Array.from(popularSet).slice(0, 8),
    });
  })
);

router.get(
  '/products/filters-meta',
  asyncHandler(async (req, res) => {
    const rawMode = String(req.query.mode || 'b2c');
    const mode = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;

    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }

    const inactiveMasterIds = await MasterProduct.distinct('_id', {
      $or: [
        { isActive: false },
        { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
      ],
    });
    const baseFilter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      ...(inactiveMasterIds.length > 0 ? { masterProductId: { $nin: inactiveMasterIds } } : {}),
    };
    if (mode !== 'all') baseFilter.sellerType = mode;
    const { sellerIds } = await resolveEligibleSellerIds(mode, pincode, shopId);
    if (sellerIds !== null) {
      baseFilter.sellerId = { $in: sellerIds };
    }

    const priceField = mode === 'wholesaler' ? 'wholesalePricePaise' : 'sellingPricePaise';
    const [categories, brands, subcategories, units, priceStats, totalProducts] = await Promise.all([
      Category.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      Product.distinct('brand', baseFilter),
      Product.distinct('subcategory', { ...baseFilter, subcategory: { $nin: [null, ''] } }),
      Product.distinct('unit', baseFilter),
      Product.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: null,
            minPaise: { $min: `$${priceField}` },
            maxPaise: { $max: `$${priceField}` },
          },
        },
      ]),
      Product.countDocuments(baseFilter),
    ]);

    return ok(res, {
      categories,
      brands: (brands as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
      subcategories: (subcategories as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
      units: (units as string[]).filter(Boolean),
      priceBounds: {
        minPaise: priceStats[0]?.minPaise ?? 0,
        maxPaise: priceStats[0]?.maxPaise ?? 200000,
      },
      totalProducts,
    });
  })
);

async function queryProductsByLocation(
  req: { query: Record<string, unknown> },
  opts?: { ignoreSellerPincodeCheck?: boolean; deliveryEligibleOverride?: boolean }
) {
  const { page, limit, skip } = parsePagination(req.query);
  const rawMode = String(req.query.mode || 'b2c');
  const sellerType: 'shop' | 'wholesaler' | 'all' =
    rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
  const rawPin = req.query.pincode ?? req.query.pinCode;
  const pincode = rawPin ? String(rawPin).trim() : undefined;
  const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
  const categorySlug = req.query.categorySlug ? String(req.query.categorySlug).trim() : undefined;
  const categorySlugs = req.query.categorySlugs
    ? String(req.query.categorySlugs)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const subcategory = req.query.subcategory ? String(req.query.subcategory).trim() : undefined;
  const sellerId = req.query.sellerId ? String(req.query.sellerId) : req.query.shopId ? String(req.query.shopId) : undefined;
  const brand = req.query.brand ? String(req.query.brand).trim() : undefined;
  const brandsParam = req.query.brands
    ? String(req.query.brands)
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean)
    : [];
  const unitsParam = normalizeUnitList(req.query.units || req.query.unit);
  const search = req.query.search
    ? String(req.query.search).trim()
    : req.query.q
    ? String(req.query.q).trim()
    : undefined;
  const minPricePaise = req.query.minPricePaise !== undefined && req.query.minPricePaise !== '' ? Number(req.query.minPricePaise) : undefined;
  const maxPricePaise = req.query.maxPricePaise !== undefined && req.query.maxPricePaise !== '' ? Number(req.query.maxPricePaise) : undefined;
  const minDiscountPct = req.query.minDiscountPct !== undefined && req.query.minDiscountPct !== '' ? Number(req.query.minDiscountPct) : undefined;
  const minRating = req.query.minRating !== undefined && req.query.minRating !== '' ? Number(req.query.minRating) : undefined;
  const rawAvailability = String(req.query.availability || '');
  const inStockOnly = req.query.inStockOnly === 'true' || rawAvailability === 'in_stock' || rawAvailability === 'deliverable';
  const outOfStockOnly = rawAvailability === 'out_of_stock';
  const bestSeller = req.query.bestSeller === 'true';
  const featured = req.query.featured === 'true';
  const sortKey = String(req.query.sort || 'popular');

  if (pincode && !/^\d{6}$/.test(pincode)) {
    throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
  }

  const inactiveMasterIds = await MasterProduct.distinct('_id', {
    $or: [
      { isActive: false },
      { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval'] } },
    ],
  });
  const filter = buildCustomerVisibleProductFilter({
    sellerType,
    inactiveMasterIds,
  });

  const effectiveSellerPin = opts?.ignoreSellerPincodeCheck ? undefined : pincode;
  const { sellerIds } = await resolveEligibleSellerIds(sellerType, effectiveSellerPin, sellerId);
  if (sellerIds !== null) {
    filter.sellerId = {
      $in: sellerIds.map((id) =>
        typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : id
      ),
    };
  }

  if (categoryId) {
    filter.categoryId = mongoose.Types.ObjectId.isValid(categoryId) ? new mongoose.Types.ObjectId(categoryId) : categoryId;
  }
  const combinedSlugs = [...(categorySlug ? [categorySlug] : []), ...categorySlugs];
  if (combinedSlugs.length > 0) {
    const cats = await Category.find({ slug: { $in: combinedSlugs } }).select('_id').lean();
    if (cats.length > 0) {
      filter.categoryId = cats.length === 1 ? cats[0]._id : { $in: cats.map((c) => c._id) };
    } else {
      filter.categoryId = { $in: [] };
    }
  }
  if (subcategory) {
    const matchedSubCats = await Category.find({
      isActive: true,
      $or: [
        { slug: subcategory.toLowerCase() },
        { name: { $regex: `^${escapeRegex(subcategory)}$`, $options: 'i' } },
      ],
    })
      .select('_id')
      .lean();
    if (matchedSubCats.length > 0) {
      filter.$and = [
        ...(Array.isArray(filter.$and) ? (filter.$and as Record<string, unknown>[]) : []),
        {
          $or: [
            { categoryId: { $in: matchedSubCats.map((c) => c._id) } },
            { subcategoryId: { $in: matchedSubCats.map((c) => c._id) } },
            { subcategory: { $regex: `^${escapeRegex(subcategory)}$`, $options: 'i' } },
          ],
        },
      ];
    } else {
      filter.subcategory = { $regex: `^${escapeRegex(subcategory)}$`, $options: 'i' };
    }
  }
  const combinedBrands = [...(brand ? [brand] : []), ...brandsParam];
  if (combinedBrands.length === 1) {
    filter.brand = { $regex: `^${escapeRegex(combinedBrands[0])}$`, $options: 'i' };
  } else if (combinedBrands.length > 1) {
    filter.brand = { $in: combinedBrands.map((b) => new RegExp(`^${escapeRegex(b)}$`, 'i')) };
  }
  if (unitsParam.length > 0) {
    filter.unit = { $in: unitsParam };
  }
  if (minRating !== undefined && !Number.isNaN(minRating) && minRating > 0) {
    filter.ratingAvg = { $gte: minRating };
  }
  if (bestSeller) filter.isBestSeller = true;
  if (featured) filter.isFeatured = true;
  if (search) {
    filter.$or = await buildProductSearchOrClause(search);
  }

  const priceField = sellerType === 'wholesaler' ? 'wholesalePricePaise' : 'sellingPricePaise';
  if ((minPricePaise !== undefined && !Number.isNaN(minPricePaise)) || (maxPricePaise !== undefined && !Number.isNaN(maxPricePaise))) {
    filter[priceField] = {
      ...(minPricePaise !== undefined && !Number.isNaN(minPricePaise) ? { $gte: minPricePaise } : {}),
      ...(maxPricePaise !== undefined && !Number.isNaN(maxPricePaise) ? { $lte: maxPricePaise } : {}),
    };
  }

  if (minDiscountPct !== undefined && !Number.isNaN(minDiscountPct) && minDiscountPct > 0) {
    filter.mrpPaise = { $gt: 0 };
    filter.$expr = {
      $gte: [
        {
          $divide: [
            { $subtract: ['$mrpPaise', { $ifNull: [`$${priceField}`, '$sellingPricePaise'] }] },
            '$mrpPaise',
          ],
        },
        minDiscountPct / 100,
      ],
    };
  }

  if (inStockOnly || outOfStockOnly) {
    const invScopeFilter: Record<string, unknown> = { availableStock: { $gt: 0 } };
    if (sellerIds !== null) {
      invScopeFilter.sellerId = { $in: sellerIds };
    }
    const inStockIds = await Inventory.distinct('productId', invScopeFilter);
    filter._id = inStockOnly ? { $in: inStockIds } : { $nin: inStockIds };
  }

  let sortObj: Record<string, 1 | -1> = { isBestSeller: -1, ratingAvg: -1, createdAt: -1, _id: 1 };
  if (sortKey === 'popularity') sortObj = { ratingCount: -1, isBestSeller: -1, ratingAvg: -1, _id: 1 };
  if (sortKey === 'price_asc') sortObj = { [priceField]: 1, createdAt: -1, _id: 1 };
  if (sortKey === 'price_desc') sortObj = { [priceField]: -1, createdAt: -1, _id: 1 };
  if (sortKey === 'rating') sortObj = { ratingAvg: -1, ratingCount: -1, _id: 1 };
  if (sortKey === 'newest') sortObj = { createdAt: -1, _id: 1 };

  const fetchTypedPage = () =>
    Product.find(filter)
      .populate('categoryId', 'name nameI18n slug')
      .populate('masterProductId', 'name nameI18n images description attributes variants packagingType taxClass status isActive')
      .sort(sortObj)
      .skip(skip)
      .limit(limit)
      .lean();
  let items: Awaited<ReturnType<typeof fetchTypedPage>> = [];
  let total = 0;

  if (sortKey === 'discount') {
    const [aggResult, countResult] = await Promise.all([
      Product.aggregate([
        { $match: filter },
        {
          $addFields: {
            effectivePrice: { $ifNull: [`$${priceField}`, '$sellingPricePaise'] },
          },
        },
        {
          $addFields: {
            computedDiscountPct: {
              $cond: [
                { $gt: ['$mrpPaise', 0] },
                { $divide: [{ $subtract: ['$mrpPaise', '$effectivePrice'] }, '$mrpPaise'] },
                0,
              ],
            },
          },
        },
        { $sort: { computedDiscountPct: -1, isBestSeller: -1, createdAt: -1, _id: 1 } },
        { $skip: skip },
        { $limit: limit },
        { $project: { _id: 1 } },
      ]),
      Product.countDocuments(filter),
    ]);
    const orderedIds = aggResult.map((r) => r._id);
    const docs = orderedIds.length
      ? await Product.find({ _id: { $in: orderedIds } })
          .populate('categoryId', 'name nameI18n slug')
          .populate('masterProductId', 'name nameI18n images description attributes variants packagingType taxClass status isActive')
          .lean()
      : [];
    const docMap = new Map(docs.map((d) => [String(d._id), d]));
    items = orderedIds.map((id) => docMap.get(String(id))).filter((d): d is NonNullable<typeof d> => Boolean(d));
    total = countResult;
  } else {
    const [docs, countResult] = await Promise.all([fetchTypedPage(), Product.countDocuments(filter)]);
    items = docs;
    total = countResult;
  }

  const productIds = items.map((i) => i._id);
  const shopSellerIds = items.filter((i) => i.sellerType === 'shop').map((i) => i.sellerId);
  const wholesalerSellerIds = items.filter((i) => i.sellerType === 'wholesaler').map((i) => i.sellerId);

  const [inventories, slabs, shops, wholesalers, catSettings] = await Promise.all([
    Inventory.find({ productId: { $in: productIds } }).lean(),
    wholesalerSellerIds.length > 0
      ? QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean()
      : Promise.resolve([]),
    shopSellerIds.length > 0
      ? Shop.find({ _id: { $in: shopSellerIds } }).select('name slug estimatedDeliveryMins ratingAvg serviceablePincodes').lean()
      : Promise.resolve([]),
    wholesalerSellerIds.length > 0
      ? Wholesaler.find({ _id: { $in: wholesalerSellerIds } })
          .select('companyName slug dispatchTimeHours ratingAvg serviceablePincodes pincode')
          .lean()
      : Promise.resolve([]),
    CatalogueSettings.findOne({ key: 'default' }).select('allowSellerCustomImages').lean(),
  ]);
  const allowCustomImg = catSettings?.allowSellerCustomImages !== false;

  const invMap = new Map(inventories.map((i) => [`${i.sellerId}:${i.productId}`, i]));
  const shopMap = new Map(shops.map((s) => [String(s._id), s]));
  const wholeMap = new Map(wholesalers.map((w) => [String(w._id), w]));

  const enriched = items.map((p) => {
    const inv = invMap.get(`${p.sellerId}:${p._id}`);
    const sellerInfo = p.sellerType === 'shop' ? shopMap.get(String(p.sellerId)) : wholeMap.get(String(p.sellerId));
    const mp = p.masterProductId as unknown as {
      images?: string[];
      gallery?: string[];
      description?: string;
      attributes?: Record<string, string>;
      variants?: unknown[];
      packagingType?: string;
      taxClass?: string;
    } | null;
    const mrpPaise = Number(p.mrpPaise || 0);
    const sellingPricePaise = Number(p.sellingPricePaise || 0);
    const wholesalePricePaise = p.wholesalePricePaise !== undefined ? Number(p.wholesalePricePaise) : undefined;
    const retailEff =
      p.sellerType === 'wholesaler'
        ? null
        : computeRetailerProductEffectivePrice({ product: p as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'] });
    const displayPrice =
      p.sellerType === 'wholesaler'
        ? wholesalePricePaise ?? sellingPricePaise
        : retailEff?.effectivePricePaise ?? sellingPricePaise;
    const mergedImages = resolveProductDisplayImages({
      product: p as unknown as Parameters<typeof resolveProductDisplayImages>[0]['product'],
      masterProduct: mp as unknown as Parameters<typeof resolveProductDisplayImages>[0]['masterProduct'],
      allowSellerCustomImages: allowCustomImg,
    });
    const normalizedVariants = (p.variants || [])
      .filter((v) => v.status !== 'inactive' && v.isAvailableForOrder !== false)
      .map((v) => {
        const vRetailEff =
          p.sellerType === 'wholesaler'
            ? null
            : computeRetailerProductEffectivePrice({
                product: p as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'],
                variant: v as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['variant'],
              });
        const vSell =
          p.sellerType === 'wholesaler'
            ? Number(v.wholesalePricePaise || wholesalePricePaise || sellingPricePaise)
            : vRetailEff?.effectivePricePaise ?? Number(v.sellingPricePaise ?? v.wholesalePricePaise ?? sellingPricePaise);
        const vMrp = Number(v.mrpPaise || mrpPaise || vSell);
        return {
          variantId: v.variantId,
          label: v.label,
          sku: v.sku,
          barcode: v.barcode,
          unit: v.unit || p.unit,
          packSize: v.packSize || p.packSize,
          packagingType: v.packagingType || p.packagingType,
          attributes: v.attributes || {},
          mrpPaise: vMrp,
          sellingPricePaise: vSell,
          baseSellingPricePaise: vRetailEff?.baseSellingPricePaise ?? vSell,
          appliedDiscountName: vRetailEff?.appliedDiscountName || null,
          wholesalePricePaise: Number(v.wholesalePricePaise || vSell),
          discountPct: calculateDiscountPct(vMrp, vSell),
          stockQty: v.stockQty && v.stockQty > 0 ? v.stockQty : inv?.availableStock ?? 0,
          imageUrl: v.imageUrl || mergedImages[0],
          status: v.status,
          unitPriceDisplay: computeUnitPriceDisplay({
            sellingPricePaise: vSell,
            packSize: v.packSize || p.packSize,
            unit: v.unit || p.unit,
          }),
        };
      });
    return sanitizePublicProductView({
      ...p,
      sellingPricePaise: p.sellerType === 'wholesaler' ? p.sellingPricePaise : displayPrice,
      baseSellingPricePaise: retailEff?.baseSellingPricePaise ?? p.sellingPricePaise,
      appliedDiscountName: retailEff?.appliedDiscountName || null,
      unitPriceDisplay: computeUnitPriceDisplay({
        sellingPricePaise: displayPrice,
        netQuantityValue: Number((p as unknown as Record<string, unknown>).netQuantityValue || 0) || undefined,
        netQuantityUnit: (p as unknown as Record<string, unknown>).netQuantityUnit as string | undefined,
        packSize: p.packSize,
        unit: p.unit,
      }),
      ...(opts?.deliveryEligibleOverride !== undefined
        ? { deliveryEligible: opts.deliveryEligibleOverride }
        : {}),
      images: mergedImages,
      description: p.description || mp?.description || '',
      attributes: (p.attributes && Object.keys(p.attributes).length > 0 ? p.attributes : mp?.attributes) || {},
      variants: normalizedVariants,
      masterVariants: mp?.variants || [],
      packagingType: p.packagingType || mp?.packagingType,
      taxClass: p.taxClass || mp?.taxClass,
      discountPct: calculateDiscountPct(mrpPaise, displayPrice),
      availableStock: inv?.availableStock ?? 0,
      sellerInfo: sellerInfo || null,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
    });
  });

  const facetFilter: Record<string, unknown> = { isActive: true, moderationStatus: 'approved' };
  if (sellerType !== 'all') facetFilter.sellerType = sellerType;
  if (filter.sellerId) facetFilter.sellerId = filter.sellerId;
  const [brands, subcategories, units, priceStats] = await Promise.all([
    Product.distinct('brand', facetFilter),
    Product.distinct('subcategory', { ...facetFilter, subcategory: { $nin: [null, ''] } }),
    Product.distinct('unit', facetFilter),
    Product.aggregate([
      { $match: facetFilter },
      {
        $group: {
          _id: null,
          minPaise: { $min: `$${priceField}` },
          maxPaise: { $max: `$${priceField}` },
        },
      },
    ]),
  ]);

  return {
    items: enriched,
    brands: (brands as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    subcategories: (subcategories as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    units: (units as string[]).filter(Boolean),
    priceBounds: {
      minPaise: priceStats[0]?.minPaise ?? 0,
      maxPaise: priceStats[0]?.maxPaise ?? 200000,
    },
    pincode: pincode || null,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}

router.get(
  '/products/featured',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const rawPin = req.query.pincode ?? req.query.pinCode;
    return ok(
      res,
      await queryProductsByLocation({
        query: {
          ...req.query,
          ...(rawPin ? { pincode: rawPin } : {}),
          featured: 'true',
        },
      })
    );
  })
);

router.get(
  '/products/search',
  optionalAuth,
  asyncHandler(async (req, res) => {
    return ok(res, await queryProductsByLocation(req as unknown as { query: Record<string, unknown> }));
  })
);

router.get(
  '/products',
  optionalAuth,
  asyncHandler(async (req, res) => {
    return ok(res, await queryProductsByLocation(req as unknown as { query: Record<string, unknown> }));
  })
);

router.get(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    if (pincode && !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
    }

    const product = await Product.findById(req.params.id)
      .populate('categoryId', 'name nameI18n slug')
      .populate('subcategoryId', 'name nameI18n slug')
      .populate(
        'masterProductId',
        'name nameI18n images gallery description shortDescription attributes variants packagingType taxClass manufacturer countryOfOrigin shelfLife storageInstructions status isActive'
      )
      .lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const masterPop = product.masterProductId as unknown as {
      _id?: mongoose.Types.ObjectId | string;
      images?: string[];
      gallery?: string[];
      description?: string;
      shortDescription?: string;
      attributes?: Record<string, string>;
      variants?: unknown[];
      packagingType?: string;
      taxClass?: string;
      manufacturer?: string;
      countryOfOrigin?: string;
      shelfLife?: string;
      storageInstructions?: string;
      status?: string;
      isActive?: boolean;
    } | null;
    if (masterPop) {
      const mergedImgs = Array.from(
        new Set([
          ...(product.primaryImageUrl ? [product.primaryImageUrl] : []),
          ...(product.images || []),
          ...(masterPop.images || []),
          ...(masterPop.gallery || []),
        ].filter(Boolean))
      );
      product.images = mergedImgs;
      if (!product.description && masterPop.description) product.description = masterPop.description;
      if ((!product.attributes || Object.keys(product.attributes).length === 0) && masterPop.attributes) {
        product.attributes = masterPop.attributes;
      }
      if (!product.packagingType && masterPop.packagingType) product.packagingType = masterPop.packagingType;
      if (!product.taxClass && masterPop.taxClass) product.taxClass = masterPop.taxClass;
    }
    const masterDeactivated = Boolean(
      masterPop &&
        (masterPop.isActive === false ||
          ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'].includes(
            String(masterPop.status || '')
          ))
    );

    const [inv, slabs, reviews, seller] = await Promise.all([
      Inventory.findOne({ sellerId: product.sellerId, productId: product._id }).lean(),
      QuantityPriceSlab.find({ productId: product._id }).sort({ minQty: 1 }).lean(),
      Review.find({ targetType: 'product', targetId: product._id })
        .populate('authorId', 'fullName')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      product.sellerType === 'shop'
        ? Shop.findById(product.sellerId).lean()
        : Wholesaler.findById(product.sellerId).lean(),
    ]);

    const sellerPins = (seller as { serviceablePincodes?: string[] } | null)?.serviceablePincodes || [];
    const sellerApproved = (seller as { approvalStatus?: string } | null)?.approvalStatus === 'approved';
    const prodEligibility = isRetailerProductCustomerEligible({
      product: product as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['product'],
      masterProduct: masterPop as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['masterProduct'],
    });
    const isAvailable =
      prodEligibility.eligible &&
      Boolean(seller && sellerApproved) &&
      (!pincode ||
        (product.sellerType === 'shop'
          ? doesShopServePincode(seller as any, pincode)
          : sellerPins.includes(pincode)));

    const deliveryAvailability = {
      pincode: pincode || null,
      isAvailable,
      message: !prodEligibility.eligible
        ? prodEligibility.reason || 'This product is currently unavailable in the marketplace catalogue.'
        : !pincode
        ? 'Select a delivery pincode to verify delivery availability.'
        : isAvailable
        ? `Delivery available to pincode ${pincode}`
        : 'Sorry! This product is currently unavailable for delivery to your pincode.',
      dispatchTimeHours: (seller as { dispatchTimeHours?: number } | null)?.dispatchTimeHours ?? undefined,
      estimatedDeliveryMins: (seller as { estimatedDeliveryMins?: number } | null)?.estimatedDeliveryMins ?? undefined,
    };

    // Related products strictly filtered to customer pincode and active master catalogue
    const inactiveMasterIds = await MasterProduct.distinct('_id', {
      $or: [
        { isActive: false },
        { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
      ],
    });
    const { sellerIds: relatedSellerIds } = await resolveEligibleSellerIds(product.sellerType, pincode);
    const relatedFilter: Record<string, unknown> = {
      _id: { $ne: product._id },
      categoryId: product.categoryId,
      sellerType: product.sellerType,
      isActive: true,
      moderationStatus: 'approved',
      ...(inactiveMasterIds.length > 0 ? { masterProductId: { $nin: inactiveMasterIds } } : {}),
    };
    if (relatedSellerIds !== null) {
      relatedFilter.sellerId = { $in: relatedSellerIds };
    }
    const relatedProductsRaw = await Product.find(relatedFilter).populate('categoryId', 'name slug').limit(4).lean();
    const relInvRows =
      relatedProductsRaw.length > 0
        ? await Inventory.find({ productId: { $in: relatedProductsRaw.map((rp) => rp._id) } }).lean()
        : [];
    const relInvMap = new Map(relInvRows.map((i) => [`${i.sellerId}:${i.productId}`, i.availableStock]));
    const relatedProducts = relatedProductsRaw.map((rp) => ({
      ...rp,
      discountPct: calculateDiscountPct(
        rp.mrpPaise,
        rp.sellerType === 'wholesaler' ? rp.wholesalePricePaise ?? rp.sellingPricePaise : rp.sellingPricePaise
      ),
      availableStock: relInvMap.get(`${rp.sellerId}:${rp._id}`) ?? 0,
    }));

    const siblingVariants = await Product.find({
      _id: { $ne: product._id },
      sellerId: product.sellerId,
      sellerType: product.sellerType,
      isActive: true,
      moderationStatus: 'approved',
      brand: product.brand,
      categoryId: product.categoryId,
    })
      .select('name packSize unit sellingPricePaise wholesalePricePaise mrpPaise images sku barcode')
      .limit(8)
      .lean();

    const detailSettings = await CatalogueSettings.findOne({ key: 'default' }).select('allowSellerCustomImages').lean();
    product.images = resolveProductDisplayImages({
      product: product as unknown as Parameters<typeof resolveProductDisplayImages>[0]['product'],
      masterProduct: masterPop as unknown as Parameters<typeof resolveProductDisplayImages>[0]['masterProduct'],
      allowSellerCustomImages: detailSettings?.allowSellerCustomImages !== false,
    });
    const baseAvailStock = inv?.availableStock ?? 0;
    const retailDetailEff =
      product.sellerType === 'wholesaler'
        ? null
        : computeRetailerProductEffectivePrice({
            product: product as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'],
          });
    const embeddedVariants = (product.variants || [])
      .filter((v) => v.status !== 'inactive' && v.isAvailableForOrder !== false)
      .map((v) => {
        const vRetailEff =
          product.sellerType === 'wholesaler'
            ? null
            : computeRetailerProductEffectivePrice({
                product: product as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'],
                variant: v as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['variant'],
              });
        const vSell =
          product.sellerType === 'wholesaler'
            ? Number(v.wholesalePricePaise || product.wholesalePricePaise || product.sellingPricePaise)
            : vRetailEff?.effectivePricePaise ?? Number(v.sellingPricePaise ?? v.wholesalePricePaise ?? product.sellingPricePaise);
        const vMrp = Number(v.mrpPaise || product.mrpPaise || vSell);
        return {
          variantId: v.variantId,
          label: v.label,
          sku: v.sku,
          barcode: v.barcode || product.barcode,
          unit: v.unit || product.unit,
          packSize: v.packSize || product.packSize,
          packagingType: v.packagingType || product.packagingType,
          attributes: v.attributes || {},
          mrpPaise: vMrp,
          sellingPricePaise: vSell,
          baseSellingPricePaise: vRetailEff?.baseSellingPricePaise ?? vSell,
          appliedDiscountName: vRetailEff?.appliedDiscountName || null,
          wholesalePricePaise: Number(v.wholesalePricePaise || vSell),
          discountPct: calculateDiscountPct(vMrp, vSell),
          stockQty: v.stockQty && v.stockQty > 0 ? v.stockQty : baseAvailStock,
          imageUrl: v.imageUrl || product.images?.[0],
          status: v.status,
        };
      });

    const effSellPrice =
      product.sellerType === 'wholesaler'
        ? product.wholesalePricePaise ?? product.sellingPricePaise
        : retailDetailEff?.effectivePricePaise ?? product.sellingPricePaise;

    let otherRetailerOffers: Array<Record<string, unknown>> = [];
    if (product.masterProductId && product.sellerType === 'shop') {
      const offerShopFilter = buildEligibleShopFilter({ pincode });
      const eligibleOtherShops = await Shop.find(offerShopFilter)
        .select('_id name slug estimatedDeliveryMins minOrderPaise serviceablePincodes pincode serviceAreaConfigs')
        .lean();
      const eligibleShopMap = new Map(eligibleOtherShops.map((s) => [String(s._id), s]));
      if (eligibleShopMap.size > 0) {
        const siblingSellerProds = await Product.find({
          masterProductId: masterPop?._id || product.masterProductId,
          sellerType: 'shop',
          sellerId: { $in: Array.from(eligibleShopMap.keys()) },
          isActive: true,
          moderationStatus: 'approved',
          approvalStatus: { $nin: ['rejected', 'draft', 'pending', 'pending_approval', 'submitted'] },
        })
          .select('sellerId mrpPaise sellingPricePaise packSize unit variants storeDiscount')
          .lean();
        const offerInv = siblingSellerProds.length
          ? await Inventory.find({ productId: { $in: siblingSellerProds.map((sp) => sp._id) } })
              .select('productId availableStock')
              .lean()
          : [];
        const offerInvMap = new Map(offerInv.map((i) => [String(i.productId), i.availableStock]));
        otherRetailerOffers = siblingSellerProds
          .map((sp) => {
            const st = eligibleShopMap.get(String(sp.sellerId));
            if (!st) return null;
            const eff = computeRetailerProductEffectivePrice({
              product: sp as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'],
            });
            return {
              productId: String(sp._id),
              sellerId: String(sp.sellerId),
              sellerName: st.name,
              sellerSlug: st.slug,
              estimatedDeliveryMins: st.estimatedDeliveryMins || 25,
              mrpPaise: sp.mrpPaise,
              sellingPricePaise: eff.effectivePricePaise,
              discountPct: calculateDiscountPct(sp.mrpPaise, eff.effectivePricePaise),
              packSize: sp.packSize,
              unit: sp.unit,
              availableStock: offerInvMap.get(String(sp._id)) ?? 0,
              isCurrent: String(sp._id) === String(product._id),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .sort((a, b) => Number(a.sellingPricePaise) - Number(b.sellingPricePaise));
      }
    }

    return ok(res, {
      product: sanitizePublicProductView({
        ...product,
        sellingPricePaise: product.sellerType === 'wholesaler' ? product.sellingPricePaise : effSellPrice,
        baseSellingPricePaise: retailDetailEff?.baseSellingPricePaise ?? product.sellingPricePaise,
        appliedDiscountName: retailDetailEff?.appliedDiscountName || null,
        unitPriceDisplay: computeUnitPriceDisplay({
          sellingPricePaise: effSellPrice,
          netQuantityValue: Number((product as Record<string, any>).netQuantityValue || 0) || undefined,
          netQuantityUnit: (product as Record<string, any>).netQuantityUnit,
          packSize: product.packSize,
          unit: product.unit,
        }),
        variants: embeddedVariants,
        manufacturer: (product as Record<string, any>).manufacturerName || masterPop?.manufacturer,
        countryOfOrigin: (product as Record<string, any>).countryOfOrigin || masterPop?.countryOfOrigin,
        shelfLife: (product as Record<string, any>).shelfLife || masterPop?.shelfLife,
        storageInstructions: (product as Record<string, any>).storageInstructions || masterPop?.storageInstructions,
        discountPct: calculateDiscountPct(product.mrpPaise, effSellPrice),
        availableStock: baseAvailStock,
      }),
      variants: siblingVariants,
      productVariants: embeddedVariants,
      otherRetailerOffers,
      slabs,
      seller,
      reviews,
      deliveryAvailability,
      relatedProducts,
    });
  })
);

router.post(
  '/reviews',
  authenticate,
  validate(
    z.object({
      targetType: z.enum(['product', 'shop', 'wholesaler']),
      targetId: z.string(),
      orderId: z.string().optional(),
      rating: z.number().int().min(1).max(5),
      comment: z.string().max(1000).default(''),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const review = await Review.create({
      authorId: req.user!._id,
      ...req.body,
    });
    const stats = await Review.aggregate([
      { $match: { targetType: req.body.targetType, targetId: review.targetId } },
      { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]);
    if (stats[0]) {
      const avg = Number(stats[0].avg.toFixed(2));
      const count = stats[0].count;
      if (req.body.targetType === 'product') {
        await Product.updateOne({ _id: review.targetId }, { ratingAvg: avg, ratingCount: count });
      } else if (req.body.targetType === 'shop') {
        await Shop.updateOne({ _id: review.targetId }, { ratingAvg: avg, ratingCount: count });
      } else {
        await Wholesaler.updateOne({ _id: review.targetId }, { ratingAvg: avg, ratingCount: count });
      }
    }
    return ok(res, review, 'Review submitted', 201);
  })
);

router.get(
  '/coupons/public',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncPromotionLifecycles();
    const now = new Date();
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const coupons = await Coupon.find({
      isActive: true,
      targetChannel: { $in: ['b2c', 'both'] },
      validFrom: { $lte: now },
      validUntil: { $gte: now },
      $expr: { $lt: ['$usedCount', '$usageLimit'] },
      ...(pincode ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: pincode }] } : {}),
    })
      .sort({ priority: 1, createdAt: -1 })
      .limit(20)
      .lean();
    return ok(res, coupons);
  })
);

router.get(
  '/promotions/customer-eligible',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncPromotionLifecycles();
    const now = new Date();
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;

    const pinMatch = pincode ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: pincode }] } : {};

    const [coupons, discountRules, flashSales, banners] = await Promise.all([
      Coupon.find({
        isActive: true,
        targetChannel: { $in: ['b2c', 'both'] },
        validFrom: { $lte: now },
        validUntil: { $gte: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...pinMatch,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(25)
        .lean(),
      DiscountRule.find({
        isActive: true,
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinMatch,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(20)
        .lean(),
      FlashSale.find({
        isActive: true,
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinMatch,
      })
        .sort({ priority: 1, endsAt: 1 })
        .limit(10)
        .lean(),
      PromotionalBanner.find({
        isActive: true,
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinMatch,
      })
        .sort({ displayPriority: 1, createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

    const flashSaleIds = flashSales.map((f) => f._id);
    const flashProducts = flashSaleIds.length
      ? await FlashSaleProduct.find({ flashSaleId: { $in: flashSaleIds }, isActive: true, remainingPromoQty: { $gt: 0 } })
          .populate('productId', 'name nameI18n brand unit packSize images mrpPaise sellingPricePaise sellerId')
          .lean()
      : [];

    return ok(res, {
      coupons,
      discountRules,
      flashSales: flashSales.map((fs) => ({
        ...fs,
        products: flashProducts.filter((fp) => String(fp.flashSaleId) === String(fs._id)),
      })),
      banners,
    });
  })
);

router.post(
  '/promotions/track-event',
  optionalAuth,
  validate(
    z.object({
      entityType: z.enum(['coupon', 'discount_rule', 'flash_sale', 'banner', 'referral', 'loyalty', 'notification', 'campaign']),
      entityId: z.string().min(8),
      eventType: z.enum(['impression', 'click']),
      code: z.string().optional(),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { entityType, entityId, eventType, code, pincode } = req.body;
    if (entityType === 'banner' && mongoose.Types.ObjectId.isValid(entityId)) {
      await PromotionalBanner.updateOne(
        { _id: entityId },
        { $inc: { [eventType === 'impression' ? 'impressions' : 'clicks']: 1 } }
      );
    }
    if (mongoose.Types.ObjectId.isValid(entityId)) {
      await PromotionEvent.create({
        entityType,
        entityId: new mongoose.Types.ObjectId(entityId),
        eventType,
        code,
        customerId: req.user?._id,
        pincode,
      });
    }
    return ok(res, { recorded: true });
  })
);

router.get(
  '/reviews/featured',
  asyncHandler(async (_req, res) => {
    const reviews = await Review.find({ comment: { $exists: true, $ne: '' } })
      .populate('authorId', 'fullName')
      .sort({ rating: -1, createdAt: -1 })
      .limit(6)
      .lean();
    return ok(res, reviews);
  })
);

router.get(
  '/cms/media/:key',
  asyncHandler(async (req, res) => {
    const safeKey = path.basename(String(req.params.key || '')).replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeKey || safeKey !== req.params.key) {
      throw new AppError(400, 'Invalid media key', 'INVALID_MEDIA_KEY');
    }
    const fullPath = path.join(CMS_MEDIA_STORAGE_DIR, safeKey);
    if (!fs.existsSync(fullPath)) {
      throw new AppError(404, 'Media asset not found', 'NOT_FOUND');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(fullPath);
  })
);

router.get(
  '/cms/:slug',
  asyncHandler(async (req, res) => {
    await ensureDefaultCmsPagesAndSettings();
    await processDueScheduledPublications();
    const slug = String(req.params.slug).toLowerCase();
    const page = await CMSPage.findOne({
      slug,
      isPublished: true,
      status: { $nin: ['draft', 'pending_review', 'unpublished', 'archived'] },
    }).lean();
    if (!page) throw new AppError(404, 'Page not found', 'NOT_FOUND');
    if (page.effectiveDate && new Date(page.effectiveDate).getTime() > Date.now() + 60000) {
      throw new AppError(404, 'Published content is not yet effective', 'NOT_EFFECTIVE');
    }

    const versionHistory = await CMSContentVersion.find({ slug, status: 'published' })
      .select('versionNumber effectiveDate changeSummary publishedAt createdAt')
      .sort({ versionNumber: -1 })
      .limit(10)
      .lean();

    return ok(res, {
      ...page,
      sanitizedHtml: page.sanitizedHtml || sanitizeCmsHtml(page.content),
      sanitizedHtmlHi: page.sanitizedHtmlHi || sanitizeCmsHtml(page.contentI18n?.hi || ''),
      translationStatus: {
        en: Boolean(page.content || page.sanitizedHtml),
        hi: Boolean(page.contentI18n?.hi || page.sanitizedHtmlHi),
      },
      versionHistory,
    });
  })
);

router.post(
  '/contact-enquiries',
  optionalAuth,
  otpLimiter,
  validate(
    z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(160),
      phone: z.string().trim().regex(/^[6-9]\d{9}$/).optional().or(z.literal('')),
      subject: z.string().trim().min(3).max(200),
      message: z.string().trim().min(10).max(3000),
      _hpWebsite: z.string().max(200).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.body._hpWebsite && String(req.body._hpWebsite).trim().length > 0) {
      throw new AppError(400, 'Spam submission detected', 'SPAM_DETECTED');
    }
    const enquiry = await ContactEnquiry.create({
      enquiryNumber: generateRef('ENQ'),
      userId: req.user?._id,
      name: req.body.name,
      email: req.body.email,
      phone: req.body.phone || undefined,
      subject: req.body.subject,
      message: req.body.message,
      status: 'new',
      ipAddress: req.ip,
    });
    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_CREATED',
      aggregateType: 'ContactEnquiry',
      aggregateId: String(enquiry._id),
      payload: { enquiryNumber: enquiry.enquiryNumber, subject: enquiry.subject },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
    });
    return ok(
      res,
      {
        id: String(enquiry._id),
        enquiryNumber: enquiry.enquiryNumber,
        status: enquiry.status,
        createdAt: (enquiry as unknown as { createdAt?: Date }).createdAt,
      },
      'Contact enquiry submitted successfully',
      201
    );
  })
);

router.get(
  '/homepage-feed',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;

    const payload = await buildPublicCustomerHomepagePayload({
      pincode,
      shopId,
      lat: lat !== undefined && !Number.isNaN(lat) ? lat : undefined,
      lng: lng !== undefined && !Number.isNaN(lng) ? lng : undefined,
      userId: req.user?._id,
      preview: false,
    });

    return ok(res, payload);
  })
);

router.post(
  '/homepage-events',
  optionalAuth,
  validate(
    z.object({
      eventType: z.enum(['homepage_view', 'banner_impression', 'banner_click', 'product_click', 'add_to_cart', 'shop_click']),
      sectionKey: z.string().max(60).optional(),
      entityType: z.enum(['banner', 'product', 'category', 'brand', 'shop', 'flash_sale', 'offer']).optional(),
      entityId: z.string().max(80).optional(),
      pincode: z.string().max(12).optional(),
      sessionId: z.string().max(80).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const evt = await HomepageAnalyticsEvent.create({
      eventType: req.body.eventType,
      sectionKey: req.body.sectionKey,
      entityType: req.body.entityType,
      entityId: req.body.entityId,
      pincode: req.body.pincode,
      userId: req.user?._id,
      sessionId: req.body.sessionId,
    });

    if (req.body.entityType === 'banner' && req.body.entityId && mongoose.isValidObjectId(req.body.entityId)) {
      if (req.body.eventType === 'banner_impression') {
        await PromotionalBanner.updateOne({ _id: req.body.entityId }, { $inc: { impressions: 1 } });
      } else if (req.body.eventType === 'banner_click') {
        await PromotionalBanner.updateOne({ _id: req.body.entityId }, { $inc: { clicks: 1 } });
      }
    }

    return ok(res, { recorded: true, id: String(evt._id) }, 'Recorded', 201);
  })
);

router.get(
  '/faqs',
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {
      isPublished: true,
      isActive: { $ne: false },
      status: { $ne: 'archived' },
    };
    if (req.query.audience && req.query.audience !== 'all') {
      q.$or = [{ audience: 'all' }, { audience: String(req.query.audience) }, { audience: { $exists: false } }];
    }
    if (req.query.category && req.query.category !== 'all') {
      q.category = String(req.query.category);
    }
    if (req.query.q && String(req.query.q).trim()) {
      const safe = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      q.$and = [
        ...(Array.isArray(q.$and) ? q.$and : []),
        { $or: [{ question: { $regex: safe, $options: 'i' } }, { answer: { $regex: safe, $options: 'i' } }] },
      ];
    }
    const faqs = await FAQ.find(q).sort({ displayOrder: 1 }).lean();
    return ok(
      res,
      faqs.map((f) => ({
        ...f,
        answerHtml: f.answerHtml || sanitizeCmsHtml(f.answer),
        answerHtmlHi: f.answerHtmlHi || sanitizeCmsHtml(f.answerI18n?.hi || ''),
      }))
    );
  })
);

export default router;
