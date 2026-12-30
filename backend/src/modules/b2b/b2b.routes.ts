import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, optionalAuth, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { BUSINESS_CATEGORIES, BusinessProfile, Wholesaler } from '../../models/Business.js';
import { User, UserRole } from '../../models/User.js';
import { Category, ContractPrice, Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import {
  B2BCategoryOffer,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
} from '../../models/B2BPromotions.js';
import { Delivery, Order, PurchaseOrder, Quotation, RFQ } from '../../models/Orders.js';
import { FinancialLedgerEntry, LenderApplication, Payment, SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { CreditRequest, SupplierCreditRepayment } from '../../models/CreditManagement.js';
import { SystemSetting } from '../../models/Platform.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { applyBps, calculateGstPaise } from '../../utils/money.js';
import { generateRef } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { calculateOrderCommission } from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { notificationService } from '../../services/notifications.js';
import { assertRetailerEligibleForWholesaler } from '../../services/retailerCrmService.js';
import {
  evaluateB2BCartPromotions,
  releaseB2BPromoStockAtomic,
  reserveB2BPromoStockAtomic,
  reverseB2BOrderPromotions,
} from '../../services/b2bPromotionEngine.js';
import {
  creditSupplierCreditAtomic,
  debitSupplierCreditAtomic,
  postCreditFromReservationOnDispatchAtomic,
  recordCreditAudit,
  releaseSupplierCreditReservationAtomic,
} from '../../services/supplierCreditService.js';
import { resolveAuthoritativeWholesaleQuote } from '../../services/wholesalePricingEngine.js';
import { commitReservedStockAtomic, releaseInventoryAtomic, reserveInventoryAtomic } from '../orders/b2c.routes.js';
import { Types } from 'mongoose';

const router = Router();

/**
 * Resolves the exact unit price for a B2B buyer and quantity, checking:
 * 1. Authorized buyer-specific ContractPrice (highest priority if active & valid)
 * 2. QuantityPriceSlab matching quantity
 * 3. BulkPrice (if qty >= 2 * moq and bulkPricePaise exists)
 * 4. WholesalePrice
 */
export async function resolveWholesaleUnitPrice(params: {
  product: {
    _id: Types.ObjectId;
    categoryId?: Types.ObjectId;
    sellerId: Types.ObjectId;
    wholesalePricePaise?: number;
    bulkPricePaise?: number;
    sellingPricePaise: number;
    mrpPaise?: number;
    moq: number;
  };
  buyerId?: Types.ObjectId;
  quantity: number;
}) {
  const quote = await resolveAuthoritativeWholesaleQuote({
    product: {
      _id: params.product._id,
      categoryId: params.product.categoryId || params.product.sellerId,
      sellerId: params.product.sellerId,
      wholesalePricePaise: params.product.wholesalePricePaise,
      bulkPricePaise: params.product.bulkPricePaise,
      sellingPricePaise: params.product.sellingPricePaise,
      mrpPaise: params.product.mrpPaise ?? params.product.sellingPricePaise,
      moq: params.product.moq,
      gstBps: 0,
    },
    buyerId: params.buyerId,
    quantity: params.quantity,
    includePromoAndBulkRules: true,
  });

  const tier =
    quote.appliedPricingTier === 'contract'
      ? 'contract_price'
      : quote.currentSlab
      ? `slab_${quote.currentSlab.minQty}+`
      : quote.appliedPricingTier;

  return {
    unitPricePaise: quote.finalUnitPricePaise,
    tier,
  };
}

// ---------- PUBLIC B2B DISCOVERY ----------
router.get(
  '/wholesalers',
  asyncHandler(async (req, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const category = req.query.category ? String(req.query.category).trim() : undefined;
    const filter: Record<string, unknown> = {
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (pincode) filter.serviceablePincodes = pincode;
    if (category) filter.category = category;
    const list = await Wholesaler.find(filter).sort({ isFeatured: -1, ratingAvg: -1 }).lean();
    return ok(res, list);
  })
);

router.get(
  '/wholesalers/:idOrSlug',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const key = String(req.params.idOrSlug);
    const isId = /^[0-9a-fA-F]{24}$/.test(key);
    const wholesaler = await Wholesaler.findOne(isId ? { _id: key } : { slug: key }).lean();
    if (!wholesaler) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const products = await Product.find({ sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true })
      .populate('categoryId', 'name slug')
      .lean();
    const productIds = products.map((p) => p._id);
    const [slabs, inventories, contracts] = await Promise.all([
      QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean(),
      Inventory.find({ sellerId: wholesaler._id }).lean(),
      req.user
        ? ContractPrice.find({ wholesalerId: wholesaler._id, buyerId: req.user._id, isActive: true }).lean()
        : Promise.resolve([]),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const contractMap = new Map(contracts.map((c) => [String(c.productId), c]));

    const enriched = products.map((p) => ({
      ...p,
      availableStock: invMap.get(String(p._id))?.availableStock ?? 0,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      // Only expose contract price to that exact authorized buyer
      myContractPricePaise: contractMap.get(String(p._id))?.contractPricePaise ?? null,
    }));

    return ok(res, { wholesaler, products: enriched });
  })
);

router.get(
  '/compare',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const qty = Math.max(1, Number(req.query.qty) || 10);
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;

    const prodFilter: Record<string, unknown> = {
      sellerType: 'wholesaler',
      isActive: true,
    };
    if (q) prodFilter.name = { $regex: q, $options: 'i' };

    const products = await Product.find(prodFilter).sort({ createdAt: -1 }).limit(q ? 40 : 16).lean();

    const wholesalerIds = [...new Set(products.map((p) => String(p.sellerId)))];
    const wsQuery: Record<string, unknown> = {
      _id: { $in: wholesalerIds },
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (pincode) {
      wsQuery.serviceablePincodes = pincode;
    }
    const wholesalers = await Wholesaler.find(wsQuery).lean();
    const wMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    const comparisons = [];
    for (const p of products) {
      const w = wMap.get(String(p.sellerId));
      if (!w) continue;
      const resolved = await resolveWholesaleUnitPrice({ product: p, buyerId: req.user?._id, quantity: qty });
      const slabs = await QuantityPriceSlab.find({ productId: p._id }).sort({ minQty: 1 }).lean();
      comparisons.push({
        productId: p._id,
        productName: p.name,
        brand: p.brand,
        packSize: p.packSize,
        moq: p.moq,
        wholesalerId: w._id,
        wholesalerName: w.companyName,
        wholesalerCategory: w.category,
        ratingAvg: w.ratingAvg,
        deliveryChargePaise: w.deliveryChargePaise,
        dispatchTimeHours: w.dispatchTimeHours,
        supplierCreditEnabled: w.supplierCreditEnabled,
        unitPriceForQtyPaise: resolved.unitPricePaise,
        appliedTier: resolved.tier,
        slabs,
      });
    }
    comparisons.sort((a, b) => a.unitPriceForQtyPaise - b.unitPriceForQtyPaise);
    return ok(res, comparisons);
  })
);

// ---------- BUSINESS BUYER REGISTRATION & PROFILE ----------
router.post(
  '/business-buyer/register',
  authenticate,
  validate(
    z.object({
      businessName: z.string().min(2).max(150),
      ownerName: z.string().min(2).max(120),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      businessType: z.enum(BUSINESS_CATEGORIES),
      businessAddress: z.string().min(5),
      pincode: z.string().regex(/^\d{6}$/),
      city: z.string().default('Bhopal'),
      state: z.string().default('Madhya Pradesh'),
      gstin: z.string().optional(),
      registrationNumber: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const profile = await BusinessProfile.findOneAndUpdate(
      { userId: req.user!._id },
      { userId: req.user!._id, ...req.body, verificationStatus: 'pending' },
      { upsert: true, new: true }
    );
    if (!req.user!.roles.includes('business_buyer')) {
      req.user!.roles.push('business_buyer');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'business_buyer' },
      { userId: req.user!._id, role: 'business_buyer', approvalStatus: 'pending' },
      { upsert: true }
    );
    return ok(res, profile, 'Business buyer profile submitted for verification', 201);
  })
);

router.get(
  '/business-buyer/profile',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const profile = await BusinessProfile.findOne({ userId: req.user!._id });
    return ok(res, profile);
  })
);

