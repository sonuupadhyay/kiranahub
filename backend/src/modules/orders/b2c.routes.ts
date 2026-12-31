import { Router } from 'express';
import { z } from 'zod';
import { ClientSession, Types } from 'mongoose';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { couponApplyLimiter, validate } from '../../middleware/security.js';
import { withTransactionOrFallback } from '../../config/db.js';
import { Inventory, MasterProduct, Product, StockMovement } from '../../models/Catalog.js';
import { Cart, Delivery, DeliverySlotReservation, Order, OrderDispute, OrderReturn } from '../../models/Orders.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { Address, User } from '../../models/User.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderFacility,
  LenderUtilization,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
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
import { doesShopServePincode } from '../../services/shopDiscoveryService.js';
import { generateRef, signHmac } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { buildAuthoritativeOrderTracking, canViewOrderTracking } from '../../services/orderTrackingService.js';
import {
  atomicReserveAndAuthorizeUtilization,
  compensateFailedLenderUtilization,
  processLenderOrderRefund,
} from '../../services/thirdPartyLenderService.js';
import {
  calculateOrderCommission,
  linkOrderToCommissionRecord,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import { getShopCreditRecipientUserIds, publishDomainEvent } from '../../services/events.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import {
  evaluateShopEligibility,
  getEligibleProductCountsByShop,
  sanitizePublicShop,
} from '../../services/shopDiscoveryService.js';
import {
  computeRetailerProductEffectivePrice,
  isRetailerProductCustomerEligible,
} from '../../services/retailerCataloguePricing.js';
import {
  deductLoyaltyPointsAtomic,
  evaluateCartPromotions,
  releaseFlashSaleStockAtomic,
  reserveFlashSaleStockAtomic,
  reverseOrderPromotions,
} from '../../services/promotionEngine.js';
import {
  evaluateCheckoutPaymentMethods,
  getDynamicDeliverySlots,
  reserveDeliverySlotAtomic,
  sanitizeDeliveryInstructions,
} from '../../services/checkoutService.js';
import { calculateDynamicRetailerDeliveryFee } from '../../services/retailerDeliveryService.js';
import {
  allocateAndReserveRetailerStock,
  commitRetailerReservedStock,
  emitRetailerInventoryEvents,
  releaseRetailerReservedStock,
} from '../../services/retailerInventoryService.js';
import { upsertCustomerRelationOnEvent } from '../../services/retailerCustomerService.js';
import {
  applyVerifiedCreditRepayment,
  buildCustomerCreditDashboard,
  compensateFailedCreditPurchase,
  generateCreditStatementPayload,
  postAtomicCreditPurchase,
} from '../../services/retailerCreditService.js';

const router = Router();

/**
 * Atomic inventory reservation preventing overselling even under concurrent checkouts.
 */
export async function reserveInventoryAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const existingInv = await Inventory.findOne({
    sellerId: params.sellerId,
    productId: params.productId,
  })
    .select('sellerType')
    .session(params.session ?? null)
    .lean();

  if (existingInv?.sellerType === 'shop') {
    const res = await allocateAndReserveRetailerStock({
      shopId: params.sellerId,
      productId: params.productId,
      variantId: params.variantId,
      qty: params.qty,
      orderId: params.orderId,
      orderNumber: params.referenceId,
      actorId: params.actorId,
      actorName: params.actorName,
      referenceType: params.referenceType,
      session: params.session,
    });
    return res.inventory;
  }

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
        variantId: params.variantId,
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
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const existingInv = await Inventory.findOne({
    sellerId: params.sellerId,
    productId: params.productId,
  })
    .select('sellerType')
    .session(params.session ?? null)
    .lean();

  if (existingInv?.sellerType === 'shop') {
    await releaseRetailerReservedStock({
      shopId: params.sellerId,
      productId: params.productId,
      variantId: params.variantId,
      qty: params.qty,
      orderId: params.orderId,
      orderNumber: params.referenceId,
      actorId: params.actorId,
      actorName: params.actorName,
      referenceType: params.referenceType,
      session: params.session,
    });
    return;
  }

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
          variantId: params.variantId,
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
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const existingInv = await Inventory.findOne({
    sellerId: params.sellerId,
    productId: params.productId,
  })
    .select('sellerType')
    .session(params.session ?? null)
    .lean();

  if (existingInv?.sellerType === 'shop') {
    await commitRetailerReservedStock({
      shopId: params.sellerId,
      productId: params.productId,
      variantId: params.variantId,
      qty: params.qty,
      orderId: params.orderId,
      orderNumber: params.referenceId,
      actorId: params.actorId,
      actorName: params.actorName,
      referenceType: params.referenceType,
      session: params.session,
    });
    return;
  }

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
          variantId: params.variantId,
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
  gstApplicable?: boolean;
  taxInclusive?: boolean;
  additionalChargesPaise?: number;
  moq?: number;
  maxOrderQty?: number | null;
  isActive?: boolean;
  masterProductId?: Types.ObjectId | null;
  variants?: Array<{
    variantId: string;
    label: string;
    sku: string;
    unit?: string;
    packSize?: string;
    mrpPaise?: number;
    sellingPricePaise?: number;
    wholesalePricePaise?: number;
    discountType?: 'none' | 'percentage' | 'fixed';
    discountValue?: number;
    discountStartsAt?: Date;
    discountEndsAt?: Date;
    isAvailableForOrder?: boolean;
    stockQty?: number;
    maxOrderQty?: number | null;
    imageUrl?: string;
    status?: string;
  }>;
  storeDiscount?: Record<string, unknown>;
  promotionalPricePaise?: number;
  promotionalStartsAt?: Date;
  promotionalEndsAt?: Date;
  isAvailableForOrder?: boolean;
  scheduledAvailableFrom?: Date;
  scheduledAvailableTo?: Date;
  status?: string;
  approvalStatus?: string;
  moderationStatus?: string;
}

function resolveProductVariantInfo(
  prod: VariantAwareProduct,
  variantId: string | undefined,
  mode: 'b2c' | 'b2b',
  invAvailableStock: number,
  quantity = 1
) {
  const cleanVariantId = variantId ? String(variantId).trim() : '';
  const variant = cleanVariantId
    ? (prod.variants || []).find(
        (v) => v.variantId === cleanVariantId && v.status !== 'inactive' && v.isAvailableForOrder !== false
      )
    : undefined;
  const baseSell = mode === 'b2b' ? prod.wholesalePricePaise ?? prod.sellingPricePaise : prod.sellingPricePaise;
  const retailEff =
    mode === 'b2c'
      ? computeRetailerProductEffectivePrice({
          product: prod as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['product'],
          variant: variant as unknown as Parameters<typeof computeRetailerProductEffectivePrice>[0]['variant'],
          quantity,
        })
      : null;
  const unitPricePaise = variant
    ? mode === 'b2b'
      ? Number(variant.wholesalePricePaise || baseSell)
      : retailEff?.effectivePricePaise ?? Number(variant.sellingPricePaise ?? variant.wholesalePricePaise ?? baseSell)
    : mode === 'b2b'
    ? Number(baseSell || 0)
    : retailEff?.effectivePricePaise ?? Number(baseSell || 0);
  const mrpPaise = Number(variant?.mrpPaise || prod.mrpPaise || unitPricePaise);
  const packSize = variant?.packSize || prod.packSize;
  const unit = variant?.unit || prod.unit;
  const sku = variant?.sku || prod.sku || '';
  const image = variant?.imageUrl || prod.images?.[0];
  const moq = Math.max(1, Number(prod.moq || 1));
  const rawMax = variant?.maxOrderQty ?? prod.maxOrderQty ?? 500;
  const maxOrderQty = Math.max(moq, Number(rawMax) || 500);
  const availableStock =
    variant && typeof variant.stockQty === 'number' && variant.stockQty > 0
      ? Math.min(invAvailableStock, variant.stockQty)
      : invAvailableStock;
  const activeVariants = (prod.variants || [])
    .filter((v) => v.status !== 'inactive')
    .map((v) => ({
      variantId: v.variantId,
      label: v.label,
      sku: v.sku || prod.sku || '',
      unit: v.unit || prod.unit,
      packSize: v.packSize || prod.packSize,
      unitPricePaise:
        mode === 'b2b'
          ? Number(v.wholesalePricePaise || baseSell)
          : Number(v.sellingPricePaise ?? v.wholesalePricePaise ?? baseSell),
      mrpPaise: Number(v.mrpPaise || prod.mrpPaise || baseSell),
      availableStock:
        typeof v.stockQty === 'number' ? Math.min(invAvailableStock, Math.max(0, v.stockQty)) : invAvailableStock,
      imageUrl: v.imageUrl || prod.images?.[0] || null,
    }));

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
    moq,
    maxOrderQty,
    availableStock,
    activeVariants,
  };
}

function computeLineTaxAndCharges(params: {
  lineSubtotalPaise: number;
  quantity: number;
  gstBps?: number;
  gstApplicable?: boolean;
  taxInclusive?: boolean;
  additionalChargesPaise?: number;
}) {
  const bps = params.gstApplicable === false ? 0 : Math.max(0, Number(params.gstBps || 0));
  const inclusive = params.taxInclusive !== false;
  const exclusiveTaxPaise = !inclusive && bps > 0 ? calculateGstPaise(params.lineSubtotalPaise, bps) : 0;
  const includedTaxPaise =
    inclusive && bps > 0 ? Math.round((params.lineSubtotalPaise * bps) / (10000 + bps)) : 0;
  const otherChargesPaise = Math.max(0, Number(params.additionalChargesPaise || 0)) * params.quantity;
  return { exclusiveTaxPaise, includedTaxPaise, otherChargesPaise, effectiveGstBps: bps };
}

function escapeRegexSafe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function emitCartUpdated(userId: Types.ObjectId | string, action: string, extra?: Record<string, unknown>) {
  await publishDomainEvent({
    eventType: 'CART_UPDATED',
    aggregateType: 'Cart',
    aggregateId: String(userId),
    payload: { userId: String(userId), action, ...(extra || {}) },
    targetUserIds: [String(userId)],
  });
}

