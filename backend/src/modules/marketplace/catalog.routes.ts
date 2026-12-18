import { Router } from 'express';
import { z } from 'zod';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { CMSPage, Coupon, FAQ, Review } from '../../models/Platform.js';
import { AdCampaign } from '../../models/Enterprise.js';
import { CatalogTaxonomy, PromotionCampaign } from '../../models/EnterpriseGovernance.js';
import { Order } from '../../models/Orders.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { calculateDiscountPct } from '../../utils/money.js';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';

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
    const area = await PincodeServiceArea.findOne({ pincode, isServiceable: true });
    const shopCount = await Shop.countDocuments({
      approvalStatus: 'approved',
      serviceablePincodes: pincode,
    });
    const wholesalerCount = await Wholesaler.countDocuments({
      approvalStatus: 'approved',
      serviceablePincodes: pincode,
    });
    return ok(res, {
      pincode,
      isServiceable: Boolean(area || shopCount > 0 || wholesalerCount > 0),
      area: area || null,
      shopCount,
      wholesalerCount,
    });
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

    const filter: Record<string, unknown> = { approvalStatus: 'approved' };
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
    const shops = await Shop.find({ approvalStatus: 'approved', serviceablePincodes: pincode })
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

router.get(
  '/products/autocomplete',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const rawMode = String(req.query.mode || 'b2c');
    const mode = rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    if (!q) return ok(res, []);

    const filter: Record<string, unknown> = {
      isActive: true,
      moderationStatus: 'approved',
      $or: [{ name: { $regex: q, $options: 'i' } }, { brand: { $regex: q, $options: 'i' } }],
    };
    if (mode !== 'all') {
      filter.sellerType = mode;
    }

    if (pincode) {
      const { sellerIds } = await resolveEligibleSellerIds(mode, pincode);
      filter.sellerId = { $in: sellerIds || [] };
    }

    const items = await Product.find(filter)
      .select('name brand packSize sellingPricePaise wholesalePricePaise images sellerType')
      .limit(10)
      .lean();
    return ok(res, items);
  })
);

