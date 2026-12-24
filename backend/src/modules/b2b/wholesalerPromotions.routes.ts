import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
  WholesalerMinOrderCondition,
  WholesalerPromotionSettings,
} from '../../models/B2BPromotions.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import { Category, Inventory, Product } from '../../models/Catalog.js';
import { Order } from '../../models/Orders.js';
import { RetailerRelationship } from '../../models/WholesalerErp.js';
import {
  getOrCreateWholesalerPromotionSettings,
  recordB2BPromotionAudit,
  syncB2BPromotionLifecycles,
} from '../../services/b2bPromotionEngine.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function validateNonOverlappingSlabs(
  slabs: Array<{ minQty: number; maxQty?: number | null; discountType: 'flat' | 'percentage'; discountValue: number; maxDiscountPaise?: number }>
) {
  if (!slabs || slabs.length === 0) {
    throw new AppError(400, 'At least one bulk quantity slab is required', 'SLABS_REQUIRED');
  }
  const sorted = [...slabs].sort((a, b) => a.minQty - b.minQty);
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.minQty < 1) throw new AppError(400, 'Minimum quantity must be at least 1', 'INVALID_MIN_QTY');
    if (s.maxQty !== undefined && s.maxQty !== null && s.maxQty < s.minQty) {
      throw new AppError(400, `Slab ${s.minQty}-${s.maxQty}: maxQty cannot be less than minQty`, 'INVALID_SLAB_RANGE');
    }
    if (s.discountType === 'percentage' && (s.discountValue < 1 || s.discountValue > 9000)) {
      throw new AppError(400, 'Percentage discount must be between 0.01% (1 bps) and 90% (9000 bps)', 'INVALID_DISCOUNT');
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.maxQty === undefined || prev.maxQty === null || s.minQty <= prev.maxQty) {
        throw new AppError(
          400,
          `Overlapping quantity slabs detected near minQty=${s.minQty}`,
          'OVERLAPPING_QUANTITY_SLAB'
        );
      }
    }
  }
  return sorted.map((s) => ({
    minQty: s.minQty,
    ...(s.maxQty ? { maxQty: s.maxQty } : {}),
    discountType: s.discountType,
    discountValue: s.discountValue,
    ...(s.maxDiscountPaise ? { maxDiscountPaise: s.maxDiscountPaise } : {}),
  }));
}

async function resolveWholesalerProductOrThrow(wholesalerId: Types.ObjectId, productId: string) {
  if (!Types.ObjectId.isValid(productId)) {
    throw new AppError(400, 'Valid productId is required', 'INVALID_PRODUCT_ID');
  }
  const prod = await Product.findOne({
    _id: productId,
    sellerType: 'wholesaler',
    sellerId: wholesalerId,
    isActive: true,
    moderationStatus: 'approved',
  }).lean();
  if (!prod) {
    throw new AppError(
      400,
      'Only active and Admin-approved products belonging to your wholesale catalog can be used in promotions',
      'INELIGIBLE_PROMO_PRODUCT'
    );
  }
  return prod;
}

type PromoKind =
  | 'product_promotion'
  | 'category_offer'
  | 'bulk_discount'
  | 'retailer_offer'
  | 'coupon'
  | 'flash_sale';

interface NormalizedPromoRow {
  _id: string;
  kind: PromoKind;
  code: string;
  name: string;
  description?: string;
  discountType: string;
  discountValue: number;
  maxDiscountPaise?: number;
  minPurchasePaise: number;
  minQuantity: number;
  usageLimit?: number;
  usedCount: number;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: string;
  isActive: boolean;
  productIds: string[];
  categoryIds: string[];
  retailerIds: string[];
  createdAt?: Date;
  raw: Record<string, unknown>;
}

