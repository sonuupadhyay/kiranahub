import { Router, NextFunction, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { withTransactionOrFallback } from '../../config/db.js';
import { authenticate, AuthenticatedRequest, optionalAuth, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { B2BCategoryConfig, BusinessProfile, Shop, Wholesaler } from '../../models/Business.js';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  B2BPromotionalBanner,
  B2BPromotionEvent,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
} from '../../models/B2BPromotions.js';
import { Category, Inventory, IProduct, MasterProduct, Product } from '../../models/Catalog.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import {
  FinancialLedgerEntry,
  Payment,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { B2BDispute, B2BReturn, Cart, Delivery, Order, PurchaseOrder } from '../../models/Orders.js';
import { Address, User } from '../../models/User.js';
import { releaseInventoryAtomic, reserveInventoryAtomic } from '../orders/b2c.routes.js';
import {
  calculateOrderCommission,
  linkOrderToCommissionRecord,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { assertRetailerEligibleForWholesaler, recordRetailerActivity } from '../../services/retailerCrmService.js';
import {
  evaluateB2BCartPromotions,
  getRetailerContext,
  releaseB2BPromoStockAtomic,
  reserveB2BPromoStockAtomic,
  reverseB2BOrderPromotions,
  syncB2BPromotionLifecycles,
} from '../../services/b2bPromotionEngine.js';
import { resolveAuthoritativeWholesaleQuote } from '../../services/wholesalePricingEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { calculateGstPaise } from '../../utils/money.js';

const router = Router();

/**
 * Resolves exact wholesale pricing, active slab, and next savings slab for a product and quantity.
 * Never trusts frontend prices.
 */
export async function resolveWholesalePricingDetail(params: {
  product: {
    _id: Types.ObjectId;
    categoryId?: Types.ObjectId;
    sellerId: Types.ObjectId;
    wholesalePricePaise?: number;
    bulkPricePaise?: number;
    sellingPricePaise: number;
    mrpPaise: number;
    moq?: number;
    gstBps?: number;
    variants?: IProduct['variants'];
  };
  buyerId?: Types.ObjectId | string;
  quantity: number;
}) {
  const quote = await resolveAuthoritativeWholesaleQuote({
    product: {
      ...params.product,
      categoryId: params.product.categoryId || params.product.sellerId,
      gstBps: params.product.gstBps || 0,
      moq: params.product.moq ?? 1,
    },
    buyerId: params.buyerId,
    quantity: params.quantity,
    includePromoAndBulkRules: false,
  });

  return {
    unitPricePaise: quote.baseUnitPricePaise,
    appliedPricingTier: quote.appliedPricingTier,
    contractPricePaise: quote.contractPricePaise,
    baseUnitPricePaise: quote.baseUnitPricePaise,
    mrpPaise: quote.mrpPaise,
    savingsVsMrpPaise: Math.max(0, quote.mrpPaise - quote.baseUnitPricePaise),
    slabs: quote.slabs,
    currentSlab: quote.currentSlab,
    nextSlab: quote.nextSlab,
    snapshot: quote.snapshot,
  };
}

/**
 * Ensures pending, under-review, docs-required, rejected, or suspended Business Buyers
 * are blocked from protected B2B purchasing / RFQ / cart checkout actions.
 */
async function guardApprovedBusinessBuyerIfApplicable(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
  }
  const profile = await BusinessProfile.findOne({ userId: req.user._id })
    .select('verificationStatus businessBuyerCode rejectionReason suspensionReason requestedDocuments')
    .lean();

  if (profile && profile.verificationStatus !== 'approved') {
    return next(
      new AppError(
        403,
        `B2B purchasing is locked while your business verification status is "${profile.verificationStatus}".`,
        'B2B_ACCOUNT_NOT_APPROVED',
        {
          verificationStatus: profile.verificationStatus,
          businessBuyerCode: profile.businessBuyerCode,
          rejectionReason: profile.rejectionReason,
          suspensionReason: profile.suspensionReason,
          requestedDocuments: profile.requestedDocuments,
        }
      )
    );
  }

  if (!profile) {
    const isRetailShopkeeper = req.user.roles.includes('retail_shopkeeper');
    if (isRetailShopkeeper) {
      const shop = await Shop.findOne({ ownerId: req.user._id }).select('approvalStatus').lean();
      if (shop && shop.approvalStatus === 'approved') {
        return next();
      }
    }
    return next(
      new AppError(
        403,
        'An Admin-approved Business Buyer or Retail Shopkeeper account is required for B2B wholesale purchasing.',
        'B2B_APPROVAL_REQUIRED'
      )
    );
  }
  return next();
}

// Protect legacy B2B mutating buyer routes without duplicating business logic
router.post(
  ['/orders/checkout', '/rfqs', '/quotations/:id/respond', '/purchase-orders'],
  authenticate,
  guardApprovedBusinessBuyerIfApplicable
);

// 1. Public Active B2B Business Buyer & Wholesaler Categories
router.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const [b2bConfigs, groceryCategories] = await Promise.all([
      B2BCategoryConfig.find({ isActive: true }).sort({ kind: 1, displayOrder: 1, name: 1 }).lean(),
      Category.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
    ]);
    return ok(res, {
      businessBuyerCategories: b2bConfigs.filter((c) => c.kind === 'business_buyer'),
      wholesalerCategories: b2bConfigs.filter((c) => c.kind === 'wholesaler'),
      productCategories: groceryCategories,
    });
  })
);