async function buildEvaluatedCartPayload(params: {
  userId: Types.ObjectId;
  mode: 'b2c' | 'b2b';
  pincode?: string;
  couponCode?: string;
  loyaltyPoints?: number;
  fulfillmentType?: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
}) {
  const { userId, mode } = params;
  const fulfillmentType = params.fulfillmentType || 'shop_delivery';
  const requestedPincode = params.pincode ? String(params.pincode).trim() : '';
  let activePincode = /^\d{6}$/.test(requestedPincode) ? requestedPincode : '';
  if (!activePincode) {
    const [u, defAddr] = await Promise.all([
      User.findById(userId).select('deliveryLocation').lean(),
      Address.findOne({ userId }).sort({ isDefault: -1 }).lean(),
    ]);
    activePincode = u?.deliveryLocation?.pincode || defAddr?.pincode || '';
  }

  const cart = await Cart.findOne({ userId, mode }).populate('items.productId').lean();
  const loyaltyAccount =
    mode === 'b2c'
      ? await LoyaltyAccount.findOne({ customerId: userId }).select('availablePoints tier').lean()
      : null;

  if (!cart) {
    return {
      mode,
      activePincode: activePincode || null,
      selectedShopId: null,
      selectedStore: null,
      couponCode: null,
      appliedCoupon: null,
      couponError: null,
      appliedDiscountRules: [],
      flashSaleDiscountPaise: 0,
      rulesDiscountPaise: 0,
      loyaltyPointsRedeemed: 0,
      loyaltyDiscountPaise: 0,
      loyaltyError: null,
      availableLoyaltyPoints: loyaltyAccount?.availablePoints || 0,
      loyaltyTier: loyaltyAccount?.tier || 'bronze',
      items: [],
      shopGroups: [],
      totalItemsCount: 0,
      totalQuantity: 0,
      totalMrpPaise: 0,
      subtotalPaise: 0,
      productDiscountPaise: 0,
      totalDiscountPaise: 0,
      couponDiscountPaise: 0,
      deliveryFeePaise: 0,
      taxPaise: 0,
      includedTaxPaise: 0,
      otherChargesPaise: 0,
      totalSavingsPaise: 0,
      grandTotalPaise: 0,
      hasUnavailableItems: false,
      hasPriceChanges: false,
      priceChanges: [],
      validationIssues: [],
      canCheckout: true,
      multiSellerSplitCount: 0,
    };
  }

  const sellerIds = [...new Set(cart.items.map((i) => String(i.sellerId)))];
  if (cart.selectedShopId && !sellerIds.includes(String(cart.selectedShopId))) {
    sellerIds.push(String(cart.selectedShopId));
  }
  const productIds = cart.items
    .map((i) => {
      const p = i.productId as unknown as { _id?: Types.ObjectId } | Types.ObjectId;
      return p && typeof p === 'object' && '_id' in p ? p._id : p;
    })
    .filter(Boolean);

  const [shops, wholesalers, inventories] = await Promise.all([
    Shop.find({ _id: { $in: sellerIds } })
      .select(
        'name slug address city pincode location deliveryRadiusKm minOrderPaise deliveryFeePaise freeDeliveryAbovePaise serviceablePincodes serviceAreaConfigs creditEnabled estimatedDeliveryMins approvalStatus accountStatus verificationStatus discoveryVisible isOpen acceptingOrders temporarilyClosed closureReason deliveryAvailable pickupAvailable'
      )
      .lean(),
    Wholesaler.find({ _id: { $in: sellerIds } })
      .select('companyName slug minOrderPaise deliveryChargePaise freeDeliveryAbovePaise serviceablePincodes')
      .lean(),
    Inventory.find({ productId: { $in: productIds } }).lean(),
  ]);
  const shopMap = new Map(shops.map((s) => [String(s._id), s]));
  const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
  const invMap = new Map(inventories.map((i) => [`${i.sellerId}:${i.productId}`, i]));

  const masterIds = [
    ...new Set(
      cart.items
        .map((i) => (i.productId as unknown as VariantAwareProduct)?.masterProductId)
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ];
  const masterProducts =
    masterIds.length > 0
      ? await MasterProduct.find({ _id: { $in: masterIds } }).select('isActive status').lean()
      : [];
  const masterMap = new Map(masterProducts.map((m) => [String(m._id), m]));

  let totalMrpPaise = 0;
  let subtotalPaise = 0;
  let productDiscountPaise = 0;
  let taxPaise = 0;
  let includedTaxPaise = 0;
  let otherChargesPaise = 0;
  let totalQuantity = 0;
  let hasUnavailableItems = false;
  const priceChanges: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    previousPricePaise: number;
    currentPricePaise: number;
    diffPaise: number;
  }> = [];
  const validationIssues: Array<{
    code: string;
    severity: 'blocking' | 'warning';
    productId?: string;
    variantId?: string | null;
    sellerId?: string;
    message: string;
  }> = [];

  const groupsMap = new Map<
    string,
    {
      sellerId: string;
      sellerName: string;
      sellerSlug?: string;
      sellerAddress?: string;
      sellerCity?: string;
      minOrderPaise: number;
      deliveryFeePaise: number;
      freeDeliveryAbovePaise: number;
      creditEnabled: boolean;
      estimatedDeliveryMins?: number;
      serviceablePincodes: string[];
      isServiceableForPincode: boolean;
      pickupEnabled?: boolean;
      openNow?: boolean;
      nextOpeningTime?: string | null;
      canOrder: boolean;
      availabilityStatus: string;
      unavailableReason: string | null;
      items: unknown[];
      totalMrpPaise: number;
      productDiscountPaise: number;
      subtotalPaise: number;
      taxPaise: number;
      includedTaxPaise: number;
      otherChargesPaise: number;
    }
  >();

  for (const item of cart.items) {
    const prod = item.productId as unknown as VariantAwareProduct;
    if (!prod || !prod._id) continue;
    const inv = invMap.get(`${item.sellerId}:${prod._id}`);
    const baseStock = inv?.availableStock ?? 0;
    const vInfo = resolveProductVariantInfo(prod, item.variantId, mode, baseStock, item.quantity);
    const mp = prod.masterProductId ? masterMap.get(String(prod.masterProductId)) : undefined;
    const mpActive = !mp || (mp.isActive && !['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)));
    const eligCheck =
      mode === 'b2c'
        ? isRetailerProductCustomerEligible({
            product: prod as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['product'],
            masterProduct: mp as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['masterProduct'],
          })
        : { eligible: prod.isActive !== false && mpActive };
    const prodIsActive = eligCheck.eligible && mpActive;

    const unitPrice = vInfo.unitPricePaise;
    const mrpUnit = Math.max(vInfo.mrpPaise || unitPrice, unitPrice);
    const lineMrpTotal = mrpUnit * item.quantity;
    const lineTotal = unitPrice * item.quantity;
    const mrpDiff = Math.max(0, mrpUnit - unitPrice) * item.quantity;
    const taxCalc = computeLineTaxAndCharges({
      lineSubtotalPaise: lineTotal,
      quantity: item.quantity,
      gstBps: prod.gstBps || 0,
      gstApplicable: prod.gstApplicable,
      taxInclusive: prod.taxInclusive,
      additionalChargesPaise: prod.additionalChargesPaise,
    });
    const lineTax = taxCalc.exclusiveTaxPaise;
    totalMrpPaise += lineMrpTotal;
    subtotalPaise += lineTotal;
    taxPaise += lineTax;
    includedTaxPaise += taxCalc.includedTaxPaise;
    otherChargesPaise += taxCalc.otherChargesPaise;
    productDiscountPaise += mrpDiff;
    totalQuantity += item.quantity;

    const availableStock = vInfo.availableStock;
    const inStock = prodIsActive && vInfo.variantFound && availableStock >= item.quantity;
    if (!inStock) hasUnavailableItems = true;

    const sid = String(item.sellerId);
    if (!groupsMap.has(sid)) {
      const s = shopMap.get(sid);
      const w = wsMap.get(sid);
      const pinForShopEval = fulfillmentType === 'store_pickup' ? undefined : (activePincode || undefined);
      const shopEval = s ? evaluateShopEligibility(s as Parameters<typeof evaluateShopEligibility>[0], pinForShopEval) : null;
      const pins = s?.serviceablePincodes || w?.serviceablePincodes || [];
      const isServiceableForPincode =
        fulfillmentType === 'store_pickup'
          ? Boolean(shopEval?.pickupEnabled ?? true)
          : shopEval
            ? shopEval.isServiceableForPincode
            : !activePincode || pins.includes(activePincode);
      const canOrder = shopEval ? shopEval.canOrder : isServiceableForPincode;
      if (!isServiceableForPincode || (shopEval && !shopEval.isApprovedAndActive)) {
        hasUnavailableItems = true;
      }
      if (!isServiceableForPincode) {
        validationIssues.push({
          code: 'PINCODE_NOT_SERVICEABLE',
          severity: 'blocking',
          sellerId: sid,
          message:
            fulfillmentType === 'store_pickup'
              ? `${s?.name || 'Store'} does not support self-pickup`
              : `${s?.name || w?.companyName || 'Store'} does not deliver to pincode ${activePincode}`,
        });
      } else if (shopEval && !shopEval.canOrder) {
        validationIssues.push({
          code: 'STORE_UNAVAILABLE',
          severity: 'blocking',
          sellerId: sid,
          message: shopEval.unavailableReason || `${s?.name || 'Store'} is currently closed`,
        });
      }
      groupsMap.set(sid, {
        sellerId: sid,
        sellerName: s?.name || w?.companyName || 'Seller',
        sellerSlug: s?.slug || w?.slug,
        sellerAddress: s?.address,
        sellerCity: s?.city,
        minOrderPaise: shopEval?.effectiveMinOrderPaise ?? s?.minOrderPaise ?? w?.minOrderPaise ?? 0,
        deliveryFeePaise: shopEval?.effectiveDeliveryFeePaise ?? s?.deliveryFeePaise ?? w?.deliveryChargePaise ?? 0,
        freeDeliveryAbovePaise:
          shopEval?.effectiveFreeDeliveryAbovePaise ?? s?.freeDeliveryAbovePaise ?? w?.freeDeliveryAbovePaise ?? 0,
        creditEnabled: Boolean(s?.creditEnabled),
        estimatedDeliveryMins: shopEval?.effectiveEstimatedMins ?? s?.estimatedDeliveryMins,
        serviceablePincodes: pins,
        isServiceableForPincode,
        pickupEnabled: shopEval?.pickupEnabled ?? true,
        openNow: shopEval?.schedule.openNow ?? true,
        nextOpeningTime: shopEval?.schedule.nextOpeningTime ?? null,
        canOrder,
        availabilityStatus: shopEval?.availabilityStatus || (isServiceableForPincode ? 'open' : 'unserviceable'),
        unavailableReason: shopEval?.unavailableReason || null,
        items: [],
        totalMrpPaise: 0,
        productDiscountPaise: 0,
        subtotalPaise: 0,
        taxPaise: 0,
        includedTaxPaise: 0,
        otherChargesPaise: 0,
      });
    }
    const grp = groupsMap.get(sid)!;

    let stockStatus: 'in_stock' | 'low_stock' | 'limited' | 'out_of_stock' | 'unavailable' = 'in_stock';
    if (!prodIsActive || !vInfo.variantFound) {
      stockStatus = 'unavailable';
      validationIssues.push({
        code: 'PRODUCT_UNAVAILABLE',
        severity: 'blocking',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `${prod.name} is currently unavailable`,
      });
    } else if (availableStock <= 0) {
      stockStatus = 'out_of_stock';
      validationIssues.push({
        code: 'OUT_OF_STOCK',
        severity: 'blocking',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `${prod.name} is out of stock`,
      });
    } else if (availableStock < item.quantity) {
      stockStatus = 'limited';
      validationIssues.push({
        code: 'INSUFFICIENT_STOCK',
        severity: 'blocking',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `Only ${availableStock} units are currently available for ${prod.name}.`,
      });
    } else if (availableStock <= 5) {
      stockStatus = 'low_stock';
    }

    if (item.quantity < vInfo.moq) {
      validationIssues.push({
        code: 'MIN_QTY_NOT_MET',
        severity: 'blocking',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `${prod.name} requires a minimum quantity of ${vInfo.moq}`,
      });
    } else if (item.quantity > vInfo.maxOrderQty) {
      validationIssues.push({
        code: 'MAX_QTY_EXCEEDED',
        severity: 'blocking',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `Maximum allowed quantity for ${prod.name} is ${vInfo.maxOrderQty}`,
      });
    }

    const previousPricePaise = typeof item.priceSnapshotPaise === 'number' ? item.priceSnapshotPaise : unitPrice;
    const priceChanged = typeof item.priceSnapshotPaise === 'number' && item.priceSnapshotPaise !== unitPrice;
    if (priceChanged) {
      priceChanges.push({
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        name: vInfo.variantLabel ? `${prod.name} (${vInfo.variantLabel})` : prod.name,
        previousPricePaise,
        currentPricePaise: unitPrice,
        diffPaise: unitPrice - previousPricePaise,
      });
      validationIssues.push({
        code: 'PRICE_CHANGED',
        severity: 'warning',
        productId: String(prod._id),
        variantId: vInfo.variantId || null,
        sellerId: sid,
        message: `Price for ${prod.name} changed from ₹${(previousPricePaise / 100).toFixed(2)} to ₹${(unitPrice / 100).toFixed(2)}`,
      });
    }

    const discountPerUnitPaise = Math.max(0, mrpUnit - unitPrice);
    const discountPct = mrpUnit > unitPrice ? Math.round((discountPerUnitPaise / mrpUnit) * 100) : 0;

    grp.items.push({
      productId: prod._id,
      categoryId: prod.categoryId,
      sellerId: item.sellerId,
      variantId: vInfo.variantId || null,
      variantLabel: vInfo.variantLabel || null,
      variants: vInfo.activeVariants,
      name: prod.name,
      brand: prod.brand,
      sku: vInfo.sku,
      image: vInfo.image,
      packSize: vInfo.packSize,
      unit: vInfo.unit,
      selectedUnit: item.selectedUnit || vInfo.unit,
      moq: vInfo.moq,
      maxOrderQty: vInfo.maxOrderQty,
      quantity: item.quantity,
      availableStock,
      inStock,
      stockStatus,
      unitPricePaise: unitPrice,
      mrpPaise: vInfo.mrpPaise,
      discountPaise: discountPerUnitPaise,
      discountPct,
      priceSnapshotPaise: previousPricePaise,
      previousPricePaise: priceChanged ? previousPricePaise : null,
      priceChanged,
      priceDiffPaise: priceChanged ? unitPrice - previousPricePaise : 0,
      taxPaise: lineTax,
      includedTaxPaise: taxCalc.includedTaxPaise,
      taxInclusive: prod.taxInclusive !== false,
      otherChargesPaise: taxCalc.otherChargesPaise,
      gstBps: taxCalc.effectiveGstBps,
      lineTotalPaise: lineTotal,
      isAvailableForPincode: grp.isServiceableForPincode && inStock,
    });
    grp.totalMrpPaise += lineMrpTotal;
    grp.productDiscountPaise += mrpDiff;
    grp.subtotalPaise += lineTotal;
    grp.taxPaise += lineTax;
    grp.includedTaxPaise += taxCalc.includedTaxPaise;
    grp.otherChargesPaise += taxCalc.otherChargesPaise;
  }

  const shopGroups = await Promise.all(
    Array.from(groupsMap.values()).map(async (grp) => {
      const shopDoc = shopMap.get(grp.sellerId);
      let effectiveDeliveryFee =
        fulfillmentType === 'store_pickup'
          ? 0
          : grp.freeDeliveryAbovePaise > 0 && grp.subtotalPaise >= grp.freeDeliveryAbovePaise
            ? 0
            : grp.deliveryFeePaise;
      if (shopDoc) {
        try {
          const dynFee = await calculateDynamicRetailerDeliveryFee({
            shop: shopDoc,
            subtotalPaise: grp.subtotalPaise,
            pincode: activePincode || undefined,
            fulfillmentType,
          });
          effectiveDeliveryFee = dynFee.deliveryChargePaise;
        } catch {
          // Serviceability/radius validation issues surface in validationIssues cleanly
        }
      }
      const minOrderMet = grp.subtotalPaise >= grp.minOrderPaise;
      const remainingForMinOrderPaise = Math.max(0, grp.minOrderPaise - grp.subtotalPaise);
      if (!minOrderMet && grp.items.length > 0) {
        validationIssues.push({
          code: 'MIN_ORDER_NOT_MET',
          severity: 'blocking',
          sellerId: grp.sellerId,
          message: `Add ₹${(remainingForMinOrderPaise / 100).toFixed(2)} more from ${grp.sellerName} to meet the ₹${(grp.minOrderPaise / 100).toFixed(2)} minimum order`,
        });
      }
      return {
        ...grp,
        effectiveDeliveryFeePaise: effectiveDeliveryFee,
        minOrderMet,
        remainingForMinOrderPaise,
      };
    })
  );
  const deliveryFeePaise = shopGroups.reduce((s, g) => s + g.effectiveDeliveryFeePaise, 0);

  const reqCouponCode = params.couponCode ? String(params.couponCode).trim().toUpperCase() : cart.couponCode;
  const reqLoyaltyPoints =
    params.loyaltyPoints !== undefined
      ? Math.max(0, Number(params.loyaltyPoints) || 0)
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
      (
        g.items as Array<{
          productId: Types.ObjectId;
          categoryId?: Types.ObjectId;
          sellerId: Types.ObjectId;
          brand?: string;
          name: string;
          quantity: number;
          unitPricePaise: number;
        }>
      ).map((it) => ({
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
      userId,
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

  if (couponError && reqCouponCode) {
    validationIssues.push({
      code: 'COUPON_INVALID',
      severity: 'warning',
      message: couponError,
    });
  }

  const totalPromoSavingsPaise = flashSaleDiscountPaise + rulesDiscountPaise + couponDiscountPaise + loyaltyDiscountPaise;
  const selShopDoc = cart.selectedShopId ? shopMap.get(String(cart.selectedShopId)) : undefined;
  const primaryGroup = shopGroups[0];
  const selectedStore = selShopDoc
    ? {
        _id: String(selShopDoc._id),
        name: selShopDoc.name,
        slug: selShopDoc.slug,
        address: selShopDoc.address,
        city: selShopDoc.city,
        estimatedDeliveryMins: selShopDoc.estimatedDeliveryMins,
        minOrderPaise: selShopDoc.minOrderPaise,
      }
    : shopGroups.length === 1 && primaryGroup
    ? {
        _id: primaryGroup.sellerId,
        name: primaryGroup.sellerName,
        slug: primaryGroup.sellerSlug,
        address: primaryGroup.sellerAddress,
        city: primaryGroup.sellerCity,
        estimatedDeliveryMins: primaryGroup.estimatedDeliveryMins,
        minOrderPaise: primaryGroup.minOrderPaise,
      }
    : null;

  const blockingIssues = validationIssues.filter((v) => v.severity === 'blocking');

  return {
    mode,
    activePincode: activePincode || null,
    selectedShopId: cart.selectedShopId ? String(cart.selectedShopId) : null,
    selectedStore,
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
    totalItemsCount: cart.items.length,
    totalQuantity,
    totalMrpPaise,
    subtotalPaise,
    productDiscountPaise,
    totalDiscountPaise: productDiscountPaise,
    couponDiscountPaise,
    deliveryFeePaise,
    taxPaise,
    includedTaxPaise,
    otherChargesPaise,
    totalSavingsPaise: productDiscountPaise + totalPromoSavingsPaise,
    grandTotalPaise: Math.max(0, subtotalPaise - totalPromoSavingsPaise + taxPaise + deliveryFeePaise + otherChargesPaise),
    hasUnavailableItems,
    hasPriceChanges: priceChanges.length > 0,
    priceChanges,
    validationIssues,
    blockingIssues,
    canCheckout: cart.items.length > 0 && blockingIssues.length === 0,
    multiSellerSplitCount: groupsMap.size,
  };
}

router.get(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    const payload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode,
      pincode: req.query.pincode ? String(req.query.pincode) : undefined,
      couponCode: req.query.couponCode ? String(req.query.couponCode) : undefined,
      loyaltyPoints: req.query.loyaltyPoints !== undefined ? Number(req.query.loyaltyPoints) : undefined,
    });
    return ok(res, payload);
  })
);

router.post(
  '/carts/recalculate',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      couponCode: z.string().max(40).optional(),
      loyaltyPoints: z.number().int().min(0).max(100000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode: req.body.mode,
      pincode: req.body.pincode,
      couponCode: req.body.couponCode,
      loyaltyPoints: req.body.loyaltyPoints,
    });
    return ok(res, payload, 'Cart recalculated');
  })
);

router.post(
  '/carts/validate',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      couponCode: z.string().max(40).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode: req.body.mode,
      pincode: req.body.pincode,
      couponCode: req.body.couponCode,
    });
    return ok(res, {
      valid: payload.canCheckout && !payload.hasPriceChanges,
      canCheckout: payload.canCheckout,
      hasPriceChanges: payload.hasPriceChanges,
      hasUnavailableItems: payload.hasUnavailableItems,
      priceChanges: payload.priceChanges,
      blockingIssues: payload.blockingIssues,
      validationIssues: payload.validationIssues,
      cart: payload,
    });
  })
);

router.post(
  '/carts/acknowledge-price-changes',
  authenticate,
  validate(z.object({ mode: z.enum(['b2c', 'b2b']).default('b2c'), pincode: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.body.mode as 'b2c' | 'b2b';
    const cart = await Cart.findOne({ userId: req.user!._id, mode }).populate('items.productId');
    if (!cart) throw new AppError(404, 'Cart not found', 'NOT_FOUND');

    for (const ci of cart.items) {
      const prod = ci.productId as unknown as VariantAwareProduct;
      if (!prod?._id) continue;
      const vInfo = resolveProductVariantInfo(prod, ci.variantId, mode, 9999);
      ci.priceSnapshotPaise = vInfo.unitPricePaise;
      ci.selectedUnit = vInfo.unit;
    }
    await cart.save();
    await emitCartUpdated(req.user!._id, 'price_acknowledged', { mode });
    const payload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode,
      pincode: req.body.pincode,
    });
    return ok(res, payload, 'Updated prices acknowledged');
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
      await emitCartUpdated(req.user!._id, 'coupon_applied', { mode, couponCode: code });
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
    await emitCartUpdated(req.user!._id, 'coupon_applied', { mode, couponCode: code });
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
    await emitCartUpdated(req.user!._id, 'loyalty_updated', { points: promoEval.loyaltyPointsRedeemed });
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
    await emitCartUpdated(req.user!._id, 'coupon_removed', { mode });
    return ok(res, { couponCode: null }, 'Coupon removed');
  })
);