async function fetchAllWholesalerPromos(wholesalerId: Types.ObjectId) {
  await syncB2BPromotionLifecycles();
  const [prodPromos, catOffers, bulkRules, retOffers, coupons, flashSales, flashProds] = await Promise.all([
    B2BProductPromotion.find({ wholesalerId }).populate('productId', 'name sku wholesalePricePaise').sort({ createdAt: -1 }).lean(),
    B2BCategoryOffer.find({ ownerWholesalerId: wholesalerId }).populate('categoryIds', 'name').sort({ createdAt: -1 }).lean(),
    BulkDiscountRule.find({ ownerWholesalerId: wholesalerId }).populate('productId', 'name sku').populate('categoryId', 'name').sort({ createdAt: -1 }).lean(),
    RetailerSpecificOffer.find({ ownerWholesalerId: wholesalerId }).sort({ createdAt: -1 }).lean(),
    WholesaleCoupon.find({ ownerWholesalerId: wholesalerId }).sort({ createdAt: -1 }).lean(),
    B2BFlashSale.find({ wholesalerId }).sort({ createdAt: -1 }).lean(),
    B2BFlashSaleProduct.find({ wholesalerId }).populate('productId', 'name sku wholesalePricePaise').lean(),
  ]);

  const fpByFlash = new Map<string, typeof flashProds>();
  for (const fp of flashProds) {
    const k = String(fp.flashSaleId);
    const list = fpByFlash.get(k) || [];
    list.push(fp);
    fpByFlash.set(k, list);
  }

  const unified: NormalizedPromoRow[] = [];

  for (const p of prodPromos) {
    const prodObj = p.productId as unknown as { _id?: Types.ObjectId; name?: string } | undefined;
    unified.push({
      _id: String(p._id),
      kind: 'product_promotion',
      code: p.code,
      name: p.name,
      description: p.description,
      discountType: p.discountType,
      discountValue: p.discountType === 'fixed_price' ? p.promotionalPricePaise : p.discountValue,
      maxDiscountPaise: p.maxDiscountPaise,
      minPurchasePaise: p.minOrderValuePaise || 0,
      minQuantity: p.minPurchaseQty || 1,
      usageLimit: p.totalPromoStock,
      usedCount: p.soldPromoQty || 0,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      lifecycleStatus: p.lifecycleStatus,
      isActive: p.isActive,
      productIds: prodObj?._id ? [String(prodObj._id)] : [String(p.productId)],
      categoryIds: [],
      retailerIds: (p.eligibleRetailerIds || []).map(String),
      createdAt: (p as { createdAt?: Date }).createdAt,
      raw: p as unknown as Record<string, unknown>,
    });
  }

  for (const c of catOffers) {
    unified.push({
      _id: String(c._id),
      kind: 'category_offer',
      code: c.code,
      name: c.name,
      discountType: c.discountType,
      discountValue: c.discountValue,
      maxDiscountPaise: c.maxDiscountPaise,
      minPurchasePaise: c.minPurchasePaise || 0,
      minQuantity: c.minQuantity || 1,
      usedCount: c.usedCount || 0,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      lifecycleStatus: c.lifecycleStatus,
      isActive: c.isActive,
      productIds: [],
      categoryIds: (c.categoryIds || []).map((x: unknown) =>
        typeof x === 'object' && x !== null && '_id' in x ? String((x as { _id: unknown })._id) : String(x)
      ),
      retailerIds: (c.retailerIds || []).map(String),
      createdAt: (c as { createdAt?: Date }).createdAt,
      raw: c as unknown as Record<string, unknown>,
    });
  }

  for (const b of bulkRules) {
    const firstSlab = b.slabs?.[0];
    const pObj = b.productId as unknown as { _id?: Types.ObjectId } | undefined;
    const cObj = b.categoryId as unknown as { _id?: Types.ObjectId } | undefined;
    unified.push({
      _id: String(b._id),
      kind: 'bulk_discount',
      code: b.code,
      name: b.name,
      description: b.description,
      discountType: firstSlab?.discountType || 'percentage',
      discountValue: firstSlab?.discountValue || 0,
      maxDiscountPaise: firstSlab?.maxDiscountPaise,
      minPurchasePaise: b.minPurchasePaise || 0,
      minQuantity: firstSlab?.minQty || 1,
      usedCount: b.usedCount || 0,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      lifecycleStatus: b.lifecycleStatus,
      isActive: b.isActive,
      productIds: pObj?._id ? [String(pObj._id)] : b.productId ? [String(b.productId)] : [],
      categoryIds: cObj?._id ? [String(cObj._id)] : b.categoryId ? [String(b.categoryId)] : [],
      retailerIds: (b.eligibleRetailerIds || []).map(String),
      createdAt: (b as { createdAt?: Date }).createdAt,
      raw: b as unknown as Record<string, unknown>,
    });
  }

  for (const r of retOffers) {
    unified.push({
      _id: String(r._id),
      kind: 'retailer_offer',
      code: r.code,
      name: r.name,
      description: r.description,
      discountType: r.discountType,
      discountValue: r.discountValue || r.negotiatedPricePaise || 0,
      maxDiscountPaise: r.maxDiscountPaise,
      minPurchasePaise: r.minPurchasePaise || 0,
      minQuantity: r.minQuantity || 1,
      usageLimit: r.usageLimit,
      usedCount: r.usedCount || 0,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      lifecycleStatus: r.lifecycleStatus,
      isActive: r.isActive,
      productIds: (r.productIds || []).map(String),
      categoryIds: (r.categoryIds || []).map(String),
      retailerIds: (r.retailerIds || []).map(String),
      createdAt: (r as { createdAt?: Date }).createdAt,
      raw: r as unknown as Record<string, unknown>,
    });
  }

  for (const cp of coupons) {
    unified.push({
      _id: String(cp._id),
      kind: 'coupon',
      code: cp.code,
      name: cp.name,
      description: cp.description,
      discountType: cp.discountType,
      discountValue: cp.discountValue,
      maxDiscountPaise: cp.maxDiscountPaise,
      minPurchasePaise: cp.minPurchasePaise || 0,
      minQuantity: cp.minOrderQty || cp.minProductQty || 1,
      usageLimit: cp.usageLimit,
      usedCount: cp.usedCount || 0,
      startsAt: cp.startsAt,
      endsAt: cp.endsAt,
      lifecycleStatus: cp.lifecycleStatus,
      isActive: cp.isActive,
      productIds: (cp.targetProductIds || []).map(String),
      categoryIds: (cp.targetCategoryIds || []).map(String),
      retailerIds: (cp.targetRetailerIds || []).map(String),
      createdAt: (cp as { createdAt?: Date }).createdAt,
      raw: cp as unknown as Record<string, unknown>,
    });
  }

  for (const fs of flashSales) {
    const fps = fpByFlash.get(String(fs._id)) || [];
    const totalStock = fps.reduce((s, f) => s + (f.totalPromoQty || 0), 0);
    const soldStock = fps.reduce((s, f) => s + (f.soldQty || 0), 0);
    unified.push({
      _id: String(fs._id),
      kind: 'flash_sale',
      code: fs.code,
      name: fs.name,
      description: fs.description,
      discountType: fs.discountType || fps[0]?.discountType || 'fixed_price',
      discountValue: fs.discountValue || fps[0]?.discountValue || fps[0]?.promotionalWholesalePricePaise || 0,
      maxDiscountPaise: fs.maxDiscountPaise,
      minPurchasePaise: 0,
      minQuantity: 1,
      usageLimit: totalStock,
      usedCount: soldStock,
      startsAt: fs.startsAt,
      endsAt: fs.endsAt,
      lifecycleStatus: fs.lifecycleStatus,
      isActive: fs.isActive,
      productIds: fps.map((f) => {
        const po = f.productId as unknown as { _id?: Types.ObjectId } | undefined;
        return po?._id ? String(po._id) : String(f.productId);
      }),
      categoryIds: (fs.targetCategoryIds || []).map(String),
      retailerIds: (fs.eligibleRetailerIds || []).map(String),
      createdAt: (fs as { createdAt?: Date }).createdAt,
      raw: { ...fs, products: fps },
    });
  }

  unified.sort((a, b) => new Date(b.createdAt || b.startsAt).getTime() - new Date(a.createdAt || a.startsAt).getTime());
  return unified;
}

async function findPromoDocByIdAndTenant(wholesalerId: Types.ObjectId, id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  const oid = new Types.ObjectId(id);
  const [pp, co, br, ro, cp, fs] = await Promise.all([
    B2BProductPromotion.findOne({ _id: oid, wholesalerId }),
    B2BCategoryOffer.findOne({ _id: oid, ownerWholesalerId: wholesalerId }),
    BulkDiscountRule.findOne({ _id: oid, ownerWholesalerId: wholesalerId }),
    RetailerSpecificOffer.findOne({ _id: oid, ownerWholesalerId: wholesalerId }),
    WholesaleCoupon.findOne({ _id: oid, ownerWholesalerId: wholesalerId }),
    B2BFlashSale.findOne({ _id: oid, wholesalerId }),
  ]);
  if (pp) return { kind: 'product_promotion' as PromoKind, doc: pp };
  if (co) return { kind: 'category_offer' as PromoKind, doc: co };
  if (br) return { kind: 'bulk_discount' as PromoKind, doc: br };
  if (ro) return { kind: 'retailer_offer' as PromoKind, doc: ro };
  if (cp) return { kind: 'coupon' as PromoKind, doc: cp };
  if (fs) return { kind: 'flash_sale' as PromoKind, doc: fs };
  return null;
}