// 2. Wholesale Products Search, Filter, Slabs & Contract Pricing
router.get(
  '/products',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q = req.query.q ? String(req.query.q).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
    const wholesalerId = req.query.wholesalerId ? String(req.query.wholesalerId) : '';
    const brand = req.query.brand ? String(req.query.brand).trim() : '';
    const unit = req.query.unit ? String(req.query.unit).trim() : '';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : '';
    const requestedQtyRaw = req.query.qty ? Number(req.query.qty) : 0;

    const serviceableWs = await Wholesaler.find({
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
      ...(pincode ? { serviceablePincodes: pincode } : {}),
    })
      .select('_id requireRetailerApproval')
      .lean();
    const buyerRels = req.user?._id
      ? await RetailerRelationship.find({
          buyerId: req.user._id,
          wholesalerId: { $in: serviceableWs.map((w) => w._id) },
        })
          .select('wholesalerId status')
          .lean()
      : [];
    const relByWs = new Map(buyerRels.map((r) => [String(r.wholesalerId), r.status]));
    const wsFilterIds: Types.ObjectId[] = serviceableWs
      .filter((w) => {
        const relStatus = relByWs.get(String(w._id));
        if (relStatus === 'blocked' || relStatus === 'rejected') return false;
        if (w.requireRetailerApproval && (!relStatus || !['approved', 'active'].includes(relStatus))) return false;
        return true;
      })
      .map((w) => w._id);

    const inactiveMasterIds = await MasterProduct.distinct('_id', {
      $or: [
        { isActive: false },
        { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
      ],
    });
    const filter: Record<string, unknown> = {
      sellerType: 'wholesaler',
      isActive: true,
      moderationStatus: 'approved',
      ...(inactiveMasterIds.length > 0 ? { masterProductId: { $nin: inactiveMasterIds } } : {}),
    };
    if (q) {
      filter.$or = [
        { name: { $regex: q, $options: 'i' } },
        { brand: { $regex: q, $options: 'i' } },
        { sku: { $regex: q, $options: 'i' } },
      ];
    }
    if (categoryId && Types.ObjectId.isValid(categoryId)) {
      filter.categoryId = new Types.ObjectId(categoryId);
    }
    if (wholesalerId && Types.ObjectId.isValid(wholesalerId)) {
      if (wsFilterIds) {
        const isEligible = wsFilterIds.some((id) => String(id) === wholesalerId);
        filter.sellerId = isEligible ? new Types.ObjectId(wholesalerId) : { $in: [] };
      } else {
        filter.sellerId = new Types.ObjectId(wholesalerId);
      }
    } else if (wsFilterIds) {
      filter.sellerId = { $in: wsFilterIds };
    }
    if (brand) filter.brand = { $regex: `^${brand}$`, $options: 'i' };
    if (unit) filter.unit = unit;

    const [products, total] = await Promise.all([
      Product.find(filter)
        .populate('categoryId', 'name slug')
        .populate('masterProductId', 'name nameI18n images description attributes variants packagingType taxClass shelfLife')
        .sort({ isFeatured: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    const sellerIds = [...new Set(products.map((p) => String(p.sellerId)))];
    const [wholesalers, inventories] = await Promise.all([
      Wholesaler.find({ _id: { $in: sellerIds } })
        .select(
          'companyName slug category pincode ratingAvg ratingCount minOrderPaise deliveryChargePaise freeDeliveryAbovePaise dispatchTimeHours supplierCreditEnabled approvalStatus'
        )
        .lean(),
      Inventory.find({ productId: { $in: products.map((p) => p._id) } })
        .select('productId availableStock')
        .lean(),
    ]);

    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const invMap = new Map(inventories.map((i) => [String(i.productId), i.availableStock]));

    const enriched = await Promise.all(
      products.map(async (p) => {
        const evalQty = requestedQtyRaw > 0 ? Math.max(requestedQtyRaw, p.moq || 1) : p.moq || 1;
        const pricing = await resolveWholesalePricingDetail({
          product: p,
          buyerId: req.user?._id,
          quantity: evalQty,
        });
        const mp = p.masterProductId as unknown as {
          images?: string[];
          description?: string;
          attributes?: Record<string, string>;
          variants?: unknown[];
          packagingType?: string;
          taxClass?: string;
          shelfLife?: string;
        } | null;
        return {
          ...p,
          images: p.images?.length ? p.images : mp?.images || [],
          description: p.description || mp?.description || '',
          packagingType: p.packagingType || mp?.packagingType,
          taxClass: p.taxClass || mp?.taxClass,
          attributes: p.attributes && Object.keys(p.attributes).length > 0 ? p.attributes : mp?.attributes || {},
          masterVariants: mp?.variants || [],
          wholesaler: wsMap.get(String(p.sellerId)) || null,
          availableStock: invMap.get(String(p._id)) || 0,
          evaluatedQuantity: evalQty,
          pricing,
        };
      })
    );

    return ok(res, {
      items: enriched,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  })
);

// 3. Live Wholesale Slab & MOQ Pricing Preview
router.get(
  '/pricing',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const productId = String(req.query.productId || '');
    const quantity = Math.max(1, Number(req.query.quantity || 1));
    if (!Types.ObjectId.isValid(productId)) {
      throw new AppError(400, 'Valid productId is required', 'INVALID_PRODUCT');
    }
    const product = await Product.findOne({ _id: productId, sellerType: 'wholesaler', isActive: true }).lean();
    if (!product) {
      throw new AppError(404, 'Wholesale product not found', 'NOT_FOUND');
    }

    const moq = product.moq || 1;
    const maxOrderQty = product.maxOrderQty || 5000;
    const validQty = quantity >= moq && quantity <= maxOrderQty;
    const pricing = await resolveWholesalePricingDetail({
      product,
      buyerId: req.user?._id,
      quantity,
    });
    const subtotalPaise = pricing.unitPricePaise * quantity;
    const gstPaise = calculateGstPaise(subtotalPaise, product.gstBps || 0);

    return ok(res, {
      productId: product._id,
      quantity,
      moq,
      maxOrderQty,
      validQuantity: validQty,
      ...pricing,
      subtotalPaise,
      gstBps: product.gstBps || 0,
      gstPaise,
      lineTotalWithGstPaise: subtotalPaise + gstPaise,
    });
  })
);

// Helper to build structured supplier-grouped persistent B2B cart
async function buildB2BCartSummary(userId: Types.ObjectId | string, requestedPincode?: string) {
  let activePincode = requestedPincode && /^\d{6}$/.test(requestedPincode) ? requestedPincode : '';
  if (!activePincode) {
    const [buyer, defAddr] = await Promise.all([
      User.findById(userId).select('deliveryLocation').lean(),
      Address.findOne({ userId }).sort({ isDefault: -1 }).lean(),
    ]);
    activePincode = buyer?.deliveryLocation?.pincode || defAddr?.pincode || '';
  }

  const cart = await Cart.findOne({ userId, mode: 'b2b' }).lean();
  if (!cart || cart.items.length === 0) {
    return {
      activePincode: activePincode || null,
      supplierGroups: [],
      summary: {
        itemCount: 0,
        supplierCount: 0,
        totalOrdersOnCheckout: 0,
        subtotalPaise: 0,
        gstPaise: 0,
        deliveryFeePaise: 0,
        grandTotalPaise: 0,
        totalSavingsVsMrpPaise: 0,
        hasBlockingIssues: false,
      },
    };
  }

  const productIds = cart.items.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: productIds }, sellerType: 'wholesaler', isActive: true }).lean();
  const prodMap = new Map(products.map((p) => [String(p._id), p]));

  const sellerIds = [...new Set(products.map((p) => String(p.sellerId)))];
  const [wholesalers, inventories] = await Promise.all([
    Wholesaler.find({ _id: { $in: sellerIds } }).lean(),
    Inventory.find({ productId: { $in: productIds } }).lean(),
  ]);
  const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
  const invMap = new Map(inventories.map((i) => [String(i.productId), i.availableStock]));

  const groupMap = new Map<
    string,
    {
      wholesaler: Record<string, unknown>;
      items: Record<string, unknown>[];
      rawEvalInputs: {
        productId: Types.ObjectId;
        categoryId?: Types.ObjectId;
        subcategoryId?: Types.ObjectId;
        name: string;
        quantity: number;
        baseUnitPricePaise: number;
        appliedPricingTier?: string;
        gstBps: number;
      }[];
      subtotalPaise: number;
      discountPaise: number;
      effectiveSubtotalPaise: number;
      gstPaise: number;
      deliveryFeePaise: number;
      totalPaise: number;
      savingsVsMrpPaise: number;
      minOrderShortfallPaise: number;
      b2bPromotions?: Record<string, unknown>;
      issues: string[];
    }
  >();

  let totalSavingsVsMrpPaise = 0;

  for (const cartItem of cart.items) {
    const product = prodMap.get(String(cartItem.productId));
    if (!product) continue;
    const wsId = String(product.sellerId);
    const wholesaler = wsMap.get(wsId);
    if (!wholesaler) continue;

    const availableStock = invMap.get(String(product._id)) || 0;
    const moq = product.moq || 1;
    const maxOrderQty = product.maxOrderQty || 5000;
    const pricing = await resolveWholesalePricingDetail({
      product,
      buyerId: userId,
      quantity: cartItem.quantity,
    });

    const lineSubtotalPaise = pricing.unitPricePaise * cartItem.quantity;
    const lineSavingsPaise = Math.max(0, (product.mrpPaise - pricing.unitPricePaise) * cartItem.quantity);
    totalSavingsVsMrpPaise += lineSavingsPaise;

    if (!groupMap.has(wsId)) {
      const servesPincode =
        !activePincode || (wholesaler.serviceablePincodes || []).includes(activePincode);
      const grpIssues: string[] = [];
      if (!servesPincode) {
        grpIssues.push(`${wholesaler.companyName} does not deliver to pincode ${activePincode}`);
      }
      groupMap.set(wsId, {
        wholesaler: {
          _id: wholesaler._id,
          companyName: wholesaler.companyName,
          category: wholesaler.category,
          pincode: wholesaler.pincode,
          serviceablePincodes: wholesaler.serviceablePincodes || [],
          unavailableForDelivery: !servesPincode,
          minOrderPaise: wholesaler.minOrderPaise || 0,
          deliveryChargePaise: wholesaler.deliveryChargePaise || 0,
          freeDeliveryAbovePaise: wholesaler.freeDeliveryAbovePaise || 0,
          dispatchTimeHours: wholesaler.dispatchTimeHours || 24,
          supplierCreditEnabled: wholesaler.supplierCreditEnabled,
        },
        items: [],
        rawEvalInputs: [],
        subtotalPaise: 0,
        discountPaise: 0,
        effectiveSubtotalPaise: 0,
        gstPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 0,
        savingsVsMrpPaise: 0,
        minOrderShortfallPaise: 0,
        issues: grpIssues,
      });
    }

    const group = groupMap.get(wsId)!;
    const servesPincode =
      !activePincode || (wholesaler.serviceablePincodes || []).includes(activePincode);
    const itemIssues: string[] = [];
    if (!servesPincode) {
      itemIssues.push(`Unavailable for delivery to pincode ${activePincode}`);
    }
    if (cartItem.quantity < moq) {
      itemIssues.push(`Minimum order quantity is ${moq}`);
    }
    if (cartItem.quantity > maxOrderQty) {
      itemIssues.push(`Maximum order quantity is ${maxOrderQty}`);
    }
    if (availableStock < cartItem.quantity) {
      itemIssues.push(`Only ${availableStock} in stock`);
    }
    group.issues.push(...itemIssues.map((iss) => `${product.name}: ${iss}`));
    group.subtotalPaise += lineSubtotalPaise;
    group.savingsVsMrpPaise += lineSavingsPaise;
    group.rawEvalInputs.push({
      productId: product._id,
      categoryId: product.categoryId,
      subcategoryId: product.subcategoryId,
      name: product.name,
      quantity: cartItem.quantity,
      baseUnitPricePaise: pricing.unitPricePaise,
      appliedPricingTier: pricing.appliedPricingTier,
      gstBps: product.gstBps || 0,
    });
    group.items.push({
      productId: product._id,
      name: product.name,
      brand: product.brand,
      sku: product.sku,
      unit: product.unit,
      packSize: product.packSize,
      cartonQuantity: product.cartonQuantity,
      images: product.images,
      moq,
      maxOrderQty,
      availableStock,
      quantity: cartItem.quantity,
      unitPricePaise: pricing.unitPricePaise,
      appliedPricingTier: pricing.appliedPricingTier,
      currentSlab: pricing.currentSlab,
      nextSlab: pricing.nextSlab,
      slabs: pricing.slabs,
      gstBps: product.gstBps || 0,
      taxPaise: 0,
      lineSubtotalPaise,
      lineTotalWithGstPaise: lineSubtotalPaise,
      issues: itemIssues,
    });
  }

  const supplierGroups = [];
  let grandSubtotalPaise = 0;
  let grandDiscountPaise = 0;
  let grandGstPaise = 0;
  let grandDeliveryPaise = 0;
  let firstCouponError: string | undefined;
  let hasBlockingIssues = false;

  for (const grp of groupMap.values()) {
    const ws = grp.wholesaler as {
      _id: Types.ObjectId;
      minOrderPaise: number;
      deliveryChargePaise: number;
      freeDeliveryAbovePaise: number;
    };
    const promoEval = await evaluateB2BCartPromotions({
      buyerId: userId,
      wholesalerId: ws._id,
      items: grp.rawEvalInputs,
      pincode: activePincode || undefined,
      couponCode: cart.couponCode,
      strictCoupon: false,
    });
    if (promoEval.couponError && !firstCouponError) firstCouponError = promoEval.couponError;

    // Recompute GST on post-item-promo subtotal (proportionally factoring order-level discounts too)
    let grpGstPaise = 0;
    const itemEvalMap = new Map(promoEval.items.map((ei) => [String(ei.productId), ei]));
    const postItemSubtotal = promoEval.items.reduce((s, ei) => s + ei.effectiveUnitPricePaise * ei.quantity, 0);
    const orderLevelDisc = promoEval.retailerOfferDiscountPaise + promoEval.categoryDiscountPaise + promoEval.couponDiscountPaise;

    for (const itemObj of grp.items) {
      const ei = itemEvalMap.get(String(itemObj.productId));
      const baseLine = ei ? ei.effectiveUnitPricePaise * ei.quantity : Number(itemObj.lineSubtotalPaise || 0);
      const proportionalOrderDisc = postItemSubtotal > 0 ? Math.round((baseLine / postItemSubtotal) * orderLevelDisc) : 0;
      const taxableLine = Math.max(0, baseLine - proportionalOrderDisc);
      const lineGst = calculateGstPaise(taxableLine, Number(itemObj.gstBps || 0));
      grpGstPaise += lineGst;

      itemObj.effectiveUnitPricePaise = ei ? ei.effectiveUnitPricePaise : itemObj.unitPricePaise;
      itemObj.flashSaleDiscountPaise = ei?.flashSaleDiscountPaise || 0;
      itemObj.productPromoDiscountPaise = ei?.productPromoDiscountPaise || 0;
      itemObj.bulkDiscountPaise = ei?.bulkDiscountPaise || 0;
      itemObj.taxPaise = lineGst;
      itemObj.lineSubtotalPaise = baseLine;
      itemObj.lineTotalWithGstPaise = baseLine + lineGst;
    }

    grp.discountPaise = promoEval.totalDiscountPaise;
    grp.effectiveSubtotalPaise = promoEval.effectiveSubtotalPaise;
    grp.gstPaise = grpGstPaise;
    grp.b2bPromotions = {
      originalSubtotalPaise: promoEval.originalSubtotalPaise,
      flashSaleDiscountPaise: promoEval.flashSaleDiscountPaise,
      productDiscountPaise: promoEval.productDiscountPaise,
      bulkDiscountPaise: promoEval.bulkDiscountPaise,
      retailerOfferDiscountPaise: promoEval.retailerOfferDiscountPaise,
      categoryDiscountPaise: promoEval.categoryDiscountPaise,
      couponDiscountPaise: promoEval.couponDiscountPaise,
      appliedCoupon: promoEval.appliedCoupon,
      couponError: promoEval.couponError,
      appliedPromotions: promoEval.appliedPromotions,
    };

    const deliveryFeePaise =
      ws.freeDeliveryAbovePaise > 0 && grp.effectiveSubtotalPaise >= ws.freeDeliveryAbovePaise
        ? 0
        : ws.deliveryChargePaise;
    grp.deliveryFeePaise = deliveryFeePaise;
    grp.totalPaise = grp.effectiveSubtotalPaise + grp.gstPaise + deliveryFeePaise;
    grp.minOrderShortfallPaise = Math.max(0, ws.minOrderPaise - grp.subtotalPaise);
    grp.savingsVsMrpPaise += promoEval.totalDiscountPaise;
    totalSavingsVsMrpPaise += promoEval.totalDiscountPaise;
    if (grp.issues.length > 0) hasBlockingIssues = true;
    grandSubtotalPaise += grp.subtotalPaise;
    grandDiscountPaise += grp.discountPaise;
    grandGstPaise += grp.gstPaise;
    grandDeliveryPaise += deliveryFeePaise;

    const { rawEvalInputs: _omit, ...cleanGrp } = grp;
    supplierGroups.push(cleanGrp);
  }

  return {
    activePincode: activePincode || null,
    appliedCouponCode: cart.couponCode || null,
    couponError: grandDiscountPaise === 0 ? firstCouponError || null : null,
    supplierGroups,
    summary: {
      itemCount: supplierGroups.reduce((s, g) => s + g.items.length, 0),
      supplierCount: supplierGroups.length,
      totalOrdersOnCheckout: supplierGroups.length,
      subtotalPaise: grandSubtotalPaise,
      discountPaise: grandDiscountPaise,
      effectiveSubtotalPaise: Math.max(0, grandSubtotalPaise - grandDiscountPaise),
      gstPaise: grandGstPaise,
      deliveryFeePaise: grandDeliveryPaise,
      grandTotalPaise: Math.max(0, grandSubtotalPaise - grandDiscountPaise) + grandGstPaise + grandDeliveryPaise,
      totalSavingsVsMrpPaise,
      hasBlockingIssues,
    },
  };
}

