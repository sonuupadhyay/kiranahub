import { Router } from 'express';
import { z } from 'zod';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { CMSPage, Coupon, FAQ, Review } from '../../models/Platform.js';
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
      isServiceable: Boolean(area && shopCount > 0),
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

router.get(
  '/products/autocomplete',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const mode = req.query.mode === 'b2b' ? 'wholesaler' : 'shop';
    if (!q) return ok(res, []);

    const items = await Product.find({
      sellerType: mode,
      isActive: true,
      moderationStatus: 'approved',
      $or: [{ name: { $regex: q, $options: 'i' } }, { brand: { $regex: q, $options: 'i' } }],
    })
      .select('name brand packSize sellingPricePaise wholesalePricePaise images sellerType')
      .limit(10)
      .lean();
    return ok(res, items);
  })
);

router.get(
  '/products',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const sellerType = req.query.mode === 'b2b' ? 'wholesaler' : 'shop';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
    const categorySlug = req.query.categorySlug ? String(req.query.categorySlug) : undefined;
    const sellerId = req.query.sellerId ? String(req.query.sellerId) : undefined;
    const brand = req.query.brand ? String(req.query.brand) : undefined;
    const search = req.query.search ? String(req.query.search).trim() : undefined;
    const minPricePaise = req.query.minPricePaise ? Number(req.query.minPricePaise) : undefined;
    const maxPricePaise = req.query.maxPricePaise ? Number(req.query.maxPricePaise) : undefined;
    const bestSeller = req.query.bestSeller === 'true';
    const featured = req.query.featured === 'true';
    const sortKey = String(req.query.sort || 'popular');

    const filter: Record<string, unknown> = {
      sellerType,
      isActive: true,
      moderationStatus: 'approved',
    };

    if (pincode && !sellerId) {
      if (sellerType === 'shop') {
        const shops = await Shop.find({ approvalStatus: 'approved', serviceablePincodes: pincode }).select('_id');
        filter.sellerId = { $in: shops.map((s) => s._id) };
      } else {
        const wholesalers = await Wholesaler.find({
          approvalStatus: 'approved',
          serviceablePincodes: pincode,
        }).select('_id');
        filter.sellerId = { $in: wholesalers.map((w) => w._id) };
      }
    } else if (sellerId) {
      filter.sellerId = sellerId;
    }

    if (categoryId) filter.categoryId = categoryId;
    if (categorySlug) {
      const cat = await Category.findOne({ slug: categorySlug });
      if (cat) filter.categoryId = cat._id;
    }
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

    const [items, total] = await Promise.all([
      Product.find(filter).populate('categoryId', 'name slug').sort(sortObj).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);

    const productIds = items.map((i) => i._id);
    const [inventories, slabs, shops, wholesalers] = await Promise.all([
      Inventory.find({ productId: { $in: productIds } }).lean(),
      sellerType === 'wholesaler' ? QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean() : Promise.resolve([]),
      sellerType === 'shop' ? Shop.find({ _id: { $in: items.map((i) => i.sellerId) } }).select('name slug estimatedDeliveryMins ratingAvg').lean() : Promise.resolve([]),
      sellerType === 'wholesaler' ? Wholesaler.find({ _id: { $in: items.map((i) => i.sellerId) } }).select('companyName slug dispatchTimeHours ratingAvg').lean() : Promise.resolve([]),
    ]);

    const invMap = new Map(inventories.map((i) => [`${i.sellerId}:${i.productId}`, i]));
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wholeMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    const enriched = items.map((p) => {
      const inv = invMap.get(`${p.sellerId}:${p._id}`);
      const sellerInfo = sellerType === 'shop' ? shopMap.get(String(p.sellerId)) : wholeMap.get(String(p.sellerId));
      const displayPrice = sellerType === 'wholesaler' ? p.wholesalePricePaise ?? p.sellingPricePaise : p.sellingPricePaise;
      return {
        ...p,
        discountPct: calculateDiscountPct(p.mrpPaise, displayPrice),
        availableStock: inv?.availableStock ?? 0,
        sellerInfo: sellerInfo || null,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      };
    });

    const brands = await Product.distinct('brand', { sellerType, isActive: true });

    return ok(res, { items: enriched, brands, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  })
);

router.get(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id).populate('categoryId', 'name slug').lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const [inv, slabs, reviews, seller] = await Promise.all([
      Inventory.findOne({ sellerId: product.sellerId, productId: product._id }).lean(),
      QuantityPriceSlab.find({ productId: product._id }).sort({ minQty: 1 }).lean(),
      Review.find({ targetType: 'product', targetId: product._id }).populate('authorId', 'fullName').sort({ createdAt: -1 }).limit(20).lean(),
      product.sellerType === 'shop'
        ? Shop.findById(product.sellerId).lean()
        : Wholesaler.findById(product.sellerId).lean(),
    ]);

    return ok(res, {
      product: {
        ...product,
        discountPct: calculateDiscountPct(product.mrpPaise, product.sellingPricePaise),
        availableStock: inv?.availableStock ?? 0,
      },
      slabs,
      seller,
      reviews,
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
  '/cms/:slug',
  asyncHandler(async (req, res) => {
    const page = await CMSPage.findOne({ slug: String(req.params.slug).toLowerCase(), isPublished: true });
    if (!page) throw new AppError(404, 'Page not found', 'NOT_FOUND');
    return ok(res, page);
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
