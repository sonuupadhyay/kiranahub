import { Router } from 'express';
import { z } from 'zod';
import { ClientSession, Types } from 'mongoose';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { couponApplyLimiter, validate } from '../../middleware/security.js';
import { withTransactionOrFallback } from '../../config/db.js';
import { Inventory, MasterProduct, Product, StockMovement } from '../../models/Catalog.js';
import { Cart, Delivery, Order, OrderDispute, OrderReturn } from '../../models/Orders.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { Address, User } from '../../models/User.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  WalletTransaction,
} from '../../models/Finance.js';
import { Coupon, FamilyList, MonthlyBudget, Subscription, SystemSetting } from '../../models/Platform.js';
import {
  CouponRedemption,
  DiscountRule,
  LoyaltyAccount,
  PromotionEvent,
} from '../../models/CustomerPromotions.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { applyBps, calculateGstPaise } from '../../utils/money.js';
import { generateRef } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import {
  calculateOrderCommission,
  linkOrderToCommissionRecord,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import {
  deductLoyaltyPointsAtomic,
  evaluateCartPromotions,
  releaseFlashSaleStockAtomic,
  reserveFlashSaleStockAtomic,
  reverseOrderPromotions,
} from '../../services/promotionEngine.js';

const router = Router();

/**
 * Atomic inventory reservation preventing overselling even under concurrent checkouts.
 */
export async function reserveInventoryAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      availableStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: params.qty,
        availableStock: -params.qty,
      },
    },
    { new: true, session: params.session ?? undefined }
  );

  if (!updated) {
    throw new AppError(409, 'Insufficient available stock for one or more items', 'INSUFFICIENT_STOCK');
  }

  await StockMovement.create(
    [
      {
        inventoryId: updated._id,
        sellerId: params.sellerId,
        productId: params.productId,
        type: 'reserve',
        movementType: 'Order Reservation',
        deltaQty: -params.qty,
        qtyIn: 0,
        qtyOut: params.qty,
        previousStock: updated.availableStock + params.qty,
        updatedStock: updated.availableStock,
        previousQty: updated.availableStock + params.qty,
        newQty: updated.availableStock,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        createdBy: params.actorId,
      },
    ],
    { session: params.session ?? undefined }
  );
  return updated;
}

export async function releaseInventoryAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      reservedStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: -params.qty,
        availableStock: params.qty,
      },
    },
    { new: true, session: params.session ?? undefined }
  );
  if (updated) {
    await StockMovement.create(
      [
        {
          inventoryId: updated._id,
          sellerId: params.sellerId,
          productId: params.productId,
          type: 'release',
          movementType: 'Reservation Release',
          deltaQty: params.qty,
          qtyIn: params.qty,
          qtyOut: 0,
          previousStock: updated.availableStock - params.qty,
          updatedStock: updated.availableStock,
          previousQty: updated.availableStock - params.qty,
          newQty: updated.availableStock,
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          createdBy: params.actorId,
        },
      ],
      { session: params.session ?? undefined }
    );
  }
}

export async function commitReservedStockAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      reservedStock: { $gte: params.qty },
      totalStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: -params.qty,
        totalStock: -params.qty,
      },
    },
    { new: true, session: params.session ?? undefined }
  );
  if (updated) {
    await StockMovement.create(
      [
        {
          inventoryId: updated._id,
          sellerId: params.sellerId,
          productId: params.productId,
          type: 'sale',
          movementType: 'Order Fulfilment',
          deltaQty: -params.qty,
          qtyIn: 0,
          qtyOut: params.qty,
          previousStock: updated.totalStock + params.qty,
          updatedStock: updated.totalStock,
          previousQty: updated.totalStock + params.qty,
          newQty: updated.totalStock,
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          createdBy: params.actorId,
        },
      ],
      { session: params.session ?? undefined }
    );
  }
}

// ---------- CART ----------
interface VariantAwareProduct {
  _id: Types.ObjectId;
  categoryId?: Types.ObjectId;
  name: string;
  sku?: string;
  brand?: string;
  images: string[];
  packSize: string;
  unit: string;
  sellingPricePaise: number;
  wholesalePricePaise?: number;
  mrpPaise: number;
  gstBps?: number;
  moq?: number;
  variants?: Array<{
    variantId: string;
    label: string;
    sku: string;
    unit?: string;
    packSize?: string;
    mrpPaise?: number;
    sellingPricePaise?: number;
    wholesalePricePaise?: number;
    stockQty?: number;
    imageUrl?: string;
    status?: string;
  }>;
}

function resolveProductVariantInfo(
  prod: VariantAwareProduct,
  variantId: string | undefined,
  mode: 'b2c' | 'b2b',
  invAvailableStock: number
) {
  const cleanVariantId = variantId ? String(variantId).trim() : '';
  const variant = cleanVariantId
    ? (prod.variants || []).find((v) => v.variantId === cleanVariantId && v.status !== 'inactive')
    : undefined;
  const baseSell = mode === 'b2b' ? prod.wholesalePricePaise ?? prod.sellingPricePaise : prod.sellingPricePaise;
  const unitPricePaise = variant
    ? mode === 'b2b'
      ? Number(variant.wholesalePricePaise || baseSell)
      : Number(variant.sellingPricePaise ?? variant.wholesalePricePaise ?? baseSell)
    : Number(baseSell || 0);
  const mrpPaise = Number(variant?.mrpPaise || prod.mrpPaise || unitPricePaise);
  const packSize = variant?.packSize || prod.packSize;
  const unit = variant?.unit || prod.unit;
  const sku = variant?.sku || prod.sku || '';
  const image = variant?.imageUrl || prod.images?.[0];
  const availableStock =
    variant && typeof variant.stockQty === 'number' && variant.stockQty > 0
      ? Math.min(invAvailableStock, variant.stockQty)
      : invAvailableStock;

  return {
    variantId: variant?.variantId || (cleanVariantId || undefined),
    variantLabel: variant?.label,
    variantFound: !cleanVariantId || Boolean(variant),
    unitPricePaise,
    mrpPaise,
    packSize,
    unit,
    sku,
    image,
    availableStock,
  };
}