// 1. PROMOTION DASHBOARD
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const [allPromos, usages, promoOrders, settings] = await Promise.all([
      fetchAllWholesalerPromos(wId),
      B2BPromotionUsage.find({ wholesalerId: wId, status: 'applied' }).sort({ createdAt: -1 }).lean(),
      Order.find({
        sellerType: 'wholesaler',
        sellerId: wId,
        orderType: 'b2b',
        status: { $nin: ['cancelled', 'rejected'] },
      })
        .select('_id buyerId discountPaise totalPaise subtotalPaise b2bPromotions createdAt')
        .lean(),
      getOrCreateWholesalerPromotionSettings(wId),
    ]);

    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;
    const statusFilter = req.query.status ? String(req.query.status) : 'all';
    const typeFilter = req.query.type ? String(req.query.type) : 'all';
    const productFilter = req.query.productId ? String(req.query.productId) : '';
    const catFilter = req.query.categoryId ? String(req.query.categoryId) : '';
    const retFilter = req.query.retailerId ? String(req.query.retailerId) : '';

    const promos = allPromos.filter((p) => {
      if (statusFilter !== 'all' && p.lifecycleStatus !== statusFilter) return false;
      if (typeFilter !== 'all' && p.kind !== typeFilter) return false;
      if (productFilter && !p.productIds.includes(productFilter)) return false;
      if (catFilter && !p.categoryIds.includes(catFilter)) return false;
      if (retFilter && p.retailerIds.length > 0 && !p.retailerIds.includes(retFilter)) return false;
      return true;
    });

    const filteredUsages = usages.filter((u) => {
      const t = new Date((u as { createdAt?: Date }).createdAt || Date.now());
      if (from && !Number.isNaN(from.getTime()) && t < from) return false;
      if (to && !Number.isNaN(to.getTime()) && t > to) return false;
      if (typeFilter !== 'all' && u.promotionKind !== typeFilter) return false;
      if (retFilter && String(u.retailerUserId) !== retFilter) return false;
      return true;
    });

    const verifiedPromoOrders = promoOrders.filter(
      (o) => (o.discountPaise || 0) > 0 || (o.b2bPromotions?.appliedPromotions?.length || 0) > 0
    );
    const totalDiscountGivenPaise = verifiedPromoOrders.reduce((s, o) => s + (o.discountPaise || 0), 0);
    const totalOrdersUsingPromotions = verifiedPromoOrders.length;
    const totalRedemptions = filteredUsages.length;
    const retailersSet = new Set(verifiedPromoOrders.map((o) => String(o.buyerId)));

    const byPromoMap = new Map<string, { code: string; redemptions: number; discountPaise: number; revenuePaise: number }>();
    for (const u of filteredUsages) {
      const cur = byPromoMap.get(u.promotionCode) || { code: u.promotionCode, redemptions: 0, discountPaise: 0, revenuePaise: 0 };
      cur.redemptions += 1;
      cur.discountPaise += u.discountPaise || 0;
      cur.revenuePaise += Math.max(0, (u.grossAmountPaise || 0) - (u.discountPaise || 0));
      byPromoMap.set(u.promotionCode, cur);
    }
    const ranked = Array.from(byPromoMap.values());
    const mostUsedPromotion = [...ranked].sort((a, b) => b.redemptions - a.redemptions)[0] || null;
    const highestPerformingPromotion = [...ranked].sort((a, b) => b.revenuePaise - a.revenuePaise)[0] || null;

    return ok(res, {
      kpis: {
        totalPromotions: promos.length,
        activePromotions: promos.filter((p) => p.lifecycleStatus === 'active').length,
        scheduledPromotions: promos.filter((p) => p.lifecycleStatus === 'scheduled').length,
        expiredPromotions: promos.filter((p) => p.lifecycleStatus === 'expired').length,
        pausedPromotions: promos.filter((p) => p.lifecycleStatus === 'paused').length,
        draftPromotions: promos.filter((p) => p.lifecycleStatus === 'draft').length,
        totalDiscountGivenPaise,
        totalOrdersUsingPromotions,
        totalRedemptions,
        totalRetailersBenefiting: retailersSet.size,
        avgDiscountPerOrderPaise: totalOrdersUsingPromotions ? Math.round(totalDiscountGivenPaise / totalOrdersUsingPromotions) : 0,
        conversionRatePct: promoOrders.length > 0 ? Number(((totalOrdersUsingPromotions / promoOrders.length) * 100).toFixed(2)) : 0,
        mostUsedPromotion,
        highestPerformingPromotion,
      },
      settings,
      recentPromotions: promos.slice(0, 8),
    });
  })
);

// 2. ALL PROMOTIONS (UNIFIED FILTERED LIST + EXPORTS)
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const promos = await fetchAllWholesalerPromos(actor.wholesaler._id);

    const status = String(req.query.status || 'all').toLowerCase();
    const type = String(req.query.type || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();

    const filtered = promos.filter((p) => {
      if (status === 'all' && p.lifecycleStatus === 'archived') return false;
      if (status !== 'all' && p.lifecycleStatus !== status) return false;
      if (type !== 'all' && p.kind !== type) return false;
      if (search && !p.name.toLowerCase().includes(search) && !p.code.toLowerCase().includes(search)) return false;
      return true;
    });

    if (req.query.export === 'csv' || req.query.export === 'xlsx') {
      const headers = ['Code', 'Name', 'Type', 'Discount Type', 'Value', 'Min Order (INR)', 'Usage Limit', 'Used Count', 'Status', 'Start', 'End'];
      const rows = filtered.map((p) => [
        p.code,
        p.name,
        p.kind,
        p.discountType,
        p.discountType === 'percentage' ? `${(p.discountValue / 100).toFixed(2)}%` : `₹${(p.discountValue / 100).toFixed(2)}`,
        (p.minPurchasePaise / 100).toFixed(2),
        p.usageLimit ?? 'Unlimited',
        p.usedCount,
        p.lifecycleStatus,
        new Date(p.startsAt).toISOString().slice(0, 10),
        new Date(p.endsAt).toISOString().slice(0, 10),
      ]);
      if (req.query.export === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Wholesaler Promotions', summaryRows: [['Total', filtered.length]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-promotions.xlsx"');
        return res.status(200).send(buf);
      }
      const buf = buildCsvBuffer(headers, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-promotions.csv"');
      return res.status(200).send(buf);
    }

    return ok(res, filtered);
  })
);