// ---------- CUSTOMER SELECTED STORE ENDPOINTS ----------
router.get(
  '/customer/selected-store',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.user!._id)
      .select('selectedShopId recentlyVisitedShopIds deliveryLocation')
      .lean();
    const activePin = req.query.pincode
      ? String(req.query.pincode).trim()
      : user?.deliveryLocation?.pincode;

    let selectedStore: unknown = null;
    if (user?.selectedShopId) {
      const shop = await Shop.findById(user.selectedShopId).lean();
      if (shop) {
        const evalRes = evaluateShopEligibility(shop, activePin);
        if (evalRes.isApprovedAndActive && evalRes.isServiceableForPincode) {
          const countMap = await getEligibleProductCountsByShop([shop._id]);
          selectedStore = sanitizePublicShop(shop as Parameters<typeof sanitizePublicShop>[0], {
            pincode: activePin,
            eligibleProductCount: countMap.get(String(shop._id)) || 0,
          });
        } else {
          await User.updateOne({ _id: req.user!._id }, { $set: { selectedShopId: null } });
        }
      }
    }

    const recentIds = (user?.recentlyVisitedShopIds || []).slice(0, 8);
    let recentlyVisitedStores: unknown[] = [];
    if (recentIds.length > 0) {
      const recentShops = await Shop.find({
        _id: { $in: recentIds },
        approvalStatus: 'approved',
        $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }],
        discoveryVisible: { $ne: false },
      }).lean();
      const cntMap = await getEligibleProductCountsByShop(recentShops.map((s) => s._id));
      const byId = new Map(recentShops.map((s) => [String(s._id), s]));
      recentlyVisitedStores = recentIds
        .map((id) => byId.get(String(id)))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .map((s) =>
          sanitizePublicShop(s as Parameters<typeof sanitizePublicShop>[0], {
            pincode: activePin,
            eligibleProductCount: cntMap.get(String(s._id)) || 0,
          })
        );
    }

    return ok(res, { selectedStore, recentlyVisitedStores });
  })
);

router.post(
  '/customer/select-store',
  authenticate,
  validate(
    z.object({
      shopId: z.string(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      conflictAction: z.enum(['keep_current', 'clear_and_switch']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shopId, pincode, conflictAction } = req.body as {
      shopId: string;
      pincode?: string;
      conflictAction?: 'keep_current' | 'clear_and_switch';
    };
    if (!Types.ObjectId.isValid(shopId)) {
      throw new AppError(400, 'Invalid store identifier', 'INVALID_SHOP_ID');
    }
    const shop = await Shop.findById(shopId).lean();
    if (!shop) throw new AppError(404, 'Store not found', 'SHOP_NOT_FOUND');

    const evalRes = evaluateShopEligibility(shop, pincode);
    if (!evalRes.isApprovedAndActive) {
      throw new AppError(403, evalRes.unavailableReason || 'Store is not active or approved', 'STORE_UNAVAILABLE');
    }
    if (!evalRes.isServiceableForPincode) {
      throw new AppError(400, `Store "${shop.name}" does not deliver to pincode ${pincode}`, 'PINCODE_NOT_SERVICEABLE');
    }
    if (!evalRes.canSelect) {
      throw new AppError(400, evalRes.unavailableReason || 'Store is currently not accepting orders', 'STORE_UNAVAILABLE');
    }

    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    const otherShopItems = cart
      ? cart.items.filter((i) => String(i.sellerId) !== String(shop._id))
      : [];

    if (otherShopItems.length > 0 && !conflictAction) {
      const otherShop = await Shop.findById(otherShopItems[0].sellerId).select('name slug').lean();
      return res.status(409).json({
        success: false,
        code: 'CART_STORE_CONFLICT',
        message: `You currently have ${otherShopItems.length} item(s) from "${otherShop?.name || 'another store'}" in your cart. Switching to "${shop.name}" will clear your existing cart items.`,
        details: {
          currentStore: otherShop ? { _id: String(otherShop._id), name: otherShop.name, slug: otherShop.slug } : null,
          targetStore: { _id: String(shop._id), name: shop.name, slug: shop.slug },
          existingItemCount: otherShopItems.length,
        },
      });
    }

    if (conflictAction === 'keep_current') {
      return ok(res, { switched: false, keptCurrent: true }, 'Kept current store and cart');
    }

    let cartCleared = false;
    if (cart) {
      if (otherShopItems.length > 0 && conflictAction === 'clear_and_switch') {
        cart.items = cart.items.filter((i) => String(i.sellerId) === String(shop._id));
        cart.couponCode = undefined;
        cart.loyaltyPointsToRedeem = 0;
        cartCleared = true;
      }
      cart.selectedShopId = shop._id;
      await cart.save();
    } else {
      await Cart.create({
        userId: req.user!._id,
        mode: 'b2c',
        selectedShopId: shop._id,
        items: [],
      });
    }

    await User.updateOne(
      { _id: req.user!._id },
      {
        $set: {
          selectedShopId: shop._id,
          ...(pincode ? { 'deliveryLocation.pincode': pincode, 'deliveryLocation.updatedAt': new Date() } : {}),
        },
      }
    );
    await emitCartUpdated(req.user!._id, 'store_selected', { shopId: String(shop._id), cartCleared });

    const countMap = await getEligibleProductCountsByShop([shop._id]);
    const sanitized = sanitizePublicShop(shop as Parameters<typeof sanitizePublicShop>[0], {
      pincode,
      eligibleProductCount: countMap.get(String(shop._id)) || 0,
    });

    return ok(
      res,
      { switched: true, cartCleared, selectedStore: sanitized },
      `Selected store: ${shop.name}`
    );
  })
);

router.delete(
  '/customer/selected-store',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const clearCart = req.query.clearCart === 'true';
    await User.updateOne({ _id: req.user!._id }, { $set: { selectedShopId: null } });
    if (clearCart) {
      await Cart.deleteOne({ userId: req.user!._id, mode: 'b2c' });
    } else {
      await Cart.updateOne({ userId: req.user!._id, mode: 'b2c' }, { $set: { selectedShopId: null } });
    }
    await emitCartUpdated(req.user!._id, 'store_cleared', { clearCart });
    return ok(res, { selectedStore: null, cartCleared: clearCart });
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
      enforceSingleStore: z.boolean().optional(),
      conflictAction: z.enum(['clear_and_switch']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, productId, variantId, quantity, pincode, enforceSingleStore, conflictAction } = req.body;
    const product = await Product.findById(productId);
    if (!product || !product.isActive) {
      throw new AppError(404, 'Product unavailable', 'PRODUCT_UNAVAILABLE');
    }
    const mp = product.masterProductId
      ? await MasterProduct.findById(product.masterProductId).select('isActive status visibility').lean()
      : null;
    if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
      throw new AppError(404, 'Product is suspended or unavailable in the Master Catalogue', 'PRODUCT_UNAVAILABLE');
    }
    if (mode === 'b2c') {
      const custElig = isRetailerProductCustomerEligible({
        product: product as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['product'],
        masterProduct: mp as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['masterProduct'],
      });
      if (!custElig.eligible) {
        throw new AppError(400, custElig.reason || 'Product is currently unavailable', 'PRODUCT_UNAVAILABLE');
      }
    }
    if (product.sellerType === 'shop') {
      const shopDoc = await Shop.findById(product.sellerId).lean();
      if (!shopDoc) {
        throw new AppError(404, 'Retailer store not found', 'SHOP_UNAVAILABLE');
      }
      const shopEval = evaluateShopEligibility(shopDoc, pincode);
      if (!shopEval.isServiceableForPincode) {
        throw new AppError(
          400,
          'Sorry! This product is currently unavailable for delivery to your pincode.',
          'PINCODE_NOT_SERVICEABLE'
        );
      }
      if (!shopEval.canOrder) {
        throw new AppError(400, shopEval.unavailableReason || 'Store is currently unavailable', 'STORE_UNAVAILABLE');
      }
    } else if (pincode) {
      const sellerPins =
        (await Wholesaler.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || [];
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

    const normalizedVarId = vInfo.variantId || '';
    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    const existingItem = cart
      ? cart.items.find((i) => String(i.productId) === String(product._id) && String(i.variantId || '') === normalizedVarId)
      : undefined;
    const projectedQty = (existingItem ? existingItem.quantity : 0) + quantity;
    if (projectedQty < vInfo.moq) {
      throw new AppError(400, `Minimum order quantity is ${vInfo.moq}`, 'MIN_ORDER_QTY');
    }
    if (projectedQty > vInfo.maxOrderQty) {
      throw new AppError(400, `Maximum allowed quantity per order is ${vInfo.maxOrderQty}`, 'MAX_ORDER_QTY_EXCEEDED');
    }
    if (!inv || vInfo.availableStock < projectedQty) {
      throw new AppError(409, 'Requested quantity exceeds available stock', 'INSUFFICIENT_STOCK');
    }
    if (mode === 'b2c' && cart && product.sellerType === 'shop') {
      const lockedShopId = cart.selectedShopId ? String(cart.selectedShopId) : null;
      const otherItems = cart.items.filter((i) => String(i.sellerId) !== String(product.sellerId));
      const hasStoreMismatch =
        (lockedShopId && lockedShopId !== String(product.sellerId) && cart.items.length > 0) ||
        (enforceSingleStore && otherItems.length > 0);
      if (hasStoreMismatch) {
        if (conflictAction === 'clear_and_switch') {
          cart.items = cart.items.filter((i) => String(i.sellerId) === String(product.sellerId));
          cart.selectedShopId = product.sellerId;
          cart.couponCode = undefined;
          cart.loyaltyPointsToRedeem = 0;
          await User.updateOne({ _id: req.user!._id }, { $set: { selectedShopId: product.sellerId } });
        } else {
          const curShop = await Shop.findById(lockedShopId || otherItems[0]?.sellerId).select('name slug').lean();
          const tgtShop = await Shop.findById(product.sellerId).select('name slug').lean();
          return res.status(409).json({
            success: false,
            code: 'CART_STORE_CONFLICT',
            message: `Your cart currently contains items from "${curShop?.name || 'another store'}". Clear cart and switch to "${tgtShop?.name || 'this store'}"?`,
            details: {
              currentStore: curShop ? { _id: String(curShop._id), name: curShop.name, slug: curShop.slug } : null,
              targetStore: tgtShop ? { _id: String(tgtShop._id), name: tgtShop.name, slug: tgtShop.slug } : null,
              existingItemCount: cart.items.length,
            },
          });
        }
      } else if (lockedShopId && cart.items.length === 0 && lockedShopId !== String(product.sellerId)) {
        if (enforceSingleStore) {
          cart.selectedShopId = product.sellerId;
        }
      }
    }

    if (!cart) {
      cart = await Cart.create({
        userId: req.user!._id,
        mode,
        ...(enforceSingleStore && mode === 'b2c' && product.sellerType === 'shop' ? { selectedShopId: product.sellerId } : {}),
        items: [
          {
            productId: product._id,
            sellerType: product.sellerType,
            sellerId: product.sellerId,
            ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
            selectedUnit: vInfo.unit,
            priceSnapshotPaise: vInfo.unitPricePaise,
            quantity,
            addedAt: new Date(),
          },
        ],
      });
    } else {
      if (enforceSingleStore && mode === 'b2c' && product.sellerType === 'shop' && !cart.selectedShopId) {
        cart.selectedShopId = product.sellerId;
      }
      const idx = cart.items.findIndex(
        (i) => String(i.productId) === String(product._id) && String(i.variantId || '') === normalizedVarId
      );
      if (idx >= 0) {
        const nextQty = cart.items[idx].quantity + quantity;
        if (nextQty > vInfo.maxOrderQty) {
          throw new AppError(400, `Maximum allowed quantity per order is ${vInfo.maxOrderQty}`, 'MAX_ORDER_QTY_EXCEEDED');
        }
        if (vInfo.availableStock < nextQty) {
          throw new AppError(409, 'Requested total exceeds available stock', 'INSUFFICIENT_STOCK');
        }
        cart.items[idx].quantity = nextQty;
        cart.items[idx].selectedUnit = vInfo.unit;
        cart.items[idx].priceSnapshotPaise = vInfo.unitPricePaise;
      } else {
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
          selectedUnit: vInfo.unit,
          priceSnapshotPaise: vInfo.unitPricePaise,
          quantity,
          addedAt: new Date(),
        });
      }
      await cart.save();
    }
    await emitCartUpdated(req.user!._id, 'item_added', { mode, productId: String(product._id) });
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
        : { availableStock: inv?.availableStock ?? 0, moq: 1, maxOrderQty: 500, unitPricePaise: item.priceSnapshotPaise ?? 0, unit: item.selectedUnit };
      if (quantity < vInfo.moq) {
        throw new AppError(400, `Minimum order quantity is ${vInfo.moq}`, 'MIN_ORDER_QTY');
      }
      if (quantity > vInfo.maxOrderQty) {
        throw new AppError(400, `Maximum allowed quantity per order is ${vInfo.maxOrderQty}`, 'MAX_ORDER_QTY_EXCEEDED');
      }
      if (!inv || vInfo.availableStock < quantity) {
        throw new AppError(409, 'Insufficient stock', 'INSUFFICIENT_STOCK');
      }
      item.quantity = quantity;
      if (vInfo.unitPricePaise > 0) item.priceSnapshotPaise = vInfo.unitPricePaise;
      if (vInfo.unit) item.selectedUnit = vInfo.unit;
    }
    await cart.save();
    await emitCartUpdated(req.user!._id, quantity === 0 ? 'item_removed' : 'quantity_updated', {
      mode,
      productId: req.params.productId,
    });
    return ok(res, cart, 'Cart updated');
  })
);

router.patch(
  '/carts/items/:productId/variant',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      currentVariantId: z.string().max(80).optional().nullable(),
      newVariantId: z.string().min(1).max(80),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, currentVariantId, newVariantId } = req.body as {
      mode: 'b2c' | 'b2b';
      currentVariantId?: string | null;
      newVariantId: string;
    };
    const cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) throw new AppError(404, 'Cart not found', 'NOT_FOUND');

    const curVar = currentVariantId ? String(currentVariantId).trim() : '';
    const itemIdx = cart.items.findIndex(
      (i) => String(i.productId) === req.params.productId && String(i.variantId || '') === curVar
    );
    const fallbackIdx =
      itemIdx >= 0 ? itemIdx : cart.items.findIndex((i) => String(i.productId) === req.params.productId);
    if (fallbackIdx < 0) throw new AppError(404, 'Item not in cart', 'NOT_FOUND');

    const item = cart.items[fallbackIdx];
    const [inv, prod] = await Promise.all([
      Inventory.findOne({ sellerId: item.sellerId, productId: item.productId }),
      Product.findById(item.productId).lean(),
    ]);
    if (!prod || !prod.isActive) {
      throw new AppError(404, 'Product unavailable', 'PRODUCT_UNAVAILABLE');
    }
    const vInfo = resolveProductVariantInfo(
      prod as unknown as VariantAwareProduct,
      newVariantId,
      mode,
      inv?.availableStock ?? 0
    );
    if (!vInfo.variantFound || !vInfo.variantId) {
      throw new AppError(400, 'Selected variant is unavailable for this product', 'VARIANT_UNAVAILABLE');
    }

    const existingTargetIdx = cart.items.findIndex(
      (i, idx) =>
        idx !== fallbackIdx &&
        String(i.productId) === req.params.productId &&
        String(i.variantId || '') === vInfo.variantId
    );
    const combinedQty =
      existingTargetIdx >= 0 ? cart.items[existingTargetIdx].quantity + item.quantity : item.quantity;

    if (combinedQty > vInfo.maxOrderQty) {
      throw new AppError(400, `Maximum allowed quantity per order is ${vInfo.maxOrderQty}`, 'MAX_ORDER_QTY_EXCEEDED');
    }
    if (!inv || vInfo.availableStock < combinedQty) {
      throw new AppError(409, 'Requested variant does not have enough stock', 'INSUFFICIENT_STOCK');
    }

    if (existingTargetIdx >= 0) {
      cart.items[existingTargetIdx].quantity = combinedQty;
      cart.items[existingTargetIdx].selectedUnit = vInfo.unit;
      cart.items[existingTargetIdx].priceSnapshotPaise = vInfo.unitPricePaise;
      cart.items.splice(fallbackIdx, 1);
    } else {
      item.variantId = vInfo.variantId;
      item.selectedUnit = vInfo.unit;
      item.priceSnapshotPaise = vInfo.unitPricePaise;
    }

    await cart.save();
    await emitCartUpdated(req.user!._id, 'variant_updated', {
      mode,
      productId: req.params.productId,
      variantId: vInfo.variantId,
    });
    const evaluated = await buildEvaluatedCartPayload({ userId: req.user!._id, mode });
    return ok(res, evaluated, 'Product pack/variant updated');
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
      if (mode === 'b2c' && cart.selectedShopId && String(product.sellerId) !== String(cart.selectedShopId)) {
        skipped.push({ productId: reqItem.productId, reason: 'Item belongs to another store' });
        continue;
      }
      const existingIdx = cart.items.findIndex(
        (ci) =>
          String(ci.productId) === String(product._id) &&
          String(ci.sellerId) === String(product.sellerId) &&
          String(ci.variantId || '') === normalizedVarId
      );
      if (existingIdx >= 0) {
        const nextQty = Math.min(vInfo.maxOrderQty, vInfo.availableStock, cart.items[existingIdx].quantity + reqItem.quantity);
        cart.items[existingIdx].quantity = Math.max(vInfo.moq, nextQty);
        cart.items[existingIdx].selectedUnit = vInfo.unit;
        cart.items[existingIdx].priceSnapshotPaise = vInfo.unitPricePaise;
      } else {
        const initialQty = Math.min(vInfo.maxOrderQty, vInfo.availableStock, Math.max(vInfo.moq, reqItem.quantity));
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          ...(normalizedVarId ? { variantId: normalizedVarId } : {}),
          selectedUnit: vInfo.unit,
          priceSnapshotPaise: vInfo.unitPricePaise,
          quantity: initialQty,
          addedAt: new Date(),
        });
      }
    }

    await cart.save();
    await emitCartUpdated(req.user!._id, 'guest_merged', { mode });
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
        const shop = await Shop.findById(product.sellerId)
          .select('pincode serviceablePincodes serviceAreaConfigs approvalStatus accountStatus')
          .lean();
        if (!shop || shop.approvalStatus !== 'approved' || shop.accountStatus === 'blocked' || !doesShopServePincode(shop as any, pincode)) {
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
        cart.items[idx].selectedUnit = product.unit;
        cart.items[idx].priceSnapshotPaise = product.sellingPricePaise;
      } else {
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          selectedUnit: product.unit,
          priceSnapshotPaise: product.sellingPricePaise,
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
    await emitCartUpdated(req.user!._id, 'reordered', { orderId: req.params.orderId });
    return ok(res, { cart, addedCount, skipped }, `Added ${addedCount} available item(s) to cart`);
  })
);