// ---------- WHOLESALER REGISTRATION ----------
router.post(
  '/wholesaler/register',
  authenticate,
  validate(
    z.object({
      companyName: z.string().min(2).max(150),
      category: z.string().min(2),
      description: z.string().default(''),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      gstin: z.string().optional(),
      address: z.string().min(5),
      pincode: z.string().regex(/^\d{6}$/),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      minOrderPaise: z.number().int().min(0).default(250000),
      dispatchTimeHours: z.number().int().min(1).default(24),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await Wholesaler.findOne({ ownerId: req.user!._id });
    if (existing) throw new AppError(409, 'Wholesaler profile already exists', 'WHOLESALER_EXISTS');
    const slug = `${req.body.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const wholesaler = await Wholesaler.create({
      ownerId: req.user!._id,
      slug,
      ...req.body,
      approvalStatus: 'pending',
    });
    if (!req.user!.roles.includes('wholesaler')) {
      req.user!.roles.push('wholesaler');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'wholesaler' },
      { userId: req.user!._id, role: 'wholesaler', approvalStatus: 'pending' },
      { upsert: true }
    );
    return ok(res, wholesaler, 'Wholesaler registered and pending Admin approval', 201);
  })
);

// ---------- B2B BULK ORDER CHECKOUT ----------
router.post(
  '/orders/checkout',
  authenticate,
  validate(
    z.object({
      wholesalerId: z.string(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).min(1),
      paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'supplier_credit', 'lender_financing']),
      fulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup']).default('wholesaler_delivery'),
      deliveryAddress: z.object({
        recipientName: z.string().min(2),
        mobile: z.string().regex(/^[6-9]\d{9}$/),
        line1: z.string().min(3),
        pincode: z.string().regex(/^\d{6}$/),
        city: z.string().default('Bhopal'),
        state: z.string().default('Madhya Pradesh'),
      }),
      lenderApplicationId: z.string().optional(),
      couponCode: z.string().trim().max(40).optional(),
      idempotencyKey: z.string().min(8),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const existing = await Order.findOne({ idempotencyKey: body.idempotencyKey, buyerId: req.user!._id });
    if (existing) return ok(res, { order: existing, idempotentReplay: true }, 'B2B order already placed');

    const wholesaler = await Wholesaler.findById(body.wholesalerId);
    if (!wholesaler || wholesaler.approvalStatus !== 'approved') {
      throw new AppError(404, 'Wholesaler unavailable', 'WHOLESALER_UNAVAILABLE');
    }
    await assertRetailerEligibleForWholesaler({
      wholesalerId: wholesaler._id,
      buyerId: req.user!._id,
      companyName: wholesaler.companyName,
      requireRetailerApproval: wholesaler.requireRetailerApproval,
    });

    const locSvc = await checkLocationServiceability({
      pincode: body.deliveryAddress.pincode,
      portal: 'b2b',
      fulfillmentType: body.fulfillmentType,
    });
    if (!locSvc.isServiceable) {
      throw new AppError(
        400,
        `B2B delivery is currently unavailable for PIN ${body.deliveryAddress.pincode} (${locSvc.reason || 'UNAVAILABLE'})`,
        locSvc.reason || 'PINCODE_NOT_SERVICEABLE'
      );
    }

    const orderNumber = generateRef('B2B');
    let subtotalPaise = 0;
    let taxPaise = 0;
    const lines: any[] = [];
    const reserved: { productId: Types.ObjectId; qty: number }[] = [];
    const promoReserved: { flashSaleProductId?: string; productPromotionId?: string; qty: number }[] = [];
    const evalInputs: { productId: Types.ObjectId; categoryId?: Types.ObjectId; subcategoryId?: Types.ObjectId; brand?: string; name: string; quantity: number; baseUnitPricePaise: number; appliedPricingTier?: string; gstBps: number; sku?: string; unit?: string; packSize?: string }[] = [];

    try {
      for (const item of body.items) {
        const prod = await Product.findOne({ _id: item.productId, sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true });
        if (!prod) throw new AppError(404, 'Wholesale product not found', 'NOT_FOUND');
        if (item.quantity < prod.moq) {
          throw new AppError(400, `Minimum order quantity (MOQ) for ${prod.name} is ${prod.moq}`, 'MOQ_NOT_MET');
        }
        if (typeof prod.maxOrderQty === 'number' && item.quantity > prod.maxOrderQty) {
          throw new AppError(400, `Maximum order quantity for ${prod.name} is ${prod.maxOrderQty}`, 'MAX_QTY_EXCEEDED');
        }
        if (prod.hasExpiry && prod.expiryDate && new Date(prod.expiryDate).getTime() <= Date.now()) {
          throw new AppError(400, `${prod.name} batch has expired and cannot be ordered`, 'PRODUCT_EXPIRED');
        }

        await reserveInventoryAtomic({
          sellerId: wholesaler._id,
          productId: prod._id,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrder',
          referenceId: orderNumber,
        });
        reserved.push({ productId: prod._id, qty: item.quantity });

        const resolved = await resolveWholesaleUnitPrice({
          product: prod,
          buyerId: req.user!._id,
          quantity: item.quantity,
        });
        evalInputs.push({
          productId: prod._id,
          categoryId: prod.categoryId,
          subcategoryId: prod.subcategoryId,
          brand: prod.brand,
          name: prod.name,
          quantity: item.quantity,
          baseUnitPricePaise: resolved.unitPricePaise,
          appliedPricingTier: resolved.tier,
          gstBps: prod.gstBps,
          sku: prod.sku,
          unit: prod.unit,
          packSize: prod.packSize,
        });
      }

      const promoEval = await evaluateB2BCartPromotions({
        buyerId: req.user!._id,
        wholesalerId: wholesaler._id,
        items: evalInputs.map((ei) => ({
          productId: ei.productId,
          categoryId: ei.categoryId,
          subcategoryId: ei.subcategoryId,
          brand: ei.brand,
          name: ei.name,
          quantity: ei.quantity,
          baseUnitPricePaise: ei.baseUnitPricePaise,
          appliedPricingTier: ei.appliedPricingTier,
        })),
        pincode: body.deliveryAddress.pincode,
        couponCode: body.couponCode,
        strictCoupon: Boolean(body.couponCode),
      });

      for (let idx = 0; idx < evalInputs.length; idx++) {
        const ei = evalInputs[idx];
        const pe = promoEval.items[idx];
        if (pe?.flashSaleProductId || pe?.productPromotionId) {
          await reserveB2BPromoStockAtomic({
            flashSaleProductId: pe.flashSaleProductId,
            productPromotionId: pe.productPromotionId,
            qty: ei.quantity,
          });
          promoReserved.push({
            flashSaleProductId: pe.flashSaleProductId,
            productPromotionId: pe.productPromotionId,
            qty: ei.quantity,
          });
        }
        const effectiveUnit = pe ? pe.effectiveUnitPricePaise : ei.baseUnitPricePaise;
        const baseOrig = ei.baseUnitPricePaise * ei.quantity;
        const effectiveLineBase = effectiveUnit * ei.quantity;
        const tax = calculateGstPaise(effectiveLineBase, ei.gstBps);
        subtotalPaise += baseOrig;
        taxPaise += tax;

        lines.push({
          productId: ei.productId,
          name: ei.name,
          sku: ei.sku,
          unit: ei.unit,
          packSize: ei.packSize,
          quantity: ei.quantity,
          unitPricePaise: effectiveUnit,
          gstBps: ei.gstBps,
          taxPaise: tax,
          lineTotalPaise: effectiveLineBase + tax,
          appliedPricingTier: pe?.flashSaleId
            ? 'b2b_flash_sale'
            : pe?.productPromotionId
              ? 'b2b_product_promo'
              : ei.appliedPricingTier,
        });
      }

      const discountPaise = promoEval.totalDiscountPaise;
      const netSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);

      if (subtotalPaise < wholesaler.minOrderPaise) {
        throw new AppError(
          400,
          `Wholesaler minimum order is ₹${(wholesaler.minOrderPaise / 100).toFixed(2)}`,
          'MIN_ORDER_NOT_MET'
        );
      }

      const deliveryFeePaise =
        body.fulfillmentType === 'buyer_pickup' || netSubtotalPaise >= wholesaler.freeDeliveryAbovePaise
          ? 0
          : wholesaler.deliveryChargePaise;
      const comm = await calculateOrderCommission({
        channel: 'b2b',
        sellerId: wholesaler._id,
        orderNumber,
        grossOrderPaise: subtotalPaise,
        discountPaise,
        taxPaise,
        deliveryChargesPaise: deliveryFeePaise,
      });
      const platformFeePaise = comm.platformFeePaise;
      const totalPaise = netSubtotalPaise + taxPaise + deliveryFeePaise;
      const sellerPayablePaise = comm.sellerPayablePaise;

      let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';
      const orderId = new Types.ObjectId();

      if (body.paymentMode === 'supplier_credit') {
        await debitSupplierCreditAtomic({
          wholesalerId: wholesaler._id,
          buyerId: req.user!._id,
          amountPaise: totalPaise,
          orderId,
          orderNumber,
          type: 'credit_sale',
          idempotencyKey: `ORDER_SALE_${orderNumber}`,
          notes: `B2B supplier credit order ${orderNumber}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
        paymentStatus = 'authorized';
      } else if (body.paymentMode === 'lender_financing') {
        if (!body.lenderApplicationId) throw new AppError(400, 'Lender application ID required', 'LENDER_APP_REQUIRED');
        const loan = await LenderApplication.findOne({
          _id: body.lenderApplicationId,
          applicantId: req.user!._id,
          lendingType: 'b2b_business',
          status: { $in: ['approved', 'disbursed'] },
        });
        if (!loan || loan.approvedLimitPaise < totalPaise) {
          throw new AppError(400, 'Approved business lender financing insufficient', 'LENDER_NOT_APPROVED');
        }
        paymentStatus = loan.status === 'disbursed' ? 'paid' : 'authorized';
      }

      const order = await Order.create({
        _id: orderId,
        orderNumber,
        orderType: 'b2b',
        buyerId: req.user!._id,
        sellerType: 'wholesaler',
        sellerId: wholesaler._id,
        items: lines,
        status: 'pending',
        statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: 'Bulk B2B order placed' }],
        paymentMode: body.paymentMode,
        paymentStatus,
        fulfillmentType: body.fulfillmentType,
        deliveryAddress: body.deliveryAddress,
        deliveryZoneSnapshot: locSvc.zone
          ? {
              zoneCode: locSvc.zone.code,
              zoneName: locSvc.zone.name,
              deliveryChargePaise: deliveryFeePaise,
              estimatedDeliveryMins: locSvc.zone.estimatedDeliveryMins,
            }
          : undefined,
        subtotalPaise,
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
        platformFeePaise,
        sellerPayablePaise,
        totalPaise,
        idempotencyKey: body.idempotencyKey,
      });

      if (promoEval.appliedCoupon && promoEval.couponDiscountPaise > 0) {
        const couponUpdated = await WholesaleCoupon.findOneAndUpdate(
          { _id: promoEval.appliedCoupon.couponId, isActive: true, $expr: { $lt: ['$usedCount', '$usageLimit'] } },
          { $inc: { usedCount: 1 } },
          { new: true }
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
          pincode: body.deliveryAddress.pincode,
          status: 'applied',
          redeemedAt: new Date(),
        });
        await publishDomainEvent({
          eventType: 'promotion.coupon_redeemed',
          aggregateType: 'WholesaleCoupon',
          aggregateId: promoEval.appliedCoupon.couponId,
          payload: { code: promoEval.appliedCoupon.code, orderNumber, discountPaise: promoEval.couponDiscountPaise },
          targetRoles: ['wholesaler', 'super_admin'],
          targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
        }).catch(() => {});
        if (couponUpdated.usedCount >= couponUpdated.usageLimit) {
          await publishDomainEvent({
            eventType: 'promotion.usage_limit_reached',
            aggregateType: 'WholesaleCoupon',
            aggregateId: promoEval.appliedCoupon.couponId,
            payload: { code: couponUpdated.code },
            targetRoles: ['wholesaler', 'super_admin'],
            targetUserIds: [String(wholesaler.ownerId)],
          }).catch(() => {});
        }
      }

      for (const ap of promoEval.appliedPromotions) {
        await B2BPromotionUsage.create({
          promotionKind: ap.kind as 'coupon' | 'bulk_discount' | 'retailer_offer' | 'product_promotion' | 'category_offer' | 'flash_sale',
          promotionId: new Types.ObjectId(ap.id),
          promotionCode: ap.code,
          retailerUserId: req.user!._id,
          wholesalerId: wholesaler._id,
          orderId: order._id,
          orderNumber,
          quantity: evalInputs.reduce((s, r) => s + r.quantity, 0),
          grossAmountPaise: subtotalPaise,
          discountPaise: ap.discountPaise,
          pincode: body.deliveryAddress.pincode,
          status: 'applied',
        });
        if (ap.kind === 'bulk_discount') {
          await BulkDiscountRule.updateOne({ _id: ap.id }, { $inc: { usedCount: 1, totalDiscountGivenPaise: ap.discountPaise } });
        } else if (ap.kind === 'retailer_offer') {
          await RetailerSpecificOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1 } });
        } else if (ap.kind === 'category_offer') {
          await B2BCategoryOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1, totalDiscountGivenPaise: ap.discountPaise } });
        }
      }

      await Delivery.create({
        deliveryRef: generateRef('DLV-B2B'),
        orderId: order._id,
        orderType: 'b2b',
        sellerId: wholesaler._id,
        buyerId: req.user!._id,
        status: 'unassigned',
        pickupAddress: `${wholesaler.companyName}, ${wholesaler.address}`,
        dropAddress: `${body.deliveryAddress.line1}, ${body.deliveryAddress.city} - ${body.deliveryAddress.pincode}`,
        pincode: body.deliveryAddress.pincode,
        zoneCode: locSvc.zone?.code,
        zoneName: locSvc.zone?.name,
        deliveryChargePaise: deliveryFeePaise,
        partnerEarningPaise: Math.max(10000, Math.round(deliveryFeePaise * 0.7)),
        timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'B2B shipment queued' }],
      });

      let paymentAction = null;
      if (['upi', 'card', 'netbanking', 'gateway'].includes(body.paymentMode)) {
        const paymentRef = generateRef('PAY');
        const gw = await paymentGatewayAdapter.initiateGatewayOrder({ paymentRef, amountPaise: totalPaise, orderNumber });
        await Payment.create({
          paymentRef,
          idempotencyKey: `pay_${body.idempotencyKey}`,
          orderId: order._id,
          payerId: req.user!._id,
          mode: body.paymentMode,
          amountPaise: totalPaise,
          status: 'pending',
          gatewayOrderId: gw.gatewayOrderId,
          isSandbox: gw.isSandbox,
        });
        paymentAction = { paymentRef, gateway: gw };
      }

      await notificationAdapter.notify({
        userId: wholesaler.ownerId,
        event: 'NEW_B2B_ORDER',
        title: `New Bulk Order ${orderNumber}`,
        message: `Received B2B order worth ₹${(totalPaise / 100).toFixed(2)}`,
      });

      await publishDomainEvent({
        eventType: 'ORDER_CREATED',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber, orderType: 'b2b', totalPaise, sellerId: String(wholesaler._id) },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
      });

      await publishDomainEvent({
        eventType: 'b2b_order.created',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber, orderType: 'b2b', totalPaise, wholesalerId: String(wholesaler._id), status: order.status },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
      }).catch(() => {});

      return ok(res, { order, paymentAction }, 'Bulk order placed successfully', 201);
    } catch (err) {
      for (const r of reserved) {
        await releaseInventoryAtomic({
          sellerId: wholesaler._id,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'B2BOrderRollback',
          referenceId: orderNumber,
        });
      }
      for (const pr of promoReserved) {
        await releaseB2BPromoStockAtomic(pr).catch(() => {});
      }
      throw err;
    }
  })
);

