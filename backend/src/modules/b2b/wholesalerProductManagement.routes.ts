import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { WholesalerWarehouse } from '../../models/Business.js';
import {
  Category,
  Inventory,
  MasterProduct,
  Product,
  ProductApprovalRequest,
  ProductStatusHistory,
  ProductUnit,
  QuantityPriceSlab,
  StockMovement,
  WholesalePriceHistory,
  WholesalePriceSchedule,
} from '../../models/Catalog.js';
import { CatalogueSettings, CatalogTaxonomy } from '../../models/EnterpriseGovernance.js';
import { Order } from '../../models/Orders.js';
import { AuditLog, SystemSetting } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import { WholesalerProductSettings } from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';
import {
  checkProductIdentityAvailability,
  expandedListingFieldsSchema,
  extractExpandedListingFields,
  syncWholesaleQuantitySlabs,
} from '../../services/productListingHelper.js';

const router = Router();

const VALID_PRODUCT_UNITS = [
  'piece',
  'kg',
  'g',
  'mg',
  'l',
  'ml',
  'pack',
  'box',
  'carton',
  'bag',
  'dozen',
  'bottle',
  'packet',
  'quintal',
  'metric_ton',
] as const;

export interface AuthorizedGstCategory {
  code: string;
  label: string;
  ratePct: number;
  gstBps: number;
}

const DEFAULT_GST_CATEGORIES: AuthorizedGstCategory[] = [
  { code: 'GST_0', label: 'GST 0% (Essential / Exempt)', ratePct: 0, gstBps: 0 },
  { code: 'GST_5', label: 'GST 5% (Staple Groceries & Spices)', ratePct: 5, gstBps: 500 },
  { code: 'GST_12', label: 'GST 12% (Processed Foods & Ghee)', ratePct: 12, gstBps: 1200 },
  { code: 'GST_18', label: 'GST 18% (Packaged Beverages, Hygiene & FMCG)', ratePct: 18, gstBps: 1800 },
  { code: 'GST_28', label: 'GST 28% (Aerated & Luxury FMCG)', ratePct: 28, gstBps: 2800 },
];

function sanitizePlainOrRichText(raw?: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .trim();
}

function validateImageUrls(images: string[], maxImages: number): string[] {
  const cleaned: string[] = [];
  for (const raw of images) {
    const url = String(raw || '').trim();
    if (!url) continue;
    if (/^(blob:|data:|file:)/i.test(url)) {
      throw new AppError(400, 'Temporary local browser URLs are not permitted. Upload images via the storage uploader.', 'INVALID_IMAGE_URL', { field: 'images' });
    }
    if (!/^(\/uploads\/|\/images\/|\/api\/cms\/media\/|https?:\/\/)/i.test(url)) {
      throw new AppError(400, `Unsupported image URL reference: ${url}`, 'INVALID_IMAGE_URL', { field: 'images' });
    }
    if (!cleaned.includes(url)) cleaned.push(url);
  }
  if (cleaned.length > maxImages) {
    throw new AppError(400, `Maximum ${maxImages} images allowed per product`, 'IMAGE_LIMIT_EXCEEDED', { field: 'images' });
  }
  return cleaned;
}

function validateBarcodeFormat(raw?: string): string | undefined {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return undefined;
  if (!/^[A-Za-z0-9-]{4,32}$/.test(trimmed)) {
    throw new AppError(
      400,
      'Barcode must be 4-32 alphanumeric characters (e.g., EAN-8, EAN-13, UPC-A, or Code128)',
      'INVALID_BARCODE',
      { field: 'barcode' }
    );
  }
  return trimmed;
}

function computeExpiryInfo(params: {
  hasExpiry: boolean;
  manufacturingDateRaw?: string | Date | null;
  expiryDateRaw?: string | Date | null;
  shelfLifeDaysRaw?: number;
  nearExpiryAlertDays: number;
}): {
  hasExpiry: boolean;
  manufacturingDate?: Date;
  expiryDate?: Date;
  shelfLifeDays?: number;
  expiryTrackingStatus: 'none' | 'active' | 'near_expiry' | 'expired';
} {
  if (!params.hasExpiry && !params.expiryDateRaw) {
    return {
      hasExpiry: false,
      manufacturingDate: params.manufacturingDateRaw ? new Date(params.manufacturingDateRaw) : undefined,
      expiryDate: undefined,
      shelfLifeDays: params.shelfLifeDaysRaw,
      expiryTrackingStatus: 'none',
    };
  }

  let mfg: Date | undefined;
  if (params.manufacturingDateRaw) {
    mfg = new Date(params.manufacturingDateRaw);
    if (Number.isNaN(mfg.getTime())) {
      throw new AppError(400, 'Invalid manufacturing date', 'INVALID_MANUFACTURING_DATE', { field: 'manufacturingDate' });
    }
  }

  if (!params.expiryDateRaw) {
    throw new AppError(400, 'Expiry date is required when expiry tracking is enabled', 'EXPIRY_DATE_REQUIRED', { field: 'expiryDate' });
  }
  const exp = new Date(params.expiryDateRaw);
  if (Number.isNaN(exp.getTime())) {
    throw new AppError(400, 'Invalid expiry date format', 'INVALID_EXPIRY_DATE', { field: 'expiryDate' });
  }

  if (mfg && exp.getTime() <= mfg.getTime()) {
    throw new AppError(400, 'Expiry date cannot be earlier than or equal to manufacturing date', 'EXPIRY_BEFORE_MFG', { field: 'expiryDate' });
  }

  const now = Date.now();
  const nearCutoff = now + params.nearExpiryAlertDays * 86400000;
  const expiryTrackingStatus: 'active' | 'near_expiry' | 'expired' =
    exp.getTime() <= now ? 'expired' : exp.getTime() <= nearCutoff ? 'near_expiry' : 'active';

  const shelfLifeDays =
    params.shelfLifeDaysRaw ??
    (mfg ? Math.max(1, Math.round((exp.getTime() - mfg.getTime()) / 86400000)) : undefined);

  return {
    hasExpiry: true,
    manufacturingDate: mfg,
    expiryDate: exp,
    shelfLifeDays,
    expiryTrackingStatus,
  };
}

async function getProductSettingsDoc(wholesalerId: Types.ObjectId) {
  return WholesalerProductSettings.findOneAndUpdate(
    { wholesalerId },
    { $setOnInsert: { wholesalerId } },
    { upsert: true, new: true }
  );
}

async function getAuthorizedGstCategories(): Promise<{
  gstEnabled: boolean;
  defaultGstBps: number;
  categories: AuthorizedGstCategory[];
}> {
  const [taxDoc, catSettings] = await Promise.all([
    SystemSetting.findOne({ section: 'tax' }).lean(),
    CatalogueSettings.findOne({ key: 'default' }).lean(),
  ]);
  const taxVal = (taxDoc?.value || {}) as {
    gstEnabled?: boolean;
    defaultGstBps?: number;
    gstCategories?: AuthorizedGstCategory[];
  };
  const categories =
    Array.isArray(taxVal.gstCategories) && taxVal.gstCategories.length > 0
      ? taxVal.gstCategories
      : DEFAULT_GST_CATEGORIES;
  return {
    gstEnabled: taxVal.gstEnabled ?? true,
    defaultGstBps: taxVal.defaultGstBps ?? catSettings?.defaultGstBps ?? 500,
    categories,
  };
}

async function notifyAdminsForApproval(params: {
  title: string;
  message: string;
  requestId: string;
  productId: string;
}) {
  const admins = await User.find({
    status: 'active',
    roles: { $in: ['super_admin', 'admin'] },
  })
    .select('_id')
    .limit(10)
    .lean();
  for (const adm of admins) {
    await notificationService
      .dispatch({
        userId: String(adm._id),
        event: 'WHOLESALER_PRODUCT_SUBMITTED',
        title: params.title,
        message: params.message,
        channels: ['in_app'],
        metadata: { approvalRequestId: params.requestId, productId: params.productId },
      })
      .catch(() => {});
  }
}

async function dispatchStockAndExpiryAlerts(params: {
  userId: string;
  wholesalerId: string;
  productId: string;
  productName: string;
  sku: string;
  availableStock: number;
  lowStockThreshold: number;
  expiryTrackingStatus?: string;
}) {
  if (params.availableStock <= 0) {
    await notificationService
      .dispatch({
        userId: params.userId,
        event: 'PRODUCT_OUT_OF_STOCK',
        title: `Out of Stock: ${params.productName}`,
        titleHi: `स्टॉक समाप्त: ${params.productName}`,
        message: `SKU ${params.sku} has 0 available stock and is marked Out of Stock.`,
        channels: ['in_app'],
        metadata: { productId: params.productId, sku: params.sku },
      })
      .catch(() => {});
    await publishDomainEvent({
      eventType: 'PRODUCT_OUT_OF_STOCK',
      aggregateType: 'Product',
      aggregateId: params.productId,
      targetUserIds: [params.userId],
      targetRoles: ['wholesaler', 'super_admin'],
      payload: { wholesalerId: params.wholesalerId, productId: params.productId, sku: params.sku },
    }).catch(() => {});
  } else if (params.availableStock <= params.lowStockThreshold) {
    await notificationService
      .dispatch({
        userId: params.userId,
        event: 'LOW_STOCK_DETECTED',
        title: `Low Stock Alert: ${params.productName}`,
        titleHi: `कम स्टॉक अलर्ट: ${params.productName}`,
        message: `SKU ${params.sku} is low (${params.availableStock} units left, threshold ${params.lowStockThreshold}).`,
        channels: ['in_app'],
        metadata: { productId: params.productId, availableStock: params.availableStock },
      })
      .catch(() => {});
    await publishDomainEvent({
      eventType: 'LOW_STOCK_DETECTED',
      aggregateType: 'Product',
      aggregateId: params.productId,
      targetUserIds: [params.userId],
      targetRoles: ['wholesaler', 'super_admin'],
      payload: { wholesalerId: params.wholesalerId, productId: params.productId, availableStock: params.availableStock },
    }).catch(() => {});
  }

  if (params.expiryTrackingStatus === 'near_expiry' || params.expiryTrackingStatus === 'expired') {
    await notificationService
      .dispatch({
        userId: params.userId,
        event: 'PRODUCT_EXPIRY_ALERT',
        title:
          params.expiryTrackingStatus === 'expired'
            ? `Expired Product Alert: ${params.productName}`
            : `Near-Expiry Alert: ${params.productName}`,
        message:
          params.expiryTrackingStatus === 'expired'
            ? `Batch for ${params.productName} (${params.sku}) has expired.`
            : `Batch for ${params.productName} (${params.sku}) is approaching expiry.`,
        channels: ['in_app'],
        metadata: { productId: params.productId, expiryTrackingStatus: params.expiryTrackingStatus },
      })
      .catch(() => {});
    await publishDomainEvent({
      eventType: 'PRODUCT_EXPIRY_ALERT',
      aggregateType: 'Product',
      aggregateId: params.productId,
      targetUserIds: [params.userId],
      targetRoles: ['wholesaler', 'super_admin'],
      payload: {
        wholesalerId: params.wholesalerId,
        productId: params.productId,
        expiryTrackingStatus: params.expiryTrackingStatus,
      },
    }).catch(() => {});
  }
}