router.get(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    const requestedPincode = req.query.pincode ? String(req.query.pincode).trim() : '';
    let activePincode = /^\d{6}$/.test(requestedPincode) ? requestedPincode : '';
    if (!activePincode) {
      const [u, defAddr] = await Promise.all([
        User.findById(req.user!._id).select('deliveryLocation').lean(),
        Address.findOne({ userId: req.user!._id }).sort({ isDefault: -1 }).lean(),
      ]);
      activePincode = u?.deliveryLocation?.pincode || defAddr?.pincode || '';
    }

    const cart = await Cart.findOne({ userId: req.user!._id, mode }).populate('items.productId').lean();
    if (!cart) {
      return ok(res, {
        mode,
        activePincode: activePincode || null,
        items: [],
        shopGroups: [],
        subtotalPaise: 0,
        productDiscountPaise: 0,
        couponDiscountPaise: 0,
        deliveryFeePaise: 0,
        taxPaise: 0,
        grandTotalPaise: 0,
        hasUnavailableItems: false,
      });
    }

    const sellerIds = [...new Set(cart.items.map((i) => String(i.sellerId)))];
    const productIds = cart.items
      .map((i) => {
        const p = i.productId as unknown as { _id?: Types.ObjectId } | Types.ObjectId;
        return p && typeof p === 'object' && '_id' in p ? p._id : p;
      })
      .filter(Boolean);

    const [shops, wholesalers, inventories] = await Promise.all([
      Shop.find({ _id: { $in: sellerIds } })
        .select('name slug minOrderPaise deliveryFeePaise freeDeliveryAbovePaise serviceablePincodes creditEnabled estimatedDeliveryMins')
        .lean(),
      Wholesaler.find({ _id: { $in: sellerIds } })
        .select('companyName slug minOrderPaise deliveryChargePaise freeDeliveryAbovePaise serviceablePincodes')
        .lean(),
      Inventory.find({ productId: { $in: productIds } }).lean(),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const invMap = new Map(inventories.map((i) => [`${i.sellerId}:${i.productId}`, i]));

    let subtotalPaise = 0;
    let productDiscountPaise = 0;
    let taxPaise = 0;
    let hasUnavailableItems = false;
    const groupsMap = new Map<
      string,
      {
        sellerId: string;
        sellerName: string;
        minOrderPaise: number;
        deliveryFeePaise: number;
        freeDeliveryAbovePaise: number;
        creditEnabled: boolean;
        estimatedDeliveryMins?: number;
        serviceablePincodes: string[];
        isServiceableForPincode: boolean;
        items: unknown[];
        subtotalPaise: number;
        taxPaise: number;
      }
    >();

    for (const item of cart.items) {
      const prod = item.productId as unknown as VariantAwareProduct;
      if (!prod) continue;
      const inv = invMap.get(`${item.sellerId}:${prod._id}`);
      const baseStock = inv?.availableStock ?? 0;
      const vInfo = resolveProductVariantInfo(prod, item.variantId, mode, baseStock);
      const unitPrice = vInfo.unitPricePaise;
      const lineTotal = unitPrice * item.quantity;
      const lineTax = calculateGstPaise(lineTotal, prod.gstBps || 0);
      const mrpDiff = Math.max(0, (vInfo.mrpPaise || unitPrice) - unitPrice) * item.quantity;
      subtotalPaise += lineTotal;
      taxPaise += lineTax;
      productDiscountPaise += mrpDiff;

      const availableStock = vInfo.availableStock;
      const inStock = vInfo.variantFound && availableStock >= item.quantity;
      if (!inStock) hasUnavailableItems = true;

      const sid = String(item.sellerId);
      if (!groupsMap.has(sid)) {
        const s = shopMap.get(sid);
        const w = wsMap.get(sid);
        const pins = s?.serviceablePincodes || w?.serviceablePincodes || [];
        const isServiceableForPincode = !activePincode || pins.includes(activePincode);
        if (!isServiceableForPincode) hasUnavailableItems = true;
        groupsMap.set(sid, {
          sellerId: sid,
          sellerName: s?.name || w?.companyName || 'Seller',
          minOrderPaise: s?.minOrderPaise ?? w?.minOrderPaise ?? 0,
          deliveryFeePaise: s?.deliveryFeePaise ?? w?.deliveryChargePaise ?? 0,
          freeDeliveryAbovePaise: s?.freeDeliveryAbovePaise ?? w?.freeDeliveryAbovePaise ?? 0,
          creditEnabled: Boolean(s?.creditEnabled),
          estimatedDeliveryMins: s?.estimatedDeliveryMins,
          serviceablePincodes: pins,
          isServiceableForPincode,
          items: [],
          subtotalPaise: 0,
          taxPaise: 0,
        });
      }
      const grp = groupsMap.get(sid)!;
      grp.items.push({
        productId: prod._id,
        categoryId: prod.categoryId,
        sellerId: item.sellerId,
        variantId: vInfo.variantId || null,
        variantLabel: vInfo.variantLabel || null,
        name: prod.name,
        brand: prod.brand,
        image: vInfo.image,
        packSize: vInfo.packSize,
        unit: vInfo.unit,
        quantity: item.quantity,
        availableStock,
        inStock,
        unitPricePaise: unitPrice,
        mrpPaise: vInfo.mrpPaise,
        taxPaise: lineTax,
        lineTotalPaise: lineTotal,
        isAvailableForPincode: grp.isServiceableForPincode && inStock,
      });
      grp.subtotalPaise += lineTotal;
      grp.taxPaise += lineTax;
    }

    const shopGroups = Array.from(groupsMap.values()).map((grp) => {
      const effectiveDeliveryFee = grp.subtotalPaise >= grp.freeDeliveryAbovePaise ? 0 : grp.deliveryFeePaise;
      return { ...grp, effectiveDeliveryFeePaise: effectiveDeliveryFee };
    });
    const deliveryFeePaise = shopGroups.reduce((s, g) => s + g.effectiveDeliveryFeePaise, 0);

    const reqCouponCode = req.query.couponCode ? String(req.query.couponCode).trim().toUpperCase() : cart.couponCode;
    const reqLoyaltyPoints =
      req.query.loyaltyPoints !== undefined
        ? Math.max(0, Number(req.query.loyaltyPoints) || 0)
        : cart.loyaltyPointsToRedeem || 0;
    let couponDiscountPaise = 0;
    let flashSaleDiscountPaise = 0;
    let rulesDiscountPaise = 0;
    let loyaltyPointsRedeemed = 0;
    let loyaltyDiscountPaise = 0;
    let appliedDiscountRules: Array<{ ruleId: string; code: string; name: string; nameHi?: string; discountPaise: number }> = [];
    let appliedCoupon: { code: string; title: string; discountPaise: number } | null = null;
    let couponError: string | undefined;
    let loyaltyError: string | undefined;

    if (mode === 'b2c' && subtotalPaise > 0) {
      const evalInputs = shopGroups.flatMap((g) =>
        (g.items as Array<{
          productId: Types.ObjectId;
          categoryId?: Types.ObjectId;
          sellerId: Types.ObjectId;
          brand?: string;
          name: string;
          quantity: number;
          unitPricePaise: number;
        }>).map((it) => ({
          productId: it.productId,
          sellerId: it.sellerId,
          categoryId: it.categoryId,
          brand: it.brand,
          name: it.name,
          quantity: it.quantity,
          baseUnitPricePaise: it.unitPricePaise,
        }))
      );
      const promoEval = await evaluateCartPromotions({
        userId: req.user!._id,
        items: evalInputs,
        pincode: activePincode || undefined,
        couponCode: reqCouponCode,
        redeemLoyaltyPoints: reqLoyaltyPoints,
        strictCoupon: false,
        strictLoyalty: false,
      });
      flashSaleDiscountPaise = promoEval.flashSaleDiscountPaise;
      rulesDiscountPaise = promoEval.rulesDiscountPaise;
      appliedDiscountRules = promoEval.appliedDiscountRules;
      couponDiscountPaise = promoEval.couponDiscountPaise;
      appliedCoupon = promoEval.appliedCoupon
        ? {
            code: promoEval.appliedCoupon.code,
            title: promoEval.appliedCoupon.title,
            discountPaise: promoEval.appliedCoupon.discountPaise,
          }
        : null;
      couponError = promoEval.couponError;
      loyaltyPointsRedeemed = promoEval.loyaltyPointsRedeemed;
      loyaltyDiscountPaise = promoEval.loyaltyDiscountPaise;
      loyaltyError = promoEval.loyaltyError;
    } else if (reqCouponCode && subtotalPaise > 0) {
      const now = new Date();
      const coupon = await Coupon.findOne({
        code: reqCouponCode,
        isActive: true,
        validFrom: { $lte: now },
        validUntil: { $gte: now },
      }).lean();
      if (coupon && subtotalPaise >= coupon.minOrderPaise) {
        couponDiscountPaise =
          coupon.discountType === 'flat' ? coupon.discountValue : applyBps(subtotalPaise, coupon.discountValue);
        if (coupon.maxDiscountPaise) couponDiscountPaise = Math.min(couponDiscountPaise, coupon.maxDiscountPaise);
        couponDiscountPaise = Math.min(couponDiscountPaise, subtotalPaise);
        appliedCoupon = { code: coupon.code, title: coupon.title, discountPaise: couponDiscountPaise };
      }
    }

    const loyaltyAccount = mode === 'b2c' ? await LoyaltyAccount.findOne({ customerId: req.user!._id }).select('availablePoints tier').lean() : null;
    const totalPromoSavingsPaise = flashSaleDiscountPaise + rulesDiscountPaise + couponDiscountPaise + loyaltyDiscountPaise;

    return ok(res, {
      mode,
      activePincode: activePincode || null,
      couponCode: appliedCoupon?.code || cart.couponCode,
      appliedCoupon,
      couponError: couponError || null,
      appliedDiscountRules,
      flashSaleDiscountPaise,
      rulesDiscountPaise,
      loyaltyPointsRedeemed,
      loyaltyDiscountPaise,
      loyaltyError: loyaltyError || null,
      availableLoyaltyPoints: loyaltyAccount?.availablePoints || 0,
      loyaltyTier: loyaltyAccount?.tier || 'bronze',
      items: cart.items,
      shopGroups,
      subtotalPaise,
      productDiscountPaise,
      couponDiscountPaise,
      deliveryFeePaise,
      taxPaise,
      grandTotalPaise: Math.max(0, subtotalPaise - totalPromoSavingsPaise + taxPaise + deliveryFeePaise),
      hasUnavailableItems,
      multiSellerSplitCount: groupsMap.size,
    });
  })
);