// Buyer confirms goods receipt or reports short/damaged items
router.post(
  '/orders/:id/goods-receipt',
  authenticate,
  validate(
    z.object({
      shortQtyNotes: z.string().optional(),
      damagedNotes: z.string().optional(),
      requestReplacement: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');
    const hasIssue = Boolean(req.body.shortQtyNotes || req.body.damagedNotes);
    order.goodsReceipt = {
      confirmedAt: new Date(),
      shortQtyNotes: req.body.shortQtyNotes,
      damagedNotes: req.body.damagedNotes,
      claimStatus: hasIssue ? 'reported' : 'none',
    };
    await order.save();
    return ok(res, order, hasIssue ? 'Goods receipt & claim recorded' : 'Goods receipt confirmed');
  })
);

// Buyer approves/rejects wholesaler-proposed order modification (never silently modified!)
router.post(
  '/orders/:id/approve-modification',
  authenticate,
  validate(z.object({ approve: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order || !order.pendingModification) {
      throw new AppError(404, 'No pending modification found', 'NOT_FOUND');
    }
    order.pendingModification.buyerApproved = req.body.approve;
    if (req.body.approve) {
      let subtotal = 0;
      let tax = 0;
      for (const modItem of order.pendingModification.proposedItems) {
        const existing = order.items.find((i) => String(i.productId) === String(modItem.productId));
        if (existing) {
          existing.quantity = modItem.quantity;
          existing.unitPricePaise = modItem.unitPricePaise;
          const base = modItem.quantity * modItem.unitPricePaise;
          existing.taxPaise = calculateGstPaise(base, existing.gstBps);
          existing.lineTotalPaise = base + existing.taxPaise;
          subtotal += base;
          tax += existing.taxPaise;
        }
      }
      order.subtotalPaise = subtotal;
      order.taxPaise = tax;
      order.totalPaise = subtotal + tax + order.deliveryFeePaise;
      order.sellerPayablePaise = order.totalPaise - order.platformFeePaise;
    }
    await order.save();
    return ok(res, order, req.body.approve ? 'Modification approved by buyer' : 'Modification declined');
  })
);

// ---------- RFQ & NEGOTIATION MODULE ----------
router.get(
  '/rfqs',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const scope = String(req.query.scope || 'buyer');
    const filter = scope === 'marketplace' ? { status: { $in: ['open', 'quoted'] } } : { buyerId: req.user!._id };
    const rfqs = await RFQ.find(filter).sort({ createdAt: -1 }).lean();
    const rfqIds = rfqs.map((r) => r._id);
    const quotations = await Quotation.find({ rfqId: { $in: rfqIds } })
      .populate('wholesalerId', 'companyName ratingAvg city')
      .sort({ offeredPricePerUnitPaise: 1 })
      .lean();

    const enriched = rfqs.map((r) => ({
      ...r,
      quotations: quotations.filter((q) => String(q.rfqId) === String(r._id)),
    }));
    return ok(res, enriched);
  })
);