// 1. Dynamic Central Taxonomy, Classification, Tax & Warehouses Options
router.get(
  '/taxonomy-options',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [allCategories, taxonomies, gstInfo, warehouses, catSettings, settings] = await Promise.all([
      Category.find({ isActive: true, isVisible: { $ne: false } }).sort({ displayOrder: 1, name: 1 }).lean(),
      CatalogTaxonomy.find({
        isActive: true,
        $or: [{ kind: { $ne: 'brand' } }, { verificationStatus: { $ne: 'rejected' } }],
      })
        .sort({ displayOrder: 1, name: 1 })
        .lean(),
      getAuthorizedGstCategories(),
      WholesalerWarehouse.find({ wholesalerId: actor.wholesaler._id, isActive: true }).sort({ isPrimary: -1, name: 1 }).lean(),
      CatalogueSettings.findOne({ key: 'default' }).lean(),
      getProductSettingsDoc(actor.wholesaler._id),
    ]);

    const categories = allCategories.filter((c) => !c.parentCategoryId);
    const subcategories = allCategories.filter((c) => Boolean(c.parentCategoryId));

    return ok(res, {
      categories,
      subcategories,
      brands: taxonomies.filter((t) => t.kind === 'brand' && t.verificationStatus !== 'pending'),
      pendingBrands: taxonomies.filter((t) => t.kind === 'brand' && t.verificationStatus === 'pending'),
      units: taxonomies.filter((t) => t.kind === 'unit'),
      packagingTypes: taxonomies.filter((t) => t.kind === 'packaging'),
      attributes: taxonomies.filter((t) => t.kind === 'attribute'),
      gstCategories: gstInfo.categories,
      gstEnabled: gstInfo.gstEnabled,
      defaultGstBps: gstInfo.defaultGstBps,
      warehouses,
      catalogueSettings: {
        allowSellerCustomImages: catSettings?.allowSellerCustomImages ?? true,
        requireHsnForB2B: catSettings?.requireHsnForB2B ?? true,
        requireBarcodeForMaster: catSettings?.requireBarcodeForMaster ?? false,
        maxVariantsPerProduct: catSettings?.maxVariantsPerProduct ?? 25,
      },
      productSettings: settings,
    });
  })
);

router.get(
  '/validate-identity',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const result = await checkProductIdentityAvailability({
      sellerId: actor.wholesaler._id,
      title: req.query.title ? String(req.query.title) : undefined,
      sku: req.query.sku ? String(req.query.sku) : undefined,
      barcode: req.query.barcode ? String(req.query.barcode) : undefined,
      excludeProductId: req.query.excludeProductId ? String(req.query.excludeProductId) : undefined,
    });
    return ok(res, result);
  })
);

// 2. Wholesaler Product Settings
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getProductSettingsDoc(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.put(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      skuPrefix: z.string().trim().min(2).max(12).optional(),
      autoGenerateSku: z.boolean().optional(),
      defaultLowStockThreshold: z.number().int().min(1).max(10000).optional(),
      nearExpiryAlertDays: z.number().int().min(1).max(365).optional(),
      blockExpiredStockSale: z.boolean().optional(),
      requireReapprovalOnMajorEdit: z.boolean().optional(),
      maxImagesPerProduct: z.number().int().min(1).max(20).optional(),
      maxImageSizeMb: z.number().int().min(1).max(10).optional(),
      defaultDispatchHours: z.number().int().min(1).max(168).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const updates = { ...req.body, updatedBy: actor.actorId };
    if (updates.skuPrefix) updates.skuPrefix = updates.skuPrefix.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const settings = await WholesalerProductSettings.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      { $set: updates },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_PRODUCT_SETTINGS_UPDATED',
      resourceType: 'WholesalerProductSettings',
      resourceId: String(settings._id),
      details: req.body,
      req,
    });
    return ok(res, settings, 'Product settings updated');
  })
);

// 3. Global Product History & Audit Log
router.get(
  '/history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const productIds = await Product.distinct('_id', { sellerType: 'wholesaler', sellerId: actor.wholesaler._id });
    const [statusLogs, priceLogs, stockLogs] = await Promise.all([
      ProductStatusHistory.find({ productId: { $in: productIds } })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
      WholesalePriceHistory.find({ wholesalerId: actor.wholesaler._id })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
      StockMovement.find({ sellerId: actor.wholesaler._id })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
    ]);
    return ok(res, { statusLogs, priceLogs, stockLogs });
  })
);

// 4. All Product Variants Overview (across wholesaler catalog)
router.get(
  '/variants/all',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const products = await Product.find({
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
      'variants.0': { $exists: true },
    })
      .select('name sku brand unit packSize status approvalStatus variants masterProductId')
      .lean();
    const flatVariants = products.flatMap((p) =>
      (p.variants || []).map((v) => ({
        ...v,
        parentProductId: String(p._id),
        parentName: p.name,
        parentSku: p.sku,
        parentBrand: p.brand,
        parentStatus: p.status,
      }))
    );
    return ok(res, { productsWithVariants: products, variants: flatVariants });
  })
);