router.post(
  '/carts/coupon',
  authenticate,
  couponApplyLimiter,
  validate(z.object({ code: z.string().min(2).max(40), mode: z.enum(['b2c', 'b2b']).default('b2c'), pincode: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.trim().toUpperCase();
    const mode = req.body.mode;
    const cart = await Cart.findOne({ userId: req.user!._id, mode }).populate('items.productId');
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Cart is empty', 'EMPTY_CART');
    }

    if (mode === 'b2c') {
      const evalItems = cart.items
        .map((it) => {
          const prod = it.productId as unknown as {
            _id: Types.ObjectId;
            categoryId?: Types.ObjectId;
            brand?: string;
            name: string;
            sellingPricePaise: number;
          };
          if (!prod?._id) return null;
          return {
            productId: prod._id,
            sellerId: it.sellerId,
            categoryId: prod.categoryId,
            brand: prod.brand,
            name: prod.name,
            quantity: it.quantity,
            baseUnitPricePaise: prod.sellingPricePaise,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const promoEval = await evaluateCartPromotions({
        userId: req.user!._id,
        items: evalItems,
        pincode: req.body.pincode,
        couponCode: code,
        redeemLoyaltyPoints: cart.loyaltyPointsToRedeem || 0,
        strictCoupon: true,
        strictLoyalty: false,
      });

      cart.couponCode = code;
      await cart.save();
      await PromotionEvent.create({
        entityType: 'coupon',
        entityId: new Types.ObjectId(promoEval.appliedCoupon!.couponId),
        code,
        eventType: 'apply',
        customerId: req.user!._id,
        discountPaise: promoEval.couponDiscountPaise,
        pincode: req.body.pincode,
      });
      return ok(
        res,
        {
          couponCode: code,
          title: promoEval.appliedCoupon?.title,
          discountPaise: promoEval.couponDiscountPaise,
        },
        `Coupon ${code} applied (-₹${(promoEval.couponDiscountPaise / 100).toFixed(2)})`
      );
    }

    const now = new Date();
    const coupon = await Coupon.findOne({
      code,
      isActive: true,
      validFrom: { $lte: now },
      validUntil: { $gte: now },
    }).lean();
    if (!coupon) throw new AppError(400, 'Invalid or expired coupon code', 'INVALID_COUPON');
    cart.couponCode = code;
    await cart.save();
    return ok(res, { couponCode: code, title: coupon.title }, `Coupon ${code} applied`);
  })
);

router.post(
  '/carts/loyalty',
  authenticate,
  validate(z.object({ points: z.number().int().min(0).max(100000), pincode: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' }).populate('items.productId');
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Cart is empty', 'EMPTY_CART');
    }
    const pts = req.body.points as number;
    if (pts === 0) {
      cart.loyaltyPointsToRedeem = 0;
      await cart.save();
      return ok(res, { loyaltyPointsToRedeem: 0 }, 'Loyalty points redemption cleared');
    }
    const evalItems = cart.items
      .map((it) => {
        const prod = it.productId as unknown as {
          _id: Types.ObjectId;
          categoryId?: Types.ObjectId;
          brand?: string;
          name: string;
          sellingPricePaise: number;
        };
        if (!prod?._id) return null;
        return {
          productId: prod._id,
          sellerId: it.sellerId,
          categoryId: prod.categoryId,
          brand: prod.brand,
          name: prod.name,
          quantity: it.quantity,
          baseUnitPricePaise: prod.sellingPricePaise,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const promoEval = await evaluateCartPromotions({
      userId: req.user!._id,
      items: evalItems,
      pincode: req.body.pincode,
      couponCode: cart.couponCode,
      redeemLoyaltyPoints: pts,
      strictCoupon: false,
      strictLoyalty: true,
    });
    cart.loyaltyPointsToRedeem = promoEval.loyaltyPointsRedeemed;
    await cart.save();
    return ok(
      res,
      {
        loyaltyPointsToRedeem: promoEval.loyaltyPointsRedeemed,
        loyaltyDiscountPaise: promoEval.loyaltyDiscountPaise,
      },
      `Redeeming ${promoEval.loyaltyPointsRedeemed} loyalty points (-₹${(promoEval.loyaltyDiscountPaise / 100).toFixed(2)})`
    );
  })
);

router.delete(
  '/carts/coupon',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    await Cart.updateOne({ userId: req.user!._id, mode }, { $unset: { couponCode: 1 } });
    return ok(res, { couponCode: null }, 'Coupon removed');
  })
);

router.post(
  '/carts/items',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      productId: z.string(),
      variantId: z.string().max(80).optional(),
      quantity: z.number().int().min(1).max(10000).default(1),
      pincode: z.string().regex(/^\d{6}$/).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, productId, variantId, quantity, pincode } = req.body;
    const product = await Product.findById(productId);
    if (!product || !product.isActive) {
      throw new AppError(404, 'Product unavailable', 'PRODUCT_UNAVAILABLE');
    }
    if (product.masterProductId) {
      const mp = await MasterProduct.findById(product.masterProductId).select('isActive status').lean();
      if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
        throw new AppError(404, 'Product is suspended or unavailable in the Master Catalogue', 'PRODUCT_UNAVAILABLE');
      }
    }
    if (pincode) {
      const sellerPins =
        product.sellerType === 'wholesaler'
          ? (await Wholesaler.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || []
          : (await Shop.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || [];
      if (!sellerPins.includes(pincode)) {
        throw new AppError(
          400,
          'Sorry! This product is currently unavailable for delivery to your pincode.',
          'PINCODE_NOT_SERVICEABLE'
        );
      }
    }
    const inv = await Inventory.findOne({ sellerId: product.sellerId, productId: product._id });
    const vInfo = resolveProductVariantInfo(
      product as unknown as VariantAwareProduct,
      variantId,
      mode,
      inv?.availableStock ?? 0
    );
    if (!vInfo.variantFound) {
      throw new AppError(400, 'Selected variant is unavailable for this product', 'VARIANT_UNAVAILABLE');
    }
    if (!inv || vInfo.availableStock < quantity) {
      throw new AppError(409, 'Requested quantity exceeds available stock', 'INSUFFICIENT_STOCK');
    }

    const normalizedVarId = vInfo.variantId || '';
    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) {
      cart = await Cart.create({
        userId: req.user!._id,
        mode,
        items: [
          {
            productId: product._id,
            sellerType: product.sellerType,
            sellerId: product.sellerId,
            ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
            quantity,
            addedAt: new Date(),
          },
        ],
      });
    } else {
      const idx = cart.items.findIndex(
        (i) => String(i.productId) === String(product._id) && String(i.variantId || '') === normalizedVarId
      );
      if (idx >= 0) {
        const nextQty = cart.items[idx].quantity + quantity;
        if (vInfo.availableStock < nextQty) {
          throw new AppError(409, 'Requested total exceeds available stock', 'INSUFFICIENT_STOCK');
        }
        cart.items[idx].quantity = nextQty;
      } else {
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
          quantity,
          addedAt: new Date(),
        });
      }
      await cart.save();
    }
    return ok(res, cart, 'Item added to cart');
  })
);

router.patch(
  '/carts/items/:productId',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      variantId: z.string().max(80).optional(),
      quantity: z.number().int().min(0).max(10000),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, quantity } = req.body;
    const reqVarId = req.body.variantId ?? (req.query.variantId ? String(req.query.variantId) : undefined);
    const normalizedVarId = reqVarId ? String(reqVarId).trim() : undefined;
    const cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) throw new AppError(404, 'Cart not found', 'NOT_FOUND');

    const matchItem = (i: { productId: Types.ObjectId; variantId?: string }) => {
      if (String(i.productId) !== req.params.productId) return false;
      if (normalizedVarId !== undefined) return String(i.variantId || '') === normalizedVarId;
      return true;
    };

    if (quantity === 0) {
      if (normalizedVarId !== undefined) {
        cart.items = cart.items.filter((i) => !matchItem(i));
      } else {
        const idx = cart.items.findIndex((i) => String(i.productId) === req.params.productId && !i.variantId);
        if (idx >= 0) cart.items.splice(idx, 1);
        else cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
      }
    } else {
      const item =
        (normalizedVarId !== undefined
          ? cart.items.find(matchItem)
          : cart.items.find((i) => String(i.productId) === req.params.productId && !i.variantId) ||
            cart.items.find((i) => String(i.productId) === req.params.productId));
      if (!item) throw new AppError(404, 'Item not in cart', 'NOT_FOUND');
      const [inv, prod] = await Promise.all([
        Inventory.findOne({ sellerId: item.sellerId, productId: item.productId }),
        Product.findById(item.productId).lean(),
      ]);
      const vInfo = prod
        ? resolveProductVariantInfo(
            prod as unknown as VariantAwareProduct,
            item.variantId,
            mode,
            inv?.availableStock ?? 0
          )
        : { availableStock: inv?.availableStock ?? 0 };
      if (!inv || vInfo.availableStock < quantity) {
        throw new AppError(409, 'Insufficient stock', 'INSUFFICIENT_STOCK');
      }
      item.quantity = quantity;
    }
    await cart.save();
    return ok(res, cart, 'Cart updated');
  })
);