router.delete(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    await Cart.deleteOne({ userId: req.user!._id, mode });
    await emitCartUpdated(req.user!._id, 'cleared', { mode });
    return ok(res, { cleared: true });
  })
);

// ---------- MODULE 7: CHECKOUT SESSION, ADDRESS VALIDATION, DYNAMIC SLOTS & REVIEW ----------
router.get(
  '/checkout/session',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const requestedAddrId = req.query.addressId ? String(req.query.addressId) : undefined;
    const requestedShopId = req.query.shopId ? String(req.query.shopId) : undefined;
    const requestedFulfillment =
      req.query.fulfillmentType === 'platform_delivery' || req.query.fulfillmentType === 'store_pickup'
        ? req.query.fulfillmentType
        : undefined;
    const requestedCoupon = req.query.couponCode ? String(req.query.couponCode) : undefined;

    const [addresses, userDoc, cartDoc] = await Promise.all([
      Address.find({ userId: req.user!._id }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      User.findById(req.user!._id).select('fullName mobile email status deliveryLocation selectedShopId').lean(),
      Cart.findOne({ userId: req.user!._id, mode: 'b2c' }).lean(),
    ]);

    const draft = cartDoc?.checkoutDraft;
    const activeAddress =
      (requestedAddrId ? addresses.find((a) => String(a._id) === requestedAddrId) : undefined) ||
      (draft?.addressId ? addresses.find((a) => String(a._id) === String(draft.addressId)) : undefined) ||
      addresses[0] ||
      null;

    const activePincode =
      (req.query.pincode && /^\d{6}$/.test(String(req.query.pincode)) ? String(req.query.pincode) : undefined) ||
      activeAddress?.pincode ||
      userDoc?.deliveryLocation?.pincode ||
      '462001';

    const fulfillmentType =
      requestedFulfillment ||
      ((draft?.fulfillmentType === 'platform_delivery' || draft?.fulfillmentType === 'store_pickup'
        ? draft.fulfillmentType
        : 'shop_delivery') as 'shop_delivery' | 'platform_delivery' | 'store_pickup');

    const cartPayload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode: 'b2c',
      pincode: activePincode,
      couponCode: requestedCoupon,
      fulfillmentType,
    });

    const targetGroups = requestedShopId
      ? cartPayload.shopGroups.filter((g) => g.sellerId === requestedShopId)
      : cartPayload.shopGroups;

    const primaryShopId =
      requestedShopId ||
      targetGroups[0]?.sellerId ||
      cartPayload.selectedShopId ||
      undefined;

    const shopIdsToLoad = [...new Set([primaryShopId, ...cartPayload.shopGroups.map((g) => g.sellerId)].filter(Boolean))];
    const [loadedShops, locSvc, activeReservation] = await Promise.all([
      shopIdsToLoad.length > 0 ? Shop.find({ _id: { $in: shopIdsToLoad } }).lean() : Promise.resolve([]),
      checkLocationServiceability({ pincode: activePincode, portal: 'b2c', fulfillmentType }),
      DeliverySlotReservation.findOne({
        userId: req.user!._id,
        status: 'reserved',
        expiresAt: { $gt: new Date() },
      })
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    const loadedShopMap = new Map(loadedShops.map((s) => [String(s._id), s]));
    const primaryShop = primaryShopId ? loadedShopMap.get(String(primaryShopId)) || null : null;

    const slotResults = await Promise.all(
      shopIdsToLoad.map(async (sid) => {
        try {
          const sd = await getDynamicDeliverySlots({
            shopId: String(sid),
            pincode: activePincode,
            fulfillmentType,
          });
          return [String(sid), sd] as const;
        } catch {
          return [String(sid), null] as const;
        }
      })
    );
    const deliverySlotsByShop: Record<string, unknown> = {};
    for (const [sid, sd] of slotResults) {
      if (sd) deliverySlotsByShop[sid] = sd;
    }
    const slotData = primaryShopId ? (deliverySlotsByShop[String(primaryShopId)] as Awaited<ReturnType<typeof getDynamicDeliverySlots>> | undefined) || null : null;

    const scopedMrp = targetGroups.reduce((s, g) => s + Number((g as { totalMrpPaise?: number }).totalMrpPaise || 0), 0);
    const scopedProductDisc = targetGroups.reduce((s, g) => s + Number((g as { productDiscountPaise?: number }).productDiscountPaise || 0), 0);
    const scopedSubtotal = targetGroups.reduce((s, g) => s + Number(g.subtotalPaise || 0), 0);
    const scopedDeliveryFee = fulfillmentType === 'store_pickup' ? 0 : targetGroups.reduce((s, g) => s + Number(g.effectiveDeliveryFeePaise || 0), 0);
    const scopedTax = targetGroups.reduce((s, g) => s + Number(g.taxPaise || 0), 0);
    const scopedIncludedTax = targetGroups.reduce((s, g) => s + Number((g as { includedTaxPaise?: number }).includedTaxPaise || 0), 0);
    const scopedOtherCharges = targetGroups.reduce((s, g) => s + Number((g as { otherChargesPaise?: number }).otherChargesPaise || 0), 0);
    const promoRatio = cartPayload.subtotalPaise > 0 ? Math.min(1, scopedSubtotal / cartPayload.subtotalPaise) : 1;
    const scopedFlash = requestedShopId ? Math.round((cartPayload.flashSaleDiscountPaise || 0) * promoRatio) : (cartPayload.flashSaleDiscountPaise || 0);
    const scopedRules = requestedShopId ? Math.round((cartPayload.rulesDiscountPaise || 0) * promoRatio) : (cartPayload.rulesDiscountPaise || 0);
    const scopedCoupon = requestedShopId ? Math.round((cartPayload.couponDiscountPaise || 0) * promoRatio) : (cartPayload.couponDiscountPaise || 0);
    const scopedLoyalty = requestedShopId ? Math.round((cartPayload.loyaltyDiscountPaise || 0) * promoRatio) : (cartPayload.loyaltyDiscountPaise || 0);
    const scopedGrandTotal = Math.max(
      0,
      scopedSubtotal - scopedFlash - scopedRules - scopedCoupon - scopedLoyalty + scopedDeliveryFee + scopedTax + scopedOtherCharges
    );

    const isMultiShopSplit = !requestedShopId && cartPayload.shopGroups.length > 1;
    const paymentElig = await evaluateCheckoutPaymentMethods({
      userId: req.user!._id,
      userStatus: userDoc?.status || 'active',
      shop: (isMultiShopSplit ? null : primaryShop) as Parameters<typeof evaluateCheckoutPaymentMethods>[0]['shop'],
      pincode: activePincode,
      fulfillmentType,
      subtotalPaise: scopedSubtotal,
      grandTotalPaise: scopedGrandTotal,
      isMultiShopSplit,
    });

    const formatRetailerSummary = (sDoc: typeof primaryShop) => {
      if (!sDoc) return null;
      const ev = evaluateShopEligibility(sDoc, fulfillmentType === 'store_pickup' ? undefined : activePincode);
      return {
        _id: String(sDoc._id),
        name: sDoc.name,
        slug: sDoc.slug,
        shopPhotoUrl: sDoc.shopPhotoUrl || null,
        address: sDoc.address,
        city: sDoc.city,
        pincode: sDoc.pincode,
        mobile: sDoc.showPublicContact !== false ? sDoc.mobile : null,
        operatingHours: sDoc.operatingHours,
        estimatedDeliveryMins: ev.effectiveEstimatedMins ?? sDoc.estimatedDeliveryMins,
        minOrderPaise: ev.effectiveMinOrderPaise ?? sDoc.minOrderPaise,
        deliveryFeePaise: ev.effectiveDeliveryFeePaise ?? sDoc.deliveryFeePaise,
        freeDeliveryAbovePaise: ev.effectiveFreeDeliveryAbovePaise ?? sDoc.freeDeliveryAbovePaise,
        pickupAvailable: ev.pickupEnabled,
        pickupSettings: sDoc.pickupSettings || null,
        openNow: ev.schedule.openNow,
        opensAt: ev.schedule.opensAt ?? null,
        closesAt: ev.schedule.closesAt ?? null,
        nextOpeningTime: ev.schedule.nextOpeningTime ?? null,
        activeHoliday: ev.schedule.activeHoliday ?? null,
        availabilityStatus: ev.availabilityStatus,
        canOrder: ev.canOrder,
        isServiceableForPincode: ev.isServiceableForPincode,
        unavailableReason: ev.unavailableReason || null,
        codEnabled: sDoc.codEnabled !== false,
        codFeePaise: sDoc.codFeePaise ?? 0,
        creditEnabled: Boolean(sDoc.creditEnabled),
      };
    };

    const retailers = cartPayload.shopGroups
      .map((g) => formatRetailerSummary(loadedShopMap.get(g.sellerId) || null))
      .filter(Boolean);

    return ok(res, {
      customer: {
        id: String(req.user!._id),
        fullName: userDoc?.fullName || '',
        mobile: userDoc?.mobile || '',
        email: userDoc?.email || '',
      },
      addresses,
      selectedAddress: activeAddress,
      activePincode,
      locationServiceability: {
        isServiceable: locSvc.isServiceable,
        reason: locSvc.reason || null,
        codAvailable: locSvc.codAvailable,
        onlinePaymentAvailable: locSvc.onlinePaymentAvailable,
        estimatedDeliveryMins: locSvc.estimatedDeliveryMins,
        deliveryChargePaise: locSvc.deliveryChargePaise,
        freeDeliveryAbovePaise: locSvc.freeDeliveryAbovePaise,
      },
      cart: cartPayload,
      activeTotals: {
        totalMrpPaise: scopedMrp,
        productDiscountPaise: scopedProductDisc,
        subtotalPaise: scopedSubtotal,
        flashSaleDiscountPaise: scopedFlash,
        rulesDiscountPaise: scopedRules,
        couponDiscountPaise: scopedCoupon,
        loyaltyDiscountPaise: scopedLoyalty,
        deliveryFeePaise: scopedDeliveryFee,
        taxPaise: scopedTax,
        includedTaxPaise: scopedIncludedTax,
        otherChargesPaise: scopedOtherCharges,
        totalSavingsPaise: scopedProductDisc + scopedFlash + scopedRules + scopedCoupon + scopedLoyalty,
        grandTotalPaise: scopedGrandTotal,
      },
      retailer: formatRetailerSummary(primaryShop),
      retailers,
      deliverySlots: slotData?.slots || [],
      deliverySlotsByShop,
      expressAvailable: slotData?.expressAvailable ?? false,
      activeReservation,
      paymentMethods: paymentElig.methods,
      paymentGatewayMode: paymentElig.paymentGatewayMode,
      lenderMode: paymentElig.lenderMode,
      checkoutDraft: draft || null,
    });
  })
);

router.patch(
  '/checkout/draft',
  authenticate,
  validate(
    z.object({
      addressId: z.string().optional().nullable(),
      selectedShopId: z.string().optional().nullable(),
      fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).optional(),
      deliverySlotKey: z.string().max(80).optional(),
      deliverySlotDate: z.string().max(20).optional(),
      slotReservationId: z.string().optional().nullable(),
      deliveryInstructions: z.string().max(300).optional(),
      substitutionPreference: z.enum(['accept_similar', 'contact_before_replace', 'cancel_item']).optional(),
      paymentMode: z.string().max(40).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cleanInstructions =
      req.body.deliveryInstructions !== undefined
        ? sanitizeDeliveryInstructions(req.body.deliveryInstructions)
        : undefined;
    let cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    if (!cart) {
      cart = await Cart.create({ userId: req.user!._id, mode: 'b2c', items: [] });
    }
    const prev = cart.checkoutDraft || {};
    cart.checkoutDraft = {
      addressId:
        req.body.addressId !== undefined
          ? req.body.addressId && Types.ObjectId.isValid(req.body.addressId)
            ? new Types.ObjectId(req.body.addressId)
            : null
          : prev.addressId,
      selectedShopId:
        req.body.selectedShopId !== undefined
          ? req.body.selectedShopId && Types.ObjectId.isValid(req.body.selectedShopId)
            ? new Types.ObjectId(req.body.selectedShopId)
            : null
          : prev.selectedShopId,
      fulfillmentType: req.body.fulfillmentType ?? prev.fulfillmentType,
      deliverySlotKey: req.body.deliverySlotKey ?? prev.deliverySlotKey,
      deliverySlotDate: req.body.deliverySlotDate ?? prev.deliverySlotDate,
      slotReservationId:
        req.body.slotReservationId !== undefined
          ? req.body.slotReservationId && Types.ObjectId.isValid(req.body.slotReservationId)
            ? new Types.ObjectId(req.body.slotReservationId)
            : null
          : prev.slotReservationId,
      deliveryInstructions: cleanInstructions !== undefined ? cleanInstructions : prev.deliveryInstructions,
      substitutionPreference: req.body.substitutionPreference ?? prev.substitutionPreference,
      paymentMode: req.body.paymentMode ?? prev.paymentMode,
      updatedAt: new Date(),
    };
    await cart.save();
    if (req.body.addressId !== undefined) {
      await publishDomainEvent({
        eventType: 'checkout:address_changed',
        aggregateType: 'Cart',
        aggregateId: String(cart._id),
        payload: { addressId: req.body.addressId },
        targetUserIds: [String(req.user!._id)],
      });
    }
    return ok(res, cart.checkoutDraft, 'Checkout progress saved');
  })
);

