import { Router } from 'express';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { z } from 'zod';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Inventory, MasterProduct, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { CMSPage, Coupon, FAQ, Review } from '../../models/Platform.js';
import { AdCampaign } from '../../models/Enterprise.js';
import { CatalogTaxonomy, PromotionCampaign } from '../../models/EnterpriseGovernance.js';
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
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { calculateDiscountPct } from '../../utils/money.js';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import { checkLocationServiceability } from '../../services/locationService.js';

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
  asyncHandler(async (_req, res) => {
    const categories = await Category.find({ isActive: true }).sort({ displayOrder: 1, name: 1 });
    return ok(res, categories);
  })
);

router.get(
  '/shops',
  asyncHandler(async (req, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const search = req.query.search ? String(req.query.search).trim() : undefined;
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;

    const filter: Record<string, unknown> = {
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (pincode) {
      filter.serviceablePincodes = pincode;
    }
    if (search) {
      filter.name = { $regex: search, $options: 'i' };
    }

    let shops;
    if (lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      shops = await Shop.aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [lng, lat] },
            distanceField: 'distanceMeters',
            spherical: true,
            query: filter,
          },
        },
        { $limit: 30 },
      ]);
    } else {
      shops = await Shop.find(filter).sort({ isFeatured: -1, ratingAvg: -1 }).limit(30).lean();
    }
    return ok(res, shops);
  })
);