// 5. Authorized Brand Creation Request (goes to Admin verification without duplicates)
router.post(
  '/brand-request',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(80),
      manufacturerName: z.string().trim().optional(),
      description: z.string().trim().optional(),
      categoryIds: z.array(z.string()).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const cleanName = req.body.name.trim();
    const rx = new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const existing = await CatalogTaxonomy.findOne({ kind: 'brand', name: rx }).lean();
    if (existing) {
      throw new AppError(409, `Brand "${existing.name}" already exists (${existing.verificationStatus || 'verified'})`, 'DUPLICATE_BRAND');
    }
    const code = `BR_${cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 24)}_${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const validCatIds = req.body.categoryIds.filter((id: string) => Types.ObjectId.isValid(id));
    const brandDoc = await CatalogTaxonomy.create({
      kind: 'brand',
      code,
      name: cleanName,
      manufacturerName: req.body.manufacturerName,
      description: sanitizePlainOrRichText(req.body.description),
      assignedCategoryIds: validCatIds,
      verificationStatus: 'pending',
      isActive: true,
    });
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_BRAND_REQUESTED',
      resourceType: 'CatalogTaxonomy',
      resourceId: String(brandDoc._id),
      details: { name: brandDoc.name, code },
      req,
    });
    return ok(res, brandDoc, 'Brand request submitted for Admin verification', 201);
  })
);

// 6. List All Wholesaler Products with Filters, Pagination, Counts & Real-Time Inventory
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const search = req.query.search ? String(req.query.search).trim() : '';
    const statusParam = req.query.status ? String(req.query.status).trim() : '';
    const approvalFilter = req.query.approvalStatus ? String(req.query.approvalStatus).trim() : '';
    const stockFilter = req.query.stockFilter ? String(req.query.stockFilter).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId).trim() : '';
    const brand = req.query.brand ? String(req.query.brand).trim() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;
    const sortBy = String(req.query.sort || 'updated_desc');
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const baseFilter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: wId };
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      baseFilter.$or = [{ name: rx }, { sku: rx }, { barcode: rx }, { brand: rx }, { 'variants.sku': rx }];
    }
    if (categoryId && Types.ObjectId.isValid(categoryId)) baseFilter.categoryId = new Types.ObjectId(categoryId);
    if (brand) baseFilter.brand = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      baseFilter.createdAt = { ...(baseFilter.createdAt as object), $gte: fromDate };
    }
    if (toDate && !Number.isNaN(toDate.getTime())) {
      baseFilter.createdAt = { ...(baseFilter.createdAt as object), $lte: toDate };
    }
    if (approvalFilter && approvalFilter !== 'all') {
      baseFilter.approvalStatus = approvalFilter;
    }

    const allOwned = await Product.find(baseFilter)
      .populate('categoryId', 'name nameI18n slug')
      .populate('subcategoryId', 'name nameI18n slug')
      .populate('masterProductId', 'name sku barcode status')
      .populate('approvalRequestId', 'requestNumber status rejectionReason reviewedAt createdAt')
      .lean();

    const prodIds = allOwned.map((p) => p._id);
    const [invs, slabs, settings] = await Promise.all([
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId, productId: { $in: prodIds } }).lean(),
      QuantityPriceSlab.find({ wholesalerId: wId, productId: { $in: prodIds } }).sort({ minQty: 1 }).lean(),
      getProductSettingsDoc(wId),
    ]);
    const invMap = new Map(invs.map((i) => [String(i.productId), i]));
    const now = Date.now();
    const nearCutoff = now + settings.nearExpiryAlertDays * 86400000;

    const enriched = allOwned.map((p) => {
      const inv = invMap.get(String(p._id));
      const availableStock = inv?.availableStock ?? 0;
      const totalStock = inv?.totalStock ?? 0;
      const reservedStock = inv?.reservedStock ?? 0;
      const lowThreshold = inv?.lowStockThreshold ?? settings.defaultLowStockThreshold;
      const isOutOfStock = availableStock <= 0;
      const isLowStock = availableStock > 0 && availableStock <= lowThreshold;
      const effApproval =
        p.approvalStatus ||
        (p.moderationStatus === 'approved' ? 'approved' : p.moderationStatus === 'flagged' ? 'rejected' : 'pending_approval');

      let expStatus: 'none' | 'active' | 'near_expiry' | 'expired' = 'none';
      if (p.expiryDate) {
        const expMs = new Date(p.expiryDate).getTime();
        expStatus = expMs <= now ? 'expired' : expMs <= nearCutoff ? 'near_expiry' : 'active';
      }

      const effStatus =
        isOutOfStock && (p.status === 'active' || p.status === 'approved')
          ? 'out_of_stock'
          : p.status || (p.isActive ? 'active' : 'inactive');

      return {
        ...p,
        approvalStatus: effApproval,
        effectiveStatus: effStatus,
        expiryTrackingStatus: expStatus,
        availableStock,
        totalStock,
        reservedStock,
        lowStockThreshold: lowThreshold,
        isOutOfStock,
        isLowStock,
        inventory: inv || null,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      };
    });

    const counts = {
      all: enriched.length,
      pending_approval: enriched.filter((p) => ['pending', 'pending_approval', 'under_review', 'submitted'].includes(p.approvalStatus)).length,
      approved: enriched.filter((p) => p.approvalStatus === 'approved').length,
      rejected: enriched.filter((p) => p.approvalStatus === 'rejected' || p.effectiveStatus === 'rejected').length,
      draft: enriched.filter((p) => p.effectiveStatus === 'draft' || p.approvalStatus === 'draft').length,
      active: enriched.filter((p) => p.effectiveStatus === 'active' && p.isActive).length,
      inactive: enriched.filter((p) => p.effectiveStatus === 'inactive' || (!p.isActive && p.approvalStatus === 'approved' && !p.isOutOfStock)).length,
      out_of_stock: enriched.filter((p) => p.isOutOfStock || p.effectiveStatus === 'out_of_stock').length,
      variants: enriched.reduce((acc, p) => acc + (p.variants?.length || 0), 0),
    };

    let filtered = enriched;
    if (statusParam && statusParam !== 'all') {
      filtered = filtered.filter((p) => {
        if (statusParam === 'pending_approval') return ['pending', 'pending_approval', 'under_review', 'submitted'].includes(p.approvalStatus);
        if (statusParam === 'approved') return p.approvalStatus === 'approved';
        if (statusParam === 'rejected') return p.approvalStatus === 'rejected' || p.effectiveStatus === 'rejected';
        if (statusParam === 'draft') return p.effectiveStatus === 'draft' || p.approvalStatus === 'draft';
        if (statusParam === 'active') return p.effectiveStatus === 'active' && p.isActive;
        if (statusParam === 'inactive') return p.effectiveStatus === 'inactive' || (!p.isActive && p.approvalStatus === 'approved' && !p.isOutOfStock);
        if (statusParam === 'out_of_stock') return p.isOutOfStock || p.effectiveStatus === 'out_of_stock';
        return true;
      });
    }
    if (stockFilter === 'low') filtered = filtered.filter((p) => p.isLowStock);
    else if (stockFilter === 'out') filtered = filtered.filter((p) => p.isOutOfStock);
    else if (stockFilter === 'near_expiry') filtered = filtered.filter((p) => p.expiryTrackingStatus === 'near_expiry');
    else if (stockFilter === 'expired') filtered = filtered.filter((p) => p.expiryTrackingStatus === 'expired');

    filtered.sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
      if (sortBy === 'mrp_desc') return (b.mrpPaise || 0) - (a.mrpPaise || 0);
      if (sortBy === 'mrp_asc') return (a.mrpPaise || 0) - (b.mrpPaise || 0);
      if (sortBy === 'stock_asc') return a.availableStock - b.availableStock;
      const tb = new Date((b as { updatedAt?: Date }).updatedAt || 0).getTime();
      const ta = new Date((a as { updatedAt?: Date }).updatedAt || 0).getTime();
      return tb - ta;
    });

    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);
    return ok(res, { items, counts, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } });
  })
);

// 7. Create Wholesaler Product (all 17 sections + Master Catalogue + Atomic Inventory + Approval Workflow)
const productVariantInputSchema = z.object({
  variantId: z.string().optional(),
  label: z.string().trim().min(1).max(80),
  sku: z.string().trim().min(2).max(60),
  barcode: z.string().max(32).optional().or(z.literal('')),
  unit: z.enum(VALID_PRODUCT_UNITS).default('pack'),
  packSize: z.string().trim().min(1).max(60),
  packagingType: z.string().trim().optional(),
  colour: z.string().trim().max(60).optional(),
  size: z.string().trim().max(60).optional(),
  dimensions: z.string().trim().max(80).optional(),
  weight: z.string().trim().max(60).optional(),
  netQuantity: z.string().trim().max(60).optional(),
  packQty: z.number().int().min(1).optional(),
  attributes: z.record(z.string()).optional(),
  mrpPaise: z.number().int().positive(),
  wholesalePricePaise: z.number().int().positive(),
  moq: z.number().int().min(1).default(1),
  maxOrderQty: z.number().int().min(1).nullable().optional(),
  stockQty: z.number().int().min(0).default(0),
  batchNo: z.string().trim().optional(),
  manufacturingDate: z.string().optional().or(z.literal('')),
  expiryDate: z.string().optional().or(z.literal('')),
  imageUrl: z.string().optional(),
  additionalImages: z.array(z.string()).optional(),
  deliveryEligible: z.boolean().optional(),
  returnEligible: z.boolean().optional(),
  status: z.enum(['active', 'inactive', 'out_of_stock']).default('active'),
});

const createWholesalerProductSchema = z.object({
  masterProductId: z.string().optional().or(z.literal('')),
  name: z.string().trim().min(2, 'Product name must be at least 2 characters').max(150, 'Product name too long'),
  nameHi: z.string().trim().max(150).optional(),
  sku: z.string().trim().max(60).optional().or(z.literal('')),
  barcode: z.string().max(32).optional().or(z.literal('')),
  categoryId: z.string().min(1, 'Category is required'),
  subcategoryId: z.string().optional().or(z.literal('')),
  subcategory: z.string().optional(),
  brandId: z.string().optional().or(z.literal('')),
  brand: z.string().trim().min(1, 'Brand is required'),
  description: z.string().min(10, 'Description must be at least 10 characters').max(5000),
  images: z.array(z.string()).default([]),
  primaryImageIndex: z.number().int().min(0).default(0),
  unit: z.enum(VALID_PRODUCT_UNITS),
  packagingId: z.string().optional().or(z.literal('')),
  packagingType: z.string().trim().min(1, 'Packaging type is required'),
  packSize: z.string().trim().min(1, 'Pack size is required'),
  cartonQuantity: z.number().int().min(1).default(1),
  packagingDescription: z.string().trim().max(300).optional(),
  hsnCode: z.string().trim().max(20).optional(),
  gstCategoryCode: z.string().optional(),
  gstBps: z.number().int().min(0).max(2800).optional(),
  mrpPaise: z.number().int().positive('MRP must be a positive amount'),
  wholesalePricePaise: z.number().int().positive().optional(),
  bulkPricePaise: z.number().int().positive().optional(),
  moq: z.number().int().min(1, 'Minimum order quantity must be at least 1'),
  maxOrderQty: z.number().int().min(1).nullable().optional(),
  initialStock: z.number().int().min(0, 'Stock quantity cannot be negative'),
  lowStockThreshold: z.number().int().min(0).optional(),
  warehouseId: z.string().optional().or(z.literal('')),
  hasExpiry: z.boolean().default(false),
  manufacturingDate: z.string().optional().or(z.literal('')),
  expiryDate: z.string().optional().or(z.literal('')),
  shelfLifeDays: z.number().int().min(1).optional(),
  batchNo: z.string().trim().max(60).optional(),
  submitForApproval: z.boolean().default(false),
  status: z.enum(['draft', 'pending_approval']).optional(),
  attributes: z.record(z.string()).optional(),
  variants: z.array(productVariantInputSchema).default([]),
  slabs: z
    .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().positive().optional(), pricePaise: z.number().int().positive() }))
    .default([]),
  ...expandedListingFieldsSchema,
});

router.post(
  '/',
  authenticate,
  requireRole('wholesaler'),
  validate(createWholesalerProductSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const settings = await getProductSettingsDoc(w._id);
    const catSettings = await CatalogueSettings.findOne({ key: 'default' }).lean();

    // 1. Validate Master Product if adopted
    let master = null;
    if (req.body.masterProductId) {
      if (!Types.ObjectId.isValid(req.body.masterProductId)) {
        throw new AppError(400, 'Invalid masterProductId', 'INVALID_MASTER_PRODUCT', { field: 'masterProductId' });
      }
      master = await MasterProduct.findOne({
        _id: req.body.masterProductId,
        isActive: true,
        status: { $in: ['active', 'approved'] },
      }).lean();
      if (!master) {
        throw new AppError(404, 'Selected active Master Catalogue product not found', 'MASTER_PRODUCT_NOT_FOUND');
      }
    }

    // 2. Validate Category & matching Subcategory
    if (!Types.ObjectId.isValid(req.body.categoryId)) {
      throw new AppError(400, 'Select a valid active category', 'INVALID_CATEGORY', { field: 'categoryId' });
    }
    const category = await Category.findOne({ _id: req.body.categoryId, isActive: true }).lean();
    if (!category) throw new AppError(404, 'Selected category is inactive or does not exist', 'CATEGORY_NOT_FOUND', { field: 'categoryId' });

    let subcategoryDoc = null;
    if (req.body.subcategoryId) {
      if (!Types.ObjectId.isValid(req.body.subcategoryId)) {
        throw new AppError(400, 'Invalid subcategory', 'INVALID_SUBCATEGORY', { field: 'subcategoryId' });
      }
      subcategoryDoc = await Category.findOne({ _id: req.body.subcategoryId, isActive: true }).lean();
      if (!subcategoryDoc || String(subcategoryDoc.parentCategoryId || '') !== String(category._id)) {
        throw new AppError(400, 'Subcategory does not belong to the selected category', 'INVALID_SUBCATEGORY_HIERARCHY', {
          field: 'subcategoryId',
        });
      }
    }

    // 3. Validate Brand against Central Brand Management
    const cleanBrand = req.body.brand.trim();
    const brandRx = new RegExp(`^${cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const brandDoc = req.body.brandId && Types.ObjectId.isValid(req.body.brandId)
      ? await CatalogTaxonomy.findOne({ _id: req.body.brandId, kind: 'brand', isActive: true }).lean()
      : await CatalogTaxonomy.findOne({ kind: 'brand', name: brandRx, isActive: true }).lean();
    if (!brandDoc) {
      throw new AppError(
        400,
        `Brand "${cleanBrand}" is not in the active Master Brand directory. Select an existing brand or submit a Brand Request.`,
        'UNVERIFIED_BRAND',
        { field: 'brand' }
      );
    }

    // 4. Validate Unit & Packaging from Central Management
    const unitDoc = await CatalogTaxonomy.findOne({
      kind: 'unit',
      isActive: true,
      code: req.body.unit.toUpperCase(),
    }).lean();
    if (!unitDoc) {
      throw new AppError(400, `Unit "${req.body.unit}" is not active in Central Unit Management`, 'INVALID_UNIT', { field: 'unit' });
    }

    const pkgDoc = req.body.packagingId && Types.ObjectId.isValid(req.body.packagingId)
      ? await CatalogTaxonomy.findOne({ _id: req.body.packagingId, kind: 'packaging', isActive: true }).lean()
      : await CatalogTaxonomy.findOne({
          kind: 'packaging',
          isActive: true,
          name: new RegExp(`^${req.body.packagingType.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        }).lean();
    if (!pkgDoc) {
      throw new AppError(400, `Packaging type "${req.body.packagingType}" is not active in Central Packaging Management`, 'INVALID_PACKAGING', {
        field: 'packagingType',
      });
    }

    // 5. SKU uniqueness (or auto-generation) & Barcode rules
    const skuRaw = req.body.sku?.trim();
    const finalSku = (
      skuRaw ||
      `${settings.skuPrefix || 'WS'}-${cleanBrand.slice(0, 3).toUpperCase()}-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(10 + Math.random() * 89)}`
    ).toUpperCase();
    const dupSku = await Product.findOne({ sellerId: w._id, sku: new RegExp(`^${finalSku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).lean();
    if (dupSku) {
      throw new AppError(409, `SKU "${finalSku}" already exists in your wholesale catalog`, 'DUPLICATE_SKU', { field: 'sku' });
    }

    const cleanBarcode = validateBarcodeFormat(req.body.barcode);
    if (cleanBarcode) {
      const dupOwnBarcode = await Product.findOne({ sellerType: 'wholesaler', sellerId: w._id, barcode: cleanBarcode }).lean();
      if (dupOwnBarcode) {
        throw new AppError(409, `Barcode "${cleanBarcode}" is already assigned to your product "${dupOwnBarcode.name}"`, 'DUPLICATE_BARCODE', {
          field: 'barcode',
        });
      }
      const otherMaster = await MasterProduct.findOne({
        barcode: cleanBarcode,
        ...(master ? { _id: { $ne: master._id } } : {}),
      }).lean();
      if (otherMaster) {
        throw new AppError(
          409,
          `Barcode "${cleanBarcode}" belongs to Master Product "${otherMaster.name}". Select that Master Product instead.`,
          'BARCODE_MASTER_MISMATCH',
          { field: 'barcode', masterProductId: String(otherMaster._id) }
        );
      }
    } else if (catSettings?.requireBarcodeForMaster && !master) {
      throw new AppError(400, 'Barcode is required by platform catalogue settings', 'BARCODE_REQUIRED', { field: 'barcode' });
    }

    // 6. Validate GST Classification against Central Tax Settings
    const gstCfg = await getAuthorizedGstCategories();
    const matchedGst = gstCfg.categories.find(
      (g) =>
        (req.body.gstCategoryCode && g.code === req.body.gstCategoryCode) ||
        (typeof req.body.gstBps === 'number' && g.gstBps === req.body.gstBps)
    );
    if (!matchedGst) {
      throw new AppError(400, 'Selected GST category is not authorized in Central Admin Tax Settings', 'INVALID_GST_CATEGORY', {
        field: 'gstCategoryCode',
      });
    }

    // 7. Monetary, MOQ / MaxOrderQty & Images & Sanitised Description
    const mrpPaise = req.body.mrpPaise;
    const wholesalePricePaise = req.body.wholesalePricePaise ?? mrpPaise;
    if (wholesalePricePaise > mrpPaise) {
      throw new AppError(400, 'Wholesale price cannot exceed MRP', 'WHOLESALE_EXCEEDS_MRP', { field: 'wholesalePricePaise' });
    }
    if (typeof req.body.maxOrderQty === 'number' && req.body.maxOrderQty < req.body.moq) {
      throw new AppError(400, 'Maximum order quantity cannot be lower than minimum order quantity (MOQ)', 'MAX_LT_MOQ', {
        field: 'maxOrderQty',
      });
    }

    const sanitizedDesc = sanitizePlainOrRichText(req.body.description);
    if (sanitizedDesc.length < 10) {
      throw new AppError(400, 'Description must contain at least 10 characters of valid text', 'INVALID_DESCRIPTION', { field: 'description' });
    }

    let orderedImages = validateImageUrls(req.body.images || [], settings.maxImagesPerProduct);
    if (orderedImages.length > 1 && req.body.primaryImageIndex > 0 && req.body.primaryImageIndex < orderedImages.length) {
      const primary = orderedImages[req.body.primaryImageIndex];
      orderedImages = [primary, ...orderedImages.filter((_, idx) => idx !== req.body.primaryImageIndex)];
    }

    // 8. Expiry Information
    const expiryInfo = computeExpiryInfo({
      hasExpiry: Boolean(req.body.hasExpiry),
      manufacturingDateRaw: req.body.manufacturingDate,
      expiryDateRaw: req.body.expiryDate,
      shelfLifeDaysRaw: req.body.shelfLifeDays,
      nearExpiryAlertDays: settings.nearExpiryAlertDays,
    });

    // 9. Variants Duplicate & Validation
    const seenVariantSkus = new Set<string>([finalSku]);
    const sanitizedVariants = (req.body.variants || []).map((v: z.infer<typeof productVariantInputSchema>) => {
      const vSku = v.sku.trim().toUpperCase();
      if (seenVariantSkus.has(vSku)) {
        throw new AppError(409, `Duplicate variant SKU "${vSku}"`, 'DUPLICATE_VARIANT_SKU');
      }
      seenVariantSkus.add(vSku);
      if (v.wholesalePricePaise > v.mrpPaise) {
        throw new AppError(400, `Variant ${v.label}: wholesale price cannot exceed MRP`, 'WHOLESALE_EXCEEDS_MRP');
      }
      if (typeof v.maxOrderQty === 'number' && v.maxOrderQty < v.moq) {
        throw new AppError(400, `Variant ${v.label}: maximum order quantity cannot be less than MOQ`, 'MAX_LT_MOQ');
      }
      return {
        variantId: v.variantId || generateRef('VAR'),
        label: v.label,
        sku: vSku,
        barcode: validateBarcodeFormat(v.barcode),
        unit: v.unit,
        packSize: v.packSize,
        packagingType: v.packagingType || pkgDoc.name,
        colour: v.colour,
        size: v.size,
        dimensions: v.dimensions,
        weight: v.weight,
        netQuantity: v.netQuantity,
        packQty: v.packQty,
        attributes: v.attributes || {},
        mrpPaise: v.mrpPaise,
        wholesalePricePaise: v.wholesalePricePaise,
        moq: v.moq,
        maxOrderQty: v.maxOrderQty ?? null,
        stockQty: v.stockQty,
        batchNo: v.batchNo,
        manufacturingDate: v.manufacturingDate ? new Date(v.manufacturingDate) : undefined,
        expiryDate: v.expiryDate ? new Date(v.expiryDate) : undefined,
        imageUrl: v.imageUrl,
        additionalImages: v.additionalImages || [],
        deliveryEligible: v.deliveryEligible ?? true,
        returnEligible: v.returnEligible ?? true,
        status: v.stockQty <= 0 ? 'out_of_stock' : v.status,
      };
    });

    // Determine initial workflow state (never public until Admin approves)
    const shouldSubmit = Boolean(req.body.submitForApproval || req.body.status === 'pending_approval');
    const initialProductStatus = shouldSubmit ? 'pending_approval' : 'draft';
    const initialApprovalStatus = shouldSubmit ? 'pending_approval' : 'draft';
    const totalVariantStock = sanitizedVariants.reduce((sum: number, v: { stockQty: number }) => sum + v.stockQty, 0);
    const effectiveInitialStock = sanitizedVariants.length > 0 && req.body.initialStock === 0 ? totalVariantStock : req.body.initialStock;

    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const expandedWsFields = extractExpandedListingFields(req.body);
    const mediaSlotsWs = Array.isArray(expandedWsFields.mediaSlots) ? expandedWsFields.mediaSlots : [];
    delete expandedWsFields.mediaSlots;

    const product = await Product.create({
      ...expandedWsFields,
      masterProductId: master?._id,
      sellerType: 'wholesaler',
      sellerId: w._id,
      categoryId: category._id,
      subcategoryId: subcategoryDoc?._id,
      subcategory: subcategoryDoc?.name || req.body.subcategory,
      brandId: brandDoc._id,
      brand: brandDoc.name,
      name: req.body.name.trim(),
      nameI18n: { en: req.body.name.trim(), hi: req.body.nameHi || '' },
      slug,
      description: sanitizedDesc,
      sku: finalSku,
      barcode: cleanBarcode || master?.barcode,
      images: orderedImages.length ? orderedImages : master?.images || [],
      retailerImages: mediaSlotsWs,
      primaryImageUrl: (orderedImages[0] || master?.images?.[0]) ?? undefined,
      unit: req.body.unit as ProductUnit,
      packagingId: pkgDoc._id,
      packagingType: pkgDoc.name,
      packSize: req.body.packSize.trim(),
      cartonQuantity: req.body.cartonQuantity,
      packagingDescription: sanitizePlainOrRichText(req.body.packagingDescription),
      hsnCode: req.body.hsnCode?.trim() || master?.hsnCode,
      taxClass: matchedGst.label,
      gstCategoryCode: matchedGst.code,
      gstBps: matchedGst.gstBps,
      mrpPaise,
      sellingPricePaise: wholesalePricePaise,
      wholesalePricePaise,
      bulkPricePaise: req.body.bulkPricePaise,
      moq: req.body.moq,
      maxOrderQty: req.body.maxOrderQty ?? null,
      dispatchTimeHours: settings.defaultDispatchHours,
      hasExpiry: expiryInfo.hasExpiry,
      manufacturingDate: expiryInfo.manufacturingDate,
      expiryDate: expiryInfo.expiryDate,
      shelfLifeDays: expiryInfo.shelfLifeDays,
      batchNo: req.body.batchNo?.trim(),
      expiryTrackingStatus: expiryInfo.expiryTrackingStatus,
      attributes: req.body.attributes || master?.attributes || {},
      variants: sanitizedVariants,
      status: initialProductStatus,
      approvalStatus: initialApprovalStatus,
      submittedAt: shouldSubmit ? new Date() : undefined,
      isActive: false,
      moderationStatus: 'pending',
    });

    // Warehouse & Atomic Inventory creation
    const whDoc =
      req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId)
        ? await WholesalerWarehouse.findOne({ _id: req.body.warehouseId, wholesalerId: w._id }).lean()
        : await WholesalerWarehouse.findOne({ wholesalerId: w._id, isPrimary: true }).lean();

    const inv = await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      productId: product._id,
      totalStock: effectiveInitialStock,
      reservedStock: 0,
      availableStock: effectiveInitialStock,
      damagedStock: 0,
      lowStockThreshold: req.body.lowStockThreshold ?? settings.defaultLowStockThreshold,
      warehouseStocks: whDoc
        ? [{ warehouseId: whDoc._id, warehouseName: whDoc.name, qty: effectiveInitialStock }]
        : [],
      batches:
        effectiveInitialStock > 0
          ? [
              {
                batchNo: req.body.batchNo?.trim() || generateRef('BCH'),
                qty: effectiveInitialStock,
                warehouseId: whDoc?._id,
                expiryDate: expiryInfo.expiryDate,
                receivedAt: new Date(),
              },
            ]
          : [],
    });

    if (effectiveInitialStock > 0) {
      await StockMovement.create({
        inventoryId: inv._id,
        sellerId: w._id,
        productId: product._id,
        warehouseId: whDoc?._id,
        warehouseName: whDoc?.name || 'Primary Warehouse',
        type: 'stock_in',
        deltaQty: effectiveInitialStock,
        previousStock: 0,
        updatedStock: effectiveInitialStock,
        batchNo: req.body.batchNo?.trim(),
        expiryDate: expiryInfo.expiryDate,
        referenceType: 'ProductCreation',
        referenceId: product.sku,
        notes: 'Initial opening wholesale stock',
        createdBy: actor.actorId,
        staffMemberName: actor.actorName,
      });
    }

    if (req.body.slabs?.length) {
      await syncWholesaleQuantitySlabs({
        wholesalerId: w._id,
        productId: product._id,
        slabs: req.body.slabs,
        mrpPaise,
      });
    }

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'wholesale',
      previousPricePaise: 0,
      newPricePaise: wholesalePricePaise,
      reason: 'Initial wholesale listing',
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    let approvalReqDoc = null;
    if (shouldSubmit) {
      approvalReqDoc = await ProductApprovalRequest.create({
        requestNumber: generateRef('WPR'),
        requestedBy: actor.actorId,
        requesterRole: 'wholesaler',
        sellerType: 'wholesaler',
        sellerId: w._id,
        sellerName: w.companyName,
        name: product.name,
        nameHi: product.nameI18n?.hi || '',
        sku: product.sku,
        barcode: product.barcode,
        description: product.description,
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId,
        brand: product.brand,
        unit: product.unit,
        packSize: product.packSize,
        packagingType: product.packagingType,
        taxClass: product.taxClass,
        gstBps: product.gstBps,
        suggestedMrpPaise: product.mrpPaise,
        sellerPricePaise: wholesalePricePaise,
        wholesalePricePaise,
        initialStock: effectiveInitialStock,
        moq: product.moq,
        attributes: product.attributes,
        images: product.images,
        masterProductId: master?._id,
        status: 'pending',
        history: [
          {
            action: 'SUBMITTED',
            notes: `Wholesale product submitted by ${actor.actorName}`,
            actorId: actor.actorId,
            timestamp: new Date(),
          },
        ],
      });
      product.approvalRequestId = approvalReqDoc._id;
      await product.save();

      await notifyAdminsForApproval({
        title: `New Wholesale Product Approval: ${product.name}`,
        message: `${w.companyName} submitted "${product.name}" (SKU ${product.sku}) for review.`,
        requestId: String(approvalReqDoc._id),
        productId: String(product._id),
      });
    }

    await ProductStatusHistory.create({
      productId: product._id,
      masterProductId: master?._id,
      newStatus: product.status || 'draft',
      newApprovalStatus: product.approvalStatus,
      reason: shouldSubmit ? 'Submitted for Admin approval' : 'Saved as draft',
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: shouldSubmit ? 'WHOLESALER_PRODUCT_SUBMITTED' : 'WHOLESALER_PRODUCT_DRAFT_CREATED',
      resourceType: 'Product',
      resourceId: String(product._id),
      details: { sku: product.sku, status: product.status },
      req,
    });

    await publishDomainEvent({
      eventType: shouldSubmit ? 'WHOLESALER_PRODUCT_SUBMITTED' : 'WHOLESALER_PRODUCT_CREATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetUserIds: [String(w.ownerId)],
      targetRoles: ['wholesaler', 'super_admin', 'admin'],
      payload: { wholesalerId: String(w._id), productId: String(product._id), sku: product.sku, status: product.status },
    });

    await dispatchStockAndExpiryAlerts({
      userId: String(w.ownerId),
      wholesalerId: String(w._id),
      productId: String(product._id),
      productName: product.name,
      sku: product.sku,
      availableStock: effectiveInitialStock,
      lowStockThreshold: inv.lowStockThreshold,
      expiryTrackingStatus: expiryInfo.expiryTrackingStatus,
    });

    return ok(
      res,
      { product, inventory: inv, approvalRequest: approvalReqDoc },
      shouldSubmit ? 'Product submitted for Admin approval' : 'Product saved as draft',
      201
    );
  })
);