router.post(
  '/rfqs',
  authenticate,
  validate(
    z.object({
      productName: z.string().min(2),
      productId: z.string().optional(),
      requiredQuantity: z.number().int().min(1),
      unit: z.string().default('bag'),
      requiredDeliveryDate: z.string(),
      deliveryPincode: z.string().regex(/^\d{6}$/),
      deliveryLocation: z.string().min(3),
      expectedPricePaise: z.number().int().positive(),
      specialInstructions: z.string().optional(),
      specification: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rfq = await RFQ.create({
      rfqNumber: generateRef('RFQ'),
      buyerId: req.user!._id,
      ...req.body,
      requiredDeliveryDate: new Date(req.body.requiredDeliveryDate),
    });

    await publishDomainEvent({
      eventType: 'RFQ_CREATED',
      aggregateType: 'RFQ',
      aggregateId: String(rfq._id),
      targetRoles: ['wholesaler', 'super_admin', 'admin', 'operations_manager'],
      payload: { rfqId: String(rfq._id), rfqNumber: rfq.rfqNumber, productName: rfq.productName },
    });

    return ok(res, rfq, 'RFQ published to wholesalers', 201);
  })
);

router.post(
  '/quotations/:id/respond',
  authenticate,
  validate(
    z.object({
      action: z.enum(['accept', 'reject', 'request_revision']),
      message: z.string().optional(),
      targetPricePaise: z.number().int().positive().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) throw new AppError(404, 'Quotation not found', 'NOT_FOUND');
    const rfq = await RFQ.findOne({ _id: quotation.rfqId, buyerId: req.user!._id });
    if (!rfq) throw new AppError(403, 'Only the RFQ owner can respond', 'FORBIDDEN');

    quotation.negotiationHistory.push({
      actorId: req.user!._id,
      actorRole: 'buyer',
      message: req.body.message || `Buyer chose: ${req.body.action}`,
      proposedPricePaise: req.body.targetPricePaise,
      timestamp: new Date(),
    });

    if (req.body.action === 'accept') {
      quotation.status = 'accepted';
      rfq.status = 'accepted';
      await rfq.save();
      await quotation.save();

      const po = await PurchaseOrder.create({
        poNumber: generateRef('PO'),
        buyerId: req.user!._id,
        wholesalerId: quotation.wholesalerId,
        rfqId: rfq._id,
        quotationId: quotation._id,
        items: [
          {
            productId: rfq.productId,
            productName: rfq.productName,
            quantity: rfq.requiredQuantity,
            unit: rfq.unit,
            unitPricePaise: quotation.offeredPricePerUnitPaise,
            lineTotalPaise: quotation.totalOfferedPaise,
          },
        ],
        deliveryChargePaise: quotation.deliveryChargePaise,
        totalPaise: quotation.totalOfferedPaise + quotation.deliveryChargePaise,
        paymentTerms: quotation.paymentTerms,
        status: 'draft',
      });

      await publishDomainEvent({
        eventType: 'QUOTATION_ACCEPTED',
        aggregateType: 'PurchaseOrder',
        aggregateId: String(po._id),
        targetRoles: ['wholesaler', 'super_admin', 'admin', 'operations_manager'],
        payload: { poNumber: po.poNumber, rfqId: String(rfq._id), quotationId: String(quotation._id) },
      });

      return ok(res, { quotation, purchaseOrder: po }, 'Quotation accepted and draft Purchase Order created');
    }

    quotation.status = req.body.action === 'reject' ? 'rejected' : 'revision_requested';
    await quotation.save();
    return ok(res, quotation, 'Quotation response recorded');
  })
);

router.get(
  '/purchase-orders',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pos = await PurchaseOrder.find({ buyerId: req.user!._id })
      .populate('wholesalerId', 'companyName city mobile')
      .sort({ createdAt: -1 });
    return ok(res, pos);
  })
);

