import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth.js';
import { otpLimiter, validate } from '../../middleware/security.js';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
} from '../../models/B2BPromotions.js';
import { Wholesaler } from '../../models/Business.js';
import { Product } from '../../models/Catalog.js';
import { evaluateB2BCartPromotions, syncB2BPromotionLifecycles } from '../../services/b2bPromotionEngine.js';
import { resolveWholesaleUnitPrice } from './b2b.routes.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

// 1. Validate Coupon for Retailer B2B Checkout (Rate-limited against brute-force enumeration)
router.post(
  '/validate-coupon',
  authenticate,
  otpLimiter,
  validate(
    z.object({
      wholesalerId: z.string(),
      couponCode: z.string().trim().min(2).max(40),
      pincode: z.string().optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().int().min(1),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await syncB2BPromotionLifecycles();
    if (!Types.ObjectId.isValid(req.body.wholesalerId)) {
      throw new AppError(400, 'Invalid wholesalerId', 'INVALID_WHOLESALER');
    }
    const products = await Product.find({
      _id: { $in: req.body.items.map((i: { productId: string }) => i.productId) },
      sellerType: 'wholesaler',
      sellerId: req.body.wholesalerId,
      isActive: true,
    }).lean();

    if (products.length === 0) {
      throw new AppError(400, 'No active wholesale products matched your cart items', 'NO_MATCHING_PRODUCTS');
    }

    const pMap = new Map(products.map((p) => [String(p._id), p]));
    const evalInputs = [];
    for (const item of req.body.items) {
      const p = pMap.get(String(item.productId));
      if (!p) continue;
      const pricing = await resolveWholesaleUnitPrice({
        product: p,
        buyerId: req.user!._id,
        quantity: item.quantity,
      });
      evalInputs.push({
        productId: p._id,
        categoryId: p.categoryId,
        subcategoryId: p.subcategoryId,
        brand: p.brand,
        name: p.name,
        quantity: item.quantity,
        baseUnitPricePaise: pricing.unitPricePaise,
        appliedPricingTier: pricing.tier,
      });
    }

    const result = await evaluateB2BCartPromotions({
      buyerId: req.user!._id,
      wholesalerId: req.body.wholesalerId,
      items: evalInputs,
      pincode: req.body.pincode,
      couponCode: req.body.couponCode,
      strictCoupon: true,
    });

    return ok(
      res,
      {
        valid: Boolean(result.appliedCoupon),
        appliedCoupon: result.appliedCoupon,
        totalDiscountPaise: result.totalDiscountPaise,
        originalSubtotalPaise: result.originalSubtotalPaise,
        effectiveSubtotalPaise: result.effectiveSubtotalPaise,
        appliedPromotions: result.appliedPromotions,
        rejectedPromotions: result.rejectedPromotions,
        items: result.items,
      },
      `Coupon ${req.body.couponCode.toUpperCase()} validated`
    );
  })
);

// 2. Eligible Offers for Authenticated Retailer (Strictly hides private offers assigned to other retailers)
router.post(
  '/eligible-offers',
  authenticate,
  validate(
    z.object({
      wholesalerId: z.string().optional(),
      productId: z.string().optional(),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await syncB2BPromotionLifecycles();
    const now = new Date();
    const buyerId = String(req.user!._id);
    const wsFilter = req.body.wholesalerId && Types.ObjectId.isValid(req.body.wholesalerId) ? req.body.wholesalerId : undefined;

    const [coupons, bulkOffers, retailerOffers, prodPromos, catOffers, flashSales] = await Promise.all([
      WholesaleCoupon.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...(wsFilter ? { $or: [{ wholesalerScope: 'all' }, { targetWholesalerIds: wsFilter }] } : {}),
      })
        .select('code name description discountType discountValue maxDiscountPaise minPurchasePaise minOrderQty targetProductIds targetCategoryIds retailerScope targetRetailerIds targetWholesalerIds startsAt endsAt firstOrderOnly')
        .lean(),
      BulkDiscountRule.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...(wsFilter ? { $or: [{ eligibleWholesalerIds: { $size: 0 } }, { eligibleWholesalerIds: wsFilter }] } : {}),
      }).lean(),
      RetailerSpecificOffer.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...(wsFilter ? { $or: [{ wholesalerIds: { $size: 0 } }, { wholesalerIds: wsFilter }] } : {}),
      }).lean(),
      B2BProductPromotion.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        remainingPromoStock: { $gt: 0 },
        ...(wsFilter ? { wholesalerId: wsFilter } : {}),
        ...(req.body.productId ? { productId: req.body.productId } : {}),
      })
        .populate('productId', 'name sku wholesalePricePaise')
        .lean(),
      B2BCategoryOffer.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...(wsFilter ? { $or: [{ wholesalerIds: { $size: 0 } }, { wholesalerIds: wsFilter }] } : {}),
      })
        .populate('categoryIds', 'name')
        .lean(),
      B2BFlashSale.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...(wsFilter ? { $or: [{ wholesalerId: { $exists: false } }, { wholesalerId: null }, { wholesalerId: wsFilter }] } : {}),
      }).lean(),
    ]);

    const visibleCoupons = coupons.filter(
      (c) => c.retailerScope !== 'selected' || c.targetRetailerIds.map(String).includes(buyerId)
    );
    const visibleBulk = bulkOffers.filter(
      (b) => b.eligibleRetailerIds.length === 0 || b.eligibleRetailerIds.map(String).includes(buyerId)
    );
    const visibleRetailerOffers = retailerOffers.filter(
      (r) =>
        (r.retailerIds.length === 0 && (r.retailerGroups.length === 0 || r.retailerGroups.includes('all'))) ||
        r.retailerIds.map(String).includes(buyerId)
    );
    const visibleProdPromos = prodPromos.filter(
      (pp) => pp.eligibleRetailerIds.length === 0 || pp.eligibleRetailerIds.map(String).includes(buyerId)
    );
    const visibleCatOffers = catOffers.filter(
      (co) => co.retailerIds.length === 0 || co.retailerIds.map(String).includes(buyerId)
    );
    const visibleFlash = flashSales.filter(
      (fs) => fs.eligibleRetailerIds.length === 0 || fs.eligibleRetailerIds.map(String).includes(buyerId)
    );

    const flashProds = visibleFlash.length
      ? await B2BFlashSaleProduct.find({
          flashSaleId: { $in: visibleFlash.map((f) => f._id) },
          isActive: true,
          remainingPromoQty: { $gt: 0 },
        })
          .populate('productId', 'name sku wholesalePricePaise')
          .lean()
      : [];

    const wholesalerMap = new Map<string, string>();
    if (wsFilter) {
      const ws = await Wholesaler.findById(wsFilter).select('companyName').lean();
      if (ws) wholesalerMap.set(String(ws._id), ws.companyName);
    }

    return ok(res, {
      coupons: visibleCoupons,
      bulkOffers: visibleBulk,
      retailerOffers: visibleRetailerOffers,
      productPromotions: visibleProdPromos,
      categoryOffers: visibleCatOffers,
      flashSales: visibleFlash.map((fs) => ({
        ...fs,
        products: flashProds.filter((fp) => String(fp.flashSaleId) === String(fs._id)),
      })),
      serverTime: now.toISOString(),
    });
  })
);