// 3b. Eligible B2B Promotions, Flash Sales & Banners for Retailers / Business Buyers
router.get(
  '/promotions/retailer-eligible',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncB2BPromotionLifecycles();
    const now = new Date();
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const targetPortal = String(req.query.portal || 'retailer');
    const rCtx = req.user
      ? await getRetailerContext(req.user._id, pincode)
      : { buyerId: '', segment: 'retail_shopkeeper', pincode: pincode || '' };

    const activeWindow = { isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now } };
    const [coupons, bulkRules, retailerOffers, prodPromos, catOffers, flashSales, banners] = await Promise.all([
      WholesaleCoupon.find({ ...activeWindow, $expr: { $lt: ['$usedCount', '$usageLimit'] } }).sort({ priority: 1 }).lean(),
      BulkDiscountRule.find(activeWindow).sort({ priority: 1 }).lean(),
      RetailerSpecificOffer.find({ ...activeWindow, $expr: { $lt: ['$usedCount', '$usageLimit'] } }).sort({ priority: 1 }).lean(),
      B2BProductPromotion.find({ ...activeWindow, remainingPromoStock: { $gt: 0 } })
        .populate('productId', 'name sku brand unit wholesalePricePaise images')
        .populate('wholesalerId', 'companyName pincode')
        .sort({ priority: 1 })
        .lean(),
      B2BCategoryOffer.find(activeWindow).sort({ priority: 1 }).lean(),
      B2BFlashSale.find(activeWindow).sort({ priority: 1 }).lean(),
      B2BPromotionalBanner.find({
        ...activeWindow,
        targetPortal: { $in: [targetPortal === 'wholesaler' ? 'wholesaler' : 'retailer', 'both'] },
      })
        .sort({ priority: 1 })
        .lean(),
    ]);

    const flashSaleIds = flashSales.map((f) => f._id);
    const flashProducts = flashSaleIds.length
      ? await B2BFlashSaleProduct.find({
          flashSaleId: { $in: flashSaleIds },
          isActive: true,
          remainingPromoQty: { $gt: 0 },
        })
          .populate('productId', 'name sku brand unit wholesalePricePaise images')
          .populate('wholesalerId', 'companyName pincode')
          .lean()
      : [];

    const matchesPinAndBuyer = (pins?: string[], buyerIds?: Types.ObjectId[], scope?: string) => {
      if (pins?.length && (!rCtx.pincode || !pins.includes(rCtx.pincode))) return false;
      if (scope === 'selected' && rCtx.buyerId && buyerIds?.length && !buyerIds.map(String).includes(rCtx.buyerId)) {
        return false;
      }
      if (scope !== 'selected' && buyerIds?.length && rCtx.buyerId && !buyerIds.map(String).includes(rCtx.buyerId)) {
        return false;
      }
      return true;
    };

    return ok(res, {
      pincode: rCtx.pincode || null,
      coupons: coupons.filter((c) => matchesPinAndBuyer(c.targetPincodes, c.targetRetailerIds, c.retailerScope)),
      bulkRules: bulkRules.filter((r) => matchesPinAndBuyer(r.targetPincodes, r.eligibleRetailerIds)),
      retailerOffers: retailerOffers.filter((o) => matchesPinAndBuyer(o.targetPincodes, o.retailerIds)),
      productPromotions: prodPromos.filter((p) => matchesPinAndBuyer(p.targetPincodes)),
      categoryOffers: catOffers.filter((c) => matchesPinAndBuyer(c.targetPincodes, c.retailerIds)),
      flashSales: flashSales
        .filter((fs) => matchesPinAndBuyer(fs.targetPincodes, fs.eligibleRetailerIds))
        .map((fs) => ({
          ...fs,
          products: flashProducts.filter((fp) => String(fp.flashSaleId) === String(fs._id)),
        })),
      banners: banners.filter((b) => matchesPinAndBuyer(b.targetPincodes)),
    });
  })
);

router.post(
  '/promotions/track-event',
  optionalAuth,
  validate(
    z.object({
      entityType: z.enum(['coupon', 'bulk_rule', 'retailer_offer', 'product_promo', 'category_offer', 'flash_sale', 'banner']),
      entityId: z.string().min(12),
      eventType: z.enum(['impression', 'click']),
      portal: z.enum(['retailer', 'wholesaler', 'business-buyer']).default('retailer'),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { entityType, entityId, eventType, portal, pincode } = req.body;
    await B2BPromotionEvent.create({
      entityType,
      entityId: new Types.ObjectId(entityId),
      eventType,
      actorUserId: req.user?._id,
      portal,
      pincode,
    });
    if (entityType === 'banner') {
      await B2BPromotionalBanner.updateOne(
        { _id: entityId },
        { $inc: eventType === 'click' ? { clicks: 1 } : { impressions: 1 } }
      );
    }
    return ok(res, { recorded: true });
  })
);

// 4. Persistent Multi-Supplier B2B Bulk Cart Endpoints
router.get(
  '/cart',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    return ok(res, await buildB2BCartSummary(req.user!._id, pincode));
  })
);