router.post(
  '/checkout/validate-address',
  authenticate,
  validate(
    z.object({
      addressId: z.string().optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      shopId: z.string().optional(),
      fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let pincode = req.body.pincode;
    let addressDoc = null;
    if (req.body.addressId) {
      addressDoc = await Address.findOne({ _id: req.body.addressId, userId: req.user!._id }).lean();
      if (!addressDoc) throw new AppError(404, 'Address not found', 'ADDRESS_NOT_FOUND');
      pincode = addressDoc.pincode;
    }
    if (!pincode || !/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Valid 6-digit pincode is required', 'INVALID_PINCODE');
    }

    const [locSvc, cartPayload] = await Promise.all([
      checkLocationServiceability({ pincode, portal: 'b2c', fulfillmentType: req.body.fulfillmentType }),
      buildEvaluatedCartPayload({ userId: req.user!._id, mode: 'b2c', pincode }),
    ]);

    const targetShopId = req.body.shopId || cartPayload.shopGroups[0]?.sellerId;
    const shop = targetShopId ? await Shop.findById(targetShopId).lean() : null;
    const shopEval = shop
      ? evaluateShopEligibility(shop, req.body.fulfillmentType === 'store_pickup' ? undefined : pincode)
      : null;

    const slots = shop
      ? await getDynamicDeliverySlots({ shopId: shop._id, pincode, fulfillmentType: req.body.fulfillmentType })
      : null;

    const valid =
      locSvc.isServiceable &&
      (!shopEval || (shopEval.isApprovedAndActive && (req.body.fulfillmentType === 'store_pickup' || shopEval.isServiceableForPincode)));

    if (addressDoc) {
      await Cart.updateOne(
        { userId: req.user!._id, mode: 'b2c' },
        { $set: { 'checkoutDraft.addressId': addressDoc._id, 'checkoutDraft.updatedAt': new Date() } }
      );
      await publishDomainEvent({
        eventType: 'checkout:address_changed',
        aggregateType: 'Address',
        aggregateId: String(addressDoc._id),
        payload: { pincode, valid },
        targetUserIds: [String(req.user!._id)],
      });
    }

    return ok(res, {
      valid,
      pincode,
      address: addressDoc,
      locationServiceability: locSvc,
      retailerEligibility: shopEval,
      deliveryFeePaise: cartPayload.deliveryFeePaise,
      slots: slots?.slots || [],
      cart: cartPayload,
      reason: !locSvc.isServiceable
        ? `Location ${pincode} is not serviceable (${locSvc.reason || 'UNAVAILABLE'})`
        : shopEval && !shopEval.isServiceableForPincode
          ? `Store "${shop?.name}" does not deliver to pincode ${pincode}`
          : shopEval && !shopEval.canOrder
            ? shopEval.unavailableReason || 'Store is unavailable'
            : null,
    });
  })
);

router.get(
  '/checkout/slots',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = String(req.query.pincode || '').trim();
    const shopId = req.query.shopId ? String(req.query.shopId) : '';
    const fulfillmentType =
      req.query.fulfillmentType === 'platform_delivery' || req.query.fulfillmentType === 'store_pickup'
        ? req.query.fulfillmentType
        : 'shop_delivery';

    if (!/^\d{6}$/.test(pincode)) {
      throw new AppError(400, 'Valid 6-digit pincode required', 'INVALID_PINCODE');
    }
    let resolvedShopId = shopId;
    if (!resolvedShopId) {
      const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' }).lean();
      resolvedShopId = cart?.selectedShopId ? String(cart.selectedShopId) : String(cart?.items[0]?.sellerId || '');
    }
    if (!resolvedShopId) {
      throw new AppError(400, 'Select a retailer store to view delivery slots', 'SHOP_REQUIRED');
    }
    const result = await getDynamicDeliverySlots({
      shopId: resolvedShopId,
      pincode,
      fulfillmentType,
    });
    return ok(res, result);
  })
);

router.post(
  '/checkout/slots/reserve',
  authenticate,
  validate(
    z.object({
      shopId: z.string().optional(),
      pincode: z.string().regex(/^\d{6}$/),
      slotKey: z.string().min(2).max(80),
      fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let resolvedShopId = req.body.shopId;
    if (!resolvedShopId) {
      const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' }).lean();
      resolvedShopId = cart?.selectedShopId ? String(cart.selectedShopId) : String(cart?.items[0]?.sellerId || '');
    }
    if (!resolvedShopId) throw new AppError(400, 'Retailer shop is required', 'SHOP_REQUIRED');

    const resData = await reserveDeliverySlotAtomic({
      userId: req.user!._id,
      shopId: resolvedShopId,
      pincode: req.body.pincode,
      slotKey: req.body.slotKey,
      fulfillmentType: req.body.fulfillmentType,
    });

    await Cart.updateOne(
      { userId: req.user!._id, mode: 'b2c' },
      {
        $set: {
          'checkoutDraft.deliverySlotKey': resData.slot.slotKey,
          'checkoutDraft.deliverySlotDate': resData.slot.date,
          'checkoutDraft.slotReservationId': resData.reservation._id,
          'checkoutDraft.updatedAt': new Date(),
        },
      }
    );

    await publishDomainEvent({
      eventType: 'checkout:slot_updated',
      aggregateType: 'DeliverySlotReservation',
      aggregateId: String(resData.reservation._id),
      payload: { slotKey: resData.slot.slotKey, date: resData.slot.date, expiresAt: resData.reservation.expiresAt },
      targetUserIds: [String(req.user!._id)],
    });

    return ok(res, resData, 'Delivery slot reserved for 15 minutes');
  })
);

router.delete(
  '/checkout/slots/reserve/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await DeliverySlotReservation.updateOne(
      { _id: req.params.id, userId: req.user!._id, status: 'reserved' },
      { $set: { status: 'released' } }
    );
    await Cart.updateOne(
      { userId: req.user!._id, mode: 'b2c' },
      { $set: { 'checkoutDraft.slotReservationId': null } }
    );
    return ok(res, { released: true });
  })
);

router.post(
  '/checkout/review',
  authenticate,
  validate(
    z.object({
      addressId: z.string(),
      shopId: z.string().optional(),
      fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
      paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'cash', 'shopkeeper_credit', 'lender_financing']).default('upi'),
      couponCode: z.string().optional(),
      redeemLoyaltyPoints: z.number().int().min(0).max(100000).optional(),
      slotReservationId: z.string().optional(),
      deliverySlotKey: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const address = await Address.findOne({ _id: req.body.addressId, userId: req.user!._id }).lean();
    if (!address) throw new AppError(404, 'Delivery address not found', 'ADDRESS_NOT_FOUND');

    const cartPayload = await buildEvaluatedCartPayload({
      userId: req.user!._id,
      mode: 'b2c',
      pincode: address.pincode,
      couponCode: req.body.couponCode,
      loyaltyPoints: req.body.redeemLoyaltyPoints,
      fulfillmentType: req.body.fulfillmentType,
    });
    const targetGroups = req.body.shopId
      ? cartPayload.shopGroups.filter((g) => g.sellerId === req.body.shopId)
      : cartPayload.shopGroups;

    const primaryShopId = req.body.shopId || targetGroups[0]?.sellerId;
    const isMultiShopSplit = !req.body.shopId && targetGroups.length > 1;
    const primaryShop = primaryShopId && !isMultiShopSplit ? await Shop.findById(primaryShopId).lean() : null;
    const userDoc = await User.findById(req.user!._id).select('fullName mobile email status').lean();

    const scopedTotalMrp = targetGroups.reduce((s, g) => s + Number((g as { totalMrpPaise?: number }).totalMrpPaise || 0), 0);
    const scopedProductDisc = targetGroups.reduce((s, g) => s + Number((g as { productDiscountPaise?: number }).productDiscountPaise || 0), 0);
    const scopedSubtotal = targetGroups.reduce((s, g) => s + Number(g.subtotalPaise || 0), 0);
    const scopedDeliveryFee = req.body.fulfillmentType === 'store_pickup' ? 0 : targetGroups.reduce((s, g) => s + Number(g.effectiveDeliveryFeePaise || 0), 0);
    const scopedTax = targetGroups.reduce((s, g) => s + Number(g.taxPaise || 0), 0);
    const scopedIncludedTax = targetGroups.reduce((s, g) => s + Number((g as { includedTaxPaise?: number }).includedTaxPaise || 0), 0);
    const scopedProductOtherCharges = targetGroups.reduce((s, g) => s + Number((g as { otherChargesPaise?: number }).otherChargesPaise || 0), 0);
    const promoRatio = cartPayload.subtotalPaise > 0 ? Math.min(1, scopedSubtotal / cartPayload.subtotalPaise) : 1;
    const scopedFlash = req.body.shopId ? Math.round((cartPayload.flashSaleDiscountPaise || 0) * promoRatio) : (cartPayload.flashSaleDiscountPaise || 0);
    const scopedRules = req.body.shopId ? Math.round((cartPayload.rulesDiscountPaise || 0) * promoRatio) : (cartPayload.rulesDiscountPaise || 0);
    const scopedCoupon = req.body.shopId ? Math.round((cartPayload.couponDiscountPaise || 0) * promoRatio) : (cartPayload.couponDiscountPaise || 0);
    const scopedLoyalty = req.body.shopId ? Math.round((cartPayload.loyaltyDiscountPaise || 0) * promoRatio) : (cartPayload.loyaltyDiscountPaise || 0);

    const paymentElig = await evaluateCheckoutPaymentMethods({
      userId: req.user!._id,
      userStatus: userDoc?.status || 'active',
      shop: primaryShop as Parameters<typeof evaluateCheckoutPaymentMethods>[0]['shop'],
      pincode: address.pincode,
      fulfillmentType: req.body.fulfillmentType,
      subtotalPaise: scopedSubtotal,
      grandTotalPaise: Math.max(
        0,
        scopedSubtotal - scopedFlash - scopedRules - scopedCoupon - scopedLoyalty + scopedDeliveryFee + scopedTax + scopedProductOtherCharges
      ),
      isMultiShopSplit,
    });

    const chosenMethod = paymentElig.methods.find((m) => m.mode === req.body.paymentMode);
    const codFeePaise = req.body.paymentMode === 'cash' ? chosenMethod?.feePaise || 0 : 0;
    const deliveryFeePaise = scopedDeliveryFee;
    const otherChargesPaise = scopedProductOtherCharges + codFeePaise;
    const grandTotalWithFees = Math.max(
      0,
      scopedSubtotal - scopedFlash - scopedRules - scopedCoupon - scopedLoyalty + deliveryFeePaise + scopedTax + otherChargesPaise
    );

    let slotValid = true;
    let slotError: string | null = null;
    if (req.body.slotReservationId) {
      const rsv = await DeliverySlotReservation.findOne({
        _id: req.body.slotReservationId,
        userId: req.user!._id,
      }).lean();
      if (!rsv || rsv.status !== 'reserved' || new Date(rsv.expiresAt) <= new Date()) {
        slotValid = false;
        slotError = 'Your reserved delivery slot has expired or been released. Please select another slot.';
      }
    }

    const shopBreakdown = targetGroups.map((g) => {
      const gAny = g as {
        totalMrpPaise?: number;
        productDiscountPaise?: number;
        includedTaxPaise?: number;
        otherChargesPaise?: number;
        minOrderMet?: boolean;
        remainingForMinOrderPaise?: number;
      };
      const gDelivery = req.body.fulfillmentType === 'store_pickup' ? 0 : g.effectiveDeliveryFeePaise;
      const gOther = Number(gAny.otherChargesPaise || 0);
      return {
        sellerId: g.sellerId,
        sellerName: g.sellerName,
        totalMrpPaise: Number(gAny.totalMrpPaise || g.subtotalPaise),
        productDiscountPaise: Number(gAny.productDiscountPaise || 0),
        subtotalPaise: g.subtotalPaise,
        deliveryFeePaise: gDelivery,
        freeDeliveryAbovePaise: g.freeDeliveryAbovePaise,
        freeDeliveryApplied: gDelivery === 0,
        minOrderPaise: g.minOrderPaise,
        minOrderMet: Boolean(gAny.minOrderMet),
        remainingForMinOrderPaise: Number(gAny.remainingForMinOrderPaise || 0),
        taxPaise: g.taxPaise,
        includedTaxPaise: Number(gAny.includedTaxPaise || 0),
        otherChargesPaise: gOther,
        finalPayablePaise: g.subtotalPaise + gDelivery + g.taxPaise + gOther,
      };
    });

    const targetGroupBlocking = (cartPayload.blockingIssues || []).filter(
      (iss: { sellerId?: string }) => !req.body.shopId || !iss.sellerId || iss.sellerId === req.body.shopId
    );

    return ok(res, {
      customer: userDoc,
      address,
      cart: cartPayload,
      paymentMethods: paymentElig.methods,
      selectedPaymentMethod: chosenMethod || null,
      slotValid,
      slotError,
      shopBreakdown,
      financialSummary: {
        totalMrpPaise: scopedTotalMrp,
        productDiscountPaise: scopedProductDisc,
        subtotalPaise: scopedSubtotal,
        flashSaleDiscountPaise: scopedFlash,
        rulesDiscountPaise: scopedRules,
        couponDiscountPaise: scopedCoupon,
        loyaltyDiscountPaise: scopedLoyalty,
        deliveryFeePaise,
        codFeePaise,
        otherChargesPaise,
        taxPaise: scopedTax,
        includedTaxPaise: scopedIncludedTax,
        totalSavingsPaise: scopedProductDisc + scopedFlash + scopedRules + scopedCoupon + scopedLoyalty,
        finalPayablePaise: grandTotalWithFees,
      },
      canConfirm:
        targetGroups.length > 0 &&
        targetGroupBlocking.length === 0 &&
        slotValid &&
        (!chosenMethod || chosenMethod.available),
    });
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
  deliverySlotsByShop: z.record(z.string(), z.string().max(60)).optional(),
  slotReservationId: z.string().optional(),
  slotReservationIdsByShop: z.record(z.string(), z.string()).optional(),
  deliveryInstructions: z.string().max(300).optional(),
  couponCode: z.string().optional(),
  redeemLoyaltyPoints: z.number().int().min(0).max(100000).optional(),
  lenderApplicationId: z.string().optional(),
  lenderFacilityId: z.string().optional(),
  acknowledgedPriceChanges: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(100),
});