router.post(
  '/carts/merge',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            variantId: z.string().max(80).optional(),
            quantity: z.number().int().min(1).max(10000),
          })
        )
        .max(50),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, pincode, items } = req.body as {
      mode: 'b2c' | 'b2b';
      pincode?: string;
      items: Array<{ productId: string; variantId?: string; quantity: number }>;
    };
    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) {
      cart = await Cart.create({ userId: req.user!._id, mode, items: [] });
    }
    const skipped: Array<{ productId: string; reason: string }> = [];

    for (const reqItem of items) {
      if (!Types.ObjectId.isValid(reqItem.productId)) continue;
      const product = await Product.findById(reqItem.productId);
      if (!product || !product.isActive) {
        skipped.push({ productId: reqItem.productId, reason: 'Product unavailable' });
        continue;
      }
      if (product.masterProductId) {
        const mp = await MasterProduct.findById(product.masterProductId).select('isActive status').lean();
        if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
          skipped.push({ productId: reqItem.productId, reason: 'Unavailable in master catalogue' });
          continue;
        }
      }
      if (pincode) {
        const sellerPins =
          product.sellerType === 'wholesaler'
            ? (await Wholesaler.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || []
            : (await Shop.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || [];
        if (!sellerPins.includes(pincode)) {
          skipped.push({ productId: reqItem.productId, reason: `Not serviceable in ${pincode}` });
          continue;
        }
      }
      const inv = await Inventory.findOne({ sellerId: product.sellerId, productId: product._id });
      const vInfo = resolveProductVariantInfo(
        product as unknown as VariantAwareProduct,
        reqItem.variantId,
        mode,
        inv?.availableStock ?? 0
      );
      if (!vInfo.variantFound || vInfo.availableStock < 1) {
        skipped.push({ productId: reqItem.productId, reason: 'Out of stock' });
        continue;
      }

      const normalizedVarId = vInfo.variantId || '';
      const existingIdx = cart.items.findIndex(
        (ci) =>
          String(ci.productId) === String(product._id) &&
          String(ci.sellerId) === String(product.sellerId) &&
          String(ci.variantId || '') === normalizedVarId
      );
      if (existingIdx >= 0) {
        const nextQty = Math.min(vInfo.availableStock, cart.items[existingIdx].quantity + reqItem.quantity);
        cart.items[existingIdx].quantity = Math.max(product.moq || 1, nextQty);
      } else {
        const initialQty = Math.min(vInfo.availableStock, Math.max(product.moq || 1, reqItem.quantity));
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
          quantity: initialQty,
          addedAt: new Date(),
        });
      }
    }

    await cart.save();
    return ok(res, { cart, skipped }, 'Guest cart merged with verified backend stock');
  })
);

router.post(
  '/carts/reorder/:orderId',
  authenticate,
  validate(z.object({ pincode: z.string().regex(/^\d{6}$/).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.orderId, buyerId: req.user!._id, orderType: 'b2c' });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const pincode = req.body.pincode;
    let cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    if (!cart) cart = await Cart.create({ userId: req.user!._id, mode: 'b2c', items: [] });

    let addedCount = 0;
    const skipped: Array<{ name: string; reason: string }> = [];

    for (const oi of order.items || []) {
      const product = await Product.findById(oi.productId);
      if (!product || !product.isActive) {
        skipped.push({ name: oi.name || 'Item', reason: 'Product unavailable' });
        continue;
      }
      if (pincode) {
        const shop = await Shop.findById(product.sellerId).select('serviceablePincodes approvalStatus accountStatus').lean();
        if (!shop || shop.approvalStatus !== 'approved' || shop.accountStatus === 'blocked' || !(shop.serviceablePincodes || []).includes(pincode)) {
          skipped.push({ name: product.name, reason: 'Shop unavailable for selected pincode' });
          continue;
        }
      }
      const inv = await Inventory.findOne({ sellerId: product.sellerId, productId: product._id });
      const maxAvail = inv?.availableStock ?? 0;
      if (maxAvail < (product.moq || 1)) {
        skipped.push({ name: product.name, reason: 'Out of stock' });
        continue;
      }
      const targetQty = Math.min(maxAvail, Math.max(product.moq || 1, oi.quantity || 1));
      const idx = cart.items.findIndex((ci) => String(ci.productId) === String(product._id));
      if (idx >= 0) {
        cart.items[idx].quantity = Math.min(maxAvail, cart.items[idx].quantity + targetQty);
      } else {
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          quantity: targetQty,
          addedAt: new Date(),
        });
      }
      addedCount += 1;
    }

    if (addedCount === 0) {
      throw new AppError(400, 'None of the items from this order are currently available for reorder', 'REORDER_UNAVAILABLE');
    }
    await cart.save();
    return ok(res, { cart, addedCount, skipped }, `Added ${addedCount} available item(s) to cart`);
  })
);

router.delete(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    await Cart.deleteOne({ userId: req.user!._id, mode });
    return ok(res, { cleared: true });
  })
);

// ---------- B2C CHECKOUT (SPLITS BY SHOP AUTOMATICALLY) ----------
const b2cCheckoutSchema = z.object({
  addressId: z.string(),
  shopId: z.string().optional(),
  paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'cash', 'shopkeeper_credit', 'lender_financing']),
  fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
  substitutionPreference: z.enum(['accept_similar', 'contact_before_replace', 'cancel_item']).default('contact_before_replace'),
  deliverySlot: z.string().max(60).optional(),
  deliveryInstructions: z.string().max(300).optional(),
  couponCode: z.string().optional(),
  redeemLoyaltyPoints: z.number().int().min(0).max(100000).optional(),
  lenderApplicationId: z.string().optional(),
  idempotencyKey: z.string().min(8).max(100),
});