// 3. UNIFIED CREATE PROMOTION
const createPromoSchema = z.object({
  promotionType: z.enum(['wholesale_discount', 'bulk_offer', 'retailer_coupon', 'flash_sale', 'category_promotion', 'product_promotion']),
  name: z.string().trim().min(2).max(120),
  description: z.string().max(600).optional(),
  customerDescription: z.string().max(400).optional(),
  internalCode: z.string().trim().min(2).max(40).optional(),
  couponCode: z.string().trim().min(3).max(32).optional(),
  bannerImageUrl: z.string().optional(),
  termsAndConditions: z.string().max(1000).optional(),
  discountType: z.enum(['percentage', 'flat', 'fixed_price', 'negotiated_price']).default('percentage'),
  discountValue: z.number().int().min(1),
  maxDiscountPaise: z.number().int().min(1).optional(),
  minPurchasePaise: z.number().int().min(0).default(0),
  minQuantity: z.number().int().min(1).default(1),
  minDistinctProducts: z.number().int().min(0).default(0),
  taxTreatment: z.enum(['before_tax', 'after_tax']).default('before_tax'),
  productIds: z.array(z.string()).default([]),
  categoryIds: z.array(z.string()).default([]),
  subcategoryIds: z.array(z.string()).default([]),
  applicableBrands: z.array(z.string()).default([]),
  retailerScope: z.enum(['all', 'selected']).default('all'),
  retailerIds: z.array(z.string()).default([]),
  retailerGroups: z.array(z.string()).default([]),
  eligibleWarehouseIds: z.array(z.string()).default([]),
  slabs: z
    .array(
      z.object({
        minQty: z.number().int().min(1),
        maxQty: z.number().int().positive().nullable().optional(),
        discountType: z.enum(['flat', 'percentage']),
        discountValue: z.number().int().min(1),
        maxDiscountPaise: z.number().int().positive().optional(),
      })
    )
    .optional(),
  totalPromoStock: z.number().int().min(1).optional(),
  usageLimit: z.number().int().min(1).default(1000),
  perRetailerLimit: z.number().int().min(1).default(5),
  perOrderLimit: z.number().int().min(1).default(1),
  minPriorOrdersCount: z.number().int().min(0).default(0),
  firstOrderOnly: z.boolean().default(false),
  startsAt: z.string().optional(),
  endsAt: z.string(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  applicableDays: z.array(z.number().int().min(0).max(6)).default([]),
  autoActivate: z.boolean().default(true),
  autoExpire: z.boolean().default(true),
  saveAsDraft: z.boolean().default(false),
  stackable: z.boolean().default(false),
});

router.post(
  '/',
  authenticate,
  requireRole('wholesaler'),
  validate(createPromoSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const b = req.body;

    const startsAt = b.startsAt ? new Date(b.startsAt) : new Date();
    const endsAt = new Date(b.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'Promotion end date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (b.discountType === 'percentage' && b.discountValue > 9000) {
      throw new AppError(400, 'Percentage discount cannot exceed 90% (9000 bps)', 'EXCESSIVE_DISCOUNT');
    }

    const now = new Date();
    const initialStatus = b.saveAsDraft
      ? 'draft'
      : startsAt > now
        ? 'scheduled'
        : 'active';
    const isActive = initialStatus === 'active';
    const code = (b.couponCode || b.internalCode || generateRef('WSP')).toUpperCase().trim();

    let created: unknown;
    let entityType = 'B2BPromotion';

    if (b.promotionType === 'retailer_coupon') {
      if (b.discountType === 'fixed_price' || b.discountType === 'negotiated_price') {
        throw new AppError(400, 'Coupons support percentage or flat discount only', 'INVALID_COUPON_DISCOUNT');
      }
      if (b.productIds.length > 0) {
        for (const pid of b.productIds) await resolveWholesalerProductOrThrow(w._id, pid);
      }
      entityType = 'WholesaleCoupon';
      created = await WholesaleCoupon.create({
        code,
        name: b.name,
        description: b.description,
        customerDescription: b.customerDescription,
        termsAndConditions: b.termsAndConditions,
        bannerImageUrl: b.bannerImageUrl,
        couponType: b.categoryIds.length ? 'category_specific' : 'supplier_specific',
        discountType: b.discountType,
        discountValue: b.discountValue,
        maxDiscountPaise: b.maxDiscountPaise,
        minPurchasePaise: b.minPurchasePaise,
        minOrderQty: b.minQuantity,
        minProductQty: b.minQuantity,
        minDistinctProducts: b.minDistinctProducts,
        usageLimit: b.usageLimit,
        perRetailerLimit: b.perRetailerLimit,
        perOrderLimit: b.perOrderLimit,
        firstOrderOnly: b.firstOrderOnly,
        minPriorOrdersCount: b.minPriorOrdersCount,
        retailerScope: b.retailerIds.length > 0 ? 'selected' : b.retailerScope,
        targetRetailerIds: b.retailerIds,
        wholesalerScope: 'selected',
        targetWholesalerIds: [w._id],
        ownerWholesalerId: w._id,
        targetProductIds: b.productIds,
        targetCategoryIds: b.categoryIds,
        applicableBrands: b.applicableBrands,
        eligibleWarehouseIds: b.eligibleWarehouseIds,
        applicableDays: b.applicableDays,
        startTime: b.startTime,
        endTime: b.endTime,
        taxTreatment: b.taxTreatment,
        autoActivate: b.autoActivate,
        autoExpire: b.autoExpire,
        stackable: b.stackable,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
    } else if (b.promotionType === 'bulk_offer') {
      if (b.productIds[0]) await resolveWholesalerProductOrThrow(w._id, b.productIds[0]);
      const validSlabs = validateNonOverlappingSlabs(
        b.slabs && b.slabs.length > 0
          ? b.slabs
          : [{ minQty: b.minQuantity, discountType: b.discountType === 'flat' ? 'flat' : 'percentage', discountValue: b.discountValue, maxDiscountPaise: b.maxDiscountPaise }]
      );
      entityType = 'BulkDiscountRule';
      created = await BulkDiscountRule.create({
        code,
        name: b.name,
        description: b.description,
        customerDescription: b.customerDescription,
        termsAndConditions: b.termsAndConditions,
        scope: b.productIds[0] ? 'product' : b.categoryIds[0] ? 'category' : 'all_wholesale',
        productId: b.productIds[0] || undefined,
        categoryId: b.categoryIds[0] || undefined,
        ownerWholesalerId: w._id,
        eligibleWholesalerIds: [w._id],
        eligibleRetailerIds: b.retailerIds,
        applicableBrands: b.applicableBrands,
        eligibleWarehouseIds: b.eligibleWarehouseIds,
        applicableDays: b.applicableDays,
        minPurchasePaise: b.minPurchasePaise,
        firstOrderOnly: b.firstOrderOnly,
        slabs: validSlabs,
        stackable: b.stackable,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
    } else if (b.promotionType === 'category_promotion') {
      if (b.categoryIds.length === 0) throw new AppError(400, 'Select at least one category', 'CATEGORY_REQUIRED');
      entityType = 'B2BCategoryOffer';
      created = await B2BCategoryOffer.create({
        code,
        name: b.name,
        ownerWholesalerId: w._id,
        categoryIds: b.categoryIds,
        subcategoryIds: b.subcategoryIds,
        wholesalerIds: [w._id],
        retailerIds: b.retailerIds,
        applicableDays: b.applicableDays,
        firstOrderOnly: b.firstOrderOnly,
        termsAndConditions: b.termsAndConditions,
        discountType: b.discountType === 'flat' ? 'flat' : 'percentage',
        discountValue: b.discountValue,
        minPurchasePaise: b.minPurchasePaise,
        minQuantity: b.minQuantity,
        maxDiscountPaise: b.maxDiscountPaise,
        stackable: b.stackable,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
    } else if (b.promotionType === 'flash_sale') {
      if (b.productIds.length === 0) throw new AppError(400, 'Select at least one approved active product for Flash Sale', 'PRODUCT_REQUIRED');
      const prod = await resolveWholesalerProductOrThrow(w._id, b.productIds[0]);
      const inv = await Inventory.findOne({ sellerId: w._id, productId: prod._id }).lean();
      const avail = inv?.availableStock || 0;
      const qtyLimit = b.totalPromoStock || Math.max(1, Math.min(avail || 100, b.usageLimit));
      if (avail > 0 && qtyLimit > avail) {
        throw new AppError(400, `Flash sale stock limit (${qtyLimit}) exceeds available inventory (${avail})`, 'INSUFFICIENT_PROMO_STOCK');
      }
      const baseWholesalePrice = prod.wholesalePricePaise ?? prod.sellingPricePaise;
      const promoUnitPrice =
        b.discountType === 'fixed_price'
          ? b.discountValue
          : b.discountType === 'flat'
            ? Math.max(1, baseWholesalePrice - b.discountValue)
            : Math.max(1, Math.round(baseWholesalePrice * (1 - b.discountValue / 10000)));
      if (promoUnitPrice >= baseWholesalePrice) {
        throw new AppError(400, 'Flash sale promotional price must be strictly lower than current wholesale price', 'INVALID_PROMO_PRICE');
      }

      entityType = 'B2BFlashSale';
      const fs = await B2BFlashSale.create({
        code,
        name: b.name,
        description: b.description,
        wholesalerId: w._id,
        targetCategoryIds: b.categoryIds,
        eligibleRetailerIds: b.retailerIds,
        eligibleWarehouseIds: b.eligibleWarehouseIds,
        applicableDays: b.applicableDays,
        discountType: b.discountType === 'negotiated_price' ? 'fixed_price' : b.discountType,
        discountValue: b.discountValue,
        maxDiscountPaise: b.maxDiscountPaise,
        autoActivate: b.autoActivate,
        autoExpire: b.autoExpire,
        termsAndConditions: b.termsAndConditions,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
      const fsp = await B2BFlashSaleProduct.create({
        flashSaleId: fs._id,
        productId: prod._id,
        wholesalerId: w._id,
        originalWholesalePricePaise: prod.wholesalePricePaise,
        promotionalWholesalePricePaise: promoUnitPrice,
        discountType: b.discountType === 'negotiated_price' ? 'fixed_price' : b.discountType,
        discountValue: b.discountValue,
        maxDiscountPaise: b.maxDiscountPaise,
        totalPromoQty: qtyLimit,
        remainingPromoQty: qtyLimit,
        perRetailerLimit: b.perRetailerLimit,
        isActive,
      });
      created = { flashSale: fs, flashSaleProduct: fsp };
    } else if (b.promotionType === 'wholesale_discount' && b.productIds.length === 0) {
      entityType = 'RetailerSpecificOffer';
      created = await RetailerSpecificOffer.create({
        code,
        name: b.name,
        description: b.description,
        ownerWholesalerId: w._id,
        wholesalerIds: [w._id],
        retailerIds: b.retailerIds,
        retailerGroups: b.retailerIds.length > 0 ? [] : b.retailerGroups.length > 0 ? b.retailerGroups : ['all'],
        categoryIds: b.categoryIds,
        applicableBrands: b.applicableBrands,
        applicableDays: b.applicableDays,
        termsAndConditions: b.termsAndConditions,
        discountType: b.discountType === 'flat' ? 'flat' : 'percentage',
        discountValue: b.discountValue,
        minPurchasePaise: b.minPurchasePaise,
        minQuantity: b.minQuantity,
        maxDiscountPaise: b.maxDiscountPaise,
        usageLimit: b.usageLimit,
        perRetailerLimit: b.perRetailerLimit,
        firstOrderOnly: b.firstOrderOnly,
        stackable: b.stackable,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
    } else {
      // Product Promotion or Product Wholesale Discount
      if (b.productIds.length === 0) throw new AppError(400, 'Select an active approved product', 'PRODUCT_REQUIRED');
      const prod = await resolveWholesalerProductOrThrow(w._id, b.productIds[0]);
      const promoUnitPrice =
        b.discountType === 'fixed_price'
          ? b.discountValue
          : b.discountType === 'flat'
            ? Math.max(1, (prod.wholesalePricePaise ?? prod.sellingPricePaise) - b.discountValue)
            : Math.max(1, Math.round((prod.wholesalePricePaise ?? prod.sellingPricePaise) * (1 - b.discountValue / 10000)));
      if (promoUnitPrice >= (prod.wholesalePricePaise ?? prod.sellingPricePaise)) {
        throw new AppError(400, 'Promotional price must be strictly lower than current wholesale price', 'INVALID_PROMO_PRICE');
      }
      const stockLimit = b.totalPromoStock || Math.max(b.usageLimit, 500);
      entityType = 'B2BProductPromotion';
      created = await B2BProductPromotion.create({
        code,
        name: b.name,
        description: b.description,
        customerDescription: b.customerDescription,
        termsAndConditions: b.termsAndConditions,
        productId: prod._id,
        wholesalerId: w._id,
        eligibleRetailerIds: b.retailerIds,
        eligibleRetailerGroups: b.retailerIds.length > 0 ? [] : b.retailerGroups.length > 0 ? b.retailerGroups : ['all'],
        applicableDays: b.applicableDays,
        minOrderValuePaise: b.minPurchasePaise,
        maxDiscountPaise: b.maxDiscountPaise,
        firstOrderOnly: b.firstOrderOnly,
        autoActivate: b.autoActivate,
        autoExpire: b.autoExpire,
        originalWholesalePricePaise: prod.wholesalePricePaise,
        promotionalPricePaise: promoUnitPrice,
        discountType: b.discountType === 'negotiated_price' ? 'fixed_price' : b.discountType,
        discountValue: b.discountValue,
        minPurchaseQty: b.minQuantity,
        maxPurchaseQty: Math.max(b.minQuantity, stockLimit),
        totalPromoStock: stockLimit,
        remainingPromoStock: stockLimit,
        stackable: b.stackable,
        startsAt,
        endsAt,
        lifecycleStatus: initialStatus,
        isActive,
        createdBy: actor.actorId,
      });
    }

    const docObj =
      (created as { flashSale?: { _id: Types.ObjectId }; _id?: Types.ObjectId })?.flashSale ||
      (created as { _id?: Types.ObjectId });
    const docId = docObj?._id ? String(docObj._id) : code;

    await recordB2BPromotionAudit({
      entityType,
      entityId: docObj?._id || new Types.ObjectId(),
      entityCode: code,
      action: `CREATED_${initialStatus.toUpperCase()}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.roleName,
    }).catch(() => {});

    const promoEvt =
      initialStatus === 'scheduled' ? 'promotion.scheduled' : initialStatus === 'active' ? 'promotion.activated' : 'promotion.created';

    await publishDomainEvent({
      eventType: promoEvt,
      aggregateType: entityType,
      aggregateId: docId,
      payload: { code, name: b.name, promotionType: b.promotionType, status: initialStatus, wholesalerId: String(w._id) },
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      targetUserIds: b.retailerIds.length ? b.retailerIds : undefined,
    }).catch(() => {});

    if (b.retailerIds.length > 0) {
      await publishDomainEvent({
        eventType: 'promotion.retailer_assigned',
        aggregateType: entityType,
        aggregateId: docId,
        payload: { code, name: b.name },
        targetUserIds: b.retailerIds,
      }).catch(() => {});
      const settings = await getOrCreateWholesalerPromotionSettings(w._id);
      if (settings.notifyRetailersOnLaunch && isActive) {
        for (const rId of b.retailerIds.slice(0, 20)) {
          await notificationService.dispatch({
            userId: rId,
            event: 'B2B_PROMOTION_LAUNCHED',
            title: `Exclusive Offer from ${w.companyName}: ${b.name}`,
            message: `Use code ${code} on eligible wholesale orders.`,
            metadata: { wholesalerId: String(w._id), code },
          }).catch(() => {});
        }
      }
    }

    return ok(res, created, `Promotion ${code} created (${initialStatus})`, 201);
  })
);

// Dedicated views & helpers for submenus
router.get(
  '/discounts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const all = await fetchAllWholesalerPromos(actor.wholesaler._id);
    return ok(res, all.filter((p) => ['product_promotion', 'category_offer', 'retailer_offer'].includes(p.kind)));
  })
);

router.get(
  '/bulk-offers',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncB2BPromotionLifecycles();
    const rules = await BulkDiscountRule.find({ ownerWholesalerId: actor.wholesaler._id })
      .populate('productId', 'name sku wholesalePricePaise')
      .populate('categoryId', 'name')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, rules);
  })
);

router.get(
  '/coupons',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncB2BPromotionLifecycles();
    const coupons = await WholesaleCoupon.find({ ownerWholesalerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, coupons);
  })
);

router.get(
  '/flash-sales',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncB2BPromotionLifecycles();
    const [sales, items] = await Promise.all([
      B2BFlashSale.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean(),
      B2BFlashSaleProduct.find({ wholesalerId: actor.wholesaler._id }).populate('productId', 'name sku wholesalePricePaise').lean(),
    ]);
    return ok(
      res,
      sales.map((s) => ({
        ...s,
        products: items.filter((it) => String(it.flashSaleId) === String(s._id)),
      }))
    );
  })
);

router.get(
  '/categories',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncB2BPromotionLifecycles();
    const [categories, offers] = await Promise.all([
      Category.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      B2BCategoryOffer.find({ ownerWholesalerId: actor.wholesaler._id })
        .populate('categoryIds', 'name')
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    return ok(res, { categories, offers });
  })
);

router.get(
  '/products',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncB2BPromotionLifecycles();
    const [products, invs, promos, warehouses, retailers] = await Promise.all([
      Product.find({
        sellerType: 'wholesaler',
        sellerId: actor.wholesaler._id,
        isActive: true,
        moderationStatus: 'approved',
      })
        .populate('categoryId', 'name')
        .sort({ name: 1 })
        .lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id }).lean(),
      B2BProductPromotion.find({ wholesalerId: actor.wholesaler._id }).populate('productId', 'name sku wholesalePricePaise').sort({ createdAt: -1 }).lean(),
      WholesalerWarehouse.find({ wholesalerId: actor.wholesaler._id, status: 'active' }).select('name code city').lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id, status: { $in: ['active', 'approved'] } }).select('buyerId businessName mobile').lean(),
    ]);
    const invMap = new Map(invs.map((i) => [String(i.productId), i.availableStock]));
    return ok(res, {
      products: products.map((p) => ({ ...p, availableStock: invMap.get(String(p._id)) ?? 0 })),
      promotions: promos,
      warehouses,
      retailers,
    });
  })
);

// MINIMUM ORDER CONDITIONS
router.get(
  '/min-conditions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await WholesalerMinOrderCondition.find({ wholesalerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/min-conditions',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(120),
      conditionOperator: z.enum(['AND', 'OR']).default('AND'),
      minOrderValuePaise: z.number().int().min(0).default(0),
      minProductQty: z.number().int().min(0).default(0),
      minCategoryQty: z.number().int().min(0).default(0),
      minDistinctProducts: z.number().int().min(0).default(0),
      selectedProductIds: z.array(z.string()).default([]),
      selectedCategoryIds: z.array(z.string()).default([]),
      retailerIds: z.array(z.string()).default([]),
      firstOrderOnly: z.boolean().default(false),
      minPriorOrdersCount: z.number().int().min(0).default(0),
      linkedPromotionCode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const cond = await WholesalerMinOrderCondition.create({
      code: generateRef('MOC'),
      wholesalerId: actor.wholesaler._id,
      ...req.body,
      createdBy: actor.actorId,
    });
    return ok(res, cond, 'Minimum order condition created', 201);
  })
);

router.patch(
  '/min-conditions/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ isActive: z.boolean().optional(), conditionOperator: z.enum(['AND', 'OR']).optional(), minOrderValuePaise: z.number().int().min(0).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const updated = await WholesalerMinOrderCondition.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      { $set: req.body },
      { new: true }
    );
    if (!updated) throw new AppError(404, 'Condition rule not found', 'NOT_FOUND');
    return ok(res, updated, 'Condition updated');
  })
);

// PROMOTION SCHEDULE & OVERLAP DETECTOR
router.get(
  '/schedule',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const promos = await fetchAllWholesalerPromos(actor.wholesaler._id);
    const activeOrScheduled = promos.filter((p) => ['active', 'scheduled', 'paused'].includes(p.lifecycleStatus));

    const conflicts: Array<{ promoA: string; promoB: string; reason: string }> = [];
    for (let i = 0; i < activeOrScheduled.length; i++) {
      for (let j = i + 1; j < activeOrScheduled.length; j++) {
        const a = activeOrScheduled[i];
        const b = activeOrScheduled[j];
        const timeOverlap = new Date(a.startsAt) < new Date(b.endsAt) && new Date(b.startsAt) < new Date(a.endsAt);
        if (!timeOverlap) continue;
        const prodOverlap = a.productIds.some((pid) => b.productIds.includes(pid));
        const catOverlap = a.categoryIds.some((cid) => b.categoryIds.includes(cid));
        if (prodOverlap || catOverlap) {
          conflicts.push({
            promoA: `${a.code} (${a.name})`,
            promoB: `${b.code} (${b.name})`,
            reason: prodOverlap ? 'Overlapping product & schedule window' : 'Overlapping category & schedule window',
          });
        }
      }
    }

    return ok(res, { items: promos, conflicts });
  })
);

// PROMOTION USAGE / REDEMPTIONS HISTORY
router.get(
  '/redemptions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const [usages, couponRedemptions, orders] = await Promise.all([
      B2BPromotionUsage.find({ wholesalerId: wId }).populate('retailerUserId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      WholesaleCouponRedemption.find({ wholesalerId: wId }).populate('retailerUserId', 'fullName mobile').sort({ redeemedAt: -1 }).lean(),
      Order.find({
        sellerType: 'wholesaler',
        sellerId: wId,
        $or: [{ discountPaise: { $gt: 0 } }, { couponCode: { $exists: true, $ne: null } }],
      })
        .select('_id orderNumber status paymentStatus subtotalPaise discountPaise totalPaise')
        .lean(),
    ]);
    const ordMap = new Map(orders.map((o) => [String(o._id), o]));
    const rows = usages.map((u) => {
      const ord = ordMap.get(String(u.orderId));
      const ret = u.retailerUserId as unknown as { fullName?: string; mobile?: string } | undefined;
      return {
        ...u,
        retailerName: ret?.fullName || ret?.mobile || String(u.retailerUserId),
        orderStatus: ord?.status || '-',
        finalPricePaise: Math.max(0, (u.grossAmountPaise || 0) - (u.discountPaise || 0)),
      };
    });

    if (req.query.export === 'csv' || req.query.export === 'xlsx') {
      const headers = ['Promo Code', 'Kind', 'Order #', 'Retailer', 'Original (INR)', 'Discount (INR)', 'Final (INR)', 'Status', 'Order Status', 'Date'];
      const csvRows = rows.map((r) => [
        r.promotionCode,
        r.promotionKind,
        r.orderNumber,
        r.retailerName,
        ((r.grossAmountPaise || 0) / 100).toFixed(2),
        ((r.discountPaise || 0) / 100).toFixed(2),
        ((r.finalPricePaise || 0) / 100).toFixed(2),
        r.status,
        r.orderStatus,
        new Date((r as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
      ]);
      const buf =
        req.query.export === 'xlsx'
          ? buildXlsxBuffer({ title: 'Promotion Usage History', summaryRows: [['Total', rows.length]], headers, rows: csvRows })
          : buildCsvBuffer(headers, csvRows);
      res.setHeader(
        'Content-Type',
        req.query.export === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8'
      );
      res.setHeader('Content-Disposition', `attachment; filename="promotion-redemptions.${req.query.export}"`);
      return res.status(200).send(buf);
    }

    return ok(res, { usages: rows, couponRedemptions });
  })
);

// PROMOTION ANALYTICS
router.get(
  '/analytics',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const wId = actor.wholesaler._id;
    const [promos, usages, orders] = await Promise.all([
      fetchAllWholesalerPromos(wId),
      B2BPromotionUsage.find({ wholesalerId: wId }).populate('retailerUserId', 'fullName mobile').lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: wId, orderType: 'b2b', status: { $nin: ['cancelled', 'rejected'] } })
        .select('_id buyerId orderNumber subtotalPaise discountPaise totalPaise paymentStatus status b2bPromotions items createdAt')
        .lean(),
    ]);

    const promoOrders = orders.filter((o) => (o.discountPaise || 0) > 0 || (o.b2bPromotions?.appliedPromotions?.length || 0) > 0);
    const grossSalesPaise = promoOrders.reduce((s, o) => s + (o.subtotalPaise || 0), 0);
    const totalDiscountGivenPaise = promoOrders.reduce((s, o) => s + (o.discountPaise || 0), 0);
    const discountedSalesPaise = promoOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const netCollectedPaise = promoOrders
      .filter((o) => o.paymentStatus === 'paid')
      .reduce((s, o) => s + (o.totalPaise || 0), 0);

    const byPromotion = new Map<string, { code: string; kind: string; redemptions: number; discountPaise: number; grossPaise: number }>();
    const byRetailer = new Map<string, { retailerName: string; redemptions: number; discountPaise: number }>();
    for (const u of usages) {
      if (u.status !== 'applied') continue;
      const p = byPromotion.get(u.promotionCode) || { code: u.promotionCode, kind: u.promotionKind, redemptions: 0, discountPaise: 0, grossPaise: 0 };
      p.redemptions += 1;
      p.discountPaise += u.discountPaise || 0;
      p.grossPaise += u.grossAmountPaise || 0;
      byPromotion.set(u.promotionCode, p);

      const retObj = u.retailerUserId as unknown as { fullName?: string; mobile?: string } | undefined;
      const rKey = String(u.retailerUserId);
      const rEntry = byRetailer.get(rKey) || { retailerName: retObj?.fullName || retObj?.mobile || rKey, redemptions: 0, discountPaise: 0 };
      rEntry.redemptions += 1;
      rEntry.discountPaise += u.discountPaise || 0;
      byRetailer.set(rKey, rEntry);
    }

    const payload = {
      summary: {
        totalOrdersAll: orders.length,
        totalOrdersUsingPromotions: promoOrders.length,
        conversionRatePct: orders.length ? Number(((promoOrders.length / orders.length) * 100).toFixed(2)) : 0,
        grossSalesPaise,
        totalDiscountGivenPaise,
        discountedSalesPaise,
        netCollectedPaise,
        averageOrderValueWithPromoPaise: promoOrders.length ? Math.round(discountedSalesPaise / promoOrders.length) : 0,
        expiredPromotionsCount: promos.filter((p) => p.lifecycleStatus === 'expired').length,
      },
      promotionPerformance: Array.from(byPromotion.values()),
      retailerUsage: Array.from(byRetailer.values()),
      flashSalePerformance: promos.filter((p) => p.kind === 'flash_sale'),
    };

    if (req.query.format === 'pdf' || req.query.export === 'pdf') {
      const buf = buildPdfBuffer({
        title: `Wholesaler Promotion Analytics — ${actor.wholesaler.companyName}`,
        category: 'PROMOTION_ANALYTICS',
        dateRangeLabel: 'Authoritative Database Analytics',
        appliedFiltersLabel: `Promotional Orders=${promoOrders.length}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [
          ['Promotional Orders', promoOrders.length],
          ['Gross Sales (INR)', (grossSalesPaise / 100).toFixed(2)],
          ['Discount Given (INR)', (totalDiscountGivenPaise / 100).toFixed(2)],
          ['Discounted Sales (INR)', (discountedSalesPaise / 100).toFixed(2)],
          ['Verified Collected (INR)', (netCollectedPaise / 100).toFixed(2)],
        ],
        headers: ['Promo Code', 'Kind', 'Redemptions', 'Discount (INR)', 'Gross (INR)'],
        rows: payload.promotionPerformance.map((p) => [p.code, p.kind, p.redemptions, (p.discountPaise / 100).toFixed(2), (p.grossPaise / 100).toFixed(2)]),
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="promotion-analytics.pdf"');
      return res.status(200).send(buf);
    }

    return ok(res, payload);
  })
);

// PROMOTION SETTINGS
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getOrCreateWholesalerPromotionSettings(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.patch(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      allowCouponWithBulkDiscounts: z.boolean().optional(),
      allowCouponWithCategoryOffers: z.boolean().optional(),
      allowFlashSaleWithCoupon: z.boolean().optional(),
      allowStackWithContractPricing: z.boolean().optional(),
      maxCombinedDiscountPct: z.number().int().min(1).max(100).optional(),
      autoLifecycleSyncEnabled: z.boolean().optional(),
      notifyRetailersOnLaunch: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    await getOrCreateWholesalerPromotionSettings(actor.wholesaler._id);
    const updated = await WholesalerPromotionSettings.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      { $set: { ...req.body, updatedBy: actor.actorId } },
      { new: true }
    ).lean();
    return ok(res, updated, 'Promotion stacking & automation settings updated');
  })
);

// SINGLE PROMOTION DETAIL + EDIT + STATE ACTIONS (ACTIVATE, PAUSE, RESUME, EXPIRE, ARCHIVE, DUPLICATE)
router.get(
  '/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const found = await findPromoDocByIdAndTenant(actor.wholesaler._id, String(req.params.id));
    if (!found) throw new AppError(404, 'Promotion not found for this wholesaler', 'NOT_FOUND');
    const usages = await B2BPromotionUsage.find({ promotionId: found.doc._id, wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).limit(50).lean();
    return ok(res, { kind: found.kind, promotion: found.doc, usages });
  })
);

router.patch(
  '/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(600).optional(),
      startsAt: z.string().optional(),
      endsAt: z.string().optional(),
      usageLimit: z.number().int().min(1).optional(),
      perRetailerLimit: z.number().int().min(1).optional(),
      minPurchasePaise: z.number().int().min(0).optional(),
      maxDiscountPaise: z.number().int().min(1).optional(),
      retailerIds: z.array(z.string()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const found = await findPromoDocByIdAndTenant(actor.wholesaler._id, String(req.params.id));
    if (!found) throw new AppError(404, 'Promotion not found', 'NOT_FOUND');

    const d = found.doc as unknown as Record<string, unknown>;
    if (req.body.name) d.name = req.body.name;
    if (req.body.description !== undefined) d.description = req.body.description;
    if (req.body.startsAt) d.startsAt = new Date(req.body.startsAt);
    if (req.body.endsAt) d.endsAt = new Date(req.body.endsAt);
    if (d.startsAt && d.endsAt && new Date(String(d.endsAt)) <= new Date(String(d.startsAt))) {
      throw new AppError(400, 'End date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (req.body.usageLimit !== undefined && 'usageLimit' in d) d.usageLimit = req.body.usageLimit;
    if (req.body.perRetailerLimit !== undefined && 'perRetailerLimit' in d) d.perRetailerLimit = req.body.perRetailerLimit;
    if (req.body.minPurchasePaise !== undefined && 'minPurchasePaise' in d) d.minPurchasePaise = req.body.minPurchasePaise;
    if (req.body.maxDiscountPaise !== undefined) d.maxDiscountPaise = req.body.maxDiscountPaise;
    if (req.body.retailerIds) {
      if (found.kind === 'coupon') {
        d.targetRetailerIds = req.body.retailerIds;
        d.retailerScope = req.body.retailerIds.length ? 'selected' : 'all';
      } else if ('eligibleRetailerIds' in d) d.eligibleRetailerIds = req.body.retailerIds;
      else if ('retailerIds' in d) d.retailerIds = req.body.retailerIds;
    }
    await found.doc.save();

    await publishDomainEvent({
      eventType: 'promotion.updated',
      aggregateType: found.kind,
      aggregateId: String(found.doc._id),
      payload: { code: d.code, wholesalerId: String(actor.wholesaler._id) },
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
    }).catch(() => {});

    return ok(res, found.doc, 'Promotion updated');
  })
);

async function transitionWholesalerPromoStatus(
  req: AuthenticatedRequest,
  res: Response,
  targetStatus: 'active' | 'paused' | 'expired' | 'archived'
) {
  const actor = await resolveApprovedWholesalerActor(req, 'edit');
  const found = await findPromoDocByIdAndTenant(actor.wholesaler._id, String(req.params.id));
  if (!found) throw new AppError(404, 'Promotion not found for wholesaler', 'NOT_FOUND');

  const d = found.doc as unknown as {
    _id: Types.ObjectId;
    code?: string;
    endsAt: Date;
    lifecycleStatus: string;
    isActive: boolean;
    archivedAt?: Date;
  };
  if (targetStatus === 'active' && d.endsAt && new Date(d.endsAt) <= new Date()) {
    throw new AppError(400, 'Cannot activate an expired promotion; extend end date first', 'PROMOTION_EXPIRED');
  }

  d.lifecycleStatus = targetStatus;
  d.isActive = targetStatus === 'active';
  if (targetStatus === 'archived') d.archivedAt = new Date();
  await found.doc.save();

  if (found.kind === 'flash_sale') {
    await B2BFlashSaleProduct.updateMany({ flashSaleId: d._id }, { $set: { isActive: targetStatus === 'active' } });
  }

  const evt =
    targetStatus === 'active'
      ? 'promotion.activated'
      : targetStatus === 'paused'
        ? 'promotion.paused'
        : targetStatus === 'expired'
          ? 'promotion.expired'
          : 'promotion.updated';

  await publishDomainEvent({
    eventType: evt,
    aggregateType: found.kind,
    aggregateId: String(d._id),
    payload: { code: d.code, status: targetStatus, wholesalerId: String(actor.wholesaler._id) },
    targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
  }).catch(() => {});

  return ok(res, found.doc, `Promotion ${targetStatus}`);
}

router.post('/:id/activate', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res) => transitionWholesalerPromoStatus(req, res, 'active')));
router.post('/:id/resume', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res) => transitionWholesalerPromoStatus(req, res, 'active')));
router.post('/:id/pause', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res) => transitionWholesalerPromoStatus(req, res, 'paused')));
router.post('/:id/expire', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res) => transitionWholesalerPromoStatus(req, res, 'expired')));
router.post('/:id/archive', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res) => transitionWholesalerPromoStatus(req, res, 'archived')));

