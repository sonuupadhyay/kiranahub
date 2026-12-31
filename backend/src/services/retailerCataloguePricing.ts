import { IProduct, IProductVariant, IMasterProduct } from '../models/Catalog.js';
import { calculateDiscountPct } from '../utils/money.js';

export interface EffectiveRetailPriceResult {
  mrpPaise: number;
  baseSellingPricePaise: number;
  discountPaise: number;
  discountPct: number;
  effectivePricePaise: number;
  discountActive: boolean;
  appliedDiscountName: string | null;
}

function isWithinDateWindow(startsAt?: Date | string | null, endsAt?: Date | string | null, now = new Date()): boolean {
  if (startsAt) {
    const s = new Date(startsAt);
    if (!Number.isNaN(s.getTime()) && now < s) return false;
  }
  if (endsAt) {
    const e = new Date(endsAt);
    if (!Number.isNaN(e.getTime()) && now > e) return false;
  }
  return true;
}

export function computeRetailerProductEffectivePrice(params: {
  product: Partial<IProduct>;
  variant?: Partial<IProductVariant> | null;
  quantity?: number;
  now?: Date;
}): EffectiveRetailPriceResult {
  const { product, variant, quantity = 1, now = new Date() } = params;
  const baseSellingPricePaise = Math.max(
    0,
    Number(variant?.sellingPricePaise ?? product.sellingPricePaise ?? 0)
  );
  const mrpPaise = Math.max(
    baseSellingPricePaise,
    Number(variant?.mrpPaise ?? product.mrpPaise ?? baseSellingPricePaise)
  );

  if (baseSellingPricePaise <= 0) {
    return {
      mrpPaise,
      baseSellingPricePaise: 0,
      discountPaise: 0,
      discountPct: 0,
      effectivePricePaise: 0,
      discountActive: false,
      appliedDiscountName: null,
    };
  }

  let bestDiscountPaise = 0;
  let appliedDiscountName: string | null = null;

  // 1. Variant-specific discount
  if (
    variant &&
    variant.discountType &&
    variant.discountType !== 'none' &&
    Number(variant.discountValue || 0) > 0 &&
    isWithinDateWindow(variant.discountStartsAt, variant.discountEndsAt, now)
  ) {
    const raw =
      variant.discountType === 'percentage'
        ? Math.round((baseSellingPricePaise * Math.min(90, Number(variant.discountValue))) / 100)
        : Math.round(Number(variant.discountValue));
    if (raw > bestDiscountPaise) {
      bestDiscountPaise = Math.min(raw, Math.max(0, baseSellingPricePaise - 100));
      appliedDiscountName =
        variant.discountType === 'percentage'
          ? `${variant.discountValue}% Off (${variant.label || 'Variant'})`
          : `₹${(raw / 100).toFixed(0)} Off (${variant.label || 'Variant'})`;
    }
  }

  // 2. Store-level product discount (optionally scoped to variantId & minPurchaseQty)
  const sd = product.storeDiscount;
  if (
    sd &&
    sd.isActive &&
    Number(sd.value || 0) > 0 &&
    (!sd.variantId || (variant?.variantId && sd.variantId === variant.variantId)) &&
    quantity >= Math.max(1, Number(sd.minPurchaseQty || 1)) &&
    isWithinDateWindow(sd.startsAt, sd.endsAt, now)
  ) {
    let raw =
      sd.discountType === 'percentage'
        ? Math.round((baseSellingPricePaise * Math.min(90, Number(sd.value))) / 100)
        : Math.round(Number(sd.value));
    if (sd.maxDiscountPaise && sd.maxDiscountPaise > 0) {
      raw = Math.min(raw, sd.maxDiscountPaise);
    }
    const clamped = Math.min(raw, Math.max(0, baseSellingPricePaise - 100));
    if (clamped > bestDiscountPaise) {
      bestDiscountPaise = clamped;
      appliedDiscountName = sd.name?.trim() || (sd.discountType === 'percentage' ? `${sd.value}% Store Offer` : 'Store Offer');
    }
  }

  // 3. Legacy promotionalPricePaise (only when no variant override applied)
  if (
    !variant &&
    bestDiscountPaise === 0 &&
    product.promotionalPricePaise &&
    product.promotionalPricePaise > 0 &&
    product.promotionalPricePaise < baseSellingPricePaise &&
    isWithinDateWindow(product.promotionalStartsAt, product.promotionalEndsAt, now)
  ) {
    bestDiscountPaise = baseSellingPricePaise - product.promotionalPricePaise;
    appliedDiscountName = 'Promotional Price';
  }

  const effectivePricePaise = Math.max(100, baseSellingPricePaise - bestDiscountPaise);
  const actualDiscountFromSelling = Math.max(0, baseSellingPricePaise - effectivePricePaise);

  return {
    mrpPaise,
    baseSellingPricePaise,
    discountPaise: actualDiscountFromSelling,
    discountPct: calculateDiscountPct(mrpPaise, effectivePricePaise),
    effectivePricePaise,
    discountActive: actualDiscountFromSelling > 0,
    appliedDiscountName,
  };
}