// 3. Full Authoritative Backend Price + Promotion Evaluation Preview
router.post(
  '/evaluate',
  authenticate,
  validate(
    z.object({
      wholesalerId: z.string(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).min(1),
      couponCode: z.string().optional(),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const products = await Product.find({
      _id: { $in: req.body.items.map((i: { productId: string }) => i.productId) },
      sellerType: 'wholesaler',
      sellerId: req.body.wholesalerId,
      isActive: true,
    }).lean();
    const pMap = new Map(products.map((p) => [String(p._id), p]));
    const evalInputs = [];
    for (const item of req.body.items) {
      const p = pMap.get(String(item.productId));
      if (!p) continue;
      const pricing = await resolveWholesaleUnitPrice({
        product: p,
        buyerId: req.user!._id,
        quantity: item.quantity,
      });
      evalInputs.push({
        productId: p._id,
        categoryId: p.categoryId,
        subcategoryId: p.subcategoryId,
        brand: p.brand,
        name: p.name,
        quantity: item.quantity,
        baseUnitPricePaise: pricing.unitPricePaise,
        appliedPricingTier: pricing.tier,
      });
    }

    const result = await evaluateB2BCartPromotions({
      buyerId: req.user!._id,
      wholesalerId: req.body.wholesalerId,
      items: evalInputs,
      pincode: req.body.pincode,
      couponCode: req.body.couponCode,
      strictCoupon: false,
    });

    return ok(res, result);
  })
);

export default router;