router.post(
  '/:id/duplicate',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const found = await findPromoDocByIdAndTenant(actor.wholesaler._id, String(req.params.id));
    if (!found) throw new AppError(404, 'Promotion not found', 'NOT_FOUND');
    const raw: Record<string, unknown> = { ...found.doc.toObject() };
    delete raw._id;
    delete raw.createdAt;
    delete raw.updatedAt;
    raw.code = generateRef('WSP');
    raw.name = `${raw.name} (Copy)`;
    raw.lifecycleStatus = 'draft';
    raw.isActive = false;
    if ('usedCount' in raw) raw.usedCount = 0;
    if ('soldPromoQty' in raw) raw.soldPromoQty = 0;

    let copy;
    if (found.kind === 'coupon') copy = await WholesaleCoupon.create(raw);
    else if (found.kind === 'bulk_discount') copy = await BulkDiscountRule.create(raw);
    else if (found.kind === 'category_offer') copy = await B2BCategoryOffer.create(raw);
    else if (found.kind === 'retailer_offer') copy = await RetailerSpecificOffer.create(raw);
    else if (found.kind === 'product_promotion') copy = await B2BProductPromotion.create(raw);
    else copy = await B2BFlashSale.create(raw);

    return ok(res, copy, 'Promotion duplicated as draft', 201);
  })
);

export default router;