router.post(
  '/cart/coupon',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(z.object({ couponCode: z.string().trim().min(2).max(40), pincode: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.body.couponCode).trim().toUpperCase();
    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Add items to your B2B bulk cart before applying a wholesale coupon', 'EMPTY_CART');
    }
    const products = await Product.find({
      _id: { $in: cart.items.map((i) => i.productId) },
      sellerType: 'wholesaler',
      isActive: true,
    }).lean();
    const prodMap = new Map(products.map((p) => [String(p._id), p]));
    const byWs = new Map<string, { productId: Types.ObjectId; categoryId?: Types.ObjectId; subcategoryId?: Types.ObjectId; name: string; quantity: number; baseUnitPricePaise: number; appliedPricingTier?: string }[]>();
    for (const ci of cart.items) {
      const p = prodMap.get(String(ci.productId));
      if (!p) continue;
      const pricing = await resolveWholesalePricingDetail({ product: p, buyerId: req.user!._id, quantity: ci.quantity });
      const wsKey = String(p.sellerId);
      const list = byWs.get(wsKey) || [];
      list.push({
        productId: p._id,
        categoryId: p.categoryId,
        subcategoryId: p.subcategoryId,
        name: p.name,
        quantity: ci.quantity,
        baseUnitPricePaise: pricing.unitPricePaise,
        appliedPricingTier: pricing.appliedPricingTier,
      });
      byWs.set(wsKey, list);
    }

    let appliedAny = false;
    let firstErr: string | undefined;
    for (const [wsId, wsItems] of byWs.entries()) {
      const ev = await evaluateB2BCartPromotions({
        buyerId: req.user!._id,
        wholesalerId: wsId,
        items: wsItems,
        pincode: req.body.pincode,
        couponCode: code,
        strictCoupon: false,
      });
      if (ev.appliedCoupon) appliedAny = true;
      else if (ev.couponError && !firstErr) firstErr = ev.couponError;
    }

    if (!appliedAny) {
      throw new AppError(400, firstErr || `Wholesale coupon ${code} is not eligible for your current cart`, 'WHOLESALE_COUPON_INVALID');
    }

    cart.couponCode = code;
    await cart.save();
    return ok(res, await buildB2BCartSummary(req.user!._id, req.body.pincode), `Wholesale coupon ${code} applied`);
  })
);

router.delete(
  '/cart/coupon',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Cart.updateOne({ userId: req.user!._id, mode: 'b2b' }, { $unset: { couponCode: '' } });
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    return ok(res, await buildB2BCartSummary(req.user!._id, pincode), 'Wholesale coupon removed');
  })
);

router.post(
  '/cart/items',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(
    z.object({
      productId: z.string().min(12),
      quantity: z.number().int().min(1).max(100000),
      pincode: z.string().regex(/^\d{6}$/).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { productId, quantity, pincode } = req.body;
    const product = await Product.findOne({ _id: productId, sellerType: 'wholesaler', isActive: true });
    if (!product) {
      throw new AppError(404, 'Wholesale product not found', 'PRODUCT_NOT_FOUND');
    }
    if (product.masterProductId) {
      const mp = await MasterProduct.findById(product.masterProductId).select('isActive status').lean();
      if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
        throw new AppError(400, 'This product has been suspended or archived from the Master Catalogue', 'PRODUCT_UNAVAILABLE');
      }
    }
    const ws = await Wholesaler.findOne({
      _id: product.sellerId,
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    });
    if (!ws) {
      throw new AppError(400, 'Wholesaler is currently inactive', 'WHOLESALER_INACTIVE');
    }
    await assertRetailerEligibleForWholesaler({
      wholesalerId: ws._id,
      buyerId: req.user!._id,
      companyName: ws.companyName,
      requireRetailerApproval: ws.requireRetailerApproval,
    });
    if (pincode && !(ws.serviceablePincodes || []).includes(pincode)) {
      throw new AppError(
        400,
        `Sorry! This product from "${ws.companyName}" is currently unavailable for delivery to pincode ${pincode}.`,
        'PINCODE_NOT_SERVICEABLE'
      );
    }

    const moq = product.moq || 1;
    const maxQty = product.maxOrderQty || 5000;
    if (product.hasExpiry && product.expiryDate && new Date(product.expiryDate).getTime() <= Date.now()) {
      throw new AppError(400, `${product.name} batch has expired and cannot be ordered.`, 'PRODUCT_EXPIRED');
    }
    const inv = await Inventory.findOne({ sellerId: product.sellerId, productId: product._id });
    if (!inv) {
      throw new AppError(409, 'Product inventory unavailable', 'INSUFFICIENT_STOCK');
    }

    let cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (!cart) {
      if (quantity < moq) {
        throw new AppError(400, `Minimum order quantity (MOQ) is ${moq} ${product.unit}`, 'MOQ_NOT_MET');
      }
      if (quantity > maxQty) {
        throw new AppError(400, `Maximum order quantity is ${maxQty}`, 'MAX_ORDER_QTY_EXCEEDED');
      }
      if (inv.availableStock < quantity) {
        throw new AppError(409, `Only ${inv.availableStock} units available`, 'INSUFFICIENT_STOCK');
      }
      await Cart.create({
        userId: req.user!._id,
        mode: 'b2b',
        items: [{ productId: product._id, sellerType: 'wholesaler', sellerId: product.sellerId, quantity, addedAt: new Date() }],
      });
    } else {
      const idx = cart.items.findIndex((i) => String(i.productId) === String(product._id));
      const nextQty = idx >= 0 ? cart.items[idx].quantity + quantity : quantity;
      if (nextQty < moq) {
        throw new AppError(400, `Minimum order quantity (MOQ) is ${moq} ${product.unit}`, 'MOQ_NOT_MET');
      }
      if (nextQty > maxQty) {
        throw new AppError(400, `Maximum order quantity is ${maxQty}`, 'MAX_ORDER_QTY_EXCEEDED');
      }
      if (inv.availableStock < nextQty) {
        throw new AppError(409, `Requested quantity exceeds available stock (${inv.availableStock})`, 'INSUFFICIENT_STOCK');
      }
      if (idx >= 0) {
        cart.items[idx].quantity = nextQty;
      } else {
        cart.items.push({ productId: product._id, sellerType: 'wholesaler', sellerId: product.sellerId, quantity, addedAt: new Date() });
      }
      await cart.save();
    }

    return ok(res, await buildB2BCartSummary(req.user!._id), 'Added to bulk cart');
  })
);

router.patch(
  '/cart/items/:productId',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(z.object({ quantity: z.number().int().min(0).max(100000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (!cart) throw new AppError(404, 'B2B bulk cart not found', 'CART_NOT_FOUND');

    const { quantity } = req.body;
    if (quantity === 0) {
      cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
      await cart.save();
      return ok(res, await buildB2BCartSummary(req.user!._id), 'Item removed from bulk cart');
    }

    const idx = cart.items.findIndex((i) => String(i.productId) === req.params.productId);
    if (idx < 0) throw new AppError(404, 'Item not found in bulk cart', 'NOT_FOUND');

    const product = await Product.findById(req.params.productId).lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const moq = product.moq || 1;
    const maxQty = product.maxOrderQty || 5000;
    if (product.hasExpiry && product.expiryDate && new Date(product.expiryDate).getTime() <= Date.now()) {
      throw new AppError(400, `${product.name} batch has expired and cannot be ordered.`, 'PRODUCT_EXPIRED');
    }
    if (quantity < moq) {
      throw new AppError(400, `Minimum order quantity is ${moq} ${product.unit}`, 'MOQ_NOT_MET');
    }
    if (quantity > maxQty) {
      throw new AppError(400, `Maximum order quantity is ${maxQty}`, 'MAX_ORDER_QTY_EXCEEDED');
    }
    const inv = await Inventory.findOne({ productId: product._id });
    if (!inv || inv.availableStock < quantity) {
      throw new AppError(409, `Only ${inv?.availableStock ?? 0} units available`, 'INSUFFICIENT_STOCK');
    }

    cart.items[idx].quantity = quantity;
    await cart.save();
    return ok(res, await buildB2BCartSummary(req.user!._id), 'Bulk cart quantity updated');
  })
);

router.delete(
  '/cart/items/:productId',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (cart) {
      cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
      await cart.save();
    }
    return ok(res, await buildB2BCartSummary(req.user!._id), 'Removed from bulk cart');
  })
);