router.post(
  '/orders/b2c/checkout',
  authenticate,
  validate(b2cCheckoutSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const existingOrders = await Order.find({
      buyerId: req.user!._id,
      $or: [
        { idempotencyKey: body.idempotencyKey },
        { idempotencyKey: new RegExp(`^${escapeRegexSafe(body.idempotencyKey)}:[0-9a-fA-F]{24}$`) },
      ],
    });
    if (existingOrders.length > 0) {
      const existingPayments = await Payment.find({
        orderId: { $in: existingOrders.map((o) => o._id) },
        status: 'pending',
      }).lean();
      const replayPaymentActions = existingPayments.map((pay) => {
        const matchOrder = existingOrders.find((o) => String(o._id) === String(pay.orderId));
        return {
          orderId: pay.orderId,
          orderNumber: matchOrder?.orderNumber || '',
          paymentRef: pay.paymentRef,
          gateway: {
            gatewayOrderId: pay.gatewayOrderId || '',
            isSandbox: Boolean(pay.isSandbox),
          },
        };
      });
      return ok(
        res,
        { orders: existingOrders, splitOrderCount: existingOrders.length, paymentActions: replayPaymentActions, idempotentReplay: true },
        'Order already placed'
      );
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
    const creditTxnsTracker: string[] = [];
    const lenderUtilsTracker: string[] = [];
    let couponRedeemedAny = false;
    let redeemedCouponId: string | undefined;
    let loyaltyDeducted = false;

    try {
      if (cart.selectedShopId && !body.shopId && itemsByShop.size > 1) {
        throw new AppError(
          400,
          'Mixed retailer orders are not allowed when a single store is locked. Specify shopId or clear cart.',
          'MIXED_RETAILER_CART'
        );
      }
      for (const [shopId, shopItems] of itemsByShop.entries()) {
        const shop = await Shop.findById(shopId);
        const shopEval = shop ? evaluateShopEligibility(shop, body.fulfillmentType === 'store_pickup' ? undefined : address.pincode) : null;
        if (!shop || !shopEval || !shopEval.isApprovedAndActive) {
          throw new AppError(400, 'One of the selected shops is currently unavailable', 'SHOP_UNAVAILABLE');
        }
        if (body.fulfillmentType === 'store_pickup' && !shopEval.pickupEnabled) {
          throw new AppError(400, `Store pickup is currently disabled for "${shop.name}"`, 'PICKUP_DISABLED');
        }
        if (body.fulfillmentType !== 'store_pickup' && !shopEval.isServiceableForPincode) {
          throw new AppError(
            400,
            `Shop "${shop.name}" does not deliver to pincode ${address.pincode}`,
            'PINCODE_NOT_SERVICEABLE'
          );
        }
        if (!shopEval.canOrder || shop.temporarilyClosed || shop.isOpen === false || shop.acceptingOrders === false) {
          throw new AppError(
            400,
            shopEval.unavailableReason || `Shop "${shop.name}" is temporarily closed or not accepting orders`,
            'STORE_UNAVAILABLE'
          );
        }

        const orderNumber = generateRef('ORD');
        const loadedProducts = [];
        const checkoutPriceChanges: Array<{
          productId: string;
          variantId: string | null;
          name: string;
          previousPricePaise: number;
          currentPricePaise: number;
          diffPaise: number;
        }> = [];
        for (const ci of shopItems) {
          const prod = await Product.findOne({ _id: ci.productId, sellerId: shop._id, isActive: true });
          if (!prod) throw new AppError(404, 'Product no longer available', 'PRODUCT_UNAVAILABLE');
          const mp = prod.masterProductId
            ? await MasterProduct.findById(prod.masterProductId).select('isActive status visibility').lean()
            : null;
          if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
            throw new AppError(404, `${prod.name} is suspended in Master Catalogue`, 'PRODUCT_UNAVAILABLE');
          }
          const custElig = isRetailerProductCustomerEligible({
            product: prod as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['product'],
            masterProduct: mp as unknown as Parameters<typeof isRetailerProductCustomerEligible>[0]['masterProduct'],
          });
          if (!custElig.eligible) {
            throw new AppError(400, custElig.reason || `${prod.name} is currently unavailable`, 'PRODUCT_UNAVAILABLE');
          }
          const invDoc = await Inventory.findOne({ sellerId: shop._id, productId: prod._id }).lean();
          const vInfo = resolveProductVariantInfo(
            prod as unknown as VariantAwareProduct,
            ci.variantId,
            'b2c',
            invDoc?.availableStock ?? 0,
            ci.quantity
          );
          if (!vInfo.variantFound) {
            throw new AppError(400, `Selected variant of ${prod.name} is currently unavailable`, 'PRODUCT_UNAVAILABLE');
          }
          if (ci.quantity < vInfo.moq) {
            throw new AppError(400, `Minimum order quantity for ${prod.name} is ${vInfo.moq}`, 'MIN_ORDER_QTY');
          }
          if (ci.quantity > vInfo.maxOrderQty) {
            throw new AppError(400, `Maximum order quantity for ${prod.name} is ${vInfo.maxOrderQty}`, 'MAX_ORDER_QTY_EXCEEDED');
          }
          if (!vInfo.variantFound || vInfo.availableStock < ci.quantity) {
            throw new AppError(
              409,
              `Only ${vInfo.availableStock} units are currently available for ${prod.name}.`,
              'INSUFFICIENT_STOCK'
            );
          }
          if (typeof ci.priceSnapshotPaise === 'number' && ci.priceSnapshotPaise !== vInfo.unitPricePaise) {
            checkoutPriceChanges.push({
              productId: String(prod._id),
              variantId: vInfo.variantId || null,
              name: vInfo.variantLabel ? `${prod.name} (${vInfo.variantLabel})` : prod.name,
              previousPricePaise: ci.priceSnapshotPaise,
              currentPricePaise: vInfo.unitPricePaise,
              diffPaise: vInfo.unitPricePaise - ci.priceSnapshotPaise,
            });
          }
          loadedProducts.push({ ci, prod, vInfo });
        }

        if (checkoutPriceChanges.length > 0 && !body.acknowledgedPriceChanges) {
          throw new AppError(
            409,
            'Prices for one or more items in your cart have changed since you added them. Please review and confirm the updated prices.',
            'PRICE_CHANGED',
            { priceChanges: checkoutPriceChanges }
          );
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

        let totalMrpPaise = 0;
        let productDiscountPaise = 0;
        let subtotalPaise = 0;
        let taxPaise = 0;
        let includedTaxPaise = 0;
        let productOtherChargesPaise = 0;
        const orderLines = [];

        for (let idx = 0; idx < loadedProducts.length; idx++) {
          const { ci, prod, vInfo } = loadedProducts[idx];
          const evalItem = promoEval.items[idx];

          const allocationRes = await allocateAndReserveRetailerStock({
            shopId: shop._id,
            productId: prod._id,
            variantId: vInfo.variantId,
            qty: ci.quantity,
            orderNumber,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            referenceType: 'Order',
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
          const mrpUnit = Math.max(vInfo.mrpPaise || effectiveUnit, effectiveUnit);
          const lineMrpTotal = mrpUnit * ci.quantity;
          const lineBase = effectiveUnit * ci.quantity;
          const prodDocAny = prod as unknown as {
            gstBps?: number;
            gstApplicable?: boolean;
            taxInclusive?: boolean;
            additionalChargesPaise?: number;
          };
          const taxCalc = computeLineTaxAndCharges({
            lineSubtotalPaise: lineBase,
            quantity: ci.quantity,
            gstBps: prodDocAny.gstBps || 0,
            gstApplicable: prodDocAny.gstApplicable,
            taxInclusive: prodDocAny.taxInclusive,
            additionalChargesPaise: prodDocAny.additionalChargesPaise,
          });
          const lineTax = taxCalc.exclusiveTaxPaise;
          totalMrpPaise += lineMrpTotal;
          productDiscountPaise += Math.max(0, mrpUnit - vInfo.unitPricePaise) * ci.quantity;
          subtotalPaise += lineBase;
          taxPaise += lineTax;
          includedTaxPaise += taxCalc.includedTaxPaise;
          productOtherChargesPaise += taxCalc.otherChargesPaise;

          orderLines.push({
            productId: prod._id,
            variantId: vInfo.variantId,
            name: prod.name,
            sku: vInfo.sku,
            unit: vInfo.unit,
            packSize: vInfo.packSize,
            imageUrl: vInfo.image,
            batchNo: allocationRes.allocations[0]?.batchNo,
            warehouseId: allocationRes.allocations[0]?.warehouseId,
            batchAllocations: allocationRes.allocations,
            quantity: ci.quantity,
            mrpPaise: mrpUnit,
            unitPricePaise: effectiveUnit,
            discountPaise:
              Math.max(0, mrpUnit - effectiveUnit) * ci.quantity + evalItem.flashSaleDiscountTotalPaise,
            gstBps: taxCalc.effectiveGstBps,
            taxPaise: lineTax,
            lineTotalPaise: lineBase + lineTax + taxCalc.otherChargesPaise,
            appliedPricingTier: evalItem.flashSaleProductId ? 'flash_sale' : 'retail',
          });
        }

        if (subtotalPaise < shopEval.effectiveMinOrderPaise) {
          throw new AppError(
            400,
            `Minimum order for ${shop.name} is ₹${(shopEval.effectiveMinOrderPaise / 100).toFixed(2)}`,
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

        const dynFee = await calculateDynamicRetailerDeliveryFee({
          shop,
          subtotalPaise,
          pincode: address.pincode,
          areaName: address.landmark,
          fulfillmentType: body.fulfillmentType,
          customerCoords:
            address.location?.coordinates?.length === 2
              ? { lat: Number(address.location.coordinates[1]), lng: Number(address.location.coordinates[0]) }
              : null,
        });
        const deliveryFeePaise = dynFee.deliveryChargePaise;
        const cleanInstructions = sanitizeDeliveryInstructions(body.deliveryInstructions);

        // Enforce shop-level COD eligibility & optional COD fee
        let codFeePaise = 0;
        const acceptedModes = shop.acceptedPaymentModes || ['upi', 'card', 'netbanking', 'cash', 'shopkeeper_credit', 'lender_financing'];
        if (body.paymentMode === 'cash') {
          if (shop.codEnabled === false || !acceptedModes.includes('cash')) {
            throw new AppError(400, `${shop.name} does not accept Cash on Delivery`, 'COD_UNAVAILABLE');
          }
          if (!locSvc.codAvailable) {
            throw new AppError(400, `Cash on Delivery is unavailable for pincode ${address.pincode}`, 'COD_UNAVAILABLE');
          }
          const codMax = shop.codMaxOrderPaise ?? 1000000;
          if (subtotalPaise > codMax) {
            throw new AppError(400, `Cash on Delivery is limited to ₹${(codMax / 100).toFixed(0)}`, 'COD_LIMIT_EXCEEDED');
          }
          codFeePaise = shop.codFeePaise ?? 0;
        }

        // Validate delivery slot reservation if provided (supports global or per-shop slot reservation)
        const targetSlotReservationId =
          body.slotReservationIdsByShop?.[shopId] || body.slotReservationId;
        const targetSlotKey = body.deliverySlotsByShop?.[shopId] || body.deliverySlot;
        let confirmedSlotReservation: InstanceType<typeof DeliverySlotReservation> | null = null;
        let resolvedSlotDate: string | undefined;
        let resolvedSlotWindow: string | undefined;
        if (targetSlotReservationId) {
          confirmedSlotReservation = await DeliverySlotReservation.findOne({
            _id: targetSlotReservationId,
            userId: req.user!._id,
            shopId: shop._id,
          });
          if (
            !confirmedSlotReservation ||
            confirmedSlotReservation.status !== 'reserved' ||
            new Date(confirmedSlotReservation.expiresAt) <= new Date()
          ) {
            if (!body.slotReservationIdsByShop && itemsByShop.size === 1) {
              throw new AppError(
                409,
                'Your reserved delivery slot has expired or is no longer available. Please choose another slot.',
                'SLOT_UNAVAILABLE'
              );
            }
            confirmedSlotReservation = null;
          } else {
            resolvedSlotDate = confirmedSlotReservation.date;
            resolvedSlotWindow = confirmedSlotReservation.windowLabel;
          }
        }

        const otherChargesPaise = productOtherChargesPaise + codFeePaise;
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
        const totalPaise = Math.max(0, subtotalPaise - discountPaise + taxPaise + deliveryFeePaise + otherChargesPaise);
        const sellerPayablePaise = comm.sellerPayablePaise;

        let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';
        let creditTransactionRef: string | undefined;
        let lenderUtilRef: string | undefined;
        let resolvedLenderAppId: Types.ObjectId | undefined;
        let resolvedLenderFacilityId: Types.ObjectId | undefined;

        if (body.paymentMode === 'shopkeeper_credit') {
          const postedCredit = await postAtomicCreditPurchase({
            shop,
            customerId: req.user!._id,
            orderNumber,
            totalPaise,
            actorId: req.user!._id,
            actorRole: req.user!.activeRole,
            idempotencyKey: `${body.idempotencyKey}:kht:${String(shop._id)}`,
          });
          creditTransactionRef = postedCredit.transaction.transactionRef;
        if (postedCredit.account.creditLimitPaise > 0 && postedCredit.account.outstandingPaise >= Math.round(postedCredit.account.creditLimitPaise * 0.85)) {
          await notificationService.dispatch({
            userId: req.user!._id,
            event: 'RETAILER_CREDIT_NEAR_EXHAUSTION',
            category: 'credit',
            entityType: 'ShopkeeperCreditAccount',
            entityId: String(postedCredit.account._id),
            actionUrl: '/dashboard/customer?tab=credit&subtab=retailer',
            title: `Retailer Credit Limit Alert (${shop.name})`,
            titleHi: `रिटेलर क्रेडिट सीमा चेतावनी (${shop.name})`,
            message: `Your Retailer Credit (Digital Khata) utilization with ${shop.name} has reached >= 85% of your approved limit.`,
            dedupeKey: `kht_limit85_${postedCredit.account._id}_${new Date().toISOString().slice(0, 10)}`,
            metadata: { accountId: String(postedCredit.account._id), creditType: 'retailer' },
          });
        }
        if (!postedCredit.idempotentReplay) {
          creditTxnsTracker.push(creditTransactionRef);
        }
          paymentStatus = 'authorized';
        } else if (body.paymentMode === 'lender_financing') {
          if (body.lenderFacilityId) {
            const utilRes = await atomicReserveAndAuthorizeUtilization({
              customerId: req.user!._id,
              facilityId: body.lenderFacilityId,
              orderNumber,
              requestedAmountPaise: totalPaise,
              idempotencyKey: `${body.idempotencyKey}:lnd:${String(shop._id)}`,
            });
            lenderUtilRef = utilRes.utilization.utilizationRef;
            resolvedLenderAppId = utilRes.utilization.applicationId as Types.ObjectId;
            resolvedLenderFacilityId = utilRes.utilization.facilityId as Types.ObjectId;
            if (!utilRes.idempotentReplay) {
              lenderUtilsTracker.push(lenderUtilRef);
            }
            paymentStatus = utilRes.utilization.utilizationStatus === 'confirmed' ? 'paid' : 'authorized';
          } else {
            if (!body.lenderApplicationId) {
              throw new AppError(400, 'Approved lender facility or application ID is required', 'LENDER_APP_REQUIRED');
            }
            const facByApp = await LenderFacility.findOne({ applicationId: body.lenderApplicationId, customerId: req.user!._id }).lean();
            if (facByApp) {
              const utilRes = await atomicReserveAndAuthorizeUtilization({
                customerId: req.user!._id,
                facilityId: String(facByApp._id),
                orderNumber,
                requestedAmountPaise: totalPaise,
                idempotencyKey: `${body.idempotencyKey}:lnd:${String(shop._id)}`,
              });
              lenderUtilRef = utilRes.utilization.utilizationRef;
              resolvedLenderAppId = facByApp.applicationId as Types.ObjectId;
              resolvedLenderFacilityId = facByApp._id as Types.ObjectId;
              if (!utilRes.idempotentReplay) {
                lenderUtilsTracker.push(lenderUtilRef);
              }
              paymentStatus = utilRes.utilization.utilizationStatus === 'confirmed' ? 'paid' : 'authorized';
            } else {
              const loan = await LenderApplication.findOne({
                _id: body.lenderApplicationId,
                applicantId: req.user!._id,
                status: { $in: ['approved', 'disbursed'] },
              });
              if (!loan || loan.approvedLimitPaise < totalPaise) {
                throw new AppError(400, 'Lender application is not approved or limit insufficient', 'LENDER_NOT_APPROVED');
              }
              resolvedLenderAppId = loan._id;
              paymentStatus = loan.status === 'disbursed' ? 'paid' : 'authorized';
            }
          }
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
            label: address.label,
            addressType: address.addressType,
            recipientName: address.recipientName,
            mobile: address.mobile,
            line1: address.line1,
            landmark: address.landmark,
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
          deliverySlot: confirmedSlotReservation?.slotKey || targetSlotKey || 'express_18m',
          deliverySlotDate: resolvedSlotDate,
          deliverySlotWindow: resolvedSlotWindow,
          slotReservationId: confirmedSlotReservation?._id,
          deliveryInstructions: cleanInstructions,
          codFeePaise,
          creditTransactionRef,
          lenderApplicationId: resolvedLenderAppId || (body.lenderApplicationId && Types.ObjectId.isValid(body.lenderApplicationId)
            ? new Types.ObjectId(body.lenderApplicationId)
            : undefined),
          lenderFacilityId: resolvedLenderFacilityId,
          lenderUtilizationRef: lenderUtilRef,
          couponCode: promoEval.appliedCoupon?.code,
          appliedDiscountRules: appliedOrderRules,
          flashSaleDiscountPaise: promoEval.flashSaleDiscountPaise,
          loyaltyPointsRedeemed: promoEval.loyaltyPointsRedeemed,
          loyaltyDiscountPaise: promoEval.loyaltyDiscountPaise,
          sellerName: shop.name,
          totalMrpPaise,
          productDiscountPaise,
          subtotalPaise,
          discountPaise,
          taxPaise,
          includedTaxPaise,
          otherChargesPaise,
          deliveryFeePaise,
          platformFeePaise,
          sellerPayablePaise,
          totalPaise,
          idempotencyKey: orderIdempotencyKey,
        });

        if (creditTransactionRef) {
          await Promise.all([
            ShopkeeperCreditTransaction.updateOne({ transactionRef: creditTransactionRef }, { $set: { orderId: order._id } }),
            ShopkeeperRepaymentObligation.updateOne({ creditTxnRef: creditTransactionRef }, { $set: { orderId: order._id } }),
          ]);
        }
        if (lenderUtilRef) {
          await LenderUtilization.updateOne({ utilizationRef: lenderUtilRef }, { $set: { orderId: order._id } });
        }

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

        if (body.fulfillmentType !== 'store_pickup') {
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
        } else {
          await publishDomainEvent({
            eventType: 'delivery:pickup-created',
            aggregateType: 'Order',
            aggregateId: String(order._id),
            payload: { orderId: String(order._id), orderNumber: order.orderNumber, shopId: String(shop._id) },
            targetRoles: ['super_admin', 'operations_manager'],
            targetUserIds: [String(shop.ownerId), String(req.user!._id)],
          });
        }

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

        await notificationService.dispatch({
          userId: req.user!._id,
          event: ['cash', 'shopkeeper_credit', 'lender_financing'].includes(body.paymentMode)
            ? 'ORDER_CONFIRMATION'
            : 'ORDER_CREATED',
          category: 'orders',
          entityType: 'Order',
          entityId: String(order._id),
          actionUrl: `/orders/${order._id}`,
          title: `Order Placed (${orderNumber})`,
          titleHi: `ऑर्डर दर्ज हुआ (${orderNumber})`,
          message: `${shop.name} received your order worth ₹${(totalPaise / 100).toFixed(2)}.`,
          dedupeKey: `ord_placed_${order._id}`,
          metadata: { orderId: String(order._id), orderNumber, sellerName: shop.name, totalPaise },
        });

        await notificationAdapter.notify({
          userId: shop.ownerId,
          event: 'NEW_ORDER',
          title: `New Order ${orderNumber}`,
          message: `You received a new B2C order worth ₹${(totalPaise / 100).toFixed(2)}`,
          metadata: { orderId: order._id },
        });

        if (confirmedSlotReservation) {
          confirmedSlotReservation.status = 'confirmed';
          confirmedSlotReservation.orderId = order._id;
          await confirmedSlotReservation.save();
        }

        await publishDomainEvent({
          eventType: 'ORDER_CREATED',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderNumber, orderType: 'b2c', totalPaise, sellerId: String(shop._id), sellerName: shop.name },
          targetRoles:
            body.fulfillmentType === 'store_pickup'
              ? ['super_admin', 'admin', 'operations_manager']
              : ['super_admin', 'admin', 'operations_manager', 'delivery_partner'],
          targetUserIds: [String(req.user!._id), String(shop.ownerId)],
        });
        await publishDomainEvent({
          eventType: 'b2c-order:created',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderId: String(order._id), orderNumber, orderType: 'b2c', totalPaise, shopId: String(shop._id), status: order.status },
          targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'customer'],
          targetUserIds: [String(req.user!._id), String(shop.ownerId)],
        });
        await publishDomainEvent({
          eventType: 'b2c-order:new',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderId: String(order._id), orderNumber, totalPaise, shopId: String(shop._id), status: order.status },
          targetRoles: ['retail_shopkeeper'],
          targetUserIds: [String(shop.ownerId)],
        });
        await upsertCustomerRelationOnEvent({
          shopId: shop._id,
          customerId: req.user!._id,
          orderId: order._id,
          source: 'b2c_order',
          emitEvents: ['customer:order-created'],
          payload: { orderId: String(order._id), orderNumber, totalPaise },
        });
        await publishDomainEvent({
          eventType: 'checkout:order_confirmed',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderNumber, totalPaise, paymentStatus, paymentMode: body.paymentMode },
          targetUserIds: [String(req.user!._id)],
        });
        await emitRetailerInventoryEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
          payload: { orderNumber, action: 'reserved' },
          includeCustomers: true,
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
      for (const txnRef of creditTxnsTracker) {
        await compensateFailedCreditPurchase({
          transactionRef: txnRef,
          actorId: req.user!._id,
          reason: 'B2C order creation rolled back',
        });
      }
      for (const uRef of lenderUtilsTracker) {
        await compensateFailedLenderUtilization(uRef, 'B2C order creation rolled back');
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
      cart.checkoutDraft = undefined;
    }
    await cart.save();
    await emitCartUpdated(req.user!._id, 'checkout_completed', { orderCount: createdOrders.length });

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
    if (req.query.status && req.query.status !== 'all') {
      const st = String(req.query.status);
      if (st === 'return_refund') filter.status = { $in: ['refund_requested', 'refunded'] };
      else if (st.includes(',')) filter.status = { $in: st.split(',') };
      else filter.status = st;
    }
    if (req.query.paymentStatus && req.query.paymentStatus !== 'all') {
      filter.paymentStatus = String(req.query.paymentStatus);
    }
    if (req.query.sellerId && Types.ObjectId.isValid(String(req.query.sellerId))) {
      filter.sellerId = new Types.ObjectId(String(req.query.sellerId));
    }
    if (req.query.search) {
      filter.orderNumber = { $regex: String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }
    if (req.query.from || req.query.to) {
      const dtCond: Record<string, Date> = {};
      if (req.query.from) dtCond.$gte = new Date(String(req.query.from));
      if (req.query.to) dtCond.$lte = new Date(new Date(String(req.query.to)).getTime() + 86399999);
      filter.createdAt = dtCond;
    }

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    const shopIds = [...new Set(orders.filter((o) => o.sellerType === 'shop').map((o) => String(o.sellerId)))];
    const shops = shopIds.length > 0 ? await Shop.find({ _id: { $in: shopIds } }).select('name shopPhotoUrl estimatedDeliveryMins').lean() : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const items = orders.map((o) => {
      const sh = shopMap.get(String(o.sellerId));
      return {
        ...o,
        sellerName: sh?.name || 'Local Store',
        sellerLogoUrl: sh?.shopPhotoUrl || '',
        estimatedDeliveryMins: sh?.estimatedDeliveryMins || null,
      };
    });
    return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  })
);

router.get(
  '/orders/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const allowed = await canViewOrderTracking(String(req.params.id), String(req.user!._id), req.user!.roles);
    if (allowed === null) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (allowed === false) throw new AppError(403, 'Access denied to this order', 'FORBIDDEN');
    const tracking = await buildAuthoritativeOrderTracking({
      order: allowed,
      includeDriverContact: String(allowed.buyerId) === String(req.user!._id) || req.user!.roles.includes('super_admin'),
    });
    return ok(res, {
      order: allowed,
      delivery: tracking.delivery,
      deliveryPartner: tracking.deliveryPartner,
      payments: tracking.payments,
      shop: tracking.shop,
      tracking,
    });
  })
);