// 8. Submit Draft or Rejected Product for Admin Approval / Resubmission
router.post(
  '/:id/submit',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ notes: z.string().trim().max(400).optional() }).default({})),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    if (product.approvalStatus === 'pending_approval' || product.approvalStatus === 'under_review') {
      throw new AppError(409, 'Product is already pending Admin review', 'ALREADY_PENDING');
    }
    const inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id }).lean();
    const prevStatus = product.status;
    const prevApproval = product.approvalStatus;
    const isResubmission = prevApproval === 'rejected' || prevStatus === 'rejected';

    product.status = 'pending_approval';
    product.approvalStatus = 'pending_approval';
    product.moderationStatus = 'pending';
    product.isActive = false;
    product.rejectionReason = undefined;
    product.submittedAt = new Date();

    let approvalReq = product.approvalRequestId
      ? await ProductApprovalRequest.findById(product.approvalRequestId)
      : null;

    if (approvalReq) {
      approvalReq.status = 'pending';
      approvalReq.name = product.name;
      approvalReq.sku = product.sku;
      approvalReq.barcode = product.barcode;
      approvalReq.description = product.description;
      approvalReq.categoryId = product.categoryId;
      approvalReq.subcategoryId = product.subcategoryId;
      approvalReq.brand = product.brand;
      approvalReq.unit = product.unit;
      approvalReq.packSize = product.packSize;
      approvalReq.packagingType = product.packagingType;
      approvalReq.taxClass = product.taxClass;
      approvalReq.gstBps = product.gstBps;
      approvalReq.suggestedMrpPaise = product.mrpPaise;
      approvalReq.sellerPricePaise = product.wholesalePricePaise ?? product.sellingPricePaise;
      approvalReq.wholesalePricePaise = product.wholesalePricePaise;
      approvalReq.images = product.images;
      approvalReq.rejectionReason = undefined;
      approvalReq.history.push({
        action: isResubmission ? 'RESUBMITTED' : 'SUBMITTED',
        notes: req.body.notes || (isResubmission ? 'Corrected & resubmitted for Admin review' : 'Submitted for Admin approval'),
        actorId: actor.actorId,
        timestamp: new Date(),
      });
      await approvalReq.save();
    } else {
      approvalReq = await ProductApprovalRequest.create({
        requestNumber: generateRef('WPR'),
        requestedBy: actor.actorId,
        requesterRole: 'wholesaler',
        sellerType: 'wholesaler',
        sellerId: w._id,
        sellerName: w.companyName,
        name: product.name,
        nameHi: product.nameI18n?.hi || '',
        sku: product.sku,
        barcode: product.barcode,
        description: product.description,
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId,
        brand: product.brand,
        unit: product.unit,
        packSize: product.packSize,
        packagingType: product.packagingType,
        taxClass: product.taxClass,
        gstBps: product.gstBps,
        suggestedMrpPaise: product.mrpPaise,
        sellerPricePaise: product.wholesalePricePaise ?? product.sellingPricePaise,
        wholesalePricePaise: product.wholesalePricePaise,
        initialStock: inv?.availableStock ?? 0,
        moq: product.moq,
        images: product.images,
        masterProductId: product.masterProductId,
        status: 'pending',
        history: [
          {
            action: isResubmission ? 'RESUBMITTED' : 'SUBMITTED',
            notes: req.body.notes || 'Submitted for Admin approval',
            actorId: actor.actorId,
            timestamp: new Date(),
          },
        ],
      });
      product.approvalRequestId = approvalReq._id;
    }

    await product.save();

    await ProductStatusHistory.create({
      productId: product._id,
      previousStatus: prevStatus,
      newStatus: 'pending_approval',
      previousApprovalStatus: prevApproval,
      newApprovalStatus: 'pending_approval',
      reason: req.body.notes || (isResubmission ? 'Resubmitted after rejection' : 'Submitted for Admin approval'),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(w.ownerId),
        event: isResubmission ? 'PRODUCT_RESUBMITTED' : 'PRODUCT_SUBMITTED',
        title: `${isResubmission ? 'Product Resubmitted' : 'Product Submitted'}: ${product.name}`,
        message: `"${product.name}" (${product.sku}) is now pending Admin approval.`,
        channels: ['in_app'],
        metadata: { productId: String(product._id), requestNumber: approvalReq.requestNumber },
      })
      .catch(() => {});

    await notifyAdminsForApproval({
      title: `${isResubmission ? 'Product Resubmitted' : 'New Approval Request'}: ${product.name}`,
      message: `${w.companyName} ${isResubmission ? 'resubmitted' : 'submitted'} "${product.name}" (${approvalReq.requestNumber}).`,
      requestId: String(approvalReq._id),
      productId: String(product._id),
    });

    await publishDomainEvent({
      eventType: 'WHOLESALER_PRODUCT_SUBMITTED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetUserIds: [String(w.ownerId)],
      targetRoles: ['wholesaler', 'super_admin', 'admin'],
      payload: { wholesalerId: String(w._id), productId: String(product._id), status: 'pending_approval' },
    });

    return ok(res, { product, approvalRequest: approvalReq }, 'Product submitted for Admin review');
  })
);