router.post(
  '/orders/b2c/checkout',
  authenticate,
  validate(b2cCheckoutSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const existingOrders = await Order.find({ idempotencyKey: body.idempotencyKey, buyerId: req.user!._id });
    if (existingOrders.length > 0) {
      return ok(res, { orders: existingOrders, idempotentReplay: true }, 'Order already placed');
    }

    const address = await Address.findOne({ _id: body.addressId, userId: req.user!._id });
    if (!address) throw new AppError(404, 'Delivery address not found', 'ADDRESS_NOT_FOUND');

    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Your B2C cart is empty', 'EMPTY_CART');
    }

    // Group items by shopId (one shop per order invariant)
    const checkoutItems = body.shopId
      ? cart.items.filter((i) => String(i.sellerId) === String(body.shopId))
      : cart.items;
    if (checkoutItems.length === 0) {
      throw new AppError(400, 'No cart items found for the selected shop', 'EMPTY_SHOP_CART');
    }
    const itemsByShop = new Map<string, typeof cart.items>();
    for (const item of checkoutItems) {
      const sid = String(item.sellerId);
      if (!itemsByShop.has(sid)) itemsByShop.set(sid, []);
      itemsByShop.get(sid)!.push(item);
    }

    if (itemsByShop.size > 1 && body.paymentMode === 'shopkeeper_credit') {
      throw new AppError(
        400,
        'Shopkeeper credit applies per individual shop. Please checkout each shop separately when paying with shopkeeper credit.',
        'CREDIT_SINGLE_SHOP_ONLY'
      );
    }

    const effectiveCouponCode = body.couponCode ? body.couponCode.trim().toUpperCase() : undefined;
    const requestedLoyaltyPoints = body.redeemLoyaltyPoints !== undefined ? body.redeemLoyaltyPoints : cart.loyaltyPointsToRedeem || 0;

    const locSvc = await checkLocationServiceability({
      pincode: address.pincode,
      portal: 'b2c',
      fulfillmentType: body.fulfillmentType,
    });
    if (!locSvc.isServiceable) {
      throw new AppError(
        400,
        `Location ${address.pincode} is currently not serviceable (${locSvc.reason || 'UNAVAILABLE'})`,
        locSvc.reason || 'PINCODE_NOT_SERVICEABLE'
      );
    }

    const createdOrders = [];
    const paymentActions = [];
    const reservedTracker: { sellerId: Types.ObjectId; productId: Types.ObjectId; qty: number; orderNum: string }[] = [];
    const flashReservedTracker: { flashSaleProductId: string; qty: number }[] = [];
    let couponRedeemedAny = false;
    let redeemedCouponId: string | undefined;
    let loyaltyDeducted = false;

    try {
      for (const [shopId, shopItems] of itemsByShop.entries()) {
        const shop = await Shop.findById(shopId);
        if (
          !shop ||
          shop.approvalStatus !== 'approved' ||
          (shop.accountStatus && shop.accountStatus !== 'active')
        ) {
          throw new AppError(400, 'One of the selected shops is currently unavailable', 'SHOP_UNAVAILABLE');
        }
        if (body.fulfillmentType !== 'store_pickup' && !shop.serviceablePincodes.includes(address.pincode)) {
          throw new AppError(
            400,
            `Shop "${shop.name}" does not deliver to pincode ${address.pincode}`,
            'PINCODE_NOT_SERVICEABLE'
          );
        }

        const orderNumber = generateRef('ORD');
        const loadedProducts = [];
        for (const ci of shopItems) {
          const prod = await Product.findOne({ _id: ci.productId, sellerId: shop._id, isActive: true });
          if (!prod) throw new AppError(404, 'Product no longer available', 'PRODUCT_UNAVAILABLE');
          const invDoc = await Inventory.findOne({ sellerId: shop._id, productId: prod._id }).lean();
          const vInfo = resolveProductVariantInfo(
            prod as unknown as VariantAwareProduct,
            ci.variantId,
            'b2c',
            invDoc?.availableStock ?? 0
          );
          if (!vInfo.variantFound || vInfo.availableStock < ci.quantity) {
            throw new AppError(409, `Insufficient stock for ${prod.name}`, 'INSUFFICIENT_STOCK');
          }
          loadedProducts.push({ ci, prod, vInfo });
        }

        const promoEval = await evaluateCartPromotions({
          userId: req.user!._id,
          items: loadedProducts.map(({ ci, prod, vInfo }) => ({
            productId: prod._id,
            sellerId: shop._id,
            categoryId: prod.categoryId,
            brand: prod.brand,
            name: prod.name,
            quantity: ci.quantity,
            baseUnitPricePaise: vInfo.unitPricePaise,
          })),
          pincode: address.pincode,
          paymentMode: body.paymentMode,
          couponCode: !couponRedeemedAny ? effectiveCouponCode : undefined,
          redeemLoyaltyPoints: !loyaltyDeducted ? requestedLoyaltyPoints : 0,
          strictCoupon: !couponRedeemedAny && Boolean(effectiveCouponCode),
          strictLoyalty: !loyaltyDeducted && requestedLoyaltyPoints > 0,
        });

        let subtotalPaise = 0;
        let taxPaise = 0;
        const orderLines = [];

        for (let idx = 0; idx < loadedProducts.length; idx++) {
          const { ci, prod, vInfo } = loadedProducts[idx];
          const evalItem = promoEval.items[idx];

          await reserveInventoryAtomic({
            sellerId: shop._id,
            productId: prod._id,
            qty: ci.quantity,
            actorId: req.user!._id,
            referenceType: 'Order',
            referenceId: orderNumber,
          });
          if (vInfo.variantId) {
            await Product.updateOne(
              {
                _id: prod._id,
                variants: { $elemMatch: { variantId: vInfo.variantId, stockQty: { $gte: ci.quantity } } },
              },
              { $inc: { 'variants.$.stockQty': -ci.quantity } }
            );
          }
          reservedTracker.push({ sellerId: shop._id, productId: prod._id, qty: ci.quantity, orderNum: orderNumber });

          if (evalItem.flashSaleProductId) {
            await reserveFlashSaleStockAtomic({
              flashSaleProductId: evalItem.flashSaleProductId,
              qty: ci.quantity,
            });
            flashReservedTracker.push({ flashSaleProductId: evalItem.flashSaleProductId, qty: ci.quantity });
          }

          const effectiveUnit = evalItem.effectiveUnitPricePaise;
          const lineBase = effectiveUnit * ci.quantity;
          const lineTax = calculateGstPaise(lineBase, prod.gstBps);
          subtotalPaise += lineBase;
          taxPaise += lineTax;

          orderLines.push({
            productId: prod._id,
            variantId: vInfo.variantId,
            name: prod.name,
            sku: vInfo.sku,
            unit: vInfo.unit,
            packSize: vInfo.packSize,
            imageUrl: vInfo.image,
            quantity: ci.quantity,
            unitPricePaise: effectiveUnit,
            discountPaise:
              Math.max(0, ((vInfo.mrpPaise || effectiveUnit) - effectiveUnit) * ci.quantity) +
              evalItem.flashSaleDiscountTotalPaise,
            gstBps: prod.gstBps,
            taxPaise: lineTax,
            lineTotalPaise: lineBase + lineTax,
            appliedPricingTier: evalItem.flashSaleProductId ? 'flash_sale' : 'retail',
          });
        }

        if (subtotalPaise < shop.minOrderPaise) {
          throw new AppError(
            400,
            `Minimum order for ${shop.name} is ₹${(shop.minOrderPaise / 100).toFixed(2)}`,
            'MIN_ORDER_NOT_MET'
          );
        }

        const discountPaise = promoEval.rulesDiscountPaise + promoEval.couponDiscountPaise + promoEval.loyaltyDiscountPaise;
        if (promoEval.appliedCoupon) {
          couponRedeemedAny = true;
          redeemedCouponId = promoEval.appliedCoupon.couponId;
        }
        const appliedOrderRules = promoEval.appliedDiscountRules.map((r) => ({
          ruleId: new Types.ObjectId(r.ruleId),
          code: r.code,
          name: r.name,
          discountPaise: r.discountPaise,
        }));

        const deliveryFeePaise =
          body.fulfillmentType === 'store_pickup' || subtotalPaise >= shop.freeDeliveryAbovePaise
            ? 0
            : shop.deliveryFeePaise;
        const comm = await calculateOrderCommission({
          channel: 'b2c',
          sellerType: 'shop',
          sellerId: shop._id,
          orderNumber,
          city: address.city || shop.city,
          items: orderLines.map((ol) => ({
            productId: ol.productId,
            quantity: ol.quantity,
            lineSubtotalPaise: ol.unitPricePaise * ol.quantity,
            gstPaise: ol.taxPaise,
          })),
          grossOrderPaise: subtotalPaise,
          discountPaise,
          taxPaise,
          deliveryChargesPaise: deliveryFeePaise,
        });
        const platformFeePaise = comm.platformFeePaise;
        const totalPaise = Math.max(0, subtotalPaise - discountPaise + taxPaise + deliveryFeePaise);
        const sellerPayablePaise = comm.sellerPayablePaise;

        let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';

        if (body.paymentMode === 'shopkeeper_credit') {
          if (!shop.creditEnabled) {
            throw new AppError(400, `${shop.name} does not allow credit orders`, 'CREDIT_DISABLED');
          }
          const acct = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: req.user!._id });
          if (!acct || acct.status !== 'active' || !acct.isCustomerVerified) {
            throw new AppError(403, 'You do not have an approved active Khata credit account with this shop', 'CREDIT_NOT_APPROVED');
          }
          if (acct.outstandingPaise + totalPaise > acct.creditLimitPaise) {
            throw new AppError(
              400,
              `Insufficient remaining shopkeeper credit limit. Remaining: ₹${((acct.creditLimitPaise - acct.outstandingPaise) / 100).toFixed(2)}`,
              'CREDIT_LIMIT_EXCEEDED'
            );
          }
          const balanceBefore = acct.outstandingPaise;
          acct.outstandingPaise += totalPaise;
          acct.nextDueDate = new Date(Date.now() + acct.durationDays * 86400000);
          await acct.save();

          const txnRef = generateRef('KHT');
          await ShopkeeperCreditTransaction.create({
            transactionRef: txnRef,
            accountId: acct._id,
            shopId: shop._id,
            customerId: req.user!._id,
            type: 'credit_sale',
            amountPaise: totalPaise,
            balanceBeforePaise: balanceBefore,
            balanceAfterPaise: acct.outstandingPaise,
            dueDate: acct.nextDueDate,
            notes: `Credit purchase for order ${orderNumber}`,
            createdBy: req.user!._id,
          });
          await FinancialLedgerEntry.create({
            entryRef: generateRef('LDG'),
            domain: 'shopkeeper_credit',
            accountId: String(acct._id),
            debitPaise: totalPaise,
            creditPaise: 0,
            referenceType: 'Order',
            referenceId: orderNumber,
            description: `Shopkeeper credit sale ${orderNumber}`,
          });
          paymentStatus = 'authorized';
        } else if (body.paymentMode === 'lender_financing') {
          if (!body.lenderApplicationId) {
            throw new AppError(400, 'Approved lender application ID is required', 'LENDER_APP_REQUIRED');
          }
          const loan = await LenderApplication.findOne({
            _id: body.lenderApplicationId,
            applicantId: req.user!._id,
            status: { $in: ['approved', 'disbursed'] },
          });
          if (!loan || loan.approvedLimitPaise < totalPaise) {
            throw new AppError(400, 'Lender application is not approved or limit insufficient', 'LENDER_NOT_APPROVED');
          }
          paymentStatus = loan.status === 'disbursed' ? 'paid' : 'authorized';
        }

        const orderIdempotencyKey =
          itemsByShop.size === 1 ? body.idempotencyKey : `${body.idempotencyKey}:${shopId}`;

        const order = await Order.create({
          orderNumber,
          orderType: 'b2c',
          buyerId: req.user!._id,
          sellerType: 'shop',
          sellerId: shop._id,
          items: orderLines,
          status: 'pending',
          statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: 'Order placed' }],
          paymentMode: body.paymentMode,
          paymentStatus,
          fulfillmentType: body.fulfillmentType,
          deliveryAddress: {
            recipientName: address.recipientName,
            mobile: address.mobile,
            line1: address.line1,
            pincode: address.pincode,
            city: address.city,
            state: address.state,
          },
          deliveryZoneSnapshot: locSvc.zone
            ? {
                zoneCode: locSvc.zone.code,
                zoneName: locSvc.zone.name,
                deliveryChargePaise: deliveryFeePaise,
                estimatedDeliveryMins: locSvc.zone.estimatedDeliveryMins,
              }
            : {
                deliveryChargePaise: deliveryFeePaise,
                estimatedDeliveryMins: locSvc.estimatedDeliveryMins,
              },
          substitutionPreference: body.substitutionPreference,
          deliverySlot: body.deliverySlot || 'express_18m',
          deliveryInstructions: body.deliveryInstructions,
          couponCode: promoEval.appliedCoupon?.code,
          appliedDiscountRules: appliedOrderRules,
          flashSaleDiscountPaise: promoEval.flashSaleDiscountPaise,
          loyaltyPointsRedeemed: promoEval.loyaltyPointsRedeemed,
          loyaltyDiscountPaise: promoEval.loyaltyDiscountPaise,
          subtotalPaise,
          discountPaise,
          taxPaise,
          deliveryFeePaise,
          platformFeePaise,
          sellerPayablePaise,
          totalPaise,
          idempotencyKey: orderIdempotencyKey,
        });

        await linkOrderToCommissionRecord({
          orderNumber,
          orderId: order._id,
          city: address.city || shop.city,
          productId: orderLines[0]?.productId,
        });

        if (promoEval.appliedCoupon) {
          await Coupon.updateOne(
            { _id: promoEval.appliedCoupon.couponId, $expr: { $lt: ['$usedCount', '$usageLimit'] } },
            { $inc: { usedCount: 1 } }
          );
          await CouponRedemption.create({
            couponId: promoEval.appliedCoupon.couponId,
            couponCode: promoEval.appliedCoupon.code,
            customerId: req.user!._id,
            orderId: order._id,
            orderNumber: order.orderNumber,
            orderAmountPaise: order.totalPaise,
            discountPaise: promoEval.couponDiscountPaise,
            pincode: address.pincode,
            status: 'applied',
          });
          await PromotionEvent.create({
            entityType: 'coupon',
            entityId: new Types.ObjectId(promoEval.appliedCoupon.couponId),
            code: promoEval.appliedCoupon.code,
            eventType: 'redeem',
            customerId: req.user!._id,
            orderId: order._id,
            orderNumber: order.orderNumber,
            orderValuePaise: order.totalPaise,
            discountPaise: promoEval.couponDiscountPaise,
            pincode: address.pincode,
          });
        }

        for (const r of promoEval.appliedDiscountRules) {
          await DiscountRule.updateOne(
            { _id: r.ruleId },
            { $inc: { usedCount: 1, totalDiscountGivenPaise: r.discountPaise } }
          );
          await PromotionEvent.create({
            entityType: 'discount_rule',
            entityId: new Types.ObjectId(r.ruleId),
            code: r.code,
            eventType: 'conversion',
            customerId: req.user!._id,
            orderId: order._id,
            orderNumber: order.orderNumber,
            orderValuePaise: order.totalPaise,
            discountPaise: r.discountPaise,
            pincode: address.pincode,
          });
        }

        if (promoEval.loyaltyPointsRedeemed > 0 && !loyaltyDeducted) {
          loyaltyDeducted = true;
          await deductLoyaltyPointsAtomic({
            customerId: req.user!._id,
            points: promoEval.loyaltyPointsRedeemed,
            valuePaise: promoEval.loyaltyDiscountPaise,
            orderId: order._id,
            orderNumber: order.orderNumber,
          });
        }

        await Delivery.create({
          deliveryRef: generateRef('DLV'),
          orderId: order._id,
          orderType: 'b2c',
          sellerId: shop._id,
          buyerId: req.user!._id,
          status: 'unassigned',
          pickupAddress: `${shop.name}, ${shop.address}, ${shop.pincode}`,
          dropAddress: `${address.line1}, ${address.city} - ${address.pincode}`,
          pincode: address.pincode,
          zoneCode: locSvc.zone?.code,
          zoneName: locSvc.zone?.name,
          deliveryChargePaise: deliveryFeePaise,
          partnerEarningPaise: Math.max(2000, Math.round(deliveryFeePaise * 0.8)),
          timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'Delivery record created' }],
        });

        if (['upi', 'card', 'netbanking', 'gateway'].includes(body.paymentMode)) {
          const paymentRef = generateRef('PAY');
          const gw = await paymentGatewayAdapter.initiateGatewayOrder({
            paymentRef,
            amountPaise: totalPaise,
            orderNumber,
          });
          const pay = await Payment.create({
            paymentRef,
            idempotencyKey: `pay_${orderIdempotencyKey}`,
            orderId: order._id,
            payerId: req.user!._id,
            mode: body.paymentMode,
            amountPaise: totalPaise,
            status: 'pending',
            gatewayOrderId: gw.gatewayOrderId,
            isSandbox: gw.isSandbox,
          });
          paymentActions.push({ orderId: order._id, orderNumber, paymentRef: pay.paymentRef, gateway: gw });
        }

        await notificationAdapter.notify({
          userId: shop.ownerId,
          event: 'NEW_ORDER',
          title: `New Order ${orderNumber}`,
          message: `You received a new B2C order worth ₹${(totalPaise / 100).toFixed(2)}`,
          metadata: { orderId: order._id },
        });

        await publishDomainEvent({
          eventType: 'ORDER_CREATED',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderNumber, orderType: 'b2c', totalPaise, sellerId: String(shop._id) },
          targetRoles: ['super_admin', 'operations_manager'],
          targetUserIds: [String(req.user!._id), String(shop.ownerId)],
        });

        createdOrders.push(order);
      }
    } catch (err) {
      // Compensate any reserved stock if multi-shop loop failed mid-way
      for (const r of reservedTracker) {
        await releaseInventoryAtomic({
          sellerId: r.sellerId,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'OrderRollback',
          referenceId: r.orderNum,
        });
      }
      for (const fr of flashReservedTracker) {
        await releaseFlashSaleStockAtomic({
          flashSaleProductId: fr.flashSaleProductId,
          qty: fr.qty,
        });
      }
      throw err;
    }

    if (redeemedCouponId && couponRedeemedAny) {
      await publishDomainEvent({
        eventType: 'COUPON_REDEEMED',
        aggregateType: 'Coupon',
        aggregateId: redeemedCouponId,
        payload: { customerId: String(req.user!._id) },
        targetRoles: ['super_admin', 'admin'],
      });
    }
    if (body.shopId) {
      cart.items = cart.items.filter((i) => String(i.sellerId) !== String(body.shopId));
    } else {
      cart.items = [];
      cart.couponCode = undefined;
      cart.loyaltyPointsToRedeem = 0;
    }
    await cart.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'B2C_CHECKOUT_COMPLETED',
      resourceType: 'Order',
      resourceId: createdOrders.map((o) => o.orderNumber).join(','),
      req,
    });

    return ok(
      res,
      {
        orders: createdOrders,
        splitOrderCount: createdOrders.length,
        paymentActions,
      },
      createdOrders.length > 1
        ? `Cart split into ${createdOrders.length} independent shop orders`
        : 'Order placed successfully',
      201
    );
  })
);