router.get(
  '/orders/:id/tracking',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const allowed = await canViewOrderTracking(String(req.params.id), String(req.user!._id), req.user!.roles);
    if (allowed === null) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (allowed === false) throw new AppError(403, 'Access denied to order tracking', 'FORBIDDEN');
    const tracking = await buildAuthoritativeOrderTracking({
      order: allowed,
      includeDriverContact: String(allowed.buyerId) === String(req.user!._id) || req.user!.roles.includes('super_admin'),
    });
    return ok(res, { order: allowed, ...tracking });
  })
);

router.get(
  '/orders/:id/history',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const allowed = await canViewOrderTracking(String(req.params.id), String(req.user!._id), req.user!.roles);
    if (allowed === null) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (allowed === false) throw new AppError(403, 'Access denied to order history', 'FORBIDDEN');
    return ok(res, {
      orderId: String(allowed._id),
      orderNumber: allowed.orderNumber,
      currentStatus: allowed.status,
      statusHistory: allowed.statusHistory || [],
    });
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
    await publishDomainEvent({
      eventType: 'b2c-order:return-requested',
      aggregateType: 'OrderReturn',
      aggregateId: String(orderReturn._id),
      targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'customer'],
      payload: { orderId: String(order._id), orderNumber: order.orderNumber, shopId: String(order.sellerId), returnRef: orderReturn.returnRef, amountPaise },
    });
    await publishDomainEvent({
      eventType: 'customer:return-requested',
      aggregateType: 'RetailerCustomer',
      aggregateId: `${String(order.sellerId)}:${String(req.user!._id)}`,
      targetRoles: ['retail_shopkeeper', 'admin'],
      payload: { shopId: String(order.sellerId), customerId: String(req.user!._id), orderNumber: order.orderNumber, returnRef: orderReturn.returnRef },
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
    if (order.cancellation?.stockRestored) {
      throw new AppError(409, 'Order stock reservation already released', 'ALREADY_CANCELLED');
    }

    await withTransactionOrFallback(async (session) => {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          variantId: item.variantId,
          qty: item.quantity,
          orderId: order._id,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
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
    await publishDomainEvent({
      eventType: 'b2c-order:cancelled',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      targetRoles: ['super_admin', 'admin', 'retail_shopkeeper', 'customer'],
      payload: {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        shopId: String(order.sellerId),
        reason: req.body.reason,
      },
    });
    await publishDomainEvent({
      eventType: 'customer:order-updated',
      aggregateType: 'RetailerCustomer',
      aggregateId: `${String(order.sellerId)}:${String(req.user!._id)}`,
      targetRoles: ['retail_shopkeeper', 'admin'],
      payload: { shopId: String(order.sellerId), customerId: String(req.user!._id), orderNumber: order.orderNumber, status: 'cancelled' },
    });
    if (order.sellerType === 'shop') {
      await emitRetailerInventoryEvents({
        shopId: order.sellerId,
        eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
        payload: { orderNumber: order.orderNumber, action: 'cancelled_release' },
        includeCustomers: true,
      });
    }

    await reverseOrderPromotions(order, `Customer cancelled: ${req.body.reason}`);
    await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: 'order_cancelled',
      reason: req.body.reason,
      idempotencyKey: `rev_cancel_${String(order._id)}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    if (order.paymentMode === 'lender_financing') {
      await processLenderOrderRefund({
        orderId: order._id,
        orderNumber: order.orderNumber,
        refundAmountPaise: order.totalPaise,
        reason: `Customer cancelled: ${req.body.reason}`,
        customerId: req.user!._id,
      }).catch(() => undefined);
    }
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
    const shop = order.sellerType === 'shop' ? await Shop.findById(order.sellerId).lean() : null;
    if (
      order.sellerType === 'shop' &&
      (!shop || shop.approvalStatus !== 'approved' || (shop.accountStatus && shop.accountStatus !== 'active') || !shop.isOpen)
    ) {
      throw new AppError(400, `${shop?.name || 'Retailer'} is currently unavailable for reorders`, 'RETAILER_UNAVAILABLE');
    }

    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) cart = await Cart.create({ userId: req.user!._id, mode, selectedShopId: order.sellerType === 'shop' ? order.sellerId : undefined, items: [] });

    let addedCount = 0;
    const unavailableItems: Array<{ name: string; reason: string }> = [];

    for (const item of order.items) {
      const [prod, inv] = await Promise.all([
        Product.findById(item.productId).lean(),
        Inventory.findOne({ sellerId: order.sellerId, productId: item.productId }).lean(),
      ]);
      if (!prod || !prod.isActive || prod.moderationStatus !== 'approved') {
        unavailableItems.push({ name: item.name, reason: 'Product no longer active' });
        continue;
      }
      if (!inv || inv.availableStock < 1) {
        unavailableItems.push({ name: item.name, reason: 'Out of stock' });
        continue;
      }
      const qty = Math.min(item.quantity, inv.availableStock);
      const existing = cart.items.find((ci) => String(ci.productId) === String(item.productId));
      if (existing) {
        existing.quantity = Math.min(existing.quantity + qty, inv.availableStock);
        existing.priceSnapshotPaise = prod.sellingPricePaise; // Always use live price
      } else {
        cart.items.push({
          productId: item.productId,
          sellerType: order.sellerType,
          sellerId: order.sellerId,
          selectedUnit: prod.packSize || prod.unit,
          priceSnapshotPaise: prod.sellingPricePaise, // Always use live price
          quantity: qty,
          addedAt: new Date(),
        });
      }
      addedCount += 1;
    }
    await cart.save();
    return ok(res, { cart, addedCount, unavailableItems }, addedCount > 0 ? 'Eligible items added at current live prices' : 'No eligible items available to reorder');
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

// ---------- CUSTOMER DIGITAL KHATA VIEW, REQUESTS, LEDGER & REPAYMENT ----------
router.get(
  '/khata/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const dashboard = await buildCustomerCreditDashboard(req.user!._id);
    return ok(res, dashboard);
  })
);

router.get(
  '/khata/my/:accountId',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id })
      .populate(
        'shopId',
        'name slug mobile address city pincode shopPhotoUrl creditEnabled creditPolicyText creditDefaultTenureDays creditDueDateRule creditAllowPartialRepayment creditAllowCashRepayment creditMinOrderPaise creditMaxOrderPaise'
      )
      .lean();
    if (!acct) throw new AppError(404, 'Credit facility not found', 'NOT_FOUND');

    const [entries, obligations, requests] = await Promise.all([
      ShopkeeperCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: -1 }).lean(),
      ShopkeeperRepaymentObligation.find({ accountId: acct._id }).sort({ dueDate: 1 }).lean(),
      ShopkeeperCreditRequest.find({ shopId: acct.shopId, customerId: req.user!._id }).sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { account: acct, entries, obligations, requests });
  })
);

router.get(
  '/khata/my/:accountId/statement',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id }).select('_id').lean();
    if (!acct) throw new AppError(404, 'Credit facility not found', 'NOT_FOUND');

    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;
    const typeFilter = req.query.type ? String(req.query.type) : undefined;
    const payload = await generateCreditStatementPayload({ accountId: acct._id, from, to, typeFilter });

    if (req.query.export === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const headers = ['Transaction ID', 'Date', 'Type', 'Order #', 'Debit (INR)', 'Credit (INR)', 'Balance Before (INR)', 'Balance After (INR)', 'Status', 'Notes'];
      const rows = payload.entries.map((e) => {
        const isDebit = e.type === 'credit_sale' || e.type === 'fee';
        return [
          e.transactionRef,
          new Date((e as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
          e.type,
          e.orderNumber || '-',
          isDebit ? (e.amountPaise / 100).toFixed(2) : '0.00',
          !isDebit ? (e.amountPaise / 100).toFixed(2) : '0.00',
          (e.balanceBeforePaise / 100).toFixed(2),
          (e.balanceAfterPaise / 100).toFixed(2),
          e.verificationStatus || 'verified',
          e.notes || '',
        ];
      });
      const csv = `\uFEFF${[headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')}`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="khata-statement-${acct._id}.csv"`);
      return res.status(200).send(csv);
    }

    return ok(res, payload);
  })
);

router.post(
  '/khata/request',
  authenticate,
  validate(
    z.object({
      shopId: z.string().min(12),
      requestedLimitPaise: z.number().int().min(10000).max(50000000).default(200000),
      durationDays: z
        .number()
        .int()
        .refine((d) => [7, 15, 30].includes(d), {
          message: 'Duration must be 7, 15, or 30 days',
        })
        .default(15),
      reason: z.string().max(400).optional(),
      supportingDocUrls: z.array(z.string()).max(5).optional(),
      termsAccepted: z.boolean().optional().default(true),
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
    if (shop.creditMaxLimitPaise && req.body.requestedLimitPaise > shop.creditMaxLimitPaise) {
      throw new AppError(
        400,
        `Requested credit exceeds ${shop.name} maximum limit of ₹${(shop.creditMaxLimitPaise / 100).toFixed(0)}`,
        'LIMIT_EXCEEDS_POLICY'
      );
    }
    if (shop.creditRequireDocs && (!req.body.supportingDocUrls || req.body.supportingDocUrls.length === 0)) {
      throw new AppError(400, `${shop.name} requires supporting document(s) for credit requests`, 'DOCS_REQUIRED');
    }

    const activeOpenRequest = await ShopkeeperCreditRequest.findOne({
      shopId: shop._id,
      customerId: req.user!._id,
      status: { $in: ['pending', 'under_review', 'more_info_required'] },
    }).lean();
    if (activeOpenRequest) {
      throw new AppError(
        409,
        `You already have an open credit request (${activeOpenRequest.requestNumber}) awaiting retailer review`,
        'DUPLICATE_CREDIT_REQUEST'
      );
    }

    let acct = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: req.user!._id });
    if (acct && acct.status === 'active' && acct.isCustomerVerified) {
      return ok(res, acct, 'You already have an active Khata account with this shop');
    }
    if (acct) {
      acct.requestedLimitPaise = req.body.requestedLimitPaise;
      acct.requestedDurationDays = req.body.durationDays;
      acct.creditLimitPaise = req.body.requestedLimitPaise;
      acct.durationDays = req.body.durationDays as 7 | 15 | 30;
      acct.status = 'active';
      acct.facilityStatus = 'request_pending';
      acct.isCustomerVerified = false;
      acct.termsAcceptedAt = new Date();
      await acct.save();
    } else {
      acct = await ShopkeeperCreditAccount.create({
        shopId: shop._id,
        customerId: req.user!._id,
        creditLimitPaise: req.body.requestedLimitPaise,
        requestedLimitPaise: req.body.requestedLimitPaise,
        outstandingPaise: 0,
        durationDays: req.body.durationDays as 7 | 15 | 30,
        requestedDurationDays: req.body.durationDays,
        dueDateRule: shop.creditDueDateRule || 'days_after_purchase',
        status: 'active',
        facilityStatus: 'request_pending',
        isCustomerVerified: false,
        termsAcceptedAt: new Date(),
      });
    }

    const reqDoc = await ShopkeeperCreditRequest.create({
      requestNumber: generateRef('REQ'),
      shopId: shop._id,
      customerId: req.user!._id,
      accountId: acct._id,
      requestedLimitPaise: req.body.requestedLimitPaise,
      preferredTenureDays: req.body.durationDays as 7 | 15 | 30,
      reason: req.body.reason || 'Regular monthly household grocery Khata facility',
      supportingDocUrls: req.body.supportingDocUrls || [],
      termsAcceptedAt: new Date(),
      status: 'pending',
      auditHistory: [
        {
          action: 'REQUEST_SUBMITTED',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          actorRole: 'customer',
          notes: `Requested ₹${(req.body.requestedLimitPaise / 100).toFixed(0)} for ${req.body.durationDays} days`,
          timestamp: new Date(),
        },
      ],
    });

    const requestRecipients = await getShopCreditRecipientUserIds(shop._id, [req.user!._id, shop.ownerId]);
    await Promise.all([
      notificationAdapter.notify({
        userId: shop.ownerId,
        event: 'KHATA_REQUEST',
        title: `New Digital Khata Request (${reqDoc.requestNumber})`,
        message: `${req.user!.fullName} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(0)} Khata limit (${req.body.durationDays} days).`,
        metadata: { accountId: acct._id, requestId: reqDoc._id },
      }),
      notificationAdapter.notify({
        userId: req.user!._id,
        event: 'KHATA_REQUEST_SUBMITTED',
        title: `Credit Request Submitted (${reqDoc.requestNumber})`,
        message: `Your request for ₹${(req.body.requestedLimitPaise / 100).toFixed(0)} credit with ${shop.name} is pending approval.`,
        metadata: { accountId: acct._id, requestId: reqDoc._id },
      }),
      publishDomainEvent({
        eventType: 'credit:request_created',
        aggregateType: 'ShopkeeperCreditRequest',
        aggregateId: String(reqDoc._id),
        targetUserIds: requestRecipients,
        targetRoles: ['admin', 'super_admin'],
        payload: {
          requestId: String(reqDoc._id),
          requestNumber: reqDoc.requestNumber,
          shopId: String(shop._id),
          customerId: String(req.user!._id),
          accountId: String(acct._id),
          requestedLimitPaise: req.body.requestedLimitPaise,
        },
      }),
      publishDomainEvent({
        eventType: 'credit:request-submitted',
        aggregateType: 'ShopkeeperCreditRequest',
        aggregateId: String(reqDoc._id),
        targetUserIds: requestRecipients,
        targetRoles: ['admin', 'super_admin'],
        payload: {
          requestId: String(reqDoc._id),
          requestNumber: reqDoc.requestNumber,
          shopId: String(shop._id),
          customerId: String(req.user!._id),
          accountId: String(acct._id),
          requestedLimitPaise: req.body.requestedLimitPaise,
        },
      }),
    ]);

    return ok(
      res,
      acct,
      'Khata credit request submitted for shopkeeper approval',
      201
    );
  })
);

router.post(
  '/khata/requests/:requestId/reply',
  authenticate,
  validate(
    z.object({
      customerInfoReply: z.string().min(3).max(500),
      supportingDocUrls: z.array(z.string()).max(5).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reqDoc = await ShopkeeperCreditRequest.findOne({ _id: req.params.requestId, customerId: req.user!._id });
    if (!reqDoc) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
    if (!['more_info_required', 'pending', 'under_review'].includes(reqDoc.status)) {
      throw new AppError(400, `Cannot update request in status ${reqDoc.status}`, 'INVALID_STATE');
    }

    reqDoc.customerInfoReply = req.body.customerInfoReply;
    if (req.body.supportingDocUrls?.length) {
      reqDoc.supportingDocUrls.push(...req.body.supportingDocUrls);
    }
    reqDoc.status = 'under_review';
    reqDoc.auditHistory.push({
      action: 'CUSTOMER_SUBMITTED_INFO',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: 'customer',
      notes: req.body.customerInfoReply,
      timestamp: new Date(),
    });
    await reqDoc.save();

    if (reqDoc.accountId) {
      await ShopkeeperCreditAccount.updateOne({ _id: reqDoc.accountId }, { $set: { facilityStatus: 'under_review' } });
    }

    const shop = await Shop.findById(reqDoc.shopId).select('ownerId name').lean();
    if (shop) {
      await notificationAdapter.notify({
        userId: shop.ownerId,
        event: 'KHATA_INFO_SUBMITTED',
        title: `Customer Submitted Additional Info (${reqDoc.requestNumber})`,
        message: `${req.user!.fullName} replied: ${req.body.customerInfoReply}`,
        metadata: { requestId: reqDoc._id },
      });
      const replyRecipients = await getShopCreditRecipientUserIds(reqDoc.shopId, [req.user!._id, shop.ownerId]);
      await publishDomainEvent({
        eventType: 'credit:request_updated',
        aggregateType: 'ShopkeeperCreditRequest',
        aggregateId: String(reqDoc._id),
        targetUserIds: replyRecipients,
        payload: {
          requestId: String(reqDoc._id),
          shopId: String(reqDoc.shopId),
          customerId: String(req.user!._id),
          status: 'under_review',
        },
      });
    }

    return ok(res, reqDoc, 'Additional information submitted to retailer');
  })
);

router.post(
  '/khata/my/:accountId/accept-terms',
  authenticate,
  validate(
    z.object({
      termsAccepted: z.literal(true),
      termsVersion: z.string().max(40).default('v1.0'),
      acceptanceMethod: z.enum(['customer_portal', 'checkout_modal', 'mobile_web']).default('customer_portal'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const now = new Date();
    acct.termsAccepted = true;
    acct.termsAcceptedAt = now;
    acct.termsVersion = req.body.termsVersion || 'v1.0';
    acct.termsAcceptedMethod = req.body.acceptanceMethod;
    acct.creditAgreementRef = acct.creditAgreementRef || generateRef('KHT-AGR');
    await acct.save();

    const shop = await Shop.findById(acct.shopId).select('ownerId name').lean();
    const acceptRecipients = await getShopCreditRecipientUserIds(acct.shopId, [req.user!._id, shop?.ownerId]);
    await publishDomainEvent({
      eventType: 'credit:terms-accepted',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: acceptRecipients,
      targetRoles: ['admin', 'super_admin'],
      payload: {
        accountId: String(acct._id),
        shopId: String(acct.shopId),
        customerId: String(acct.customerId),
        termsVersion: acct.termsVersion,
        creditAgreementRef: acct.creditAgreementRef,
        acceptedAt: now,
      },
    }).catch(() => undefined);

    if (shop?.ownerId) {
      await notificationAdapter.notify({
        userId: shop.ownerId,
        event: 'CREDIT_TERMS_ACCEPTED',
        title: 'Customer Accepted Khata Credit Terms',
        message: `${req.user!.fullName} accepted credit terms (${acct.creditAgreementRef}).`,
      }).catch(() => undefined);
    }

    return ok(res, acct, 'Credit terms accepted');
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
      idempotencyKey: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const result = await applyVerifiedCreditRepayment({
      accountId: acct._id,
      amountPaise: req.body.amountPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('UPI'),
      actorId: req.user!._id,
      actorRole: 'customer',
      notes: 'Customer Khata repayment',
      idempotencyKey: req.body.idempotencyKey,
    });

    return ok(res, { account: result.account, transaction: result.transaction }, 'Repayment recorded');
  })
);

router.post(
  '/khata/my/:accountId/repay/initiate',
  authenticate,
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['upi', 'card', 'netbanking', 'cash']).default('upi'),
      idempotencyKey: z.string().min(6).max(100).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');
    }

    const shop = await Shop.findById(acct.shopId).lean();
    if (shop && shop.creditAllowPartialRepayment === false && req.body.amountPaise < acct.outstandingPaise) {
      throw new AppError(400, `${shop.name} requires full repayment`, 'PARTIAL_REPAYMENT_DISABLED');
    }

    // In-person cash repayment awaits retailer confirmation (balance NOT updated yet)
    if (req.body.paymentMethod === 'cash') {
      if (shop && shop.creditAllowCashRepayment === false) {
        throw new AppError(400, `${shop.name} does not accept in-person cash Khata repayments`, 'CASH_REPAY_DISABLED');
      }
      const txnRef = generateRef('KHT-CASH');
      const pendingTxn = await ShopkeeperCreditTransaction.create({
        transactionRef: txnRef,
        idempotencyKey: req.body.idempotencyKey || `kht_cash_${txnRef}`,
        accountId: acct._id,
        shopId: acct.shopId,
        customerId: acct.customerId,
        type: req.body.amountPaise === acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
        amountPaise: req.body.amountPaise,
        balanceBeforePaise: acct.outstandingPaise,
        balanceAfterPaise: acct.outstandingPaise,
        paymentMethod: 'cash',
        paymentReference: txnRef,
        verificationStatus: 'pending_verification',
        notes: 'Customer requested in-person cash repayment — awaiting retailer confirmation',
        actorRole: 'customer',
        createdBy: req.user!._id,
      });
      if (shop) {
        const cashRepayRecipients = await getShopCreditRecipientUserIds(acct.shopId, [req.user!._id, shop.ownerId]);
        await Promise.all([
          notificationAdapter.notify({
            userId: shop.ownerId,
            event: 'KHATA_CASH_REPAY_PENDING',
            title: `Cash Repayment Confirmation Requested (${txnRef})`,
            message: `${req.user!.fullName} initiated in-person cash repayment of ₹${(req.body.amountPaise / 100).toFixed(2)}. Please confirm once received.`,
            metadata: { accountId: acct._id, txnRef },
          }),
          publishDomainEvent({
            eventType: 'credit:repayment-created',
            aggregateType: 'ShopkeeperCreditAccount',
            aggregateId: String(acct._id),
            targetUserIds: cashRepayRecipients,
            targetRoles: ['admin', 'super_admin'],
            payload: {
              accountId: String(acct._id),
              shopId: String(acct.shopId),
              customerId: String(acct.customerId),
              txnRef,
              amountPaise: req.body.amountPaise,
              verificationStatus: 'pending_verification',
            },
          }),
        ]);
      }
      return ok(res, { mode: 'cash_pending_confirmation', transaction: pendingTxn }, 'Cash repayment submitted; awaiting retailer confirmation', 201);
    }

    // Online payment initiation: create Payment gateway session without touching outstandingPaise yet
    const paymentRef = generateRef('RPY');
    const gw = await paymentGatewayAdapter.initiateGatewayOrder({
      paymentRef,
      amountPaise: req.body.amountPaise,
      orderNumber: `KHATA-${String(acct._id).slice(-6)}`,
    });
    const payDoc = await Payment.create({
      paymentRef,
      idempotencyKey: req.body.idempotencyKey || `rpy_${paymentRef}`,
      orderId: acct._id, // links repayment to credit account cleanly for gateway tracking
      payerId: req.user!._id,
      mode: req.body.paymentMethod,
      amountPaise: req.body.amountPaise,
      status: 'pending',
      gatewayOrderId: gw.gatewayOrderId,
      isSandbox: gw.isSandbox,
    });

    return ok(
      res,
      {
        mode: 'gateway',
        accountId: String(acct._id),
        paymentRef: payDoc.paymentRef,
        gateway: gw,
      },
      'Repayment gateway initiated; verify payment to update Khata balance',
      201
    );
  })
);