// 5. Multi-Supplier B2B Cart Checkout -> Automatically splits 1 supplier = 1 independent Order + Payment + Delivery + Credit Ledger
router.post(
  '/cart/checkout',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(
    z.object({
      addressId: z.string().optional(),
      paymentMode: z.enum(['upi', 'bank_transfer', 'netbanking', 'supplier_credit', 'lender_financing']).default('upi'),
      fulfillmentType: z.enum(['wholesaler_delivery', 'self_pickup']).default('wholesaler_delivery'),
      couponCode: z.string().trim().max(40).optional(),
      idempotencyKey: z.string().min(6).max(120).optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const idempotencyBase = body.idempotencyKey || generateRef('B2BCHK');

    const existingOrder = await Order.find({
      buyerId: req.user!._id,
      orderType: 'b2b',
      idempotencyKey: { $regex: `^${idempotencyBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` },
    });
    if (existingOrder.length > 0) {
      return ok(res, { orders: existingOrder, supplierCount: existingOrder.length, idempotentHit: true }, 'B2B orders already created');
    }

    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Your B2B bulk cart is empty', 'EMPTY_CART');
    }

    let address = body.addressId
      ? await Address.findOne({ _id: body.addressId, userId: req.user!._id }).lean()
      : await Address.findOne({ userId: req.user!._id }).sort({ isDefault: -1 }).lean();

    if (!address) {
      const profile = await BusinessProfile.findOne({ userId: req.user!._id }).lean();
      const buyer = await User.findById(req.user!._id).lean();
      if (profile) {
        address = {
          recipientName: profile.businessName,
          mobile: profile.mobile,
          line1: profile.businessAddress,
          pincode: profile.pincode,
          city: profile.city || 'Bhopal',
          state: profile.state || 'Madhya Pradesh',
        } as unknown as typeof address;
      } else if (buyer) {
        throw new AppError(400, 'Add a business delivery address before placing bulk orders', 'ADDRESS_REQUIRED');
      }
    }

    // Group items strictly by wholesalerId (one supplier per purchase order)
    const itemsByWholesaler = new Map<string, { productId: Types.ObjectId; quantity: number }[]>();
    for (const item of cart.items) {
      const p = await Product.findOne({ _id: item.productId, sellerType: 'wholesaler', isActive: true }).lean();
      if (!p) throw new AppError(404, 'One or more cart items are no longer available', 'PRODUCT_NOT_FOUND');
      const key = String(p.sellerId);
      const list = itemsByWholesaler.get(key) || [];
      list.push({ productId: p._id, quantity: item.quantity });
      itemsByWholesaler.set(key, list);
    }

    const createdOrders: unknown[] = [];
    const reservedTracker: { sellerId: Types.ObjectId; productId: Types.ObjectId; qty: number; orderNumber: string }[] = [];
    const promoReservedTracker: { flashSaleProductId?: string; productPromotionId?: string; qty: number }[] = [];
    const activeCouponCode = (body.couponCode || cart.couponCode || '').trim().toUpperCase() || undefined;
    let couponAppliedToAnyOrder = false;
    let firstCouponError: string | undefined;

    try {
      await withTransactionOrFallback(async (session) => {
        for (const [wholesalerIdStr, groupItems] of itemsByWholesaler.entries()) {
          const wholesaler = await Wholesaler.findById(wholesalerIdStr);
          if (
            !wholesaler ||
            wholesaler.approvalStatus !== 'approved' ||
            (wholesaler.accountStatus && wholesaler.accountStatus !== 'active')
          ) {
            throw new AppError(400, 'Selected wholesaler is currently unavailable', 'WHOLESALER_UNAVAILABLE');
          }
          await assertRetailerEligibleForWholesaler({
            wholesalerId: wholesaler._id,
            buyerId: req.user!._id,
            companyName: wholesaler.companyName,
            requireRetailerApproval: wholesaler.requireRetailerApproval,
          });
          if (
            body.fulfillmentType !== 'self_pickup' &&
            address?.pincode &&
            !(wholesaler.serviceablePincodes || []).includes(address.pincode)
          ) {
            throw new AppError(
              400,
              `Wholesaler "${wholesaler.companyName}" does not deliver to pincode ${address.pincode}. Remove unavailable items or choose an eligible address.`,
              'PINCODE_NOT_SERVICEABLE',
              { wholesalerId: String(wholesaler._id), pincode: address.pincode }
            );
          }

          const orderNumber = generateRef('B2B');
          const invoiceNumber = generateRef('INV');
          const resolvedProducts: Array<{
            product: IProduct & { _id: Types.ObjectId };
            quantity: number;
            pricing: Awaited<ReturnType<typeof resolveWholesalePricingDetail>>;
          }> = [];

          for (const entry of groupItems) {
            const product = await Product.findById(entry.productId).lean<IProduct & { _id: Types.ObjectId }>();
            if (!product) throw new AppError(404, 'Wholesale product not found');
            const moq = product.moq || 1;
            const maxQty = product.maxOrderQty || 5000;
            if (product.hasExpiry && product.expiryDate && new Date(product.expiryDate).getTime() <= Date.now()) {
              throw new AppError(400, `${product.name}: expired stock cannot be ordered`, 'PRODUCT_EXPIRED');
            }
            if (entry.quantity < moq) {
              throw new AppError(400, `${product.name}: minimum order quantity is ${moq}`, 'MOQ_NOT_MET');
            }
            if (entry.quantity > maxQty) {
              throw new AppError(400, `${product.name}: maximum order quantity is ${maxQty}`, 'MAX_ORDER_QTY_EXCEEDED');
            }
            const pricing = await resolveWholesalePricingDetail({
              product,
              buyerId: req.user!._id,
              quantity: entry.quantity,
            });
            resolvedProducts.push({ product, quantity: entry.quantity, pricing });
          }

          const promoEval = await evaluateB2BCartPromotions({
            buyerId: req.user!._id,
            wholesalerId: wholesaler._id,
            items: resolvedProducts.map((rp) => ({
              productId: rp.product._id,
              categoryId: rp.product.categoryId,
              subcategoryId: rp.product.subcategoryId,
              name: rp.product.name,
              quantity: rp.quantity,
              baseUnitPricePaise: rp.pricing.unitPricePaise,
              appliedPricingTier: rp.pricing.appliedPricingTier,
            })),
            pincode: address?.pincode,
            couponCode: activeCouponCode,
            strictCoupon: false,
          });
          if (promoEval.appliedCoupon) couponAppliedToAnyOrder = true;
          else if (promoEval.couponError && !firstCouponError) firstCouponError = promoEval.couponError;

          const evalItemMap = new Map(promoEval.items.map((ei) => [String(ei.productId), ei]));
          const postItemSubtotal = promoEval.items.reduce((s, ei) => s + ei.effectiveUnitPricePaise * ei.quantity, 0);
          const orderLevelDiscountPaise =
            promoEval.retailerOfferDiscountPaise + promoEval.categoryDiscountPaise + promoEval.couponDiscountPaise;

          let originalSubtotalPaise = 0;
          let taxPaise = 0;
          const orderLines = [];

          for (const rp of resolvedProducts) {
            const product = rp.product;
            const ei = evalItemMap.get(String(product._id));
            const effectiveUnitPaise = ei ? ei.effectiveUnitPricePaise : rp.pricing.unitPricePaise;
            const origLineSubtotal = rp.pricing.unitPricePaise * rp.quantity;
            originalSubtotalPaise += origLineSubtotal;

            const effLineSubtotal = effectiveUnitPaise * rp.quantity;
            const propOrderDisc =
              postItemSubtotal > 0 ? Math.round((effLineSubtotal / postItemSubtotal) * orderLevelDiscountPaise) : 0;
            const taxableLineSubtotal = Math.max(0, effLineSubtotal - propOrderDisc);
            const lineTax = calculateGstPaise(taxableLineSubtotal, product.gstBps || 0);
            taxPaise += lineTax;

            await reserveInventoryAtomic({
              sellerId: wholesaler._id,
              productId: product._id,
              qty: rp.quantity,
              actorId: req.user!._id,
              referenceType: 'B2BOrder',
              referenceId: orderNumber,
              session,
            });
            reservedTracker.push({ sellerId: wholesaler._id, productId: product._id, qty: rp.quantity, orderNumber });

            if (ei?.flashSaleProductId || ei?.productPromotionId) {
              await reserveB2BPromoStockAtomic({
                flashSaleProductId: ei.flashSaleProductId,
                productPromotionId: ei.productPromotionId,
                qty: rp.quantity,
                session,
              });
              promoReservedTracker.push({
                flashSaleProductId: ei.flashSaleProductId,
                productPromotionId: ei.productPromotionId,
                qty: rp.quantity,
              });
            }

            const isInterState = Boolean(
              wholesaler.state &&
                address?.state &&
                wholesaler.state.trim().toLowerCase() !== address.state.trim().toLowerCase()
            );
            orderLines.push({
              productId: product._id,
              masterProductId: product.masterProductId,
              name: product.name,
              sku: product.sku,
              brand: product.brand,
              unit: product.unit,
              packSize: product.packSize,
              imageUrl: product.images?.[0],
              quantity: rp.quantity,
              acceptedQty: rp.quantity,
              unitPricePaise: effectiveUnitPaise,
              gstBps: product.gstBps || 0,
              taxPaise: lineTax,
              cgstPaise: isInterState ? 0 : Math.floor(lineTax / 2),
              sgstPaise: isInterState ? 0 : lineTax - Math.floor(lineTax / 2),
              igstPaise: isInterState ? lineTax : 0,
              lineTotalPaise: taxableLineSubtotal + lineTax,
              appliedPricingTier: ei?.flashSaleId
                ? 'b2b_flash_sale'
                : ei?.productPromotionId
                  ? 'b2b_product_promo'
                  : ei?.bulkRuleId
                    ? 'b2b_bulk_rule'
                    : rp.pricing.appliedPricingTier,
              pricingSnapshot: {
                ...(rp.pricing.snapshot || {}),
                finalUnitPricePaise: effectiveUnitPaise,
                pricingType: ei?.flashSaleId
                  ? 'flash_sale'
                  : ei?.productPromotionId
                    ? 'promotional'
                    : ei?.bulkRuleId
                      ? 'bulk_discount'
                      : rp.pricing.snapshot?.pricingType || rp.pricing.appliedPricingTier,
                discountPaise:
                  (ei?.flashSaleDiscountPaise || 0) +
                  (ei?.productPromoDiscountPaise || 0) +
                  (ei?.bulkDiscountPaise || 0),
                effectiveAt: new Date(),
              },
            });
          }

          const discountPaise = promoEval.totalDiscountPaise;
          const netSubtotalPaise = Math.max(0, originalSubtotalPaise - discountPaise);
          const deliveryFeePaise =
            body.fulfillmentType === 'self_pickup'
              ? 0
              : wholesaler.freeDeliveryAbovePaise > 0 && netSubtotalPaise >= wholesaler.freeDeliveryAbovePaise
                ? 0
                : wholesaler.deliveryChargePaise || 0;

          const totalPaise = netSubtotalPaise + taxPaise + deliveryFeePaise;
          const comm = await calculateOrderCommission({
            channel: 'b2b',
            sellerType: 'wholesaler',
            sellerId: wholesaler._id,
            orderNumber,
            city: address?.city || wholesaler.city,
            items: resolvedProducts.map((rp) => ({
              productId: rp.product._id,
              categoryId: rp.product.categoryId,
              subcategoryId: rp.product.subcategoryId,
              quantity: rp.quantity,
              lineSubtotalPaise: rp.pricing.unitPricePaise * rp.quantity,
            })),
            grossOrderPaise: originalSubtotalPaise,
            discountPaise,
            taxPaise,
            deliveryChargesPaise: deliveryFeePaise,
          });

          let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';
          if (body.paymentMode === 'supplier_credit') {
            if (!wholesaler.supplierCreditEnabled) {
              throw new AppError(400, `${wholesaler.companyName} does not have Supplier Credit enabled`, 'SUPPLIER_CREDIT_DISABLED');
            }
            const creditAcct = await SupplierCreditAccount.findOne({
              wholesalerId: wholesaler._id,
              buyerId: req.user!._id,
              status: 'active',
            });
            if (!creditAcct) {
              throw new AppError(403, `No active supplier credit account approved with ${wholesaler.companyName}`, 'SUPPLIER_CREDIT_NOT_APPROVED');
            }
            if (creditAcct.outstandingPaise + totalPaise > creditAcct.creditLimitPaise) {
              throw new AppError(400, `Insufficient supplier credit limit with ${wholesaler.companyName}`, 'SUPPLIER_CREDIT_EXCEEDED');
            }
            const before = creditAcct.outstandingPaise;
            creditAcct.outstandingPaise += totalPaise;
            creditAcct.nextDueDate = new Date(Date.now() + (creditAcct.durationDays || 30) * 86400000);
            await creditAcct.save();

            await SupplierCreditTransaction.create({
              transactionRef: generateRef('SCT'),
              accountId: creditAcct._id,
              wholesalerId: wholesaler._id,
              buyerId: req.user!._id,
              type: 'credit_sale',
              amountPaise: totalPaise,
              balanceBeforePaise: before,
              balanceAfterPaise: creditAcct.outstandingPaise,
              dueDate: creditAcct.nextDueDate,
              notes: `B2B Order ${orderNumber}`,
              createdBy: req.user!._id,
            });
            await FinancialLedgerEntry.create({
              entryRef: generateRef('LDG'),
              domain: 'supplier_credit',
              accountId: String(creditAcct._id),
              debitPaise: totalPaise,
              creditPaise: 0,
              referenceType: 'Order',
              referenceId: orderNumber,
              description: `Supplier credit debit for ${orderNumber}`,
            });
            paymentStatus = 'authorized';
          }

          const order = await Order.create({
            orderNumber,
            invoiceNumber,
            invoiceGeneratedAt: new Date(),
            orderType: 'b2b',
            buyerId: req.user!._id,
            sellerType: 'wholesaler',
            sellerId: wholesaler._id,
            items: orderLines,
            status: 'pending',
            statusHistory: [
              {
                status: 'pending',
                timestamp: new Date(),
                updatedBy: req.user!._id,
                note: body.notes || 'B2B bulk checkout order placed',
              },
            ],
            paymentMode: body.paymentMode,
            paymentStatus,
            fulfillmentType: body.fulfillmentType,
            deliveryAddress: {
              recipientName: address!.recipientName,
              mobile: address!.mobile,
              line1: address!.line1,
              pincode: address!.pincode,
              city: address!.city || 'Bhopal',
              state: address!.state || 'Madhya Pradesh',
            },
            subtotalPaise: originalSubtotalPaise,
            discountPaise,
            couponCode: promoEval.appliedCoupon?.code,
            b2bPromotions: {
              originalSubtotalPaise: promoEval.originalSubtotalPaise,
              productDiscountPaise: promoEval.productDiscountPaise,
              bulkDiscountPaise: promoEval.bulkDiscountPaise,
              categoryDiscountPaise: promoEval.categoryDiscountPaise,
              retailerOfferDiscountPaise: promoEval.retailerOfferDiscountPaise,
              flashSaleDiscountPaise: promoEval.flashSaleDiscountPaise,
              couponDiscountPaise: promoEval.couponDiscountPaise,
              couponCode: promoEval.appliedCoupon?.code,
              appliedPromotions: promoEval.appliedPromotions,
            },
            taxPaise,
            deliveryFeePaise,
            platformFeePaise: comm.platformFeePaise,
            sellerPayablePaise: comm.sellerPayablePaise,
            totalPaise,
            idempotencyKey: `${idempotencyBase}:${wholesalerIdStr}`,
          });

          await linkOrderToCommissionRecord({
            orderNumber,
            orderId: order._id,
            city: address?.city || wholesaler.city,
            productId: resolvedProducts[0]?.product._id,
            categoryId: resolvedProducts[0]?.product.categoryId,
          });

          if (promoEval.appliedCoupon && promoEval.couponDiscountPaise > 0) {
            const couponUpdated = await WholesaleCoupon.findOneAndUpdate(
              { _id: promoEval.appliedCoupon.couponId, isActive: true, $expr: { $lt: ['$usedCount', '$usageLimit'] } },
              { $inc: { usedCount: 1 } },
              { new: true, session: session ?? undefined }
            );
            if (!couponUpdated) {
              throw new AppError(409, `Wholesale coupon ${promoEval.appliedCoupon.code} usage limit reached`, 'B2B_COUPON_LIMIT_REACHED');
            }
            await WholesaleCouponRedemption.create({
              couponId: new Types.ObjectId(promoEval.appliedCoupon.couponId),
              couponCode: promoEval.appliedCoupon.code,
              orderId: order._id,
              orderNumber,
              retailerUserId: req.user!._id,
              wholesalerId: wholesaler._id,
              orderAmountPaise: totalPaise,
              discountPaise: promoEval.couponDiscountPaise,
              pincode: address?.pincode,
              status: 'applied',
              redeemedAt: new Date(),
            });
            await publishDomainEvent({
              eventType: 'B2B_COUPON_REDEEMED',
              aggregateType: 'WholesaleCoupon',
              aggregateId: promoEval.appliedCoupon.couponId,
              payload: { code: promoEval.appliedCoupon.code, orderNumber, discountPaise: promoEval.couponDiscountPaise },
              targetRoles: ['super_admin', 'operations_manager'],
              targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
            });
          }

          for (const ap of promoEval.appliedPromotions) {
            await B2BPromotionUsage.create({
              promotionKind: ap.kind as
                | 'coupon'
                | 'bulk_discount'
                | 'retailer_offer'
                | 'product_promotion'
                | 'category_offer'
                | 'flash_sale',
              promotionId: new Types.ObjectId(ap.id),
              promotionCode: ap.code,
              retailerUserId: req.user!._id,
              wholesalerId: wholesaler._id,
              orderId: order._id,
              orderNumber,
              quantity: resolvedProducts.reduce((s, r) => s + r.quantity, 0),
              grossAmountPaise: originalSubtotalPaise,
              discountPaise: ap.discountPaise,
              pincode: address?.pincode,
              status: 'applied',
            });
            if (ap.kind === 'bulk_discount') {
              await BulkDiscountRule.updateOne({ _id: ap.id }, { $inc: { usedCount: 1 } });
            } else if (ap.kind === 'retailer_offer') {
              await RetailerSpecificOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1 } });
            } else if (ap.kind === 'category_offer') {
              await B2BCategoryOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1 } });
            }
          }

          await Delivery.create({
            deliveryRef: generateRef('DLV'),
            orderId: order._id,
            orderType: 'b2b',
            sellerId: wholesaler._id,
            buyerId: req.user!._id,
            status: 'unassigned',
            pickupAddress: `${wholesaler.companyName}, ${wholesaler.address}, ${wholesaler.pincode}`,
            dropAddress: `${address!.line1}, ${address!.city || 'Bhopal'} - ${address!.pincode}`,
            pincode: address!.pincode,
            deliveryChargePaise: deliveryFeePaise,
            partnerEarningPaise: Math.max(4000, Math.round(deliveryFeePaise * 0.8)),
            timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'B2B dispatch awaited' }],
          });

          await Payment.create({
            paymentRef: generateRef('PAY'),
            idempotencyKey: `pay_${idempotencyBase}_${wholesalerIdStr}`,
            orderId: order._id,
            payerId: req.user!._id,
            mode: body.paymentMode,
            amountPaise: totalPaise,
            status: paymentStatus === 'authorized' ? 'pending' : 'initiated',
            isSandbox: true,
          });

          await notificationService.dispatch({
            userId: wholesaler.ownerId,
            event: 'NEW_ORDER',
            title: `New B2B Order ${orderNumber}`,
            message: `Bulk order ${orderNumber} worth ₹${(totalPaise / 100).toFixed(2)} (${orderLines.length} SKU(s)) awaiting confirmation.`,
            metadata: { orderId: String(order._id), orderNumber },
          });
          await notificationService.dispatch({
            userId: req.user!._id,
            event: 'NEW_ORDER',
            title: `Order Placed with ${wholesaler.companyName}`,
            message: `B2B Order ${orderNumber} created independently for ${wholesaler.companyName}.`,
            metadata: { orderId: String(order._id), orderNumber },
          });
          await publishDomainEvent({
            eventType: 'ORDER_CREATED',
            aggregateType: 'Order',
            aggregateId: String(order._id),
            payload: { orderNumber, orderType: 'b2b', totalPaise, wholesalerId: wholesalerIdStr },
            targetRoles: ['super_admin', 'operations_manager'],
            targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
          });

          await publishDomainEvent({
            eventType: 'b2b_order.created',
            aggregateType: 'Order',
            aggregateId: String(order._id),
            payload: { orderNumber, orderType: 'b2b', totalPaise, wholesalerId: wholesalerIdStr, status: order.status },
            targetRoles: ['super_admin', 'operations_manager'],
            targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
          }).catch(() => {});

          await recordRetailerActivity({
            wholesalerId: wholesaler._id,
            buyerId: req.user!._id,
            eventType: 'retailer_order_created',
            title: `B2B Order Placed: ${orderNumber}`,
            description: `Order total ₹${(totalPaise / 100).toFixed(2)} via ${body.paymentMode}.`,
            sourceType: 'B2BOrder',
            sourceRef: orderNumber,
            actorId: req.user!._id,
          }).catch(() => {});

          await publishDomainEvent({
            eventType: 'retailer_order_created',
            aggregateType: 'Order',
            aggregateId: String(order._id),
            targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
            payload: { wholesalerId: wholesalerIdStr, orderNumber, totalPaise },
          }).catch(() => {});

          createdOrders.push(order);
        }

        if (body.couponCode && activeCouponCode && !couponAppliedToAnyOrder) {
          throw new AppError(
            400,
            firstCouponError || `Wholesale coupon ${activeCouponCode} is invalid or ineligible`,
            'WHOLESALE_COUPON_INVALID'
          );
        }

        await Cart.deleteOne({ userId: req.user!._id, mode: 'b2b' });
      });
    } catch (err) {
      for (const pr of promoReservedTracker) {
        await releaseB2BPromoStockAtomic(pr).catch(() => undefined);
      }
      for (const r of reservedTracker) {
        await releaseInventoryAtomic({
          sellerId: r.sellerId,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'B2BCheckoutRollback',
          referenceId: r.orderNumber,
        }).catch(() => undefined);
      }
      throw err;
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'business_buyer',
      action: 'B2B_MULTI_SUPPLIER_CHECKOUT',
      resourceType: 'Order',
      resourceId: String((createdOrders[0] as { _id?: unknown })?._id || ''),
      details: { supplierOrderCount: createdOrders.length, paymentMode: body.paymentMode },
      req,
    });

    return ok(
      res,
      {
        orders: createdOrders,
        supplierCount: createdOrders.length,
        splitNote:
          createdOrders.length > 1
            ? `Cart automatically split into ${createdOrders.length} independent supplier orders.`
            : 'Single supplier bulk order created.',
      },
      'B2B order(s) placed successfully',
      201
    );
  })
);