router.get(
  '/orders/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = { buyerId: req.user!._id };
    if (req.query.orderType) filter.orderType = req.query.orderType;
    if (req.query.status) filter.status = req.query.status;

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    return ok(res, { items: orders, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  })
);

router.get(
  '/orders/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const isBuyer = String(order.buyerId) === String(req.user!._id);
    const isAdmin = req.user!.roles.includes('super_admin');
    if (!isBuyer && !isAdmin) {
      // Check seller ownership
      const shop = await Shop.findOne({ _id: order.sellerId, ownerId: req.user!._id });
      if (!shop) throw new AppError(403, 'Access denied to this order', 'FORBIDDEN');
    }
    const delivery = await Delivery.findOne({ orderId: order._id }).lean();
    const payments = await Payment.find({ orderId: order._id }).lean();
    const shop = order.sellerType === 'shop' ? await Shop.findById(order.sellerId).select('name address mobile pincode estimatedDeliveryMins').lean() : null;
    return ok(res, { order, delivery, payments, shop });
  })
);

router.get(
  '/orders/:id/invoice',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const isBuyer = String(order.buyerId) === String(req.user!._id);
    const isAdmin = req.user!.roles.some((r) => ['super_admin', 'admin', 'finance_manager'].includes(r));
    if (!isBuyer && !isAdmin) {
      const shop = await Shop.findOne({ _id: order.sellerId, ownerId: req.user!._id }).lean();
      if (!shop) throw new AppError(403, 'Access denied to invoice', 'FORBIDDEN');
    }
    const [shop, payments] = await Promise.all([
      order.sellerType === 'shop' ? Shop.findById(order.sellerId).select('name address mobile pincode gstin').lean() : Promise.resolve(null),
      Payment.find({ orderId: order._id }).lean(),
    ]);
    return ok(res, {
      invoiceNumber: order.invoiceNumber || `INV-${order.orderNumber}`,
      issuedAt: order.invoiceGeneratedAt || order.createdAt,
      order,
      seller: shop,
      payments,
    });
  })
);