// ---------- BUYER SUPPLIER CREDIT ENDPOINTS ----------
router.get(
  '/supplier-credit/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [accounts, transactions, requests, repayments] = await Promise.all([
      SupplierCreditAccount.find({ buyerId: req.user!._id })
        .populate('wholesalerId', 'companyName city mobile supplierCreditEnabled creditSettings')
        .lean(),
      SupplierCreditTransaction.find({ buyerId: req.user!._id }).sort({ createdAt: -1 }).limit(150).lean(),
      CreditRequest.find({ buyerId: req.user!._id, creditSystem: 'retailer_wholesaler' }).sort({ createdAt: -1 }).lean(),
      SupplierCreditRepayment.find({ buyerId: req.user!._id }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return ok(res, { accounts, transactions, requests, repayments });
  })
);

router.post(
  '/supplier-credit/apply',
  authenticate,
  validate(
    z.object({
      wholesalerId: z.string(),
      requestedLimitPaise: z.number().int().positive(),
      durationDays: z.number().int().min(1).max(365).default(30),
      requestedPeriodDays: z.number().int().min(1).max(365).optional(),
      reason: z.string().trim().min(3).max(500).default('Working capital credit facility request'),
      expectedMonthlyPurchasePaise: z.number().int().min(0).default(0),
      supportingDocuments: z.array(z.object({ name: z.string(), url: z.string() })).default([]),
      remarks: z.string().trim().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(req.body.wholesalerId).lean();
    if (!ws || ws.approvalStatus !== 'approved') {
      throw new AppError(404, 'Approved wholesaler not found', 'WHOLESALER_NOT_FOUND');
    }
    if (!ws.supplierCreditEnabled) {
      throw new AppError(400, `${ws.companyName} currently has supplier credit disabled`, 'SUPPLIER_CREDIT_DISABLED');
    }

    const activeDuplicate = await CreditRequest.findOne({
      creditSystem: 'retailer_wholesaler',
      wholesalerId: ws._id,
      buyerId: req.user!._id,
      status: { $in: ['submitted', 'pending_review', 'under_review'] },
    }).lean();
    if (activeDuplicate) {
      throw new AppError(
        409,
        `Active credit request ${activeDuplicate.requestNumber} is already pending review for ${ws.companyName}`,
        'DUPLICATE_CREDIT_REQUEST'
      );
    }

    const bp = await BusinessProfile.findOne({ userId: req.user!._id }).lean();
    let acct = await SupplierCreditAccount.findOne({ wholesalerId: ws._id, buyerId: req.user!._id });
    const existingOutstanding = acct?.outstandingPaise || 0;
    const isNewFacility = !acct;

    if (!acct) {
      acct = await SupplierCreditAccount.create({
        wholesalerId: ws._id,
        buyerId: req.user!._id,
        creditLimitPaise: req.body.requestedLimitPaise,
        durationDays: req.body.durationDays,
        creditPeriodDays: req.body.requestedPeriodDays || req.body.durationDays,
        status: 'pending',
      });
    }

    const requestNumber = generateRef('CREQ');
    const cr = await CreditRequest.create({
      requestNumber,
      creditSystem: 'retailer_wholesaler',
      requestType: isNewFacility ? 'new_facility' : req.body.requestedLimitPaise >= (acct.creditLimitPaise || 0) ? 'limit_increase' : 'limit_reduction',
      accountId: acct._id,
      wholesalerId: ws._id,
      buyerId: req.user!._id,
      retailerName: bp?.businessName || req.user!.fullName,
      counterpartyName: ws.companyName,
      currentLimitPaise: acct.creditLimitPaise || 0,
      requestedLimitPaise: req.body.requestedLimitPaise,
      requestedTenureDays: req.body.durationDays,
      requestedPeriodDays: req.body.requestedPeriodDays || req.body.durationDays,
      expectedMonthlyPurchasePaise: req.body.expectedMonthlyPurchasePaise || 0,
      existingOutstandingSnapshotPaise: existingOutstanding,
      remarks: req.body.remarks || '',
      businessReason: req.body.reason,
      supportingDocuments: req.body.supportingDocuments || [],
      status: 'submitted',
      wholesalerApprovalRequired: true,
      wholesalerDecisionStatus: 'pending',
      requestedBy: req.user!._id,
      requestedByName: bp?.businessName || req.user!.fullName,
      approvalHistory: [
        {
          status: 'submitted',
          actorId: req.user!._id,
          actorName: bp?.businessName || req.user!.fullName,
          note: req.body.reason,
          timestamp: new Date(),
        },
      ],
    });

    await recordCreditAudit({
      action: 'CREDIT_REQUEST_SUBMITTED',
      entityType: 'CreditRequest',
      entityId: String(cr._id),
      actorId: req.user!._id,
      actorName: bp?.businessName || req.user!.fullName,
      summary: `${bp?.businessName || req.user!.fullName} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(2)} credit from ${ws.companyName}`,
    });

    await notificationService.dispatch({
      userId: String(ws.ownerId),
      event: 'SUPPLIER_CREDIT_REQUESTED',
      title: `New Retailer Credit Request (${requestNumber})`,
      message: `${bp?.businessName || req.user!.fullName} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(2)} limit (${req.body.durationDays} days).`,
      metadata: { creditRequestId: String(cr._id), requestNumber, accountId: String(acct._id) },
    }).catch(() => {});

    await publishDomainEvent({
      eventType: 'credit.request.created',
      aggregateType: 'CreditRequest',
      aggregateId: String(cr._id),
      targetUserIds: [String(ws.ownerId), String(req.user!._id)],
      targetRoles: ['super_admin', 'finance_manager'],
      payload: { wholesalerId: String(ws._id), buyerId: String(req.user!._id), requestNumber, requestedLimitPaise: req.body.requestedLimitPaise },
    }).catch(() => {});

    return ok(
      res,
      {
        ...acct.toObject(),
        creditRequest: cr,
      },
      'Supplier credit application submitted to wholesaler',
      201
    );
  })
);

router.post(
  '/supplier-credit/:accountId/repayments/submit',
  authenticate,
  validate(
    z.object({
      amountPaidPaise: z.number().int().positive(),
      paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'online', 'other']).default('upi'),
      paymentReference: z.string().trim().min(3).max(80),
      paymentProofUrl: z.string().trim().optional(),
      orderId: z.string().optional(),
      invoiceNumber: z.string().optional(),
      notes: z.string().trim().max(300).optional(),
      idempotencyKey: z.string().trim().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, buyerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');
    if (req.body.amountPaidPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Submitted repayment cannot exceed outstanding balance', 'OVERPAYMENT');
    }
    if (req.body.idempotencyKey) {
      const dup = await SupplierCreditRepayment.findOne({ idempotencyKey: req.body.idempotencyKey }).lean();
      if (dup) return ok(res, dup, 'Repayment submission already recorded');
    }

    const ws = await Wholesaler.findById(acct.wholesalerId).select('ownerId companyName').lean();
    const repaymentNumber = generateRef('RPY-SUB');
    const rep = await SupplierCreditRepayment.create({
      repaymentNumber,
      idempotencyKey: req.body.idempotencyKey,
      wholesalerId: acct.wholesalerId,
      buyerId: acct.buyerId,
      accountId: acct._id,
      orderId: req.body.orderId && Types.ObjectId.isValid(req.body.orderId) ? new Types.ObjectId(req.body.orderId) : undefined,
      invoiceNumber: req.body.invoiceNumber || '',
      amountDuePaise: acct.outstandingPaise,
      amountPaidPaise: req.body.amountPaidPaise,
      remainingOutstandingPaise: Math.max(0, acct.outstandingPaise - req.body.amountPaidPaise),
      repaymentKind: req.body.amountPaidPaise >= acct.outstandingPaise ? 'full' : 'partial',
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference,
      paymentProofUrl: req.body.paymentProofUrl || '',
      verificationStatus: 'pending_verification',
      notes: req.body.notes || '',
      submittedBy: req.user!._id,
      submittedByName: req.user!.fullName,
    });

    if (ws?.ownerId) {
      await notificationService.dispatch({
        userId: String(ws.ownerId),
        event: 'SUPPLIER_CREDIT_REPAYMENT_SUBMITTED',
        title: `Repayment Proof Submitted (${repaymentNumber})`,
        message: `${req.user!.fullName} submitted ₹${(req.body.amountPaidPaise / 100).toFixed(2)} via ${req.body.paymentMethod} (${req.body.paymentReference}) for verification.`,
        metadata: { repaymentId: String(rep._id), repaymentNumber, accountId: String(acct._id) },
      }).catch(() => {});

      await publishDomainEvent({
        eventType: 'credit.repayment.submitted',
        aggregateType: 'SupplierCreditRepayment',
        aggregateId: String(rep._id),
        targetUserIds: [String(ws.ownerId), String(req.user!._id)],
        payload: { wholesalerId: String(acct.wholesalerId), accountId: String(acct._id), repaymentNumber, amountPaidPaise: req.body.amountPaidPaise },
      }).catch(() => {});
    }

    return ok(res, rep, 'Repayment submitted for wholesaler finance verification', 201);
  })
);