// 9. Get Single Wholesaler Product Detail
router.get(
  '/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    if (!Types.ObjectId.isValid(String(req.params.id || ''))) throw new AppError(400, 'Invalid product ID', 'INVALID_ID');
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .populate('categoryId', 'name nameI18n slug')
      .populate('subcategoryId', 'name nameI18n slug')
      .populate('masterProductId', 'name sku barcode status images')
      .populate('approvalRequestId')
      .lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const [inventory, slabs, schedules, statusHistory, priceHistory, movements] = await Promise.all([
      Inventory.findOne({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, productId: product._id }).lean(),
      QuantityPriceSlab.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ minQty: 1 }).lean(),
      WholesalePriceSchedule.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ startsAt: -1 }).lean(),
      ProductStatusHistory.find({ productId: product._id }).sort({ createdAt: -1 }).limit(30).lean(),
      WholesalePriceHistory.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ createdAt: -1 }).limit(30).lean(),
      StockMovement.find({ sellerId: actor.wholesaler._id, productId: product._id }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    return ok(res, { product, inventory, slabs, schedules, statusHistory, priceHistory, movements });
  })
);

// 10. Edit Wholesaler Product (supports PUT and PATCH, enforces reapproval on major edits & historical preservation)
const updateWholesalerProductSchema = createWholesalerProductSchema.partial().extend({
  totalStock: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).optional(),
  stockAdjustmentNotes: z.string().max(300).optional(),
  dispatchTimeHours: z.number().int().min(1).max(168).optional(),
  isActive: z.boolean().optional(),
});