router.get(
  '/shops/:idOrSlug',
  asyncHandler(async (req, res) => {
    const key = String(req.params.idOrSlug);
    const isId = /^[0-9a-fA-F]{24}$/.test(key);
    const shop = await Shop.findOne(isId ? { _id: key } : { slug: key });
    if (!shop) throw new AppError(404, 'Shop not found', 'NOT_FOUND');

    const products = await Product.find({ sellerType: 'shop', sellerId: shop._id, isActive: true })
      .populate('categoryId', 'name slug')
      .lean();
    const invList = await Inventory.find({ sellerId: shop._id }).lean();
    const invMap = new Map(invList.map((i) => [String(i.productId), i]));

    const enriched = products.map((p) => {
      const inv = invMap.get(String(p._id));
      return {
        ...p,
        discountPct: calculateDiscountPct(p.mrpPaise, p.sellingPricePaise),
        availableStock: inv?.availableStock ?? 0,
      };
    });

    return ok(res, { shop, products: enriched });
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
    const shops = await Shop.find({
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
      serviceablePincodes: pincode,
    })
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

async function queryProductsByLocation(req: { query: Record<string, unknown> }) {
  const { page, limit, skip } = parsePagination(req.query);
  const rawMode = String(req.query.mode || 'b2c');
  const sellerType: 'shop' | 'wholesaler' | 'all' =
    rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
  const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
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
  const filter: Record<string, unknown> = {
    isActive: true,
    moderationStatus: 'approved',
    ...(inactiveMasterIds.length > 0 ? { masterProductId: { $nin: inactiveMasterIds } } : {}),
  };
  if (sellerType !== 'all') {
    filter.sellerType = sellerType;
  }

  const { sellerIds } = await resolveEligibleSellerIds(sellerType, pincode, sellerId);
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
  if (subcategory) filter.subcategory = { $regex: `^${escapeRegex(subcategory)}$`, $options: 'i' };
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

  let sortObj: Record<string, 1 | -1> = { isBestSeller: -1, ratingAvg: -1, createdAt: -1 };
  if (sortKey === 'popularity') sortObj = { ratingCount: -1, isBestSeller: -1, ratingAvg: -1 };
  if (sortKey === 'price_asc') sortObj = { [priceField]: 1, createdAt: -1 };
  if (sortKey === 'price_desc') sortObj = { [priceField]: -1, createdAt: -1 };
  if (sortKey === 'rating') sortObj = { ratingAvg: -1, ratingCount: -1 };
  if (sortKey === 'newest') sortObj = { createdAt: -1 };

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
        { $sort: { computedDiscountPct: -1, isBestSeller: -1, createdAt: -1 } },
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

  const [inventories, slabs, shops, wholesalers] = await Promise.all([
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
  ]);

  const invMap = new Map(inventories.map((i) => [`${i.sellerId}:${i.productId}`, i]));
  const shopMap = new Map(shops.map((s) => [String(s._id), s]));
  const wholeMap = new Map(wholesalers.map((w) => [String(w._id), w]));

  const enriched = items.map((p) => {
    const inv = invMap.get(`${p.sellerId}:${p._id}`);
    const sellerInfo = p.sellerType === 'shop' ? shopMap.get(String(p.sellerId)) : wholeMap.get(String(p.sellerId));
    const mp = p.masterProductId as unknown as {
      images?: string[];
      description?: string;
      attributes?: Record<string, string>;
      variants?: unknown[];
      packagingType?: string;
      taxClass?: string;
    } | null;
    const mrpPaise = Number(p.mrpPaise || 0);
    const sellingPricePaise = Number(p.sellingPricePaise || 0);
    const wholesalePricePaise = p.wholesalePricePaise !== undefined ? Number(p.wholesalePricePaise) : undefined;
    const displayPrice =
      p.sellerType === 'wholesaler' ? wholesalePricePaise ?? sellingPricePaise : sellingPricePaise;
    return {
      ...p,
      images: (p.images && p.images.length > 0 ? p.images : mp?.images) || [],
      description: p.description || mp?.description || '',
      attributes: (p.attributes && Object.keys(p.attributes).length > 0 ? p.attributes : mp?.attributes) || {},
      masterVariants: mp?.variants || [],
      packagingType: p.packagingType || mp?.packagingType,
      taxClass: p.taxClass || mp?.taxClass,
      discountPct: calculateDiscountPct(mrpPaise, displayPrice),
      availableStock: inv?.availableStock ?? 0,
      sellerInfo: sellerInfo || null,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
    };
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
      .populate('categoryId', 'name slug')
      .populate('masterProductId', 'name nameI18n images description attributes variants packagingType taxClass status isActive')
      .lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const masterPop = product.masterProductId as unknown as {
      images?: string[];
      description?: string;
      attributes?: Record<string, string>;
      variants?: unknown[];
      packagingType?: string;
      taxClass?: string;
      status?: string;
      isActive?: boolean;
    } | null;
    if (masterPop) {
      if (!product.images?.length && masterPop.images?.length) product.images = masterPop.images;
      if (!product.description && masterPop.description) product.description = masterPop.description;
      if ((!product.attributes || Object.keys(product.attributes).length === 0) && masterPop.attributes) {
        product.attributes = masterPop.attributes;
      }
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
    const isAvailable =
      !masterDeactivated && Boolean(seller && sellerApproved) && (!pincode || sellerPins.includes(pincode));

    const deliveryAvailability = {
      pincode: pincode || null,
      isAvailable,
      message: masterDeactivated
        ? 'This product is currently unavailable in the marketplace catalogue.'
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
    const relatedProducts = await Product.find(relatedFilter).limit(4).lean();

    const variants = await Product.find({
      _id: { $ne: product._id },
      sellerId: product.sellerId,
      sellerType: product.sellerType,
      isActive: true,
      brand: product.brand,
      categoryId: product.categoryId,
    })
      .select('name packSize unit sellingPricePaise mrpPaise images')
      .limit(5)
      .lean();

    return ok(res, {
      product: {
        ...product,
        discountPct: calculateDiscountPct(product.mrpPaise, product.sellingPricePaise),
        availableStock: inv?.availableStock ?? 0,
      },
      variants,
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

    return ok(res, {
      ...page,
      sanitizedHtml: page.sanitizedHtml || sanitizeCmsHtml(page.content),
      sanitizedHtmlHi: page.sanitizedHtmlHi || sanitizeCmsHtml(page.contentI18n?.hi || ''),
      translationStatus: {
        en: Boolean(page.content || page.sanitizedHtml),
        hi: Boolean(page.contentI18n?.hi || page.sanitizedHtmlHi),
      },
    });
  })
);

router.get(
  '/homepage-feed',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncPromotionLifecycles();
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;
    const now = new Date();
    const pinFilter = pincode ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: pincode }] } : {};

    const [catalogData, adminAds, adminPromos, promoBanners, activeFlashSales, brandTaxonomies, subTaxonomies, activeCoupons] = await Promise.all([
      queryProductsByLocation({
        query: {
          mode: 'b2c',
          pincode,
          ...(shopId ? { shopId } : {}),
          limit: '48',
        },
      }),
      AdCampaign.find({
        sellerType: 'shop',
        status: 'active',
        startDate: { $lte: now },
        endDate: { $gte: now },
      })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      PromotionCampaign.find({
        isActive: true,
        channel: { $in: ['b2c', 'both'] },
        startsAt: { $lte: now },
        endsAt: { $gte: now },
      })
        .sort({ createdAt: -1 })
        .limit(6)
        .lean(),
      PromotionalBanner.find({
        isActive: true,
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinFilter,
      })
        .sort({ displayPriority: 1, createdAt: -1 })
        .limit(12)
        .lean(),
      FlashSale.find({
        isActive: true,
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinFilter,
      })
        .sort({ priority: 1, endsAt: 1 })
        .limit(4)
        .lean(),
      CatalogTaxonomy.find({ kind: 'brand', isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      CatalogTaxonomy.find({ kind: 'subcategory', isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      Coupon.find({
        isActive: true,
        targetChannel: { $in: ['b2c', 'both'] },
        validFrom: { $lte: now },
        validUntil: { $gte: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...pinFilter,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const items = catalogData.items;
    const featuredProducts = items.filter((p) => p.isFeatured).slice(0, 8);

    // Real Flash Sale Products with atomic remaining inventory
    const activeFsIds = activeFlashSales.map((fs) => fs._id);
    const fsProducts = activeFsIds.length
      ? await FlashSaleProduct.find({ flashSaleId: { $in: activeFsIds }, isActive: true, remainingPromoQty: { $gt: 0 } })
          .populate('productId', 'name nameI18n brand unit packSize images mrpPaise sellingPricePaise sellerId categoryId')
          .lean()
      : [];
    const fsMap = new Map(activeFlashSales.map((fs) => [String(fs._id), fs]));
    const activeFlashSaleProducts = fsProducts
      .filter((fp) => fp.productId)
      .map((fp) => {
        const fs = fsMap.get(String(fp.flashSaleId));
        return {
          _id: String(fp._id),
          flashSaleId: String(fp.flashSaleId),
          flashSaleName: fs?.name,
          flashSaleEndsAt: fs?.endsAt,
          product: fp.productId,
          originalPricePaise: fp.originalPricePaise,
          promotionalPricePaise: fp.promotionalPricePaise,
          remainingPromoQty: fp.remainingPromoQty,
          totalPromoQty: fp.totalPromoQty,
          perCustomerLimit: fp.perCustomerLimit,
        };
      });

    const flashSales = [...items]
      .filter((p) => (p.promotionalPricePaise && p.promotionalPricePaise < p.sellingPricePaise) || p.discountPct >= 10)
      .sort((a, b) => b.discountPct - a.discountPct)
      .slice(0, 8);
    const recommendedProducts = [...items].sort((a, b) => (b.ratingAvg || 0) - (a.ratingAvg || 0)).slice(0, 8);

    let recentlyPurchased: typeof items = [];
    if (req.user?._id) {
      const recentOrders = await Order.find({ buyerId: req.user._id, orderType: 'b2c' })
        .sort({ createdAt: -1 })
        .limit(5)
        .select('items.productId')
        .lean();
      const orderedIds = new Set(
        recentOrders.flatMap((o) => (o.items || []).map((i) => String(i.productId)))
      );
      recentlyPurchased = items.filter((p) => orderedIds.has(String(p._id))).slice(0, 8);
    }

    const banners = [
      ...promoBanners.map((b) => ({
        id: String(b._id),
        title: b.title,
        titleHi: b.titleHi,
        subtitle: b.subtitle || b.description || '',
        subtitleHi: b.subtitleHi,
        badge: b.linkedCouponCode || b.displayPosition.replace(/_/g, ' ').toUpperCase(),
        imageUrl: b.desktopImageUrl,
        mobileImageUrl: b.mobileImageUrl || b.desktopImageUrl,
        ctaText: b.ctaText || 'Shop Now',
        ctaTextHi: b.ctaTextHi || 'अभी खरीदें',
        targetPath: b.ctaDestination || (b.linkedProductId ? `/product/${String(b.linkedProductId)}` : '/marketplace'),
        displayPosition: b.displayPosition,
      })),
      ...adminAds.map((a) => ({
        id: String(a._id),
        title: a.title,
        subtitle: 'Admin spotlight campaign',
        badge: a.adType.replace(/_/g, ' ').toUpperCase(),
        imageUrl: '',
        targetPath: a.targetProductId ? `/product/${String(a.targetProductId)}` : '/marketplace',
      })),
      ...adminPromos.map((pr) => ({
        id: String(pr._id),
        title: pr.title,
        subtitle: `${pr.discountType === 'flat' ? `₹${Math.round(pr.discountValue / 100)} OFF` : `${pr.discountValue / 100}% OFF`} • Min ₹${Math.round(pr.minOrderPaise / 100)}`,
        badge: pr.code || 'FLASH OFFER',
        imageUrl: pr.bannerImageUrl || '',
        targetPath: '/marketplace',
      })),
    ];

    const brandSet = new Set<string>([
      ...brandTaxonomies.map((b) => b.name),
      ...catalogData.brands,
    ]);

    return ok(res, {
      banners,
      brands: Array.from(brandSet).filter(Boolean).slice(0, 16),
      subcategories: subTaxonomies,
      featuredProducts,
      flashSales,
      activeFlashSales,
      activeFlashSaleProducts,
      recommendedProducts,
      recentlyPurchased,
      activeCoupons,
    });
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