// 6. B2B GST Invoice View
router.get(
  '/orders/:id/invoice',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findById(req.params.id).lean();
    if (!order || order.orderType !== 'b2b') {
      throw new AppError(404, 'B2B Order not found', 'NOT_FOUND');
    }
    const wholesaler = await Wholesaler.findById(order.sellerId).lean();
    const isAdmin = req.user!.roles.some((r) => ['super_admin', 'admin', 'finance_manager', 'operations_manager'].includes(r));
    const isBuyer = String(order.buyerId) === String(req.user!._id);
    const isWholesalerOwner = wholesaler && String(wholesaler.ownerId) === String(req.user!._id);
    if (!isAdmin && !isBuyer && !isWholesalerOwner) {
      throw new AppError(403, 'Not authorized to view this invoice', 'FORBIDDEN');
    }

    const buyerProfile = await BusinessProfile.findOne({ userId: order.buyerId }).lean();
    const buyerUser = await User.findById(order.buyerId).select('fullName mobile email').lean();
    const payment = await Payment.findOne({ orderId: order._id }).sort({ createdAt: -1 }).lean();

    const invoiceNumber = order.invoiceNumber || `INV-${order.orderNumber}`;
    return ok(res, {
      invoiceNumber,
      generatedAt: order.invoiceGeneratedAt || (order as unknown as { createdAt?: Date }).createdAt || new Date(),
      order,
      buyer: {
        businessBuyerCode: buyerProfile?.businessBuyerCode,
        businessName: buyerProfile?.businessName || buyerUser?.fullName,
        gstin: buyerProfile?.gstin,
        mobile: buyerProfile?.mobile || buyerUser?.mobile,
        address: order.deliveryAddress,
      },
      wholesaler: wholesaler
        ? {
            companyName: wholesaler.companyName,
            gstin: wholesaler.gstin,
            address: wholesaler.address,
            pincode: wholesaler.pincode,
            mobile: wholesaler.mobile,
          }
        : null,
      payment,
    });
  })
);