export function buildCustomerVisibleProductFilter(params: {
  sellerType?: 'shop' | 'wholesaler' | 'all';
  sellerIds?: unknown[] | null;
  sellerId?: unknown;
  inactiveMasterIds?: unknown[];
  now?: Date;
} = {}): Record<string, unknown> {
  const now = params.now || new Date();
  const andClauses: Record<string, unknown>[] = [
    {
      $or: [
        { approvalStatus: { $exists: false } },
        { approvalStatus: null },
        { approvalStatus: { $in: ['approved', 'published'] } },
      ],
    },
    { $or: [{ scheduledAvailableFrom: { $exists: false } }, { scheduledAvailableFrom: null }, { scheduledAvailableFrom: { $lte: now } }] },
    { $or: [{ scheduledAvailableTo: { $exists: false } }, { scheduledAvailableTo: null }, { scheduledAvailableTo: { $gte: now } }] },
  ];
  const filter: Record<string, unknown> = {
    isActive: true,
    moderationStatus: { $in: ['approved', 'published'] },
    isAvailableForOrder: { $ne: false },
    status: { $nin: ['inactive', 'suspended', 'archived', 'discontinued', 'draft', 'pending', 'pending_approval', 'rejected', 'submitted'] },
    $and: andClauses,
    ...(params.inactiveMasterIds && params.inactiveMasterIds.length > 0
      ? { masterProductId: { $nin: params.inactiveMasterIds } }
      : {}),
  };
  if (params.sellerType && params.sellerType !== 'all') {
    filter.sellerType = params.sellerType;
  }
  if (params.sellerId !== undefined) {
    filter.sellerId = params.sellerId;
  } else if (params.sellerIds !== undefined && params.sellerIds !== null) {
    filter.sellerId = { $in: params.sellerIds };
  }
  return filter;
}

export function hasPurchasableVariantAndStock(
  product: { variants?: Partial<IProductVariant>[] },
  inventoryAvailableStock: number
): boolean {
  const stock = Math.max(0, Number(inventoryAvailableStock || 0));
  if (stock <= 0) return false;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length === 0) return true;
  return variants.some(
    (v) =>
      v.status !== 'inactive' &&
      v.isAvailableForOrder !== false &&
      (typeof v.stockQty === 'number' ? v.stockQty > 0 : true)
  );
}

export function isRetailerProductCustomerEligible(params: {
  product: Partial<IProduct>;
  masterProduct?: Partial<IMasterProduct> | null;
  now?: Date;
}): { eligible: boolean; reason?: string } {
  const { product, masterProduct, now = new Date() } = params;
  if (
    !product.isActive ||
    ['inactive', 'draft', 'pending', 'pending_approval', 'rejected', 'suspended', 'archived', 'discontinued', 'submitted'].includes(
      String(product.status || 'active')
    )
  ) {
    return { eligible: false, reason: 'Product is inactive or unavailable in store' };
  }
  if (
    !['approved', 'published'].includes(String(product.moderationStatus || '')) ||
    (product.approvalStatus && !['approved', 'published'].includes(String(product.approvalStatus)))
  ) {
    return { eligible: false, reason: 'Product is awaiting Admin approval' };
  }
  if (product.isAvailableForOrder === false) {
    return { eligible: false, reason: product.availabilityReason || 'Temporarily unavailable from seller' };
  }
  if (!isWithinDateWindow(product.scheduledAvailableFrom, product.scheduledAvailableTo, now)) {
    return { eligible: false, reason: 'Outside scheduled product availability window' };
  }
  if (masterProduct) {
    if (
      masterProduct.isActive === false ||
      ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'].includes(
        String(masterProduct.status || '')
      )
    ) {
      return { eligible: false, reason: 'Product is globally deactivated by Admin' };
    }
    if (masterProduct.visibility === 'hidden' || masterProduct.visibility === 'b2b_only') {
      return { eligible: false, reason: 'Product is not visible for retail B2C orders' };
    }
  }
  return { eligible: true };
}

export function resolveProductDisplayImages(params: {
  product: Partial<IProduct>;
  masterProduct?: Partial<IMasterProduct> | null;
  allowSellerCustomImages?: boolean;
}): string[] {
  const { product, masterProduct, allowSellerCustomImages = true } = params;
  const masterImgs = [...(masterProduct?.images || []), ...(masterProduct?.gallery || [])].filter(Boolean);

  if (!allowSellerCustomImages && masterImgs.length > 0) {
    return Array.from(new Set(masterImgs));
  }

  const sortedRetailerImgs = [...(product.retailerImages || [])]
    .sort((a, b) => (a.isPrimary === b.isPrimary ? (a.sortOrder ?? 0) - (b.sortOrder ?? 0) : a.isPrimary ? -1 : 1))
    .map((img) => img.url)
    .filter(Boolean);

  const primary = product.primaryImageUrl ? [product.primaryImageUrl] : [];
  return Array.from(
    new Set([...primary, ...sortedRetailerImgs, ...(product.images || []), ...masterImgs].filter(Boolean))
  );
}