async function handleUpdateWholesalerProduct(req: AuthenticatedRequest, res: Response) {
  const actor = await resolveApprovedWholesalerActor(req, 'edit');
  const w = actor.wholesaler;
  const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
  if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  const settings = await getProductSettingsDoc(w._id);
  const prevStatus = product.status;
  const prevApproval = product.approvalStatus;
  const prevPrice = product.wholesalePricePaise ?? product.sellingPricePaise;

  let majorIdentityChanged = false;

  if (req.body.sku) {
    const cleanSku = req.body.sku.trim().toUpperCase();
    if (cleanSku !== product.sku.toUpperCase()) {
      const dup = await Product.findOne({
        sellerId: w._id,
        _id: { $ne: product._id },
        sku: new RegExp(`^${cleanSku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
      }).lean();
      if (dup) throw new AppError(409, `SKU "${cleanSku}" already exists`, 'DUPLICATE_SKU', { field: 'sku' });
      product.sku = cleanSku;
    }
  }

  if (req.body.barcode !== undefined) {
    const bc = validateBarcodeFormat(req.body.barcode);
    if (bc && bc !== product.barcode) {
      const dupBc = await Product.findOne({ sellerType: 'wholesaler', sellerId: w._id, _id: { $ne: product._id }, barcode: bc }).lean();
      if (dupBc) throw new AppError(409, `Barcode "${bc}" already used on "${dupBc.name}"`, 'DUPLICATE_BARCODE', { field: 'barcode' });
      majorIdentityChanged = true;
    }
    product.barcode = bc;
  }

  if (req.body.name) {
    const cleanName = req.body.name.trim();
    if (cleanName !== product.name) majorIdentityChanged = true;
    product.name = cleanName;
    product.nameI18n = { en: cleanName, hi: req.body.nameHi ?? product.nameI18n?.hi ?? '' };
  }

  if (req.body.categoryId && req.body.categoryId !== String(product.categoryId)) {
    const cat = await Category.findOne({ _id: req.body.categoryId, isActive: true }).lean();
    if (!cat) throw new AppError(404, 'Active category not found', 'CATEGORY_NOT_FOUND', { field: 'categoryId' });
    product.categoryId = cat._id;
    majorIdentityChanged = true;
    if (!req.body.subcategoryId) {
      product.subcategoryId = undefined;
      product.subcategory = undefined;
    }
  }

  if (req.body.subcategoryId !== undefined) {
    if (!req.body.subcategoryId) {
      product.subcategoryId = undefined;
      product.subcategory = undefined;
    } else {
      const sub = await Category.findOne({ _id: req.body.subcategoryId, isActive: true }).lean();
      if (!sub || String(sub.parentCategoryId || '') !== String(product.categoryId)) {
        throw new AppError(400, 'Subcategory does not belong to selected category', 'INVALID_SUBCATEGORY_HIERARCHY', {
          field: 'subcategoryId',
        });
      }
      if (String(product.subcategoryId || '') !== String(sub._id)) majorIdentityChanged = true;
      product.subcategoryId = sub._id;
      product.subcategory = sub.name;
    }
  }

  if (req.body.brand) {
    const cleanBrand = req.body.brand.trim();
    const bDoc = await CatalogTaxonomy.findOne({
      kind: 'brand',
      isActive: true,
      name: new RegExp(`^${cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    }).lean();
    if (!bDoc) throw new AppError(400, `Brand "${cleanBrand}" not found in verified Brand catalog`, 'UNVERIFIED_BRAND');
    if (bDoc.name !== product.brand) majorIdentityChanged = true;
    product.brandId = bDoc._id;
    product.brand = bDoc.name;
  }

  if (req.body.description !== undefined) {
    const desc = sanitizePlainOrRichText(req.body.description);
    if (desc.length < 10) throw new AppError(400, 'Description must be at least 10 characters', 'INVALID_DESCRIPTION');
    product.description = desc;
  }

  if (req.body.images !== undefined) {
    let imgs = validateImageUrls(req.body.images, settings.maxImagesPerProduct);
    if (imgs.length > 1 && typeof req.body.primaryImageIndex === 'number' && req.body.primaryImageIndex > 0 && req.body.primaryImageIndex < imgs.length) {
      const pImg = imgs[req.body.primaryImageIndex];
      imgs = [pImg, ...imgs.filter((_, i) => i !== req.body.primaryImageIndex)];
    }
    product.images = imgs;
    product.primaryImageUrl = imgs[0];
  }

  if (req.body.unit) {
    const uDoc = await CatalogTaxonomy.findOne({ kind: 'unit', isActive: true, code: req.body.unit.toUpperCase() }).lean();
    if (!uDoc) throw new AppError(400, 'Selected unit is not active', 'INVALID_UNIT');
    if (req.body.unit !== product.unit) majorIdentityChanged = true;
    product.unit = req.body.unit as ProductUnit;
  }

  if (req.body.packagingType) {
    const pkDoc = await CatalogTaxonomy.findOne({
      kind: 'packaging',
      isActive: true,
      name: new RegExp(`^${req.body.packagingType.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    }).lean();
    if (!pkDoc) throw new AppError(400, 'Selected packaging type is not active', 'INVALID_PACKAGING');
    product.packagingId = pkDoc._id;
    product.packagingType = pkDoc.name;
  }
  if (req.body.packSize) product.packSize = req.body.packSize.trim();
  if (req.body.cartonQuantity !== undefined) product.cartonQuantity = req.body.cartonQuantity;
  if (req.body.packagingDescription !== undefined) product.packagingDescription = sanitizePlainOrRichText(req.body.packagingDescription);
  if (req.body.hsnCode !== undefined) product.hsnCode = req.body.hsnCode.trim();

  if (req.body.gstCategoryCode !== undefined || req.body.gstBps !== undefined) {
    const gstCfg = await getAuthorizedGstCategories();
    const matchedGst = gstCfg.categories.find(
      (g) =>
        (req.body.gstCategoryCode && g.code === req.body.gstCategoryCode) ||
        (typeof req.body.gstBps === 'number' && g.gstBps === req.body.gstBps)
    );
    if (!matchedGst) throw new AppError(400, 'Invalid GST category classification', 'INVALID_GST_CATEGORY');
    if (matchedGst.code !== product.gstCategoryCode) majorIdentityChanged = true;
    product.gstCategoryCode = matchedGst.code;
    product.gstBps = matchedGst.gstBps;
    product.taxClass = matchedGst.label;
  }

  if (req.body.mrpPaise !== undefined) product.mrpPaise = req.body.mrpPaise;
  if (req.body.wholesalePricePaise !== undefined) {
    if (req.body.wholesalePricePaise > product.mrpPaise) {
      throw new AppError(400, 'Wholesale price cannot exceed MRP', 'WHOLESALE_EXCEEDS_MRP');
    }
    product.wholesalePricePaise = req.body.wholesalePricePaise;
    product.sellingPricePaise = req.body.wholesalePricePaise;
  }
  if (req.body.bulkPricePaise !== undefined) product.bulkPricePaise = req.body.bulkPricePaise;
  if (req.body.moq !== undefined) product.moq = req.body.moq;
  if (req.body.maxOrderQty !== undefined) product.maxOrderQty = req.body.maxOrderQty;
  if (typeof product.maxOrderQty === 'number' && product.maxOrderQty < product.moq) {
    throw new AppError(400, 'Maximum order quantity cannot be lower than MOQ', 'MAX_LT_MOQ');
  }
  if (req.body.dispatchTimeHours !== undefined) product.dispatchTimeHours = req.body.dispatchTimeHours;
  if (req.body.attributes !== undefined) product.attributes = req.body.attributes;

  if (req.body.hasExpiry !== undefined || req.body.expiryDate !== undefined || req.body.manufacturingDate !== undefined) {
    const exp = computeExpiryInfo({
      hasExpiry: req.body.hasExpiry ?? Boolean(req.body.expiryDate || product.hasExpiry),
      manufacturingDateRaw: req.body.manufacturingDate !== undefined ? req.body.manufacturingDate : product.manufacturingDate,
      expiryDateRaw: req.body.expiryDate !== undefined ? req.body.expiryDate : product.expiryDate,
      shelfLifeDaysRaw: req.body.shelfLifeDays ?? product.shelfLifeDays,
      nearExpiryAlertDays: settings.nearExpiryAlertDays,
    });
    product.hasExpiry = exp.hasExpiry;
    product.manufacturingDate = exp.manufacturingDate;
    product.expiryDate = exp.expiryDate;
    product.shelfLifeDays = exp.shelfLifeDays;
    product.expiryTrackingStatus = exp.expiryTrackingStatus;
  }
  if (req.body.batchNo !== undefined) product.batchNo = req.body.batchNo.trim();

  const expandedWsUpdate = extractExpandedListingFields(req.body);
  if (Array.isArray(expandedWsUpdate.mediaSlots)) {
    product.retailerImages = expandedWsUpdate.mediaSlots;
    delete expandedWsUpdate.mediaSlots;
  }
  Object.assign(product, expandedWsUpdate);

  if (Array.isArray(req.body.variants) && req.body.variants.length > 0) {
    product.variants = req.body.variants.map((v: z.infer<typeof productVariantInputSchema>) => ({
      variantId: v.variantId || generateRef('VAR'),
      label: v.label,
      sku: v.sku.trim().toUpperCase(),
      barcode: validateBarcodeFormat(v.barcode),
      unit: v.unit,
      packSize: v.packSize,
      packagingType: v.packagingType || product.packagingType,
      colour: v.colour,
      size: v.size,
      dimensions: v.dimensions,
      weight: v.weight,
      netQuantity: v.netQuantity,
      packQty: v.packQty,
      attributes: v.attributes || {},
      mrpPaise: v.mrpPaise,
      wholesalePricePaise: v.wholesalePricePaise,
      moq: v.moq,
      maxOrderQty: v.maxOrderQty ?? null,
      stockQty: v.stockQty,
      batchNo: v.batchNo,
      manufacturingDate: v.manufacturingDate ? new Date(v.manufacturingDate) : undefined,
      expiryDate: v.expiryDate ? new Date(v.expiryDate) : undefined,
      imageUrl: v.imageUrl,
      additionalImages: v.additionalImages || [],
      deliveryEligible: v.deliveryEligible ?? true,
      returnEligible: v.returnEligible ?? true,
      status: v.stockQty <= 0 ? 'out_of_stock' : v.status,
    }));
  }

  if (Array.isArray(req.body.slabs)) {
    await syncWholesaleQuantitySlabs({
      wholesalerId: w._id,
      productId: product._id,
      slabs: req.body.slabs,
      mrpPaise: product.mrpPaise,
    });
  }

  // Enforce Reapproval rule when an approved listing undergoes core identity edits
  const wasApproved = prevApproval === 'approved' || product.moderationStatus === 'approved';
  let reapprovalTriggered = false;
  if (wasApproved && majorIdentityChanged && settings.requireReapprovalOnMajorEdit) {
    product.status = 'pending_approval';
    product.approvalStatus = 'pending_approval';
    product.moderationStatus = 'pending';
    product.isActive = false;
    product.submittedAt = new Date();
    reapprovalTriggered = true;

    await ProductApprovalRequest.findOneAndUpdate(
      product.approvalRequestId ? { _id: product.approvalRequestId } : { sellerId: w._id, sku: product.sku },
      {
        $set: {
          status: 'pending',
          name: product.name,
          brand: product.brand,
          categoryId: product.categoryId,
          subcategoryId: product.subcategoryId,
          unit: product.unit,
          taxClass: product.taxClass,
          gstBps: product.gstBps,
          suggestedMrpPaise: product.mrpPaise,
          sellerPricePaise: product.wholesalePricePaise ?? product.sellingPricePaise,
          images: product.images,
        },
        $push: {
          history: {
            action: 'REAPPROVAL_REQUIRED_AFTER_EDIT',
            notes: 'Major product identity attributes updated; queued for Admin re-verification.',
            actorId: actor.actorId,
            timestamp: new Date(),
          },
        },
      },
      { upsert: true }
    );
  } else if (typeof req.body.isActive === 'boolean' && wasApproved) {
    product.isActive = req.body.isActive;
    product.status = req.body.isActive ? 'active' : 'inactive';
  }

  await product.save();

  // Optional inventory sync if totalStock or lowStockThreshold provided during edit
  let inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id });
  if (inv && (req.body.totalStock !== undefined || req.body.lowStockThreshold !== undefined)) {
    const prevStock = inv.totalStock;
    if (req.body.totalStock !== undefined) {
      if (req.body.totalStock < inv.reservedStock) {
        throw new AppError(400, `Stock cannot be less than reserved stock (${inv.reservedStock})`, 'RESERVED_CONFLICT');
      }
      inv.totalStock = req.body.totalStock;
      inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
    }
    if (req.body.lowStockThreshold !== undefined) inv.lowStockThreshold = req.body.lowStockThreshold;
    await inv.save();
    if (inv.totalStock !== prevStock) {
      await StockMovement.create({
        inventoryId: inv._id,
        sellerId: w._id,
        productId: product._id,
        type: 'adjustment',
        deltaQty: inv.totalStock - prevStock,
        previousStock: prevStock,
        updatedStock: inv.totalStock,
        referenceType: 'ProductEdit',
        referenceId: product.sku,
        notes: req.body.stockAdjustmentNotes || 'Updated during product edit',
        createdBy: actor.actorId,
        staffMemberName: actor.actorName,
      });
    }
  }

  const nextPrice = product.wholesalePricePaise ?? product.sellingPricePaise;
  if (nextPrice !== prevPrice) {
    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'wholesale',
      previousPricePaise: prevPrice,
      newPricePaise: nextPrice,
      reason: 'Updated via Product Management',
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });
  }

  if (reapprovalTriggered) {
    await ProductStatusHistory.create({
      productId: product._id,
      previousStatus: prevStatus,
      newStatus: 'pending_approval',
      previousApprovalStatus: prevApproval,
      newApprovalStatus: 'pending_approval',
      reason: 'Major identity edits triggered Admin reapproval',
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
  }

  await recordAudit({
    actorId: actor.actorId,
    actorRole: 'wholesaler',
    action: 'WHOLESALER_PRODUCT_UPDATED',
    resourceType: 'Product',
    resourceId: String(product._id),
    details: { reapprovalTriggered },
    req,
  });

  await publishDomainEvent({
    eventType: 'WHOLESALER_PRODUCT_UPDATED',
    aggregateType: 'Product',
    aggregateId: String(product._id),
    targetUserIds: [String(w.ownerId)],
    targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin', 'admin'],
    payload: { wholesalerId: String(w._id), productId: String(product._id), reapprovalTriggered },
  });

  if (inv) {
    await dispatchStockAndExpiryAlerts({
      userId: String(w.ownerId),
      wholesalerId: String(w._id),
      productId: String(product._id),
      productName: product.name,
      sku: product.sku,
      availableStock: inv.availableStock,
      lowStockThreshold: inv.lowStockThreshold,
      expiryTrackingStatus: product.expiryTrackingStatus,
    });
  }

  return ok(
    res,
    { product, reapprovalTriggered },
    reapprovalTriggered ? 'Product updated and sent for Admin reapproval' : 'Product updated cleanly'
  );
}

router.put('/:id', authenticate, requireRole('wholesaler'), validate(updateWholesalerProductSchema), asyncHandler(handleUpdateWholesalerProduct));
router.patch('/:id', authenticate, requireRole('wholesaler'), validate(updateWholesalerProductSchema), asyncHandler(handleUpdateWholesalerProduct));

// 11. Controlled Product Status Change (never allows wholesaler self-approval)
router.patch(
  '/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['active', 'inactive', 'draft']),
      reason: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const prevStatus = product.status;
    const nextStatus = req.body.status as 'active' | 'inactive' | 'draft';

    if (nextStatus === 'active') {
      if (product.approvalStatus !== 'approved' && product.moderationStatus !== 'approved') {
        throw new AppError(
          403,
          'Unapproved products cannot be activated. Submit for Admin approval first.',
          'APPROVAL_REQUIRED_BEFORE_ACTIVE'
        );
      }
      const inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id }).lean();
      if (!inv || inv.availableStock <= 0) {
        throw new AppError(
          400,
          'Cannot activate an Out-of-Stock product. Restock inventory first.',
          'CANNOT_ACTIVATE_OUT_OF_STOCK'
        );
      }
      product.status = 'active';
      product.isActive = true;
    } else if (nextStatus === 'inactive') {
      product.status = 'inactive';
      product.isActive = false;
    } else {
      if (product.approvalStatus === 'approved') {
        throw new AppError(400, 'Approved products cannot be reverted to Draft; deactivate instead.', 'INVALID_STATUS_TRANSITION');
      }
      product.status = 'draft';
      product.approvalStatus = 'draft';
      product.isActive = false;
    }

    await product.save();
    await ProductStatusHistory.create({
      productId: product._id,
      previousStatus: prevStatus,
      newStatus: product.status,
      reason: req.body.reason || `Wholesaler switched status to ${product.status}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetUserIds: [String(w.ownerId)],
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(w._id), productId: String(product._id), status: product.status, isActive: product.isActive },
    });

    return ok(res, product, `Product status updated to ${product.status}`);
  })
);

// 12. Delete Draft / Unreferenced Product (blocked if referenced in historical orders)
router.delete(
  '/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const referencedOrders = await Order.countDocuments({ 'items.productId': product._id });
    if (referencedOrders > 0) {
      throw new AppError(
        409,
        `Cannot delete product referenced in ${referencedOrders} order(s). Deactivate it instead to preserve historical orders & invoices.`,
        'REFERENCED_IN_ORDERS'
      );
    }

    await Promise.all([
      Inventory.deleteMany({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id }),
      QuantityPriceSlab.deleteMany({ wholesalerId: w._id, productId: product._id }),
      ProductStatusHistory.deleteMany({ productId: product._id }),
      ProductApprovalRequest.deleteMany({ sellerId: w._id, _id: product.approvalRequestId }),
      Product.deleteOne({ _id: product._id }),
    ]);

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_PRODUCT_DELETED',
      resourceType: 'Product',
      resourceId: String(product._id),
      details: { sku: product.sku, name: product.name },
      req,
    });

    return ok(res, { deleted: true, id: String(product._id) }, 'Draft product removed');
  })
);