router.post(
  '/orders/:id/return-request',
  authenticate,
  validate(
    z.object({
      reason: z.string().min(5).max(400),
      amountPaise: z.number().int().positive().optional(),
      evidenceUrls: z.array(z.string()).default([]),
      items: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().int().min(1),
            reason: z.string().optional(),
          })
        )
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (order.status !== 'delivered') {
      throw new AppError(400, 'Returns/refunds can only be requested for delivered orders', 'INVALID_ORDER_STATE');
    }
    const amountPaise = Math.min(order.totalPaise, req.body.amountPaise || order.totalPaise);
    const payment = await Payment.findOne({ orderId: order._id }).lean();

    const returnItems = (req.body.items?.length ? req.body.items : order.items.map((it) => ({ productId: String(it.productId), quantity: it.quantity })))
      .map((reqIt: { productId: string; quantity: number; reason?: string }) => {
        const matched = order.items.find((oIt) => String(oIt.productId) === String(reqIt.productId));
        if (!matched) return null;
        return {
          productId: matched.productId,
          name: matched.name,
          sku: matched.sku,
          quantity: Math.min(matched.quantity, reqIt.quantity),
          unitPricePaise: matched.unitPricePaise,
          reason: reqIt.reason || req.body.reason,
          conditionVerified: 'unchecked' as const,
          restockable: false,
        };
      })
      .filter(Boolean);

    const orderReturn = await OrderReturn.create({
      returnRef: generateRef('RET'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: req.user!._id,
      shopId: order.sellerId,
      items: returnItems,
      requestedAmountPaise: amountPaise,
      reason: req.body.reason,
      evidenceUrls: req.body.evidenceUrls || [],
      status: 'requested',
      pickupStatus: 'pending',
      stockRestored: false,
      history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.reason, timestamp: new Date() }],
    });

    const refund = await Refund.create({
      refundRef: generateRef('RFD'),
      orderId: order._id,
      paymentId: payment?._id || order._id,
      requesterId: req.user!._id,
      returnId: orderReturn._id,
      idempotencyKey: `rfd_req_${String(orderReturn._id)}`,
      paymentMethod: order.paymentMode,
      originalTransactionRef: payment?.gatewayPaymentId || payment?.paymentRef || order.orderNumber,
      amountPaise,
      reason: req.body.reason,
      status: 'requested',
      isManualMode: !['upi', 'card', 'netbanking', 'gateway'].includes(order.paymentMode),
      history: [{ status: 'requested', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.reason, timestamp: new Date() }],
    });
    orderReturn.refundId = refund._id;
    await orderReturn.save();

    order.status = 'refund_requested';
    order.returnStatus = 'requested';
    order.statusHistory.push({
      previousStatus: 'delivered',
      status: 'refund_requested',
      timestamp: new Date(),
      updatedBy: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      note: req.body.reason,
    });
    await order.save();
    await publishDomainEvent({
      eventType: 'REFUND_REQUESTED',
      aggregateType: 'Refund',
      aggregateId: String(refund._id),
      targetRoles: ['super_admin', 'admin', 'support_manager', 'retail_shopkeeper'],
      payload: { orderNumber: order.orderNumber, refundRef: refund.refundRef, returnRef: orderReturn.returnRef, amountPaise },
    });
    return ok(res, { refund, orderReturn, order }, 'Return/refund request submitted', 201);
  })
);