router.post(
  '/supplier-credit/:accountId/repay',
  authenticate,
  validate(z.object({ amountPaise: z.number().int().positive(), paymentMethod: z.string().default('upi'), paymentReference: z.string().optional(), idempotencyKey: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, buyerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');

    const ref = req.body.paymentReference || generateRef('NEFT');
    const result = await creditSupplierCreditAtomic({
      accountId: acct._id,
      amountPaise: req.body.amountPaise,
      type: req.body.amountPaise >= acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
      paymentMethod: req.body.paymentMethod,
      paymentReference: ref,
      idempotencyKey: req.body.idempotencyKey || `BUYER_REPAY_${acct._id}_${ref}`,
      notes: 'Business buyer supplier credit repayment',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });

    if (!result.deduplicated) {
      await SupplierCreditRepayment.create({
        repaymentNumber: generateRef('RPY'),
        wholesalerId: acct.wholesalerId,
        buyerId: acct.buyerId,
        accountId: acct._id,
        amountDuePaise: result.account.outstandingPaise + req.body.amountPaise,
        amountPaidPaise: req.body.amountPaise,
        remainingOutstandingPaise: result.account.outstandingPaise,
        repaymentKind: result.account.outstandingPaise === 0 ? 'full' : 'partial',
        paymentMethod: (['cash', 'upi', 'bank_transfer', 'cheque', 'online'].includes(req.body.paymentMethod) ? req.body.paymentMethod : 'other') as 'upi',
        paymentReference: ref,
        verificationStatus: 'verified',
        notes: 'Business buyer supplier credit repayment',
        submittedBy: req.user!._id,
        submittedByName: req.user!.fullName,
        verifiedBy: req.user!._id,
        verifiedByName: req.user!.fullName,
        verifiedAt: new Date(),
        ledgerTransactionRef: result.transaction.transactionRef,
      }).catch(() => {});
    }

    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(result.account._id),
      targetUserIds: [String(result.account.buyerId)],
      targetRoles: ['wholesaler', 'super_admin', 'admin', 'finance_manager'],
      payload: { accountId: String(result.account._id), txnRef: result.transaction.transactionRef, amountPaise: req.body.amountPaise, outstandingPaise: result.account.outstandingPaise },
    });
    return ok(res, { account: result.account, transaction: result.transaction }, 'Supplier credit repayment recorded');
  })
);