async function queryProductsByLocation(req: { query: Record<string, unknown> }) {
  const { page, limit, skip } = parsePagination(req.query);
  const rawMode = String(req.query.mode || 'b2c');
  const sellerType: 'shop' | 'wholesaler' | 'all' =
    rawMode === 'b2b' ? 'wholesaler' : rawMode === 'all' ? 'all' : 'shop';
  const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
  const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
  const categorySlug = req.query.categorySlug ? String(req.query.categorySlug) : undefined;
  const subcategory = req.query.subcategory ? String(req.query.subcategory).trim() : undefined;
  const sellerId = req.query.sellerId ? String(req.query.sellerId) : req.query.shopId ? String(req.query.shopId) : undefined;
  const brand = req.query.brand ? String(req.query.brand) : undefined;
  const search = req.query.search
    ? String(req.query.search).trim()
    : req.query.q
    ? String(req.query.q).trim()
    : undefined;
  const minPricePaise = req.query.minPricePaise ? Number(req.query.minPricePaise) : undefined;
  const maxPricePaise = req.query.maxPricePaise ? Number(req.query.maxPricePaise) : undefined;
  const minDiscountPct = req.query.minDiscountPct ? Number(req.query.minDiscountPct) : undefined;
  const inStockOnly = req.query.inStockOnly === 'true';
  const bestSeller = req.query.bestSeller === 'true';
  const featured = req.query.featured === 'true';
  const sortKey = String(req.query.sort || 'popular');

  if (pincode && !/^\d{6}$/.test(pincode)) {
    throw new AppError(400, 'Enter a valid 6-digit Indian pincode', 'INVALID_PINCODE');
  }

  const filter: Record<string, unknown> = {
    isActive: true,
    moderationStatus: 'approved',
  };
  if (sellerType !== 'all') {
    filter.sellerType = sellerType;
  }

  const { sellerIds } = await resolveEligibleSellerIds(sellerType, pincode, sellerId);
  if (sellerIds !== null) {
    filter.sellerId = { $in: sellerIds };
  }

  if (categoryId) filter.categoryId = categoryId;
  if (categorySlug) {
    const cat = await Category.findOne({ slug: categorySlug });
    if (cat) filter.categoryId = cat._id;
  }
  if (subcategory) filter.subcategory = { $regex: `^${subcategory}$`, $options: 'i' };
  if (brand) filter.brand = { $regex: `^${brand}$`, $options: 'i' };
  if (bestSeller) filter.isBestSeller = true;
  if (featured) filter.isFeatured = true;
  if (search) {
    filter.$or = [
      { name: { $regex: search, $options: 'i' } },
      { brand: { $regex: search, $options: 'i' } },
      { description: { $regex: search, $options: 'i' } },
    ];
  }

  const priceField = sellerType === 'wholesaler' ? 'wholesalePricePaise' : 'sellingPricePaise';
  if (minPricePaise !== undefined || maxPricePaise !== undefined) {
    filter[priceField] = {
      ...(minPricePaise !== undefined ? { $gte: minPricePaise } : {}),
      ...(maxPricePaise !== undefined ? { $lte: maxPricePaise } : {}),
    };
  }

  let sortObj: Record<string, 1 | -1> = { isBestSeller: -1, ratingAvg: -1, createdAt: -1 };
  if (sortKey === 'price_asc') sortObj = { [priceField]: 1 };
  if (sortKey === 'price_desc') sortObj = { [priceField]: -1 };
  if (sortKey === 'rating') sortObj = { ratingAvg: -1 };
  if (sortKey === 'newest') sortObj = { createdAt: -1 };

  const [items, total] = await Promise.all([
    Product.find(filter).populate('categoryId', 'name slug').sort(sortObj).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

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

  let enriched = items.map((p) => {
    const inv = invMap.get(`${p.sellerId}:${p._id}`);
    const sellerInfo = p.sellerType === 'shop' ? shopMap.get(String(p.sellerId)) : wholeMap.get(String(p.sellerId));
    const displayPrice =
      p.sellerType === 'wholesaler' ? p.wholesalePricePaise ?? p.sellingPricePaise : p.sellingPricePaise;
    return {
      ...p,
      discountPct: calculateDiscountPct(p.mrpPaise, displayPrice),
      availableStock: inv?.availableStock ?? 0,
      sellerInfo: sellerInfo || null,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
    };
  });

  if (inStockOnly) {
    enriched = enriched.filter((p) => p.availableStock > 0);
  }
  if (minDiscountPct !== undefined && !Number.isNaN(minDiscountPct) && minDiscountPct > 0) {
    enriched = enriched.filter((p) => p.discountPct >= minDiscountPct);
  }
  if (sortKey === 'discount') {
    enriched = [...enriched].sort((a, b) => b.discountPct - a.discountPct);
  }

  const brandFilter: Record<string, unknown> = { isActive: true };
  if (sellerType !== 'all') brandFilter.sellerType = sellerType;
  if (filter.sellerId) brandFilter.sellerId = filter.sellerId;
  const [brands, subcategories] = await Promise.all([
    Product.distinct('brand', brandFilter),
    Product.distinct('subcategory', { ...brandFilter, subcategory: { $nin: [null, ''] } }),
  ]);

  return {
    items: enriched,
    brands,
    subcategories,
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

    const product = await Product.findById(req.params.id).populate('categoryId', 'name slug').lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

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
      Boolean(seller && sellerApproved) && (!pincode || sellerPins.includes(pincode));

    const deliveryAvailability = {
      pincode: pincode || null,
      isAvailable,
      message: !pincode
        ? 'Select a delivery pincode to verify delivery availability.'
        : isAvailable
        ? `Delivery available to pincode ${pincode}`
        : 'Sorry! This product is currently unavailable for delivery to your pincode.',
      dispatchTimeHours: (seller as { dispatchTimeHours?: number } | null)?.dispatchTimeHours ?? undefined,
      estimatedDeliveryMins: (seller as { estimatedDeliveryMins?: number } | null)?.estimatedDeliveryMins ?? undefined,
    };

    // Related products strictly filtered to customer pincode
    const { sellerIds: relatedSellerIds } = await resolveEligibleSellerIds(product.sellerType, pincode);
    const relatedFilter: Record<string, unknown> = {
      _id: { $ne: product._id },
      categoryId: product.categoryId,
      sellerType: product.sellerType,
      isActive: true,
      moderationStatus: 'approved',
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
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const coupons = await Coupon.find({ isActive: true, validFrom: { $lte: now }, validUntil: { $gte: now } }).limit(20);
    return ok(res, coupons);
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
  '/cms/:slug',
  asyncHandler(async (req, res) => {
    const page = await CMSPage.findOne({ slug: String(req.params.slug).toLowerCase(), isPublished: true });
    if (!page) throw new AppError(404, 'Page not found', 'NOT_FOUND');
    return ok(res, page);
  })
);

router.get(
  '/homepage-feed',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const shopId = req.query.shopId ? String(req.query.shopId).trim() : undefined;
    const now = new Date();

    const [catalogData, adminAds, adminPromos, brandTaxonomies, subTaxonomies, activeCoupons] = await Promise.all([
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
        validFrom: { $lte: now },
        validUntil: { $gte: now },
      })
        .sort({ createdAt: -1 })
        .limit(6)
        .lean(),
      CatalogTaxonomy.find({ kind: 'brand', isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      CatalogTaxonomy.find({ kind: 'subcategory', isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      Coupon.find({
        isActive: true,
        channel: { $in: ['b2c', 'both'] },
        validFrom: { $lte: now },
        validUntil: { $gte: now },
      })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const items = catalogData.items;
    const featuredProducts = items.filter((p) => p.isFeatured).slice(0, 8);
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
        imageUrl: '',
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
      recommendedProducts,
      recentlyPurchased,
      activeCoupons,
    });
  })
);

router.get(
  '/faqs',
  asyncHandler(async (_req, res) => {
    const faqs = await FAQ.find({ isPublished: true }).sort({ displayOrder: 1 });
    return ok(res, faqs);
  })
);

export default router;