router.post(
  '/khata/repayments/:paymentRef/verify',
  authenticate,
  validate(
    z.object({
      gatewayOrderId: z.string(),
      gatewayPaymentId: z.string(),
      signature: z.string().optional(),
      sandboxSimulateSuccess: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.params.paymentRef, payerId: req.user!._id });
    if (!payment) throw new AppError(404, 'Repayment payment session not found', 'NOT_FOUND');

    if (payment.status === 'verified') {
      const acct = await ShopkeeperCreditAccount.findById(payment.orderId);
      const txn = await ShopkeeperCreditTransaction.findOne({ paymentId: payment._id }).lean();
      return ok(res, { account: acct, transaction: txn, idempotent: true }, 'Repayment already verified');
    }

    const sigToCheck =
      payment.isSandbox && req.body.sandboxSimulateSuccess && !req.body.signature
        ? signHmac(`${req.body.gatewayOrderId}|${req.body.gatewayPaymentId}`)
        : req.body.signature || '';

    const isValid = paymentGatewayAdapter.verifyGatewayCallback(
      req.body.gatewayOrderId,
      req.body.gatewayPaymentId,
      sigToCheck
    );
    if (!isValid || req.body.gatewayOrderId !== payment.gatewayOrderId) {
      payment.status = 'failed';
      await payment.save();
      await publishDomainEvent({
        eventType: 'credit:repayment_failed',
        aggregateType: 'Payment',
        aggregateId: String(payment._id),
        targetUserIds: [String(req.user!._id)],
        payload: { paymentRef: payment.paymentRef, reason: 'Invalid gateway signature' },
      });
      throw new AppError(400, 'Repayment gateway signature verification failed', 'PAYMENT_VERIFICATION_FAILED');
    }

    payment.status = 'verified';
    payment.gatewayPaymentId = req.body.gatewayPaymentId;
    payment.webhookVerified = true;
    await payment.save();

    const result = await applyVerifiedCreditRepayment({
      accountId: payment.orderId,
      amountPaise: payment.amountPaise,
      paymentMethod: payment.mode,
      paymentReference: req.body.gatewayPaymentId,
      paymentId: payment._id,
      actorId: req.user!._id,
      actorRole: 'customer',
      notes: `Verified ${payment.mode.toUpperCase()} Khata repayment (${payment.paymentRef})`,
      idempotencyKey: `kht_pay_${payment.paymentRef}`,
    });

    return ok(res, { payment, account: result.account, transaction: result.transaction }, 'Repayment verified & Khata balance updated');
  })
);

router.post(
  '/khata/repayments/:paymentRef/fail',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.params.paymentRef, payerId: req.user!._id });
    if (!payment) throw new AppError(404, 'Repayment session not found', 'NOT_FOUND');
    if (payment.status === 'verified') {
      throw new AppError(409, 'Verified repayment cannot be marked failed', 'ALREADY_VERIFIED');
    }
    payment.status = 'failed';
    await payment.save();
    await publishDomainEvent({
      eventType: 'credit:repayment_failed',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      targetUserIds: [String(req.user!._id)],
      payload: { paymentRef: payment.paymentRef, reason: 'Cancelled or declined at gateway' },
    });
    return ok(res, { payment }, 'Repayment marked failed; outstanding balance unchanged');
  })
);

router.post(
  '/khata/transactions/:txnRef/dispute',
  authenticate,
  validate(z.object({ disputeNotes: z.string().min(5).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const txn = await ShopkeeperCreditTransaction.findOne({
      transactionRef: req.params.txnRef,
      customerId: req.user!._id,
    });
    if (!txn) throw new AppError(404, 'Transaction not found', 'NOT_FOUND');
    txn.disputed = true;
    txn.disputeNotes = req.body.disputeNotes;
    txn.disputedBy = req.user!._id;
    txn.disputedAt = new Date();
    await txn.save();

    if (txn.obligationId) {
      await ShopkeeperRepaymentObligation.updateOne(
        { _id: txn.obligationId },
        { $set: { disputed: true, disputeReason: req.body.disputeNotes } }
      );
    }
    const shop = await Shop.findById(txn.shopId).select('ownerId name').lean();
    if (shop) {
      await notificationAdapter.notify({
        userId: shop.ownerId,
        event: 'CREDIT_TXN_DISPUTED',
        title: `Transaction Disputed (${txn.transactionRef})`,
        message: `${req.user!.fullName} flagged a dispute: ${req.body.disputeNotes}`,
        metadata: { txnRef: txn.transactionRef, accountId: txn.accountId },
      });
    }
    return ok(res, txn, 'Dispute recorded on transaction');
  })
);

export default router;