// ---------- WHOLESALER DASHBOARD PROTECTED ROUTES ----------
async function getMyWholesaler(userId: unknown) {
  const w = await Wholesaler.findOne({ $or: [{ ownerId: userId }, { staffIds: userId }] });
  if (!w) throw new AppError(404, 'Wholesaler profile not found', 'WHOLESALER_NOT_FOUND');
  if (w.approvalStatus !== 'approved') {
    throw new AppError(
      403,
      `Wholesaler account is ${w.approvalStatus.replace(/_/g, ' ')} and pending verification.`,
      'WHOLESALER_ACCOUNT_NOT_APPROVED'
    );
  }
  return w;
}

router.get(
  '/wholesaler/profile',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    return ok(res, w);
  })
);

router.get(
  '/wholesaler/products',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const products = await Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').lean();
    const productIds = products.map((p) => p._id);
    const [slabs, invs] = await Promise.all([
      QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean(),
      Inventory.find({ sellerId: w._id }).lean(),
    ]);
    const invMap = new Map(invs.map((i) => [String(i.productId), i]));
    return ok(
      res,
      products.map((p) => ({
        ...p,
        inventory: invMap.get(String(p._id)) || null,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      }))
    );
  })
);

router.post(
  '/wholesaler/products',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      categoryId: z.string(),
      name: z.string().min(2),
      description: z.string().default(''),
      brand: z.string().min(1),
      sku: z.string().min(2),
      images: z.array(z.string()).default([]),
      unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton']).default('carton'),
      packSize: z.string().default('10 KG Bag'),
      cartonQuantity: z.number().int().min(1).default(10),
      mrpPaise: z.number().int().positive(),
      wholesalePricePaise: z.number().int().positive(),
      bulkPricePaise: z.number().int().positive().optional(),
      gstBps: z.number().int().min(0).default(500),
      moq: z.number().int().min(1).default(5),
      maxOrderQty: z.number().int().min(1).default(1000),
      initialStock: z.number().int().min(0).default(200),
      slabs: z
        .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().optional(), pricePaise: z.number().int().positive() }))
        .default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const cat = await Category.findById(req.body.categoryId);
    if (!cat) throw new AppError(404, 'Category not found');

    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const product = await Product.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      slug,
      ...req.body,
      sellingPricePaise: req.body.wholesalePricePaise,
    });

    await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      productId: product._id,
      totalStock: req.body.initialStock,
      reservedStock: 0,
      availableStock: req.body.initialStock,
      lowStockThreshold: 20,
    });

    if (req.body.slabs?.length) {
      await QuantityPriceSlab.insertMany(
        req.body.slabs.map((s: { minQty: number; maxQty?: number; pricePaise: number }) => ({
          productId: product._id,
          wholesalerId: w._id,
          ...s,
        }))
      );
    }
    return ok(res, product, 'Wholesale product created', 201);
  })
);

router.post(
  '/wholesaler/contract-prices',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      buyerMobile: z.string().regex(/^[6-9]\d{9}$/),
      productId: z.string(),
      contractPricePaise: z.number().int().positive(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const buyer = await User.findOne({ mobile: req.body.buyerMobile });
    if (!buyer) throw new AppError(404, 'Business buyer not found', 'NOT_FOUND');

    const cp = await ContractPrice.findOneAndUpdate(
      { wholesalerId: w._id, buyerId: buyer._id, productId: req.body.productId },
      { wholesalerId: w._id, buyerId: buyer._id, productId: req.body.productId, contractPricePaise: req.body.contractPricePaise, isActive: true },
      { upsert: true, new: true }
    );
    return ok(res, cp, 'Buyer-specific contract price saved', 201);
  })
);

router.get(
  '/wholesaler/orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id })
      .populate('buyerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, orders);
  })
);