// 13. Single Product Timeline History
router.get(
  '/:id/history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .populate('approvalRequestId')
      .lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const [statusHistory, priceHistory, stockMovements, audits] = await Promise.all([
      ProductStatusHistory.find({ productId: product._id }).sort({ createdAt: -1 }).lean(),
      WholesalePriceHistory.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ createdAt: -1 }).lean(),
      StockMovement.find({ sellerId: actor.wholesaler._id, productId: product._id }).sort({ createdAt: -1 }).lean(),
      AuditLog.find({ resourceId: String(product._id) }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    return ok(res, {
      product: { _id: product._id, name: product.name, sku: product.sku, status: product.status, approvalStatus: product.approvalStatus },
      statusHistory,
      priceHistory,
      stockMovements,
      approvalHistory: (product.approvalRequestId as { history?: unknown[] } | undefined)?.history || [],
      audits,
    });
  })
);

// 14. Product Variants CRUD (per parent listing with duplicate guard & stock sync)
router.get(
  '/:id/variants',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .select('name sku variants masterProductId')
      .populate('masterProductId', 'name variants')
      .lean();
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');
    return ok(res, { variants: product.variants || [], product });
  })
);

router.post(
  '/:id/variants',
  authenticate,
  requireRole('wholesaler'),
  validate(productVariantInputSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const catSettings = await CatalogueSettings.findOne({ key: 'default' }).lean();
    const maxVar = catSettings?.maxVariantsPerProduct || 25;
    if ((product.variants?.length || 0) >= maxVar) {
      throw new AppError(400, `Maximum ${maxVar} variants allowed per product`, 'VARIANT_LIMIT_EXCEEDED');
    }

    const vSku = req.body.sku.trim().toUpperCase();
    const dupSku =
      vSku === product.sku.toUpperCase() ||
      (product.variants || []).some((v) => v.sku.toUpperCase() === vSku);
    if (dupSku) {
      throw new AppError(409, `Duplicate variant SKU "${vSku}"`, 'DUPLICATE_VARIANT_SKU');
    }
    if (req.body.wholesalePricePaise > req.body.mrpPaise) {
      throw new AppError(400, 'Variant wholesale price cannot exceed MRP', 'WHOLESALE_EXCEEDS_MRP');
    }
    if (typeof req.body.maxOrderQty === 'number' && req.body.maxOrderQty < req.body.moq) {
      throw new AppError(400, 'Variant maximum order quantity cannot be less than MOQ', 'MAX_LT_MOQ');
    }

    const variant = {
      variantId: generateRef('VAR'),
      label: req.body.label,
      sku: vSku,
      barcode: validateBarcodeFormat(req.body.barcode),
      unit: req.body.unit,
      packSize: req.body.packSize,
      packagingType: req.body.packagingType || product.packagingType,
      attributes: req.body.attributes || {},
      mrpPaise: req.body.mrpPaise,
      wholesalePricePaise: req.body.wholesalePricePaise,
      moq: req.body.moq,
      maxOrderQty: req.body.maxOrderQty ?? null,
      stockQty: req.body.stockQty,
      batchNo: req.body.batchNo,
      manufacturingDate: req.body.manufacturingDate ? new Date(req.body.manufacturingDate) : undefined,
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      imageUrl: req.body.imageUrl,
      status: (req.body.stockQty <= 0 ? 'out_of_stock' : req.body.status) as 'active' | 'inactive' | 'out_of_stock',
    };

    product.variants = [...(product.variants || []), variant];
    await product.save();

    // Keep Inventory synced with aggregated variant stock cleanly
    const inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id });
    if (inv) {
      const totalVarStock = product.variants.reduce((acc, v) => acc + (v.stockQty || 0), 0);
      inv.totalStock = Math.max(inv.reservedStock, totalVarStock);
      inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
      await inv.save();
    }

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetUserIds: [String(w.ownerId)],
      targetRoles: ['wholesaler', 'business_buyer', 'super_admin'],
      payload: { kind: 'VARIANT_CREATED', productId: String(product._id), variantId: variant.variantId },
    });

    return ok(res, { variant, variants: product.variants }, 'Product variant created', 201);
  })
);