// 7. Buyer B2B Order Cancellation (releases reserved inventory atomically before dispatch)
router.post(
  '/orders/:id/cancel',
  authenticate,
  validate(z.object({ reason: z.string().min(3).default('Cancelled by buyer') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');
    if (['dispatched', 'in_transit', 'delivered', 'cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, `Order cannot be cancelled once status is "${order.status}"`, 'CANNOT_CANCEL');
    }

    for (const item of order.items) {
      await releaseInventoryAtomic({
        sellerId: order.sellerId,
        productId: item.productId,
        qty: item.quantity,
        actorId: req.user!._id,
        referenceType: 'B2BOrderCancel',
        referenceId: order.orderNumber,
      });
    }

    await reverseB2BOrderPromotions(order);
    await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: 'order_cancelled',
      reason: req.body.reason,
      idempotencyKey: `rev_cancel_${String(order._id)}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });

    order.status = 'cancelled';
    order.statusHistory.push({
      status: 'cancelled',
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: req.body.reason,
    });
    await order.save();

    const ws = await Wholesaler.findById(order.sellerId).select('ownerId companyName');
    if (ws) {
      await notificationService.dispatch({
        userId: ws.ownerId,
        event: 'ORDER_REJECTED',
        title: `B2B Order ${order.orderNumber} Cancelled`,
        message: `Buyer cancelled order ${order.orderNumber}: ${req.body.reason}`,
      });
    }
    await publishDomainEvent({
      eventType: 'ORDER_CANCELLED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, reason: req.body.reason },
      targetRoles: ['super_admin', 'operations_manager'],
      targetUserIds: ws ? [String(ws.ownerId), String(req.user!._id)] : [String(req.user!._id)],
    });

    return ok(res, order, 'B2B order cancelled and reserved stock released');
  })
);

// 8. Reorder Previous Purchase -> Loads back into persistent B2B Bulk Cart
router.post(
  '/orders/:id/reorder',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' }).lean();
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    let cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2b' });
    if (!cart) {
      cart = await Cart.create({ userId: req.user!._id, mode: 'b2b', items: [] });
    }

    const skipped: string[] = [];
    for (const line of order.items) {
      const prod = await Product.findOne({ _id: line.productId, isActive: true }).lean();
      const inv = prod ? await Inventory.findOne({ productId: prod._id }).lean() : null;
      if (!prod || !inv || inv.availableStock < (prod.moq || 1)) {
        skipped.push(line.name);
        continue;
      }
      const addQty = Math.min(inv.availableStock, Math.max(prod.moq || 1, line.quantity));
      const idx = cart.items.findIndex((i) => String(i.productId) === String(prod._id));
      if (idx >= 0) {
        cart.items[idx].quantity = Math.min(inv.availableStock, cart.items[idx].quantity + addQty);
      } else {
        cart.items.push({ productId: prod._id, sellerType: 'wholesaler', sellerId: prod.sellerId, quantity: addQty, addedAt: new Date() });
      }
    }
    await cart.save();

    return ok(res, { ...(await buildB2BCartSummary(req.user!._id)), skipped }, 'Previous items loaded into bulk cart');
  })
);

// 9. B2B Returns & Short-Supply / Damaged Goods Claims
router.get(
  '/returns',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const filter: Record<string, unknown> = { buyerId: req.user!._id };
    if (req.user!.roles.includes('wholesaler') && req.query.scope === 'wholesaler') {
      const ws = await Wholesaler.findOne({ ownerId: req.user!._id }).select('_id');
      if (ws) {
        delete filter.buyerId;
        filter.wholesalerId = ws._id;
      }
    }
    const returns = await B2BReturn.find(filter).sort({ createdAt: -1 }).lean();
    return ok(res, returns);
  })
);

router.post(
  '/returns',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(
    z.object({
      orderId: z.string().min(12),
      type: z
        .enum(['short_qty', 'damaged', 'replacement', 'return', 'short_supply', 'quality_issue', 'wrong_item'])
        .default('damaged'),
      notes: z.string().min(5).max(500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.body.orderId, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const typeMap: Record<string, 'short_qty' | 'damaged' | 'replacement' | 'return'> = {
      short_qty: 'short_qty',
      short_supply: 'short_qty',
      damaged: 'damaged',
      replacement: 'replacement',
      return: 'return',
      quality_issue: 'return',
      wrong_item: 'replacement',
    };
    const normalizedType = typeMap[req.body.type] || 'damaged';

    const ret = await B2BReturn.create({
      returnNumber: generateRef('RET'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      buyerId: req.user!._id,
      wholesalerId: order.sellerId,
      type: normalizedType,
      notes: req.body.notes,
      status: 'requested',
      items: (order.items || []).map((it) => ({
        productId: it.productId,
        name: it.name,
        sku: it.sku,
        orderedQty: it.quantity,
        deliveredQty: it.deliveredQty ?? it.quantity,
        returnQty: it.quantity,
        unitPricePaise: it.unitPricePaise,
        reason: req.body.notes,
        conditionVerified: 'unchecked' as const,
        restockable: false,
      })),
      requestedAmountPaise: order.totalPaise,
      stockRestored: false,
      history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.notes, timestamp: new Date() }],
    });

    const ws = await Wholesaler.findById(order.sellerId).select('ownerId companyName');
    if (ws) {
      await notificationService.dispatch({
        userId: ws.ownerId,
        event: 'RETURN_REQUEST',
        title: `B2B Return/Claim ${ret.returnNumber}`,
        message: `${req.body.type.replace(/_/g, ' ')} reported for ${order.orderNumber}: ${req.body.notes}`,
        metadata: { returnId: String(ret._id), orderId: String(order._id) },
      });
    }
    return ok(res, ret, 'Return / short-supply claim submitted', 201);
  })
);

router.post(
  '/disputes',
  authenticate,
  validate(
    z.object({
      orderId: z.string().min(12),
      category: z
        .enum(['short_supply', 'damaged_goods', 'wrong_item', 'pricing_gst_discrepancy', 'delivery_delay', 'payment_credit_dispute', 'quality_issue', 'other'])
        .default('other'),
      description: z.string().min(8).max(1000),
      evidence: z.array(z.object({ url: z.string().min(1), name: z.string().optional() })).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.body.orderId, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const dispute = await B2BDispute.create({
      disputeRef: generateRef('BDSP'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      poNumber: order.b2bFulfillment?.poNumber,
      buyerId: req.user!._id,
      wholesalerId: order.sellerId,
      category: req.body.category,
      description: req.body.description,
      evidence: (req.body.evidence || []).map((ev: { url: string; name?: string }) => ({
        url: ev.url,
        name: ev.name || 'Evidence',
        uploadedBy: req.user!._id,
        uploadedByRole: 'retailer',
        uploadedAt: new Date(),
      })),
      status: 'open',
      history: [{ status: 'open', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.description, timestamp: new Date() }],
    });

    await publishDomainEvent({
      eventType: 'B2B_DISPUTE_UPDATED',
      aggregateType: 'B2BDispute',
      aggregateId: String(dispute._id),
      targetRoles: ['super_admin', 'admin', 'support_manager', 'operations_manager'],
      payload: { disputeRef: dispute.disputeRef, orderNumber: order.orderNumber, status: 'open' },
    });
    return ok(res, dispute, 'B2B dispute logged cleanly', 201);
  })
);

// 10. Convert Draft Purchase Order (accepted from RFQ Quotation) into Confirmed B2B Order
router.patch(
  '/purchase-orders/:id/convert',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(
    z.object({
      addressId: z.string().optional(),
      paymentMode: z.enum(['upi', 'bank_transfer', 'netbanking', 'supplier_credit']).default('upi'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const po = await PurchaseOrder.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
    if (po.orderId) {
      throw new AppError(400, 'Purchase order already converted into an active B2B order', 'ALREADY_CONVERTED');
    }
    const wholesaler = await Wholesaler.findById(po.wholesalerId);
    if (!wholesaler) throw new AppError(404, 'Wholesaler not found');

    const profile = await BusinessProfile.findOne({ userId: req.user!._id }).lean();
    const addr = req.body.addressId
      ? await Address.findOne({ _id: req.body.addressId, userId: req.user!._id }).lean()
      : await Address.findOne({ userId: req.user!._id }).sort({ isDefault: -1 }).lean();

    const orderNumber = generateRef('B2B');
    const invoiceNumber = generateRef('INV');
    const deliveryFeePaise = wholesaler.freeDeliveryAbovePaise > 0 && po.totalPaise >= wholesaler.freeDeliveryAbovePaise ? 0 : wholesaler.deliveryChargePaise || 0;
    const totalPaise = po.totalPaise + deliveryFeePaise;
    const comm = await calculateOrderCommission({
      channel: 'b2b',
      sellerId: wholesaler._id,
      orderNumber,
      grossOrderPaise: po.totalPaise,
      discountPaise: 0,
      taxPaise: 0,
      deliveryChargesPaise: deliveryFeePaise,
    });

    const firstProd = po.items[0]?.productId ? await Product.findById(po.items[0].productId) : null;
    if (firstProd && po.items[0]?.quantity) {
      await reserveInventoryAtomic({
        sellerId: wholesaler._id,
        productId: firstProd._id,
        qty: po.items[0].quantity,
        actorId: req.user!._id,
        referenceType: 'POConvert',
        referenceId: orderNumber,
      });
    }

    const order = await Order.create({
      orderNumber,
      invoiceNumber,
      invoiceGeneratedAt: new Date(),
      orderType: 'b2b',
      buyerId: req.user!._id,
      sellerType: 'wholesaler',
      sellerId: wholesaler._id,
      items: po.items.map((it) => ({
        productId: it.productId || new Types.ObjectId(),
        name: it.productName,
        sku: firstProd?.sku || po.poNumber,
        unit: it.unit,
        packSize: '1 Unit',
        quantity: it.quantity,
        unitPricePaise: it.unitPricePaise,
        gstBps: 0,
        taxPaise: 0,
        lineTotalPaise: it.lineTotalPaise,
        appliedPricingTier: 'contract',
      })),
      status: 'pending',
      statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: `Converted from PO ${po.poNumber}` }],
      paymentMode: req.body.paymentMode,
      paymentStatus: 'pending',
      fulfillmentType: 'wholesaler_delivery',
      deliveryAddress: {
        recipientName: addr?.recipientName || profile?.businessName || req.user!.fullName,
        mobile: addr?.mobile || profile?.mobile || req.user!.mobile,
        line1: addr?.line1 || profile?.businessAddress || 'Business Address',
        pincode: addr?.pincode || profile?.pincode || wholesaler.pincode,
        city: addr?.city || profile?.city || 'Bhopal',
        state: addr?.state || profile?.state || 'Madhya Pradesh',
      },
      subtotalPaise: po.totalPaise,
      deliveryFeePaise,
      platformFeePaise: comm.platformFeePaise,
      sellerPayablePaise: comm.sellerPayablePaise,
      totalPaise,
    });

    await linkOrderToCommissionRecord({
      orderNumber,
      orderId: order._id,
      city: addr?.city || profile?.city || wholesaler.city,
    });

    po.status = 'converted_to_order';
    po.orderId = order._id;
    await po.save();

    await notificationService.dispatch({
      userId: wholesaler.ownerId,
      event: 'NEW_ORDER',
      title: `PO ${po.poNumber} Converted to Order ${orderNumber}`,
      message: `Business buyer converted purchase order ${po.poNumber} into confirmed order ${orderNumber}.`,
    });

    return ok(res, { po, order }, 'Purchase order converted into active B2B order');
  })
);

// 11. Wholesaler Proposes Order Modification (never silently edits quantities/prices; requires buyer approval)
router.post(
  '/wholesaler/orders/:id/propose-modification',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      reason: z.string().min(5).max(300),
      proposedItems: z
        .array(
          z.object({
            productId: z.string().min(12),
            quantity: z.number().int().min(1),
            unitPricePaise: z.number().int().min(1),
          })
        )
        .optional(),
      proposedTotalPaise: z.number().int().positive().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findOne({ ownerId: req.user!._id });
    if (!ws) throw new AppError(404, 'Wholesaler profile not found');

    const order = await Order.findOne({ _id: req.params.id, sellerId: ws._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found for your wholesale store');
    if (['delivered', 'cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, 'Order can no longer be modified');
    }

    const mappedItems =
      req.body.proposedItems && req.body.proposedItems.length > 0
        ? req.body.proposedItems.map((it: { productId: string; quantity: number; unitPricePaise: number }) => ({
            productId: new Types.ObjectId(it.productId),
            quantity: it.quantity,
            unitPricePaise: it.unitPricePaise,
          }))
        : order.items.map((it, idx) => ({
            productId: it.productId,
            quantity: it.quantity,
            unitPricePaise:
              idx === 0 && req.body.proposedTotalPaise
                ? Math.max(100, Math.round(req.body.proposedTotalPaise / Math.max(1, it.quantity)))
                : it.unitPricePaise,
          }));

    order.pendingModification = {
      proposedItems: mappedItems,
      reason: req.body.reason,
      proposedBy: req.user!._id,
      proposedAt: new Date(),
      buyerApproved: false,
    };
    order.statusHistory.push({
      status: order.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: `Wholesaler proposed modification: ${req.body.reason}`,
    });
    await order.save();

    await notificationService.dispatch({
      userId: order.buyerId,
      event: 'BUSINESS_ORDER_UPDATE',
      title: `Modification Proposed for ${order.orderNumber}`,
      message: `${ws.companyName} proposed updating ${order.orderNumber}: ${req.body.reason}. Please approve or reject in your dashboard.`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    });

    return ok(res, order, 'Modification proposal sent to buyer for approval');
  })
);

// Retailer / Business Buyer requests wholesale trade access from a Wholesaler
router.post(
  '/retailers/request-access',
  authenticate,
  guardApprovedBusinessBuyerIfApplicable,
  validate(z.object({ wholesalerId: z.string(), notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(req.body.wholesalerId);
    if (!ws || ws.approvalStatus !== 'approved') {
      throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');
    }
    const existingRel = await RetailerRelationship.findOne({ wholesalerId: ws._id, buyerId: req.user!._id }).lean();
    if (existingRel && existingRel.status === 'blocked') {
      throw new AppError(
        403,
        `Trade access is currently blocked by ${ws.companyName}. Contact wholesaler or support to unblock.`,
        'RETAILER_BLOCKED'
      );
    }

    const [bp, sh] = await Promise.all([
      BusinessProfile.findOne({ userId: req.user!._id }).lean(),
      Shop.findOne({ ownerId: req.user!._id }).lean(),
    ]);
    const rel = await RetailerRelationship.findOneAndUpdate(
      { wholesalerId: ws._id, buyerId: req.user!._id },
      {
        $set: {
          wholesalerId: ws._id,
          buyerId: req.user!._id,
          shopId: sh?._id,
          businessProfileId: bp?._id,
          businessName: bp?.businessName || sh?.name || `${req.user!.fullName} Store`,
          ownerName: bp?.ownerName || req.user!.fullName,
          mobile: req.user!.mobile,
          email: bp?.businessEmail || req.user!.email,
          address: bp?.businessAddress || sh?.address || '',
          city: bp?.city || 'Bhopal',
          state: bp?.state || 'Madhya Pradesh',
          pincode: bp?.pincode || sh?.pincode || '',
          gstin: bp?.gstin || '',
          status: 'pending',
          onboardingStage: 'requested',
          notes: req.body.notes,
        },
        $push: {
          approvalHistory: {
            action: 'requested',
            status: 'pending',
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            reason: req.body.notes || 'Retailer submitted trade request',
            timestamp: new Date(),
          },
        },
      },
      { upsert: true, new: true }
    );

    await recordRetailerActivity({
      wholesalerId: ws._id,
      retailerId: rel._id,
      buyerId: req.user!._id,
      eventType: 'retailer_connection_requested',
      title: 'New Retailer Connection Request',
      description: req.body.notes || `${rel.businessName} requested trade access.`,
      sourceType: 'RetailerRequest',
      sourceRef: rel.retailerCode || String(rel._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    }).catch(() => {});

    await publishDomainEvent({
      eventType: 'retailer_connection_requested',
      aggregateType: 'RetailerRelationship',
      aggregateId: String(rel._id),
      targetUserIds: [String(req.user!._id), String(ws.ownerId)],
      payload: { wholesalerId: String(ws._id), retailerId: String(rel._id), businessName: rel.businessName },
    }).catch(() => {});

    await notificationService.dispatch({
      userId: String(ws.ownerId),
      event: 'RETAILER_ACCESS_REQUEST',
      title: `New Retailer Trade Request: ${rel.businessName}`,
      message: `${rel.businessName} (${rel.pincode || 'Bhopal'}) requested wholesale buyer approval.`,
      metadata: { retailerId: String(rel._id), wholesalerId: String(ws._id) },
    });

    return ok(res, rel, 'Retailer access request submitted to wholesaler', 201);
  })
);

// Buyer view of WholesaleInvoices issued for their B2B order
router.get(
  '/orders/:id/invoices',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id }).lean();
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const invoices = await WholesaleInvoice.find({ orderId: order._id }).sort({ createdAt: -1 }).lean();
    return ok(res, invoices);
  })
);

export default router;