router.patch(
  '/wholesaler/orders/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['accepted', 'rejected', 'confirmed', 'processing', 'packed', 'dispatched', 'delivered']),
      note: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const order = await Order.findOne({ _id: req.params.id, sellerId: w._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B Order not found', 'NOT_FOUND');

    if (req.body.status === 'rejected') {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrderRejection',
          referenceId: order.orderNumber,
        });
      }
      order.rejectionReason = req.body.note || 'Rejected by wholesaler';
      await reverseB2BOrderPromotions(order);
      if (order.paymentMode === 'supplier_credit') {
        await releaseSupplierCreditReservationAtomic({
          orderId: order._id,
          orderNumber: order.orderNumber,
          reason: order.rejectionReason || 'Rejected by wholesaler',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        }).catch(() => {});
      }
    } else if (req.body.status === 'dispatched' && order.paymentMode === 'supplier_credit') {
      await postCreditFromReservationOnDispatchAtomic({
        orderId: order._id,
        orderNumber: order.orderNumber,
        wholesalerId: w._id,
        buyerId: order.buyerId,
        invoiceNumber: order.invoiceNumber,
        dispatchAmountPaise: order.totalPaise,
        dispatchRef: `WS_STATUS_${order._id}_${Date.now()}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      }).catch(() => {});
    } else if (req.body.status === 'delivered' && order.status !== 'delivered') {
      for (const item of order.items) {
        await commitReservedStockAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrderDelivered',
          referenceId: order.orderNumber,
        });
      }
      await Delivery.updateOne({ orderId: order._id }, { status: 'delivered' });
    }

    order.status = req.body.status;
    order.statusHistory.push({
      status: req.body.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: req.body.note,
    });
    await order.save();

    const mappedStatusEvt =
      req.body.status === 'accepted'
        ? 'b2b:order_accepted'
        : req.body.status === 'rejected'
        ? 'b2b:order_rejected'
        : req.body.status === 'packed'
        ? 'b2b:order_packed'
        : req.body.status === 'dispatched'
        ? 'b2b:order_dispatched'
        : 'b2b:order_status_updated';

    await Promise.all([
      publishDomainEvent({
        eventType: mappedStatusEvt,
        aggregateType: 'Order',
        aggregateId: String(order._id),
        targetUserIds: [String(order.buyerId), String(w.ownerId)],
        targetRoles: ['super_admin', 'operations_manager'],
        payload: { orderId: String(order._id), orderNumber: order.orderNumber, status: order.status },
      }),
      publishDomainEvent({
        eventType: 'b2b:order_status_updated',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        targetUserIds: [String(order.buyerId), String(w.ownerId)],
        targetRoles: ['super_admin', 'operations_manager'],
        payload: { orderId: String(order._id), orderNumber: order.orderNumber, status: order.status },
      }),
    ]).catch(() => {});

    return ok(res, order, 'B2B order updated');
  })
);

// Wholesaler submits quotation or revises quotation for an RFQ
router.post(
  '/wholesaler/rfqs/:rfqId/quote',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      offeredPricePerUnitPaise: z.number().int().positive(),
      deliveryChargePaise: z.number().int().min(0).default(0),
      paymentTerms: z.string().default('Advance or Approved Supplier Credit (30 days)'),
      validDays: z.number().int().min(1).max(60).default(7),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const rfq = await RFQ.findById(req.params.rfqId);
    if (!rfq) throw new AppError(404, 'RFQ not found', 'NOT_FOUND');

    const totalOfferedPaise = req.body.offeredPricePerUnitPaise * rfq.requiredQuantity;
    let quotation = await Quotation.findOne({ rfqId: rfq._id, wholesalerId: w._id });

    if (quotation) {
      if (quotation.status === 'accepted') throw new AppError(400, 'Quotation already accepted');
      quotation.offeredPricePerUnitPaise = req.body.offeredPricePerUnitPaise;
      quotation.totalOfferedPaise = totalOfferedPaise;
      quotation.deliveryChargePaise = req.body.deliveryChargePaise;
      quotation.paymentTerms = req.body.paymentTerms;
      quotation.status = 'revised';
      quotation.negotiationHistory.push({
        actorId: req.user!._id,
        actorRole: 'wholesaler',
        message: req.body.notes || `Revised quote to ₹${(req.body.offeredPricePerUnitPaise / 100).toFixed(2)}/unit`,
        proposedPricePaise: req.body.offeredPricePerUnitPaise,
        timestamp: new Date(),
      });
      await quotation.save();
    } else {
      quotation = await Quotation.create({
        quotationNumber: generateRef('QTN'),
        rfqId: rfq._id,
        wholesalerId: w._id,
        offeredPricePerUnitPaise: req.body.offeredPricePerUnitPaise,
        totalOfferedPaise,
        deliveryChargePaise: req.body.deliveryChargePaise,
        paymentTerms: req.body.paymentTerms,
        validUntil: new Date(Date.now() + req.body.validDays * 86400000),
        notes: req.body.notes,
        negotiationHistory: [
          {
            actorId: req.user!._id,
            actorRole: 'wholesaler',
            message: req.body.notes || `Initial quotation submitted at ₹${(req.body.offeredPricePerUnitPaise / 100).toFixed(2)}/unit`,
            proposedPricePaise: req.body.offeredPricePerUnitPaise,
            timestamp: new Date(),
          },
        ],
      });
      rfq.status = 'quoted';
      await rfq.save();
    }

    await publishDomainEvent({
      eventType: 'QUOTATION_SUBMITTED',
      aggregateType: 'Quotation',
      aggregateId: String(quotation._id),
      targetUserIds: [String(rfq.buyerId)],
      targetRoles: ['super_admin', 'admin'],
      payload: { rfqId: String(rfq._id), quotationNumber: quotation.quotationNumber, totalOfferedPaise },
    });

    return ok(res, quotation, 'Quotation submitted', 201);
  })
);

router.get(
  '/wholesaler/purchase-orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const pos = await PurchaseOrder.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 });
    return ok(res, pos);
  })
);

// Wholesaler Supplier Credit Management
router.get(
  '/wholesaler/supplier-credit',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const accounts = await SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').lean();
    const txns = await SupplierCreditTransaction.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { accounts, transactions: txns });
  })
);

router.patch(
  '/wholesaler/supplier-credit/:accountId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['active', 'rejected', 'blocked']),
      creditLimitPaise: z.number().int().min(0).optional(),
      durationDays: z.number().int().min(1).max(180).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: w._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');

    acct.status = req.body.status;
    if (req.body.creditLimitPaise !== undefined) acct.creditLimitPaise = req.body.creditLimitPaise;
    if (req.body.durationDays !== undefined) acct.durationDays = req.body.durationDays;
    if (req.body.status === 'active') {
      acct.approvedBy = req.user!._id;
      acct.approvedAt = new Date();
    }
    await acct.save();
    return ok(res, acct, `Supplier credit ${req.body.status}`);
  })
);

export default router;