router.patch(
  '/:id/variants/:variantId',
  authenticate,
  requireRole('wholesaler'),
  validate(productVariantInputSchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const idx = (product.variants || []).findIndex((v) => v.variantId === req.params.variantId);
    if (idx < 0) throw new AppError(404, 'Variant not found', 'VARIANT_NOT_FOUND');

    const current = product.variants![idx];
    if (req.body.sku) {
      const nextSku = req.body.sku.trim().toUpperCase();
      const dup = (product.variants || []).some((v, i) => i !== idx && v.sku.toUpperCase() === nextSku);
      if (dup) throw new AppError(409, `Duplicate variant SKU "${nextSku}"`, 'DUPLICATE_VARIANT_SKU');
      current.sku = nextSku;
    }
    if (req.body.label) current.label = req.body.label;
    if (req.body.barcode !== undefined) current.barcode = validateBarcodeFormat(req.body.barcode);
    if (req.body.unit) current.unit = req.body.unit;
    if (req.body.packSize) current.packSize = req.body.packSize;
    if (req.body.packagingType) current.packagingType = req.body.packagingType;
    if (req.body.mrpPaise !== undefined) current.mrpPaise = req.body.mrpPaise;
    if (req.body.wholesalePricePaise !== undefined) current.wholesalePricePaise = req.body.wholesalePricePaise;
    if (current.wholesalePricePaise > current.mrpPaise) {
      throw new AppError(400, 'Variant wholesale price cannot exceed MRP', 'WHOLESALE_EXCEEDS_MRP');
    }
    if (req.body.moq !== undefined) current.moq = req.body.moq;
    if (req.body.maxOrderQty !== undefined) current.maxOrderQty = req.body.maxOrderQty;
    if (typeof current.maxOrderQty === 'number' && current.maxOrderQty < current.moq) {
      throw new AppError(400, 'Variant maximum order quantity cannot be less than MOQ', 'MAX_LT_MOQ');
    }
    if (req.body.stockQty !== undefined) {
      current.stockQty = req.body.stockQty;
      current.status = req.body.stockQty <= 0 ? 'out_of_stock' : req.body.status || 'active';
    } else if (req.body.status) {
      current.status = req.body.status;
    }
    if (req.body.batchNo !== undefined) current.batchNo = req.body.batchNo;
    if (req.body.expiryDate !== undefined) current.expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : undefined;

    await product.save();

    const inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id });
    if (inv) {
      const totalVarStock = (product.variants || []).reduce((acc, v) => acc + (v.stockQty || 0), 0);
      inv.totalStock = Math.max(inv.reservedStock, totalVarStock);
      inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
      await inv.save();
    }

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetUserIds: [String(w.ownerId)],
      targetRoles: ['wholesaler', 'business_buyer', 'super_admin'],
      payload: { kind: 'VARIANT_UPDATED', productId: String(product._id), variantId: current.variantId },
    });

    return ok(res, { variant: current, variants: product.variants }, 'Product variant updated');
  })
);

router.delete(
  '/:id/variants/:variantId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const product = await Product.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: actor.wholesaler._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');
    const before = product.variants?.length || 0;
    product.variants = (product.variants || []).filter((v) => v.variantId !== req.params.variantId);
    if (product.variants.length === before) throw new AppError(404, 'Variant not found', 'VARIANT_NOT_FOUND');
    await product.save();
    return ok(res, { variants: product.variants }, 'Variant removed');
  })
);

export default router;