router.post(
  '/orders/:id/dispute',
  authenticate,
  validate(
    z.object({
      category: z.enum(['missing_items', 'damaged_goods', 'wrong_item', 'delivery_delay', 'payment_discrepancy', 'quality_issue', 'other']).default('other'),
      description: z.string().min(10).max(1000),
      evidence: z.array(z.object({ url: z.string().min(1), name: z.string().optional() })).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const dispute = await OrderDispute.create({
      disputeRef: generateRef('DSP'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: req.user!._id,
      shopId: order.sellerId,
      category: req.body.category,
      description: req.body.description,
      evidence: (req.body.evidence || []).map((ev: { url: string; name?: string }) => ({
        url: ev.url,
        name: ev.name || 'Evidence',
        uploadedBy: req.user!._id,
        uploadedByRole: 'customer',
        uploadedAt: new Date(),
      })),
      status: 'open',
      history: [{ status: 'open', actorId: req.user!._id, actorName: req.user!.fullName, notes: req.body.description, timestamp: new Date() }],
    });

    await publishDomainEvent({
      eventType: 'ORDER_DISPUTE_UPDATED',
      aggregateType: 'OrderDispute',
      aggregateId: String(dispute._id),
      targetRoles: ['super_admin', 'admin', 'support_manager', 'operations_manager'],
      payload: { disputeRef: dispute.disputeRef, orderNumber: order.orderNumber, status: 'open' },
    });
    return ok(res, dispute, 'Order dispute submitted', 201);
  })
);

router.post(
  '/orders/:id/cancel',
  authenticate,
  validate(z.object({ reason: z.string().min(3).max(300).default('Cancelled by customer') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (!['pending', 'accepted', 'confirmed'].includes(order.status)) {
      throw new AppError(400, `Cannot cancel order in status ${order.status}`, 'CANNOT_CANCEL');
    }

    await withTransactionOrFallback(async (session) => {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'OrderCancellation',
          referenceId: order.orderNumber,
          session,
        });
      }
      const prevStatus = order.status;
      order.status = 'cancelled';
      order.cancellationReason = req.body.reason;
      order.cancellation = {
        requestedBy: 'customer',
        requestedById: req.user!._id,
        requestedByName: req.user!.fullName,
        reason: req.body.reason,
        statusAtRequest: prevStatus,
        approvalStatus: 'approved',
        requestedAt: new Date(),
        reviewedAt: new Date(),
        reviewNotes: 'Customer self-cancellation before dispatch',
        stockRestored: true,
      };
      order.statusHistory.push({
        previousStatus: prevStatus,
        status: 'cancelled',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.user!.activeRole,
        note: req.body.reason,
      });
      await order.save({ session: session ?? undefined });
    });

    await publishDomainEvent({
      eventType: 'ORDER_CANCELLED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      targetRoles: ['super_admin', 'admin', 'operations_manager'],
      payload: {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        sellerId: String(order.sellerId),
        reason: req.body.reason,
      },
    });

    await reverseOrderPromotions(order, `Customer cancelled: ${req.body.reason}`);
    await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: 'order_cancelled',
      reason: req.body.reason,
      idempotencyKey: `rev_cancel_${String(order._id)}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, order, 'Order cancelled and reserved stock released');
  })
);

router.post(
  '/orders/:id/reorder',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const mode = order.orderType;
    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) cart = await Cart.create({ userId: req.user!._id, mode, items: [] });

    for (const item of order.items) {
      const inv = await Inventory.findOne({ sellerId: order.sellerId, productId: item.productId });
      if (!inv || inv.availableStock < 1) continue;
      const qty = Math.min(item.quantity, inv.availableStock);
      const existing = cart.items.find((ci) => String(ci.productId) === String(item.productId));
      if (existing) existing.quantity = Math.min(existing.quantity + qty, inv.availableStock);
      else {
        cart.items.push({
          productId: item.productId,
          sellerType: order.sellerType,
          sellerId: order.sellerId,
          quantity: qty,
          addedAt: new Date(),
        });
      }
    }
    await cart.save();
    return ok(res, cart, 'Previous items added to cart');
  })
);

// ---------- CUSTOMER SPECIAL FEATURES (Family List, Monthly Planner, Subscriptions) ----------
router.get(
  '/customer/family-lists',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const lists = await FamilyList.find({
      $or: [{ ownerId: req.user!._id }, { sharedWithMobiles: req.user!.mobile }],
    }).sort({ updatedAt: -1 });
    return ok(res, lists);
  })
);

router.post(
  '/customer/family-lists',
  authenticate,
  validate(
    z.object({
      name: z.string().min(2).max(80),
      sharedWithMobiles: z.array(z.string().regex(/^[6-9]\d{9}$/)).default([]),
      items: z
        .array(
          z.object({
            productId: z.string().optional(),
            name: z.string().min(1),
            quantity: z.number().min(1).default(1),
            unit: z.string().default('pack'),
          })
        )
        .default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await FamilyList.create({
      ownerId: req.user!._id,
      name: req.body.name,
      sharedWithMobiles: req.body.sharedWithMobiles,
      items: req.body.items.map((i: { productId?: string; name: string; quantity: number; unit: string }) => ({
        ...i,
        addedByName: req.user!.fullName,
        isChecked: false,
      })),
    });
    return ok(res, list, 'Family grocery list created', 201);
  })
);

router.post(
  '/customer/family-lists/:id/items',
  authenticate,
  validate(
    z.object({
      productId: z.string().optional(),
      name: z.string().min(1),
      quantity: z.number().min(1).default(1),
      unit: z.string().default('pack'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await FamilyList.findOne({
      _id: req.params.id,
      $or: [{ ownerId: req.user!._id }, { sharedWithMobiles: req.user!.mobile }],
    });
    if (!list) throw new AppError(404, 'Family list not found', 'NOT_FOUND');
    list.items.push({ ...req.body, addedByName: req.user!.fullName, isChecked: false });
    await list.save();
    return ok(res, list, 'Item added to family list');
  })
);

router.get(
  '/customer/monthly-planner',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const monthKey = String(req.query.month || new Date().toISOString().slice(0, 7));
    const [year, month] = monthKey.split('-').map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const [budgetDoc, orders] = await Promise.all([
      MonthlyBudget.findOne({ userId: req.user!._id, monthKey }),
      Order.find({
        buyerId: req.user!._id,
        orderType: 'b2c',
        status: { $nin: ['cancelled', 'rejected', 'refunded'] },
        createdAt: { $gte: start, $lt: end },
      }).lean(),
    ]);

    const spentPaise = orders.reduce((acc, o) => acc + o.totalPaise, 0);
    const budgetPaise = budgetDoc?.budgetPaise ?? 800000; // Default ₹8,000
    const remainingPaise = Math.max(0, budgetPaise - spentPaise);

    const byDay: Record<string, number> = {};
    for (const o of orders) {
      const day = new Date((o as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      byDay[day] = (byDay[day] || 0) + o.totalPaise;
    }

    return ok(res, {
      monthKey,
      budgetPaise,
      spentPaise,
      remainingPaise,
      orderCount: orders.length,
      dailyExpenditure: Object.entries(byDay).map(([date, amountPaise]) => ({ date, amountPaise })),
    });
  })
);

router.put(
  '/customer/monthly-planner',
  authenticate,
  validate(z.object({ monthKey: z.string().regex(/^\d{4}-\d{2}$/), budgetPaise: z.number().int().min(0) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await MonthlyBudget.findOneAndUpdate(
      { userId: req.user!._id, monthKey: req.body.monthKey },
      { budgetPaise: req.body.budgetPaise },
      { new: true, upsert: true }
    );
    return ok(res, doc, 'Monthly budget updated');
  })
);

router.get(
  '/customer/subscriptions',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const subs = await Subscription.find({ userId: req.user!._id })
      .populate('productId', 'name packSize sellingPricePaise images')
      .populate('shopId', 'name')
      .sort({ createdAt: -1 });
    return ok(res, subs);
  })
);

router.post(
  '/customer/subscriptions',
  authenticate,
  validate(
    z.object({
      shopId: z.string(),
      productId: z.string(),
      quantity: z.number().int().min(1).default(1),
      frequency: z.enum(['daily', 'alternate_days', 'weekly', 'monthly']).default('daily'),
      deliveryAddressId: z.string(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sub = await Subscription.create({
      userId: req.user!._id,
      ...req.body,
      nextDeliveryDate: new Date(Date.now() + 86400000),
    });
    return ok(res, sub, 'Subscription created', 201);
  })
);

router.patch(
  '/customer/subscriptions/:id',
  authenticate,
  validate(z.object({ status: z.enum(['active', 'paused', 'cancelled']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sub = await Subscription.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!._id },
      { status: req.body.status },
      { new: true }
    );
    if (!sub) throw new AppError(404, 'Subscription not found', 'NOT_FOUND');
    return ok(res, sub, 'Subscription status updated');
  })
);

// ---------- CUSTOMER DIGITAL KHATA VIEW & REPAYMENT ----------
router.get(
  '/khata/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const now = new Date();
    const soonThreshold = new Date(Date.now() + 5 * 86400000);
    const accounts = await ShopkeeperCreditAccount.find({ customerId: req.user!._id })
      .populate('shopId', 'name slug mobile pincode')
      .lean();
    const txns = await ShopkeeperCreditTransaction.find({ customerId: req.user!._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const totalOutstandingPaise = accounts.reduce((sum, a) => sum + a.outstandingPaise, 0);
    const upcomingDue = accounts.filter(
      (a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) >= now && new Date(a.nextDueDate) <= soonThreshold
    );
    const overdueAccounts = accounts.filter(
      (a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now
    );
    return ok(res, { accounts, transactions: txns, totalOutstandingPaise, upcomingDue, overdueAccounts });
  })
);

router.post(
  '/khata/request',
  authenticate,
  validate(
    z.object({
      shopId: z.string().min(12),
      requestedLimitPaise: z.number().int().min(50000).max(50000000).default(200000),
      durationDays: z.number().int().refine((d) => [7, 15, 30].includes(d), {
        message: 'Duration must be 7, 15, or 30 days',
      }).default(15),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(req.body.shopId);
    if (!shop || shop.approvalStatus !== 'approved') {
      throw new AppError(404, 'Shop not found', 'SHOP_NOT_FOUND');
    }
    if (!shop.creditEnabled) {
      throw new AppError(400, `${shop.name} does not offer Digital Khata`, 'CREDIT_DISABLED');
    }
    const existing = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: req.user!._id });
    if (existing) {
      if (existing.status === 'active' && existing.isCustomerVerified) {
        return ok(res, existing, 'You already have an active Khata account with this shop');
      }
      existing.creditLimitPaise = req.body.requestedLimitPaise;
      existing.durationDays = req.body.durationDays as 7 | 15 | 30;
      existing.status = 'active';
      existing.isCustomerVerified = false;
      await existing.save();
      return ok(res, existing, 'Khata credit request submitted for shopkeeper approval');
    }

    const acct = await ShopkeeperCreditAccount.create({
      shopId: shop._id,
      customerId: req.user!._id,
      creditLimitPaise: req.body.requestedLimitPaise,
      outstandingPaise: 0,
      durationDays: req.body.durationDays as 7 | 15 | 30,
      status: 'active',
      isCustomerVerified: false,
    });

    await notificationAdapter.notify({
      userId: shop.ownerId,
      event: 'KHATA_REQUEST',
      title: 'New Digital Khata Credit Request',
      message: `${req.user!.fullName} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(0)} Khata limit (${req.body.durationDays} days).`,
      metadata: { accountId: acct._id },
    });

    return ok(res, acct, 'Khata credit request submitted for shopkeeper approval', 201);
  })
);

router.post(
  '/khata/my/:accountId/repay',
  authenticate,
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['upi', 'card', 'netbanking', 'cash']).default('upi'),
      paymentReference: z.string().min(3).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');
    }

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= req.body.amountPaise;
    await acct.save();

    const txnRef = generateRef('KHT-RPY');
    const txn = await ShopkeeperCreditTransaction.create({
      transactionRef: txnRef,
      accountId: acct._id,
      shopId: acct.shopId,
      customerId: acct.customerId,
      type: 'repayment',
      amountPaise: req.body.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('UPI'),
      notes: 'Customer Khata repayment',
      createdBy: req.user!._id,
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'shopkeeper_credit',
      accountId: String(acct._id),
      debitPaise: 0,
      creditPaise: req.body.amountPaise,
      referenceType: 'ShopkeeperCreditTransaction',
      referenceId: txnRef,
      description: `Customer repayment ${txnRef}`,
    });

    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.customerId)],
      targetRoles: ['super_admin', 'admin', 'finance_manager', 'retail_shopkeeper'],
      payload: {
        accountId: String(acct._id),
        txnRef,
        amountPaise: req.body.amountPaise,
        outstandingPaise: acct.outstandingPaise,
      },
    });

    return ok(res, { account: acct, transaction: txn }, 'Repayment recorded');
  })
);

export default router;
