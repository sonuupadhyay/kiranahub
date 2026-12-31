import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  Category,
  IProduct,
  IProductVariant,
  Inventory,
  MasterProduct,
  Product,
  ProductApprovalRequest,
  ProductStatusHistory,
  ProductUnit,
  StockMovement,
} from '../../models/Catalog.js';
import { CatalogueSettings, CatalogTaxonomy } from '../../models/EnterpriseGovernance.js';
import { RetailerPriceHistory, RetailerStaffAuditLog } from '../../models/RetailerErp.js';
import { ensureCloudinaryConfigured, uploadImageBuffer } from '../../integrations/cloudinary.js';
import { CMS_MEDIA_STORAGE_DIR } from '../../services/cmsService.js';
import { DomainEventType, publishDomainEvent } from '../../services/events.js';
import { emitRetailerDashboardEvent, getShopTenantUserIds } from '../../services/retailerDashboardService.js';
import {
  computeRetailerProductEffectivePrice,
  isRetailerProductCustomerEligible,
  resolveProductDisplayImages,
} from '../../services/retailerCataloguePricing.js';
import {
  checkProductIdentityAvailability,
  computeUnitPriceDisplay,
  expandedListingFieldsSchema,
  extractExpandedListingFields,
  getUnifiedProductFormMetadata,
} from '../../services/productListingHelper.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

const VALID_UNITS = [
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

const uploadProdMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      cb(new AppError(400, 'Only JPG, JPEG, PNG, or WEBP product images are allowed', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getCataloguePolicy() {
  return CatalogueSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default' } },
    { upsert: true, new: true }
  ).lean();
}

async function logCatalogueActivity(params: {
  shopId: Types.ObjectId;
  req: AuthenticatedRequest;
  roleCode: string;
  action: string;
  targetId?: string;
  details?: Record<string, unknown>;
}) {
  await RetailerStaffAuditLog.create({
    shopId: params.shopId,
    actorId: params.req.user!._id,
    actorName: params.req.user!.fullName,
    roleCode: params.roleCode,
    module: 'catalogue',
    action: params.action,
    resourceType: 'Product',
    resourceId: params.targetId,
    details: params.details || {},
  });
  await recordAudit({
    actorId: params.req.user!._id,
    actorRole: params.req.user!.activeRole,
    action: params.action,
    resourceType: 'Product',
    resourceId: params.targetId || String(params.shopId),
    details: params.details,
    req: params.req,
  });
}

async function emitCatalogueSyncEvents(params: {
  shopId: Types.ObjectId;
  ownerId: Types.ObjectId;
  productId?: Types.ObjectId | string;
  events: DomainEventType[];
  payload?: Record<string, unknown>;
  publicFacing?: boolean;
}) {
  const tenantIds = await getShopTenantUserIds(params.shopId, params.ownerId);
  const targetRoles = params.publicFacing
    ? ['super_admin', 'admin', 'customer', 'retail_shopkeeper']
    : ['super_admin', 'admin', 'retail_shopkeeper'];

  for (const evt of params.events) {
    await publishDomainEvent({
      eventType: evt,
      aggregateType: 'Product',
      aggregateId: String(params.productId || params.shopId),
      payload: {
        shopId: String(params.shopId),
        productId: params.productId ? String(params.productId) : undefined,
        ...(params.payload || {}),
      },
      targetRoles,
      targetUserIds: tenantIds,
    });
  }
  await emitRetailerDashboardEvent({
    shopId: params.shopId,
    ownerId: params.ownerId,
    eventType: 'STOCK_UPDATED',
    aggregateType: 'Product',
    aggregateId: String(params.productId || params.shopId),
    payload: { kind: params.events[0], ...(params.payload || {}) },
  });
}

async function getPermittedUnitsForMaster(master: { unit: string; variants?: Array<{ unit?: string }> }) {
  const adminUnits = await CatalogTaxonomy.find({ kind: 'unit', isActive: true }).select('code name baseUnit').lean();
  const allowedSet = new Set<string>([
    master.unit,
    ...((master.variants || []).map((v) => v.unit).filter(Boolean) as string[]),
  ]);
  for (const u of adminUnits) {
    const codeLower = u.code.toLowerCase();
    if (codeLower === master.unit || u.baseUnit?.toLowerCase() === master.unit) {
      allowedSet.add(codeLower);
    }
  }
  return Array.from(allowedSet);
}

function enrichRetailerProduct(params: {
  product: Record<string, any>;
  inventory: Record<string, any> | null;
  policy: { allowSellerCustomImages?: boolean; allowRetailerMrpOverride?: boolean } | null;
}): Record<string, any> {
  const { product, inventory, policy } = params;
  const master = (product.masterProductId && typeof product.masterProductId === 'object' ? product.masterProductId : null) as Record<string, any> | null;
  const availableStock = Number(inventory?.availableStock ?? 0);
  const lowThreshold = Number(inventory?.lowStockThreshold ?? 10);
  const masterDeactivated = Boolean(
    master &&
      (master.isActive === false ||
        ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'].includes(
          String(master.status || '')
        ))
  );

  const pricing = computeRetailerProductEffectivePrice({ product: product as Partial<IProduct> });
  const customerEligibility = isRetailerProductCustomerEligible({
    product: product as Partial<IProduct>,
    masterProduct: master as any,
  });

  const images = resolveProductDisplayImages({
    product: product as Partial<IProduct>,
    masterProduct: master as any,
    allowSellerCustomImages: policy?.allowSellerCustomImages !== false,
  });

  let displayState = 'active';
  if (masterDeactivated) displayState = 'globally_deactivated';
  else if (product.approvalStatus === 'rejected' || product.status === 'rejected') displayState = 'rejected';
  else if (
    product.approvalStatus === 'pending_approval' ||
    product.approvalStatus === 'submitted' ||
    product.status === 'pending' ||
    product.status === 'pending_approval'
  ) {
    displayState = 'pending_approval';
  } else if (!product.isActive || product.status === 'inactive' || product.status === 'suspended' || product.status === 'archived') {
    displayState = 'inactive';
  } else if (product.isAvailableForOrder === false) {
    displayState = 'unavailable';
  } else if (availableStock <= 0) {
    displayState = 'out_of_stock';
  } else if (availableStock <= lowThreshold) {
    displayState = 'low_stock';
  }

  const variants = (product.variants || []).map((v: IProductVariant) => {
    const vPricing = computeRetailerProductEffectivePrice({ product: product as Partial<IProduct>, variant: v });
    const vStock = typeof v.stockQty === 'number' && v.stockQty > 0 ? Math.min(availableStock, v.stockQty) : availableStock;
    return {
      ...v,
      effectivePricing: vPricing,
      availableStock: vStock,
    };
  });

  return {
    ...product,
    masterProduct: master,
    masterDeactivated,
    images,
    masterImages: [...(master?.images || []), ...(master?.gallery || [])].filter(Boolean),
    inventory: inventory
      ? {
          _id: inventory._id,
          totalStock: inventory.totalStock,
          reservedStock: inventory.reservedStock,
          availableStock: inventory.availableStock,
          damagedStock: inventory.damagedStock || 0,
          lowStockThreshold: lowThreshold,
        }
      : { totalStock: 0, reservedStock: 0, availableStock: 0, damagedStock: 0, lowStockThreshold: lowThreshold },
    effectivePricing: pricing,
    unitPriceDisplay: computeUnitPriceDisplay({
      sellingPricePaise: pricing.effectivePricePaise || Number(product.sellingPricePaise || 0),
      netQuantityValue: Number(product.netQuantityValue || 0) || undefined,
      netQuantityUnit: product.netQuantityUnit,
      packSize: product.packSize,
      unit: product.unit,
    }),
    customerEligible: customerEligibility.eligible && availableStock > 0,
    customerEligibilityReason: customerEligibility.reason || (availableStock <= 0 ? 'Out of stock' : null),
    displayState,
    variants,
  };
}

async function syncPendingRetailerRequestProducts(shopId: Types.ObjectId) {
  const unlinkedReqs = await ProductApprovalRequest.find({
    sellerType: 'shop',
    sellerId: shopId,
    status: { $in: ['pending', 'pending_review', 'under_review', 'submitted', 'draft'] },
  }).lean();
  if (unlinkedReqs.length === 0) return;

  const existingProds = await Product.find({ sellerType: 'shop', sellerId: shopId })
    .select('approvalRequestId sku')
    .lean();
  const linkedReqIds = new Set(existingProds.map((p) => String(p.approvalRequestId || '')).filter(Boolean));
  const existingSkus = new Set(existingProds.map((p) => String(p.sku || '').toUpperCase()).filter(Boolean));

  for (const r of unlinkedReqs) {
    if (linkedReqIds.has(String(r._id)) || existingSkus.has(String(r.sku || '').toUpperCase())) continue;
    const rawMeta = ((r as { listingMetadata?: Record<string, any> }).listingMetadata || {}) as Record<string, any>;
    const expanded = extractExpandedListingFields(rawMeta);
    const mediaSlots = Array.isArray(expanded.mediaSlots) ? expanded.mediaSlots : [];
    const primarySlotUrl =
      mediaSlots.find((m: { isPrimary?: boolean }) => m.isPrimary)?.url || mediaSlots[0]?.url || r.images?.[0];
    if (expanded.mediaSlots) delete expanded.mediaSlots;

    const isDraft = r.status === 'draft';
    const createdProd = await Product.create({
      ...expanded,
      sellerType: 'shop',
      sellerId: shopId,
      categoryId: r.categoryId,
      subcategoryId: r.subcategoryId || rawMeta.subcategoryId || undefined,
      name: r.name,
      nameI18n: { en: r.name, hi: r.nameHi || '' },
      slug: `${String(r.name || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-${Date.now().toString(36)}`,
      description: r.description || '',
      brand: r.brand,
      sku: String(r.sku || '').trim().toUpperCase(),
      barcode: r.barcode || undefined,
      images: r.images || [],
      retailerImages: mediaSlots,
      primaryImageUrl: primarySlotUrl,
      unit: r.unit || 'pack',
      packSize: r.packSize || '1 Pack',
      packagingType: r.packagingType || 'Pouch',
      taxClass: r.taxClass || 'GST 5%',
      gstBps: r.gstBps ?? 500,
      attributes: r.attributes || {},
      variants: (r.variants as any[]) || [],
      mrpPaise: r.suggestedMrpPaise,
      sellingPricePaise: r.sellerPricePaise,
      wholesalePricePaise: r.wholesalePricePaise ?? r.sellerPricePaise,
      moq: r.moq || 1,
      approvalStatus: isDraft ? 'draft' : 'pending_approval',
      approvalRequestId: r._id,
      status: isDraft ? 'draft' : 'pending_approval',
      isActive: false,
      moderationStatus: 'pending',
    });
    const initStock = Math.max(0, Number(r.initialStock || 0));
    await Inventory.create({
      sellerType: 'shop',
      sellerId: shopId,
      productId: createdProd._id,
      totalStock: initStock,
      reservedStock: 0,
      availableStock: initStock,
      lowStockThreshold: Math.max(0, Number(rawMeta.lowStockThreshold ?? 5)),
    });
    linkedReqIds.add(String(r._id));
    existingSkus.add(createdProd.sku);
  }
}

export function createRetailerCatalogueRouter() {
  const r = Router();

  r.get(
    '/form-metadata',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await resolveRetailerShopAccess(req.user!._id);
      const meta = await getUnifiedProductFormMetadata({ sellerType: 'shop' });
      return ok(res, meta);
    })
  );

  r.get(
    '/validate-identity',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const result = await checkProductIdentityAvailability({
        sellerId: shop._id,
        title: req.query.title ? String(req.query.title) : undefined,
        sku: req.query.sku ? String(req.query.sku) : undefined,
        barcode: req.query.barcode ? String(req.query.barcode) : undefined,
        excludeProductId: req.query.excludeProductId ? String(req.query.excludeProductId) : undefined,
      });
      return ok(res, result);
    })
  );

  // 1. Catalogue Overview Statistics & Filter Facets
  r.get(
    '/overview',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode, permissions } = await resolveRetailerShopAccess(req.user!._id);
      await syncPendingRetailerRequestProducts(shop._id);
      const canManageCatalogue = isOwner || permissions.includes('products.manage');
      const canManagePricing = isOwner || permissions.includes('pricing.manage') || permissions.includes('products.manage');
      const canManagePromos = isOwner || permissions.includes('promotions.manage') || permissions.includes('products.manage');

      const [products, inventories, categories, pendingReqDocs, policy] = await Promise.all([
        Product.find({ sellerType: 'shop', sellerId: shop._id })
          .populate('masterProductId', 'status isActive visibility images gallery variants suggestedMrpPaise unit')
          .lean(),
        Inventory.find({ sellerType: 'shop', sellerId: shop._id }).lean(),
        Category.find({ isActive: true }).select('name nameI18n slug parentCategoryId').sort({ displayOrder: 1, name: 1 }).lean(),
        ProductApprovalRequest.find({
          sellerType: 'shop',
          sellerId: shop._id,
          status: { $in: ['pending', 'pending_review', 'under_review', 'submitted', 'modification_requested'] },
        })
          .select('_id')
          .lean(),
        getCataloguePolicy(),
      ]);
      const linkedPendingRequestIds = new Set(
        products.map((p) => String((p as { approvalRequestId?: unknown }).approvalRequestId || '')).filter(Boolean)
      );
      const pendingReqsCount = pendingReqDocs.filter((r) => !linkedPendingRequestIds.has(String(r._id))).length;

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      const sevenDaysAgo = new Date(Date.now() - 7 * 86400000);
      const now = new Date();
      const brandSet = new Set<string>();

      let activeProducts = 0;
      let inactiveProducts = 0;
      let pendingApprovalProducts = 0;
      let rejectedProducts = 0;
      let outOfStockProducts = 0;
      let lowStockProducts = 0;
      let productsWithDiscounts = 0;
      let productsWithVariants = 0;
      let recentlyAddedProducts = 0;

      for (const p of products) {
        if (p.brand) brandSet.add(p.brand);
        const inv = invMap.get(String(p._id));
        const avail = Number(inv?.availableStock ?? 0);
        const threshold = Number(inv?.lowStockThreshold ?? 10);
        const mp = p.masterProductId as unknown as { isActive?: boolean; status?: string } | null;
        const mpInactive = Boolean(
          mp && (mp.isActive === false || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status || '')))
        );

        const isPending =
          p.approvalStatus === 'pending_approval' ||
          p.approvalStatus === 'submitted' ||
          p.status === 'pending' ||
          p.status === 'pending_approval';
        const isRejected = p.approvalStatus === 'rejected' || p.status === 'rejected';
        const isInactive =
          !p.isActive ||
          mpInactive ||
          ['inactive', 'suspended', 'archived', 'discontinued'].includes(String(p.status || ''));

        if (isPending) pendingApprovalProducts += 1;
        if (isRejected) rejectedProducts += 1;
        if (p.isActive && !mpInactive && !isPending && !isRejected) activeProducts += 1;
        if (isInactive && !isPending && !isRejected) inactiveProducts += 1;
        if (avail <= 0) outOfStockProducts += 1;
        else if (avail <= threshold) lowStockProducts += 1;

        const pricing = computeRetailerProductEffectivePrice({ product: p as unknown as Partial<IProduct>, now });
        if (pricing.discountActive) productsWithDiscounts += 1;
        if (Array.isArray(p.variants) && p.variants.length > 0) productsWithVariants += 1;
        const createdAt = (p as { createdAt?: Date }).createdAt;
        if (createdAt && new Date(createdAt) >= sevenDaysAgo) recentlyAddedProducts += 1;
      }

      return ok(res, {
        stats: {
          totalProducts: products.length,
          activeProducts,
          inactiveProducts,
          pendingApprovalProducts: pendingApprovalProducts + pendingReqsCount,
          pendingProductListings: pendingApprovalProducts,
          pendingNewProductRequests: pendingReqsCount,
          rejectedProducts,
          outOfStockProducts,
          lowStockProducts,
          productsWithDiscounts,
          productsWithVariants,
          recentlyAddedProducts,
        },
        facets: {
          categories,
          brands: Array.from(brandSet).sort((a, b) => a.localeCompare(b)),
          units: VALID_UNITS,
        },
        policy,
        permissions: { canManageCatalogue, canManagePricing, canManagePromos },
        roleCode,
      });
    })
  );

  // 2. Browse Admin-Controlled Master Catalogue
  r.get(
    '/master-products',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const search = req.query.search ? String(req.query.search).trim() : '';
      const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
      const subcategoryId = req.query.subcategoryId ? String(req.query.subcategoryId) : '';
      const brand = req.query.brand ? String(req.query.brand).trim() : '';
      const hasVariants = req.query.hasVariants;
      const availability = req.query.availability ? String(req.query.availability) : 'approved_active';
      const sortKey = String(req.query.sort || 'newest');

      const filter: Record<string, unknown> = {
        visibility: { $in: ['public', 'b2c_only'] },
      };
      if (availability === 'all') {
        filter.status = { $nin: ['draft', 'archived'] };
      } else {
        filter.isActive = true;
        filter.status = { $in: ['active', 'approved'] };
        filter.approvalStatus = { $in: ['approved', undefined] };
      }
      if (categoryId && Types.ObjectId.isValid(categoryId)) filter.categoryId = new Types.ObjectId(categoryId);
      if (subcategoryId && Types.ObjectId.isValid(subcategoryId)) filter.subcategoryId = new Types.ObjectId(subcategoryId);
      if (brand) filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i');
      if (hasVariants === 'true') filter['variants.0'] = { $exists: true };
      else if (hasVariants === 'false') filter['variants.0'] = { $exists: false };

      if (search) {
        const rx = new RegExp(escapeRegex(search), 'i');
        const orList: Record<string, unknown>[] = [
          { name: rx },
          { 'nameI18n.hi': rx },
          { sku: rx },
          { barcode: rx },
          { brand: rx },
          { 'variants.sku': rx },
          { 'variants.barcode': rx },
        ];
        if (Types.ObjectId.isValid(search)) {
          orList.push({ _id: new Types.ObjectId(search) });
        }
        filter.$or = orList;
      }

      let sortObj: Record<string, 1 | -1> = { createdAt: -1 };
      if (sortKey === 'name') sortObj = { name: 1 };
      else if (sortKey === 'price_asc') sortObj = { suggestedMrpPaise: 1 };
      else if (sortKey === 'price_desc') sortObj = { suggestedMrpPaise: -1 };

      const [items, total, adoptedProducts, brandsList, categories] = await Promise.all([
        MasterProduct.find(filter)
          .populate('categoryId', 'name nameI18n slug')
          .populate('subcategoryId', 'name nameI18n slug')
          .sort(sortObj)
          .skip(skip)
          .limit(limit)
          .lean(),
        MasterProduct.countDocuments(filter),
        Product.find({ sellerType: 'shop', sellerId: shop._id, masterProductId: { $ne: null } })
          .select('_id masterProductId variants.masterVariantId variants.variantId isActive status')
          .lean(),
        MasterProduct.distinct('brand', { isActive: true, visibility: { $in: ['public', 'b2c_only'] } }),
        Category.find({ isActive: true }).select('name nameI18n slug parentCategoryId').sort({ displayOrder: 1, name: 1 }).lean(),
      ]);

      const adoptedMap = new Map<string, (typeof adoptedProducts)[number]>();
      for (const ap of adoptedProducts) {
        if (ap.masterProductId) adoptedMap.set(String(ap.masterProductId), ap);
      }

      const enriched = await Promise.all(
        items.map(async (mp) => {
          const storeProd = adoptedMap.get(String(mp._id));
          const permittedUnits = await getPermittedUnitsForMaster(mp);
          return {
            ...mp,
            alreadyListed: Boolean(storeProd),
            listedProductId: storeProd ? String(storeProd._id) : null,
            listedVariantIds: (storeProd?.variants || []).map((v) => v.masterVariantId || v.variantId).filter(Boolean),
            permittedUnits,
          };
        })
      );

      return ok(res, {
        items: enriched,
        facets: {
          brands: (brandsList as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
          categories,
        },
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      });
    })
  );

  // 3. Retailer My Store Products (Filtered, Sorted, Paginated, CSV Export)
  r.get(
    '/my-products',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const search = req.query.search ? String(req.query.search).trim() : '';
      const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
      const brand = req.query.brand ? String(req.query.brand).trim() : '';
      const statusParam = req.query.status ? String(req.query.status) : '';
      const stockStatus = req.query.stockStatus ? String(req.query.stockStatus) : '';
      const approvalStatus = req.query.approvalStatus ? String(req.query.approvalStatus) : '';
      const hasDiscount = req.query.hasDiscount === 'true';
      const hasVariants = req.query.hasVariants === 'true';
      const recentOnly = req.query.recentOnly === 'true';
      const sortKey = String(req.query.sort || 'newest');
      const format = req.query.format ? String(req.query.format) : '';
      await syncPendingRetailerRequestProducts(shop._id);

      const filter: Record<string, unknown> = { sellerType: 'shop', sellerId: shop._id };
      if (categoryId && Types.ObjectId.isValid(categoryId)) filter.categoryId = new Types.ObjectId(categoryId);
      if (brand) filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i');
      if (hasVariants) filter['variants.0'] = { $exists: true };
      if (recentOnly) filter.createdAt = { $gte: new Date(Date.now() - 7 * 86400000) };

      if (approvalStatus) {
        if (approvalStatus === 'pending') {
          filter.$or = [
            { approvalStatus: { $in: ['pending_approval', 'submitted', 'under_review'] } },
            { status: { $in: ['pending', 'pending_approval', 'under_review'] } },
          ];
        } else {
          filter.approvalStatus = approvalStatus;
        }
      }

      if (statusParam === 'active') {
        filter.isActive = true;
        filter.status = { $in: ['active', 'approved'] };
      } else if (statusParam === 'inactive') {
        filter.$or = [
          { isActive: false },
          { status: { $in: ['inactive', 'suspended', 'archived', 'discontinued'] } },
        ];
      } else if (statusParam === 'unavailable') {
        filter.isAvailableForOrder = false;
      } else if (statusParam === 'available') {
        filter.isAvailableForOrder = { $ne: false };
      }

      if (search) {
        const rx = new RegExp(escapeRegex(search), 'i');
        const searchOr = [{ name: rx }, { 'nameI18n.hi': rx }, { sku: rx }, { barcode: rx }, { brand: rx }];
        if (Array.isArray(filter.$or)) {
          filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
          delete filter.$or;
        } else {
          filter.$or = searchOr;
        }
      }

      let sortObj: Record<string, 1 | -1> = { createdAt: -1 };
      if (sortKey === 'name') sortObj = { name: 1 };
      else if (sortKey === 'price_asc' || sortKey === 'price') sortObj = { sellingPricePaise: 1 };
      else if (sortKey === 'price_desc') sortObj = { sellingPricePaise: -1 };

      const [rawProducts, inventories, policy] = await Promise.all([
        Product.find(filter)
          .populate('categoryId', 'name nameI18n slug')
          .populate('subcategoryId', 'name nameI18n slug')
          .populate('masterProductId', 'name nameI18n sku barcode images gallery description attributes variants suggestedMrpPaise unit status isActive visibility')
          .sort(sortObj)
          .lean(),
        Inventory.find({ sellerType: 'shop', sellerId: shop._id }).lean(),
        getCataloguePolicy(),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      let enriched = rawProducts.map((p) =>
        enrichRetailerProduct({
          product: p as Record<string, any>,
          inventory: (invMap.get(String(p._id)) as unknown as Record<string, any>) || null,
          policy,
        })
      );

      if (stockStatus === 'out_of_stock') {
        enriched = enriched.filter((p) => (p.inventory?.availableStock ?? 0) <= 0);
      } else if (stockStatus === 'low_stock') {
        enriched = enriched.filter(
          (p) => (p.inventory?.availableStock ?? 0) > 0 && (p.inventory?.availableStock ?? 0) <= (p.inventory?.lowStockThreshold ?? 10)
        );
      } else if (stockStatus === 'in_stock') {
        enriched = enriched.filter((p) => (p.inventory?.availableStock ?? 0) > 0);
      }

      if (hasDiscount) {
        enriched = enriched.filter((p) => p.effectivePricing?.discountActive);
      }

      if (sortKey === 'stock' || sortKey === 'stock_desc') {
        enriched.sort((a, b) => (b.inventory?.availableStock ?? 0) - (a.inventory?.availableStock ?? 0));
      } else if (sortKey === 'stock_asc') {
        enriched.sort((a, b) => (a.inventory?.availableStock ?? 0) - (b.inventory?.availableStock ?? 0));
      }

      if (format === 'csv') {
        const header =
          'sku,name,brand,category,unit,packSize,mrpRupees,sellingPriceRupees,effectivePriceRupees,availableStock,isActive,isAvailableForOrder,approvalStatus,variantsCount\n';
        const body = enriched
          .map((p) =>
            [
              p.sku,
              `"${String(p.name || '').replace(/"/g, '""')}"`,
              `"${String(p.brand || '').replace(/"/g, '""')}"`,
              `"${String((p.categoryId as { name?: string })?.name || '').replace(/"/g, '""')}"`,
              p.unit,
              `"${String(p.packSize || '').replace(/"/g, '""')}"`,
              ((p.mrpPaise || 0) / 100).toFixed(2),
              ((p.sellingPricePaise || 0) / 100).toFixed(2),
              ((p.effectivePricing?.effectivePricePaise || p.sellingPricePaise || 0) / 100).toFixed(2),
              p.inventory?.availableStock ?? 0,
              Boolean(p.isActive),
              p.isAvailableForOrder !== false,
              p.approvalStatus || 'approved',
              (p.variants || []).length,
            ].join(',')
          )
          .join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="store-catalogue-${new Date().toISOString().slice(0, 10)}.csv"`);
        return res.status(200).send(`\uFEFF${header}${body}\n`);
      }

      const total = enriched.length;
      const paged = enriched.slice(skip, skip + limit);

      return ok(res, {
        items: paged,
        policy,
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      });
    })
  );

  // 4. Single Product Detail + Price History + Status History + Audit History
  r.get(
    '/my-products/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const pid = String(req.params.id);
      if (!Types.ObjectId.isValid(pid)) throw new AppError(400, 'Invalid product ID', 'INVALID_ID');

      const [product, inventory, policy, priceHistory, statusHistory, auditLogs] = await Promise.all([
        Product.findOne({ _id: pid, sellerType: 'shop', sellerId: shop._id })
          .populate('categoryId', 'name nameI18n slug')
          .populate('subcategoryId', 'name nameI18n slug')
          .populate('masterProductId')
          .lean(),
        Inventory.findOne({ sellerType: 'shop', sellerId: shop._id, productId: pid }).lean(),
        getCataloguePolicy(),
        RetailerPriceHistory.find({ shopId: shop._id, productId: pid }).sort({ createdAt: -1 }).limit(50).lean(),
        ProductStatusHistory.find({ productId: pid }).sort({ createdAt: -1 }).limit(50).lean(),
        RetailerStaffAuditLog.find({ shopId: shop._id, module: 'catalogue', resourceId: pid }).sort({ createdAt: -1 }).limit(50).lean(),
      ]);

      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      const master = product.masterProductId as Record<string, any> | null;
      const permittedUnits = master
        ? await getPermittedUnitsForMaster(master as { unit: string; variants?: Array<{ unit?: string }> })
        : [product.unit];

      return ok(res, {
        product: enrichRetailerProduct({
          product: product as Record<string, any>,
          inventory: (inventory as unknown as Record<string, any>) || null,
          policy,
        }),
        permittedUnits,
        priceHistory,
        statusHistory,
        auditLogs,
        policy,
      });
    })
  );

  // 5. Add Master Product (with variants/unit/pricing/discount/availability) to Retailer Store
  r.post(
    '/my-products',
    validate(
      z.object({
        masterProductId: z.string(),
        sellingPricePaise: z.number().int().positive('Selling price must be greater than zero'),
        mrpPaise: z.number().int().positive().optional(),
        unit: z.enum(VALID_UNITS).optional(),
        packSize: z.string().min(1).max(60).optional(),
        moq: z.number().int().min(1).max(100).default(1),
        maxOrderQty: z.number().int().min(1).max(1000).default(50),
        isAvailableForOrder: z.boolean().default(true),
        isFeatured: z.boolean().default(false),
        descriptionOverride: z.string().max(1500).optional(),
        initialStock: z.number().int().min(0).default(0),
        lowStockThreshold: z.number().int().min(0).default(10),
        selectedVariantIds: z.array(z.string()).optional(),
        variants: z
          .array(
            z.object({
              masterVariantId: z.string().optional(),
              variantId: z.string().optional(),
              label: z.string().min(1).max(80),
              sku: z.string().min(2).max(60).optional(),
              barcode: z.string().max(32).optional(),
              unit: z.enum(VALID_UNITS).optional(),
              packSize: z.string().min(1).max(60),
              packagingType: z.string().max(60).optional(),
              colour: z.string().max(60).optional(),
              size: z.string().max(60).optional(),
              dimensions: z.string().max(80).optional(),
              weight: z.string().max(60).optional(),
              netQuantity: z.string().max(60).optional(),
              packQty: z.number().int().min(1).optional(),
              mrpPaise: z.number().int().positive().optional(),
              sellingPricePaise: z.number().int().positive(),
              moq: z.number().int().min(1).default(1),
              maxOrderQty: z.number().int().min(1).nullable().optional(),
              stockQty: z.number().int().min(0).optional(),
              imageUrl: z.string().optional(),
              additionalImages: z.array(z.string()).optional(),
              deliveryEligible: z.boolean().optional(),
              returnEligible: z.boolean().optional(),
              isAvailableForOrder: z.boolean().default(true),
              status: z.enum(['active', 'inactive']).default('active'),
            })
          )
          .optional(),
        hasExpiry: z.boolean().optional(),
        manufacturingDate: z.string().optional().or(z.literal('')),
        expiryDate: z.string().optional().or(z.literal('')),
        shelfLifeDays: z.number().int().min(1).optional(),
        batchNo: z.string().max(60).optional(),
        hsnCode: z.string().max(20).optional(),
        taxClass: z.string().max(80).optional(),
        gstBps: z.number().int().min(0).max(2800).optional(),
        attributes: z.record(z.string()).optional(),
        ...expandedListingFieldsSchema,
        storeDiscount: z
          .object({
            isActive: z.boolean(),
            name: z.string().max(80).optional(),
            discountType: z.enum(['percentage', 'fixed']),
            value: z.number().min(0),
            startsAt: z.string().optional(),
            endsAt: z.string().optional(),
            minPurchaseQty: z.number().int().min(1).default(1),
            maxDiscountPaise: z.number().int().min(0).optional(),
          })
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      if (!Types.ObjectId.isValid(req.body.masterProductId)) {
        throw new AppError(400, 'Invalid masterProductId', 'INVALID_ID');
      }

      const [master, policy] = await Promise.all([
        MasterProduct.findById(req.body.masterProductId).lean(),
        getCataloguePolicy(),
      ]);
      if (!master) {
        throw new AppError(404, 'Master Product not found', 'MASTER_PRODUCT_NOT_FOUND');
      }
      if (
        !master.isActive ||
        !['active', 'approved'].includes(String(master.status)) ||
        ['rejected', 'suspended', 'archived', 'discontinued'].includes(String(master.approvalStatus || '')) ||
        master.visibility === 'hidden' ||
        master.visibility === 'b2b_only'
      ) {
        throw new AppError(403, 'This master product is not approved or active for retail B2C stores', 'MASTER_PRODUCT_UNAVAILABLE');
      }

      const existing = await Product.findOne({
        sellerType: 'shop',
        sellerId: shop._id,
        masterProductId: master._id,
      }).lean();
      if (existing) {
        throw new AppError(409, 'This master product is already listed in your store. Edit or add variants on the existing product.', 'ALREADY_LISTED');
      }

      const permittedUnits = await getPermittedUnitsForMaster(master);
      const chosenUnit = (req.body.unit || master.unit) as ProductUnit;
      if (!permittedUnits.includes(chosenUnit)) {
        throw new AppError(
          400,
          `Unit "${chosenUnit}" is not permitted for master product "${master.name}". Allowed: ${permittedUnits.join(', ')}`,
          'INVALID_PRODUCT_UNIT'
        );
      }

      const effectiveMrp =
        policy?.allowRetailerMrpOverride && req.body.mrpPaise
          ? req.body.mrpPaise
          : master.suggestedMrpPaise;
      if (req.body.sellingPricePaise > effectiveMrp) {
        throw new AppError(
          400,
          `Selling price (₹${(req.body.sellingPricePaise / 100).toFixed(2)}) cannot exceed MRP (₹${(effectiveMrp / 100).toFixed(2)})`,
          'PRICE_EXCEEDS_MRP'
        );
      }

      if (req.body.maxOrderQty < req.body.moq) {
        throw new AppError(400, 'Maximum order quantity must be >= Minimum order quantity', 'INVALID_QTY_BOUNDS');
      }

      // Map variants from master or body
      const builtVariants: IProductVariant[] = [];
      const masterVarMap = new Map((master.variants || []).map((v) => [String(v.variantId || v.sku), v]));
      if (Array.isArray(req.body.variants) && req.body.variants.length > 0) {
        for (let idx = 0; idx < req.body.variants.length; idx++) {
          const v = req.body.variants[idx];
          const mv = v.masterVariantId ? masterVarMap.get(v.masterVariantId) : undefined;
          const vMrp = policy?.allowRetailerMrpOverride && v.mrpPaise ? v.mrpPaise : mv?.suggestedMrpPaise || effectiveMrp;
          if (v.sellingPricePaise > vMrp) {
            throw new AppError(400, `Variant "${v.label}" selling price cannot exceed MRP`, 'PRICE_EXCEEDS_MRP');
          }
          const vUnit = (v.unit || mv?.unit || chosenUnit) as ProductUnit;
          if (!permittedUnits.includes(vUnit)) {
            throw new AppError(400, `Unit "${vUnit}" is not permitted for variant "${v.label}"`, 'INVALID_PRODUCT_UNIT');
          }
          builtVariants.push({
            variantId: v.variantId || generateRef('VAR'),
            masterVariantId: mv?.variantId || mv?.sku || v.masterVariantId,
            label: v.label.trim(),
            sku: (v.sku || mv?.sku || `${master.sku}-V${idx + 1}-${String(shop._id).slice(-4)}`).toUpperCase(),
            barcode: v.barcode || mv?.barcode,
            unit: vUnit,
            packSize: v.packSize || mv?.packSize || master.packSize,
            packagingType: v.packagingType || mv?.packagingType || master.packagingType,
            colour: v.colour,
            size: v.size,
            dimensions: v.dimensions,
            weight: v.weight,
            netQuantity: v.netQuantity,
            packQty: v.packQty,
            mrpPaise: vMrp,
            sellingPricePaise: v.sellingPricePaise,
            wholesalePricePaise: v.sellingPricePaise,
            moq: v.moq || 1,
            maxOrderQty: v.maxOrderQty ?? null,
            stockQty: v.stockQty ?? 0,
            isAvailableForOrder: v.isAvailableForOrder !== false,
            imageUrl: v.imageUrl || mv?.imageUrl,
            additionalImages: v.additionalImages || [],
            deliveryEligible: v.deliveryEligible ?? true,
            returnEligible: v.returnEligible ?? true,
            status: v.status || 'active',
          });
        }
      } else if (Array.isArray(req.body.selectedVariantIds) && req.body.selectedVariantIds.length > 0) {
        for (const vid of req.body.selectedVariantIds) {
          const mv = masterVarMap.get(vid);
          if (!mv) continue;
          const vMrp = mv.suggestedMrpPaise || effectiveMrp;
          const vSell = Math.min(req.body.sellingPricePaise, vMrp);
          builtVariants.push({
            variantId: generateRef('VAR'),
            masterVariantId: mv.variantId || mv.sku,
            label: mv.label,
            sku: `${mv.sku}-${String(shop._id).slice(-4).toUpperCase()}`,
            barcode: mv.barcode,
            unit: mv.unit || chosenUnit,
            packSize: mv.packSize || master.packSize,
            packagingType: mv.packagingType || master.packagingType,
            mrpPaise: vMrp,
            sellingPricePaise: vSell,
            wholesalePricePaise: vSell,
            moq: req.body.moq || 1,
            stockQty: 0,
            isAvailableForOrder: true,
            imageUrl: mv.imageUrl,
            status: 'active',
          });
        }
      }

      const needsApproval = Boolean(policy?.requireApprovalForNewRetailerListing);
      const listingSku = `${master.sku}-${String(shop._id).slice(-4).toUpperCase()}`;
      const slug = `${master.slug}-${String(shop._id).slice(-4)}-${Date.now().toString(36).slice(-4)}`;

      let storeDiscountPayload;
      if (req.body.storeDiscount && req.body.storeDiscount.isActive) {
        storeDiscountPayload = validateAndBuildDiscount(req.body.storeDiscount, req.body.sellingPricePaise);
      }

      const expandedFields = extractExpandedListingFields(req.body);
      const mfgDate = req.body.manufacturingDate ? new Date(req.body.manufacturingDate) : undefined;
      const expDate = req.body.expiryDate ? new Date(req.body.expiryDate) : undefined;
      if (mfgDate && expDate && expDate.getTime() <= mfgDate.getTime()) {
        throw new AppError(400, 'Expiry date must be later than manufacturing date', 'EXPIRY_BEFORE_MFG');
      }
      const mediaSlotsInput = Array.isArray(expandedFields.mediaSlots) ? expandedFields.mediaSlots : [];
      const sellerImages =
        policy?.allowSellerCustomImages !== false && mediaSlotsInput.length > 0
          ? mediaSlotsInput
          : [];
      const resolvedImgs =
        sellerImages.length > 0
          ? Array.from(new Set([...sellerImages.map((m: { url: string }) => m.url), ...(master.images || [])]))
          : master.images || [];
      const primaryFromSlots = sellerImages.find((m: { isPrimary?: boolean }) => m.isPrimary)?.url || sellerImages[0]?.url;

      const product = await Product.create({
        ...expandedFields,
        masterProductId: master._id,
        sellerType: 'shop',
        sellerId: shop._id,
        categoryId: master.categoryId,
        subcategoryId: master.subcategoryId,
        subcategory: master.subcategory,
        brandId: master.brandId,
        name: master.name,
        nameI18n: master.nameI18n,
        slug,
        description: req.body.descriptionOverride?.trim() || master.description || '',
        descriptionOverride: req.body.descriptionOverride?.trim() || '',
        descriptionI18n: master.descriptionI18n,
        brand: master.brand,
        sku: listingSku,
        barcode: master.barcode,
        images: resolvedImgs,
        retailerImages: sellerImages,
        primaryImageUrl: primaryFromSlots || resolvedImgs[0],
        unit: chosenUnit,
        packSize: req.body.packSize || master.packSize,
        packagingType: req.body.packagingType || master.packagingType,
        taxClass: req.body.taxClass || master.taxClass,
        hsnCode: req.body.hsnCode || master.hsnCode,
        attributes: { ...(master.attributes || {}), ...(req.body.attributes || {}) },
        gstBps: req.body.gstBps ?? master.gstBps ?? 500,
        mrpPaise: effectiveMrp,
        sellingPricePaise: req.body.sellingPricePaise,
        moq: req.body.moq,
        maxOrderQty: req.body.maxOrderQty,
        isAvailableForOrder: req.body.isAvailableForOrder,
        isFeatured: req.body.isFeatured,
        hasExpiry: Boolean(req.body.hasExpiry || expDate),
        manufacturingDate: mfgDate,
        expiryDate: expDate,
        shelfLifeDays: req.body.shelfLifeDays,
        batchNo: req.body.batchNo,
        variants: builtVariants,
        storeDiscount: storeDiscountPayload,
        status: needsApproval ? 'pending_approval' : 'active',
        approvalStatus: needsApproval ? 'pending_approval' : 'approved',
        moderationStatus: needsApproval ? 'pending' : 'approved',
        isActive: !needsApproval,
      });

      const openingStock = Math.max(0, Number(req.body.initialStock || 0));
      const inv = await Inventory.findOneAndUpdate(
        { sellerId: shop._id, productId: product._id },
        {
          $setOnInsert: {
            sellerType: 'shop',
            sellerId: shop._id,
            productId: product._id,
            totalStock: openingStock,
            reservedStock: 0,
            availableStock: openingStock,
            lowStockThreshold: req.body.lowStockThreshold ?? 10,
            batches:
              openingStock > 0
                ? [{ batchNo: `INIT-${Date.now().toString(36).toUpperCase()}`, qty: openingStock }]
                : [],
          },
        },
        { upsert: true, new: true }
      );

      if (openingStock > 0) {
        await StockMovement.create({
          inventoryId: inv._id,
          sellerId: shop._id,
          productId: product._id,
          type: 'stock_in',
          deltaQty: openingStock,
          unit: product.unit,
          previousStock: 0,
          updatedStock: openingStock,
          referenceType: 'InitialListing',
          referenceId: product.sku,
          notes: 'Opening stock declared when listing master product',
          createdBy: req.user!._id,
          staffMemberName: req.user!.fullName,
        });
      }

      if (needsApproval) {
        const aprReq = await ProductApprovalRequest.create({
          requestNumber: generateRef('PRQ'),
          requestedBy: req.user!._id,
          requesterRole: 'retail_shopkeeper',
          sellerType: 'shop',
          sellerId: shop._id,
          sellerName: shop.name,
          name: product.name,
          sku: product.sku,
          barcode: product.barcode,
          description: product.description,
          categoryId: product.categoryId,
          subcategoryId: product.subcategoryId,
          brand: product.brand,
          unit: product.unit,
          packSize: product.packSize,
          suggestedMrpPaise: product.mrpPaise,
          sellerPricePaise: product.sellingPricePaise,
          initialStock: openingStock,
          images: product.images,
          masterProductId: master._id,
          status: 'pending',
          history: [{ action: 'SUBMITTED', notes: 'Store product listing awaiting Admin policy review', actorId: req.user!._id, timestamp: new Date() }],
        });
        product.approvalRequestId = aprReq._id;
        await product.save();
      }

      await Promise.all([
        RetailerPriceHistory.create({
          shopId: shop._id,
          productId: product._id,
          sku: product.sku,
          productName: product.name,
          previousMrpPaise: effectiveMrp,
          newMrpPaise: effectiveMrp,
          previousSellingPaise: req.body.sellingPricePaise,
          newSellingPaise: req.body.sellingPricePaise,
          changeReason: 'Initial store listing price',
          effectiveFrom: new Date(),
          changedBy: req.user!._id,
          changedByName: req.user!.fullName,
        }),
        ProductStatusHistory.create({
          productId: product._id,
          masterProductId: master._id,
          newStatus: product.status || 'active',
          newApprovalStatus: product.approvalStatus,
          reason: needsApproval ? 'Submitted for Admin listing approval' : 'Adopted approved Master Product',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        }),
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_PRODUCT_ADDED',
          targetId: String(product._id),
          details: { masterProductId: String(master._id), sku: product.sku, sellingPricePaise: product.sellingPricePaise },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:added', 'retailer-product:approval-updated'],
          payload: { name: product.name, sku: product.sku, approvalStatus: product.approvalStatus },
          publicFacing: !needsApproval,
        }),
      ]);

      return ok(
        res,
        enrichRetailerProduct({
          product: product.toObject() as unknown as Record<string, any>,
          inventory: inv.toObject() as unknown as Record<string, any>,
          policy,
        }),
        needsApproval ? 'Product submitted for Admin approval' : 'Product added to your store catalogue',
        201
      );
    })
  );

  // 5B. Direct Publish Custom Store Product (respects CatalogueSettings.requireApprovalForNewRetailerListing)
  r.post(
    '/direct-products',
    validate(
      z.object({
        name: z.string().min(2).max(240),
        nameHi: z.string().max(240).optional(),
        brand: z.string().min(1).max(120),
        sku: z.string().min(2).max(80),
        barcode: z.string().max(40).optional(),
        description: z.string().max(5000).default(''),
        categoryId: z.string(),
        subcategoryId: z.string().optional(),
        unit: z.enum(VALID_UNITS).default('pack'),
        packSize: z.string().min(1).max(60).default('1 Pack'),
        packagingType: z.string().max(60).default('Pouch'),
        taxClass: z.string().max(80).default('GST 5%'),
        gstBps: z.number().int().min(0).max(2800).default(500),
        mrpPaise: z.number().int().positive('Valid MRP is required'),
        sellingPricePaise: z.number().int().positive('Selling price must be greater than zero'),
        wholesalePricePaise: z.number().int().positive().optional(),
        initialStock: z.number().int().min(0).default(0),
        lowStockThreshold: z.number().int().min(0).default(5),
        moq: z.number().int().min(1).max(100).default(1),
        maxOrderQty: z.number().int().min(1).max(1000).default(100),
        isAvailableForOrder: z.boolean().default(true),
        isFeatured: z.boolean().default(false),
        submitForApproval: z.boolean().default(true),
        attributes: z.record(z.string()).default({}),
        images: z.array(z.string()).default([]),
        variants: z.array(z.record(z.any())).optional(),
        hasExpiry: z.boolean().optional(),
        manufacturingDate: z.string().optional().or(z.literal('')),
        expiryDate: z.string().optional().or(z.literal('')),
        shelfLifeDays: z.number().int().min(1).optional(),
        batchNo: z.string().max(60).optional(),
        ...expandedListingFieldsSchema,
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      if (!Types.ObjectId.isValid(req.body.categoryId)) {
        throw new AppError(400, 'Invalid categoryId', 'INVALID_CATEGORY');
      }
      if (req.body.sellingPricePaise > req.body.mrpPaise) {
        throw new AppError(400, 'Selling price cannot exceed MRP', 'PRICE_EXCEEDS_MRP');
      }
      const policy = await getCataloguePolicy();
      const normalizedSku = req.body.sku.trim().toUpperCase();
      const existing = await Product.findOne({ sellerType: 'shop', sellerId: shop._id, sku: normalizedSku }).lean();
      if (existing) {
        throw new AppError(409, `SKU ${normalizedSku} already exists in your store catalogue`, 'DUPLICATE_SKU');
      }

      const mfgDate = req.body.manufacturingDate ? new Date(req.body.manufacturingDate) : undefined;
      const expDate = req.body.expiryDate ? new Date(req.body.expiryDate) : undefined;
      if (mfgDate && expDate && expDate.getTime() <= mfgDate.getTime()) {
        throw new AppError(400, 'Expiry date must be later than manufacturing date', 'EXPIRY_BEFORE_MFG');
      }

      const isPublishIntent = req.body.submitForApproval !== false;
      const needsApproval = !isPublishIntent || Boolean(policy?.requireApprovalForNewRetailerListing);
      const isDraft = !isPublishIntent;

      const expandedFields = extractExpandedListingFields(req.body);
      const mediaSlotsInput = Array.isArray(expandedFields.mediaSlots) ? expandedFields.mediaSlots : [];
      if (expandedFields.mediaSlots) delete expandedFields.mediaSlots;
      const sellerImages = policy?.allowSellerCustomImages !== false ? mediaSlotsInput : [];
      const primaryFromSlots =
        sellerImages.find((m: { isPrimary?: boolean }) => m.isPrimary)?.url ||
        sellerImages[0]?.url ||
        req.body.images?.[0];
      const mergedImgs = Array.from(
        new Set([...(req.body.images || []), ...sellerImages.map((m: { url: string }) => m.url)].filter(Boolean))
      );

      const builtVariants: IProductVariant[] = ((req.body.variants as Array<Record<string, any>>) || []).map((v, idx) => {
        const vSell = Number(v.sellingPricePaise ?? req.body.sellingPricePaise);
        const vMrp = Number(v.mrpPaise ?? req.body.mrpPaise ?? vSell);
        if (vSell > vMrp) {
          throw new AppError(400, `Variant "${v.label || idx + 1}" selling price cannot exceed MRP`, 'PRICE_EXCEEDS_MRP');
        }
        return {
          ...v,
          variantId: v.variantId || generateRef('VAR'),
          label: String(v.label || v.packSize || req.body.packSize).trim(),
          sku: String(v.sku || `${normalizedSku}-V${idx + 1}`).trim().toUpperCase(),
          barcode: v.barcode || req.body.barcode,
          unit: (v.unit || req.body.unit) as ProductUnit,
          packSize: String(v.packSize || req.body.packSize),
          packagingType: v.packagingType || req.body.packagingType,
          mrpPaise: vMrp,
          sellingPricePaise: vSell,
          wholesalePricePaise: Number(v.wholesalePricePaise ?? vSell),
          moq: Number(v.moq || req.body.moq || 1),
          maxOrderQty: v.maxOrderQty ?? null,
          stockQty: v.stockQty ?? req.body.initialStock ?? 0,
          isAvailableForOrder: v.isAvailableForOrder !== false,
          status: v.status === 'inactive' ? 'inactive' : 'active',
        };
      });

      const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-${String(shop._id).slice(-4)}-${Date.now().toString(36)}`;
      const product = await Product.create({
        ...expandedFields,
        sellerType: 'shop',
        sellerId: shop._id,
        categoryId: req.body.categoryId,
        subcategoryId: req.body.subcategoryId || undefined,
        name: req.body.name.trim(),
        nameI18n: { en: req.body.name.trim(), hi: req.body.nameHi?.trim() || '' },
        slug,
        description: req.body.description || '',
        brand: req.body.brand.trim(),
        sku: normalizedSku,
        barcode: req.body.barcode?.trim() || undefined,
        images: mergedImgs,
        retailerImages: sellerImages,
        primaryImageUrl: primaryFromSlots,
        unit: req.body.unit,
        packSize: req.body.packSize,
        packagingType: req.body.packagingType,
        taxClass: req.body.taxClass,
        gstBps: req.body.gstBps,
        attributes: req.body.attributes || {},
        variants: builtVariants,
        mrpPaise: req.body.mrpPaise,
        sellingPricePaise: req.body.sellingPricePaise,
        wholesalePricePaise: req.body.wholesalePricePaise ?? req.body.sellingPricePaise,
        moq: req.body.moq || 1,
        maxOrderQty: req.body.maxOrderQty ?? 100,
        isAvailableForOrder: req.body.isAvailableForOrder !== false,
        isFeatured: Boolean(req.body.isFeatured),
        hasExpiry: Boolean(req.body.hasExpiry || expDate),
        manufacturingDate: mfgDate,
        expiryDate: expDate,
        shelfLifeDays: req.body.shelfLifeDays,
        batchNo: req.body.batchNo,
        status: isDraft ? 'draft' : needsApproval ? 'pending_approval' : 'active',
        approvalStatus: isDraft ? 'draft' : needsApproval ? 'pending_approval' : 'approved',
        moderationStatus: isDraft || needsApproval ? 'pending' : 'approved',
        isActive: !needsApproval,
      });

      const openingStock = Math.max(0, Number(req.body.initialStock || 0));
      const inv = await Inventory.create({
        sellerType: 'shop',
        sellerId: shop._id,
        productId: product._id,
        totalStock: openingStock,
        reservedStock: 0,
        availableStock: openingStock,
        lowStockThreshold: Math.max(0, Number(req.body.lowStockThreshold ?? 5)),
        batches: openingStock > 0 ? [{ batchNo: req.body.batchNo || generateRef('INIT'), qty: openingStock }] : [],
      });

      if (openingStock > 0) {
        await StockMovement.create({
          inventoryId: inv._id,
          sellerId: shop._id,
          productId: product._id,
          type: 'stock_in',
          deltaQty: openingStock,
          unit: product.unit,
          previousStock: 0,
          updatedStock: openingStock,
          referenceType: 'DirectStoreListing',
          referenceId: product.sku,
          notes: 'Opening stock declared on direct store product creation',
          createdBy: req.user!._id,
          staffMemberName: req.user!.fullName,
        });
      }

      if (isPublishIntent && needsApproval) {
        const aprReq = await ProductApprovalRequest.create({
          requestNumber: generateRef('PRQ'),
          requestedBy: req.user!._id,
          requesterRole: 'retail_shopkeeper',
          sellerType: 'shop',
          sellerId: shop._id,
          sellerName: shop.name,
          name: product.name,
          sku: product.sku,
          barcode: product.barcode,
          description: product.description,
          categoryId: product.categoryId,
          subcategoryId: product.subcategoryId,
          brand: product.brand,
          unit: product.unit,
          packSize: product.packSize,
          suggestedMrpPaise: product.mrpPaise,
          sellerPricePaise: product.sellingPricePaise,
          initialStock: openingStock,
          images: product.images,
          status: 'pending',
          history: [
            {
              action: 'SUBMITTED',
              notes: 'New custom store product awaiting Admin approval per CatalogueSettings',
              actorId: req.user!._id,
              timestamp: new Date(),
            },
          ],
        });
        product.approvalRequestId = aprReq._id;
        await product.save();
      }

      await Promise.all([
        RetailerPriceHistory.create({
          shopId: shop._id,
          productId: product._id,
          sku: product.sku,
          productName: product.name,
          previousMrpPaise: product.mrpPaise,
          newMrpPaise: product.mrpPaise,
          previousSellingPaise: product.sellingPricePaise,
          newSellingPaise: product.sellingPricePaise,
          changeReason: isDraft ? 'Saved draft store product' : needsApproval ? 'Submitted for Admin approval' : 'Published directly to store catalogue',
          effectiveFrom: new Date(),
          changedBy: req.user!._id,
          changedByName: req.user!.fullName,
        }),
        ProductStatusHistory.create({
          productId: product._id,
          newStatus: product.status || 'active',
          newApprovalStatus: product.approvalStatus,
          reason: isDraft ? 'Draft saved' : needsApproval ? 'Awaiting Admin approval' : 'Published directly by Retailer',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        }),
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: isDraft ? 'RETAILER_PRODUCT_DRAFT_SAVED' : needsApproval ? 'RETAILER_PRODUCT_SUBMITTED' : 'RETAILER_PRODUCT_PUBLISHED',
          targetId: String(product._id),
          details: { sku: product.sku, sellingPricePaise: product.sellingPricePaise, directPublish: !needsApproval },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: !needsApproval
            ? ['retailer-product:added', 'retailer-product:activated', 'product:created', 'product:published']
            : ['retailer-product:added', 'retailer-product:approval-updated'],
          payload: { name: product.name, sku: product.sku, approvalStatus: product.approvalStatus, status: product.status },
          publicFacing: !needsApproval,
        }),
      ]);

      return ok(
        res,
        enrichRetailerProduct({
          product: product.toObject() as unknown as Record<string, any>,
          inventory: inv.toObject() as unknown as Record<string, any>,
          policy,
        }),
        isDraft
          ? 'Product saved as draft in your store'
          : needsApproval
            ? 'Product submitted for Admin approval'
            : 'Product published live to your storefront!',
        201
      );
    })
  );

  // 6. Update Store-Specific Settings (never mutates global MasterProduct fields)
  r.put(
    '/my-products/:id',
    validate(
      z.object({
        unit: z.enum(VALID_UNITS).optional(),
        packSize: z.string().min(1).max(60).optional(),
        packagingType: z.string().max(60).optional(),
        mrpPaise: z.number().int().positive().optional(),
        sellingPricePaise: z.number().int().positive().optional(),
        moq: z.number().int().min(1).max(100).optional(),
        maxOrderQty: z.number().int().min(1).max(1000).optional(),
        isFeatured: z.boolean().optional(),
        isAvailableForOrder: z.boolean().optional(),
        descriptionOverride: z.string().max(5000).optional(),
        hsnCode: z.string().max(20).optional(),
        taxClass: z.string().max(80).optional(),
        gstBps: z.number().int().min(0).max(2800).optional(),
        hasExpiry: z.boolean().optional(),
        manufacturingDate: z.string().optional().or(z.literal('')),
        expiryDate: z.string().optional().or(z.literal('')),
        shelfLifeDays: z.number().int().min(1).optional(),
        batchNo: z.string().max(60).optional(),
        attributes: z.record(z.string()).optional(),
        ...expandedListingFieldsSchema,
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const [product, policy] = await Promise.all([
        Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id }),
        getCataloguePolicy(),
      ]);
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      if (req.body.unit) {
        const master = product.masterProductId ? await MasterProduct.findById(product.masterProductId).lean() : null;
        if (master) {
          const permittedUnits = await getPermittedUnitsForMaster(master);
          if (!permittedUnits.includes(req.body.unit)) {
            throw new AppError(400, `Unit "${req.body.unit}" is not allowed for this product`, 'INVALID_PRODUCT_UNIT');
          }
        }
        product.unit = req.body.unit;
      }
      if (req.body.packSize !== undefined) product.packSize = req.body.packSize.trim();
      if (req.body.packagingType !== undefined) product.packagingType = req.body.packagingType.trim();
      if (req.body.mrpPaise !== undefined && policy?.allowRetailerMrpOverride !== false) {
        product.mrpPaise = req.body.mrpPaise;
      }
      if (req.body.sellingPricePaise !== undefined) {
        if (req.body.sellingPricePaise > product.mrpPaise) {
          throw new AppError(400, 'Selling price cannot exceed MRP', 'PRICE_EXCEEDS_MRP');
        }
        product.sellingPricePaise = req.body.sellingPricePaise;
      }
      if (req.body.moq !== undefined) product.moq = req.body.moq;
      if (req.body.maxOrderQty !== undefined) {
        if (req.body.maxOrderQty < product.moq) {
          throw new AppError(400, 'Max order quantity cannot be less than MOQ', 'INVALID_QTY_BOUNDS');
        }
        product.maxOrderQty = req.body.maxOrderQty;
      }
      if (req.body.isFeatured !== undefined) product.isFeatured = req.body.isFeatured;
      if (req.body.isAvailableForOrder !== undefined) product.isAvailableForOrder = req.body.isAvailableForOrder;
      if (req.body.descriptionOverride !== undefined) {
        product.descriptionOverride = req.body.descriptionOverride.trim();
        if (product.descriptionOverride) product.description = product.descriptionOverride;
      }
      if (req.body.hsnCode !== undefined) product.hsnCode = req.body.hsnCode.trim();
      if (req.body.taxClass !== undefined) product.taxClass = req.body.taxClass.trim();
      if (req.body.gstBps !== undefined) product.gstBps = req.body.gstBps;
      if (req.body.attributes !== undefined) product.attributes = req.body.attributes;

      const nextMfg = req.body.manufacturingDate !== undefined
        ? (req.body.manufacturingDate ? new Date(req.body.manufacturingDate) : undefined)
        : product.manufacturingDate;
      const nextExp = req.body.expiryDate !== undefined
        ? (req.body.expiryDate ? new Date(req.body.expiryDate) : undefined)
        : product.expiryDate;
      if (nextMfg && nextExp && nextExp.getTime() <= nextMfg.getTime()) {
        throw new AppError(400, 'Expiry date must be later than manufacturing date', 'EXPIRY_BEFORE_MFG');
      }
      if (req.body.hasExpiry !== undefined) product.hasExpiry = req.body.hasExpiry;
      product.manufacturingDate = nextMfg;
      product.expiryDate = nextExp;
      if (req.body.shelfLifeDays !== undefined) product.shelfLifeDays = req.body.shelfLifeDays;
      if (req.body.batchNo !== undefined) product.batchNo = req.body.batchNo.trim();

      const expanded = extractExpandedListingFields(req.body);
      if (Array.isArray(expanded.mediaSlots) && policy?.allowSellerCustomImages !== false) {
        product.retailerImages = expanded.mediaSlots;
        const master = product.masterProductId ? await MasterProduct.findById(product.masterProductId).lean() : null;
        const primaryUrl = expanded.mediaSlots.find((m: { isPrimary?: boolean }) => m.isPrimary)?.url || expanded.mediaSlots[0]?.url;
        if (primaryUrl) product.primaryImageUrl = primaryUrl;
        product.images = resolveProductDisplayImages({
          product: product.toObject() as Partial<IProduct>,
          masterProduct: master as any,
          allowSellerCustomImages: true,
        });
        delete expanded.mediaSlots;
      }
      Object.assign(product, expanded);
      await product.save();

      await logCatalogueActivity({
        shopId: shop._id,
        req,
        roleCode,
        action: 'RETAILER_PRODUCT_UPDATED',
        targetId: String(product._id),
        details: req.body,
      });
      await emitCatalogueSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        productId: product._id,
        events: ['retailer-product:updated', 'product:updated', 'price:updated'],
        payload: { sku: product.sku },
        publicFacing: true,
      });
      return ok(res, product, 'Store product updated');
    })
  );

  // 7. Activate / Deactivate / Archive Listing
  r.patch(
    '/my-products/:id/status',
    validate(
      z.object({
        isActive: z.boolean(),
        status: z.enum(['active', 'inactive', 'archived']).optional(),
        reason: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const [product, policy] = await Promise.all([
        Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id }),
        getCataloguePolicy(),
      ]);
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      if (req.body.isActive) {
        if (product.approvalStatus === 'rejected' || product.status === 'rejected') {
          throw new AppError(403, 'Rejected product cannot be activated until updated and resubmitted', 'APPROVAL_REQUIRED');
        }
        const approvalMandatory = Boolean(policy?.requireApprovalForNewRetailerListing);
        if (product.approvalStatus && product.approvalStatus !== 'approved') {
          if (approvalMandatory) {
            throw new AppError(403, 'Cannot activate a product before Admin approval', 'APPROVAL_REQUIRED');
          }
          product.approvalStatus = 'approved';
          product.moderationStatus = 'approved';
          if (product.approvalRequestId) {
            await ProductApprovalRequest.updateOne(
              { _id: product.approvalRequestId, status: { $in: ['pending', 'draft', 'submitted'] } },
              {
                $set: {
                  status: 'approved',
                  adminNotes: 'Published by Retailer under CatalogueSettings (requireApprovalForNewRetailerListing=false)',
                  reviewedAt: new Date(),
                },
              }
            );
          }
        }
        if (product.masterProductId) {
          const mp = await MasterProduct.findById(product.masterProductId).select('isActive status').lean();
          if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
            throw new AppError(403, 'Master product is globally deactivated by Admin', 'MASTER_PRODUCT_DEACTIVATED');
          }
        }
      }

      const prevStatus = product.status || (product.isActive ? 'active' : 'inactive');
      product.isActive = req.body.isActive;
      product.status = req.body.status || (req.body.isActive ? 'active' : 'inactive');
      await product.save();

      await Promise.all([
        ProductStatusHistory.create({
          productId: product._id,
          masterProductId: product.masterProductId,
          previousStatus: prevStatus,
          newStatus: product.status,
          reason: req.body.reason?.trim() || (product.isActive ? 'Activated by retailer' : 'Deactivated by retailer'),
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        }),
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: product.isActive ? 'RETAILER_PRODUCT_ACTIVATED' : 'RETAILER_PRODUCT_DEACTIVATED',
          targetId: String(product._id),
          details: { previousStatus: prevStatus, newStatus: product.status, reason: req.body.reason },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: product.isActive
            ? ['retailer-product:activated', 'product:published']
            : ['retailer-product:deactivated', 'product:deleted'],
          payload: { isActive: product.isActive, status: product.status },
          publicFacing: true,
        }),
      ]);

      return ok(res, product, `Product ${product.isActive ? 'activated' : 'deactivated'}`);
    })
  );

  // 8. Availability Management (Separate from Inventory Stock)
  r.patch(
    '/my-products/:id/availability',
    validate(
      z.object({
        isAvailableForOrder: z.boolean(),
        scheduledAvailableFrom: z.string().nullable().optional(),
        scheduledAvailableTo: z.string().nullable().optional(),
        availabilityReason: z.string().max(300).optional(),
        variantAvailability: z
          .array(
            z.object({
              variantId: z.string(),
              isAvailableForOrder: z.boolean(),
            })
          )
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      if (req.body.scheduledAvailableFrom && req.body.scheduledAvailableTo) {
        if (new Date(req.body.scheduledAvailableFrom) >= new Date(req.body.scheduledAvailableTo)) {
          throw new AppError(400, 'Scheduled availability end time must be after start time', 'INVALID_DATE_RANGE');
        }
      }

      product.isAvailableForOrder = req.body.isAvailableForOrder;
      if (req.body.scheduledAvailableFrom !== undefined) {
        product.scheduledAvailableFrom = req.body.scheduledAvailableFrom ? new Date(req.body.scheduledAvailableFrom) : undefined;
      }
      if (req.body.scheduledAvailableTo !== undefined) {
        product.scheduledAvailableTo = req.body.scheduledAvailableTo ? new Date(req.body.scheduledAvailableTo) : undefined;
      }
      if (req.body.availabilityReason !== undefined) {
        product.availabilityReason = req.body.availabilityReason.trim();
      }
      if (Array.isArray(req.body.variantAvailability) && Array.isArray(product.variants)) {
        const avMap = new Map<string, boolean>(
          req.body.variantAvailability.map((va: { variantId: string; isAvailableForOrder: boolean }) => [
            va.variantId,
            va.isAvailableForOrder,
          ])
        );
        for (const v of product.variants) {
          if (avMap.has(v.variantId)) {
            v.isAvailableForOrder = avMap.get(v.variantId);
          }
        }
      }
      await product.save();

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_PRODUCT_AVAILABILITY_UPDATED',
          targetId: String(product._id),
          details: { isAvailableForOrder: product.isAvailableForOrder, reason: product.availabilityReason },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:availability-updated'],
          payload: { isAvailableForOrder: product.isAvailableForOrder },
          publicFacing: true,
        }),
      ]);

      return ok(res, product, `Product marked ${product.isAvailableForOrder ? 'Available' : 'Unavailable'} for ordering`);
    })
  );

  // 9. Selling Price Management + Price History Audit
  r.put(
    '/my-products/:id/pricing',
    validate(
      z.object({
        sellingPricePaise: z.number().int().positive('Selling price must be greater than 0'),
        mrpPaise: z.number().int().positive().optional(),
        variantId: z.string().optional(),
        reason: z.string().max(240).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'pricing.manage');
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      const [master, policy] = await Promise.all([
        product.masterProductId ? MasterProduct.findById(product.masterProductId).select('suggestedMrpPaise variants').lean() : null,
        getCataloguePolicy(),
      ]);

      if (req.body.variantId) {
        const variant = (product.variants || []).find((v) => v.variantId === req.body.variantId);
        if (!variant) throw new AppError(404, 'Variant not found', 'VARIANT_NOT_FOUND');
        const nextMrp =
          policy?.allowRetailerMrpOverride && req.body.mrpPaise
            ? req.body.mrpPaise
            : variant.mrpPaise;
        if (req.body.sellingPricePaise > nextMrp) {
          throw new AppError(
            400,
            `Selling price (₹${(req.body.sellingPricePaise / 100).toFixed(2)}) cannot exceed MRP (₹${(nextMrp / 100).toFixed(2)})`,
            'PRICE_EXCEEDS_MRP'
          );
        }
        const prevMrp = variant.mrpPaise;
        const prevSell = variant.sellingPricePaise ?? variant.wholesalePricePaise ?? product.sellingPricePaise;
        variant.mrpPaise = nextMrp;
        variant.sellingPricePaise = req.body.sellingPricePaise;
        variant.wholesalePricePaise = req.body.sellingPricePaise;
        await product.save();

        await RetailerPriceHistory.create({
          shopId: shop._id,
          productId: product._id,
          variantId: variant.variantId,
          variantLabel: variant.label,
          sku: variant.sku,
          productName: product.name,
          previousMrpPaise: prevMrp,
          newMrpPaise: nextMrp,
          previousSellingPaise: prevSell,
          newSellingPaise: req.body.sellingPricePaise,
          changeReason: req.body.reason?.trim() || 'Variant selling price updated',
          effectiveFrom: new Date(),
          changedBy: req.user!._id,
          changedByName: req.user!.fullName,
        });
      } else {
        const baseMasterMrp = master?.suggestedMrpPaise || product.mrpPaise;
        const nextMrp =
          req.body.mrpPaise !== undefined
            ? policy?.allowRetailerMrpOverride
              ? req.body.mrpPaise
              : Math.min(req.body.mrpPaise, baseMasterMrp)
            : product.mrpPaise;

        if (!policy?.allowRetailerMrpOverride && req.body.mrpPaise && req.body.mrpPaise !== product.mrpPaise) {
          throw new AppError(403, 'Admin catalogue policy locks MRP to Master Catalogue MRP', 'MRP_LOCKED_BY_ADMIN');
        }
        if (req.body.sellingPricePaise > nextMrp) {
          throw new AppError(
            400,
            `Selling price (₹${(req.body.sellingPricePaise / 100).toFixed(2)}) cannot exceed MRP (₹${(nextMrp / 100).toFixed(2)})`,
            'PRICE_EXCEEDS_MRP'
          );
        }

        const prevMrp = product.mrpPaise;
        const prevSell = product.sellingPricePaise;
        product.mrpPaise = nextMrp;
        product.sellingPricePaise = req.body.sellingPricePaise;
        await product.save();

        await RetailerPriceHistory.create({
          shopId: shop._id,
          productId: product._id,
          sku: product.sku,
          productName: product.name,
          previousMrpPaise: prevMrp,
          newMrpPaise: nextMrp,
          previousSellingPaise: prevSell,
          newSellingPaise: req.body.sellingPricePaise,
          changeReason: req.body.reason?.trim() || 'Selling price updated',
          effectiveFrom: new Date(),
          changedBy: req.user!._id,
          changedByName: req.user!.fullName,
        });
      }

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_PRICE_UPDATED',
          targetId: String(product._id),
          details: req.body,
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:price-updated', 'PRODUCT_PRICE_UPDATED'],
          payload: { sellingPricePaise: product.sellingPricePaise, mrpPaise: product.mrpPaise },
          publicFacing: true,
        }),
      ]);

      return ok(
        res,
        {
          product,
          effectivePricing: computeRetailerProductEffectivePrice({ product: product.toObject() as Partial<IProduct> }),
        },
        'Selling price updated & logged in price history'
      );
    })
  );

  r.get(
    '/my-products/:id/price-history',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const history = await RetailerPriceHistory.find({ shopId: shop._id, productId: req.params.id })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      return ok(
        res,
        history.map((h) => ({
          ...h,
          previousPricePaise: h.previousSellingPaise,
          newPricePaise: h.newSellingPaise,
          reason: h.changeReason,
          effectiveAt: h.effectiveFrom || (h as { createdAt?: Date }).createdAt,
        }))
      );
    })
  );

  // 10. Variants Management
  r.put(
    '/my-products/:id/variants',
    validate(
      z.object({
        variants: z
          .array(
            z.object({
              variantId: z.string().optional(),
              masterVariantId: z.string().optional(),
              label: z.string().min(1).max(80),
              sku: z.string().min(2).max(60),
              barcode: z.string().max(64).optional(),
              unit: z.enum(VALID_UNITS),
              packSize: z.string().min(1).max(60),
              mrpPaise: z.number().int().positive(),
              sellingPricePaise: z.number().int().positive(),
              moq: z.number().int().min(1).default(1),
              maxOrderQty: z.number().int().min(1).nullable().optional(),
              status: z.enum(['active', 'inactive', 'out_of_stock']).default('active'),
              isAvailableForOrder: z.boolean().default(true),
              imageUrl: z.string().optional(),
            })
          )
          .max(50),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      const [master, policy] = await Promise.all([
        product.masterProductId ? MasterProduct.findById(product.masterProductId).lean() : null,
        getCataloguePolicy(),
      ]);
      const permittedUnits = master ? await getPermittedUnitsForMaster(master) : VALID_UNITS.slice();
      const maxVariants = policy?.maxVariantsPerProduct || 25;
      if (req.body.variants.length > maxVariants) {
        throw new AppError(400, `Maximum ${maxVariants} variants permitted per product`, 'MAX_VARIANTS_EXCEEDED');
      }

      const prevVariantMap = new Map((product.variants || []).map((v) => [v.variantId, v]));
      const seenSkus = new Set<string>();
      const nextVariants: IProductVariant[] = [];

      for (const v of req.body.variants) {
        const cleanSku = v.sku.trim().toUpperCase();
        if (seenSkus.has(cleanSku)) {
          throw new AppError(409, `Duplicate variant SKU "${cleanSku}"`, 'DUPLICATE_SKU');
        }
        seenSkus.add(cleanSku);
        if (!permittedUnits.includes(v.unit)) {
          throw new AppError(400, `Unit "${v.unit}" is not permitted for this product`, 'INVALID_PRODUCT_UNIT');
        }
        if (v.sellingPricePaise > v.mrpPaise) {
          throw new AppError(400, `Variant "${v.label}" selling price cannot exceed MRP`, 'PRICE_EXCEEDS_MRP');
        }
        const existingVar = v.variantId ? prevVariantMap.get(v.variantId) : undefined;
        nextVariants.push({
          variantId: v.variantId || generateRef('VAR'),
          masterVariantId: v.masterVariantId || existingVar?.masterVariantId,
          label: v.label.trim(),
          sku: cleanSku,
          barcode: v.barcode?.trim() || undefined,
          unit: v.unit,
          packSize: v.packSize.trim(),
          packagingType: existingVar?.packagingType || product.packagingType,
          mrpPaise: v.mrpPaise,
          sellingPricePaise: v.sellingPricePaise,
          wholesalePricePaise: v.sellingPricePaise,
          discountType: existingVar?.discountType || 'none',
          discountValue: existingVar?.discountValue || 0,
          discountStartsAt: existingVar?.discountStartsAt,
          discountEndsAt: existingVar?.discountEndsAt,
          isAvailableForOrder: v.isAvailableForOrder !== false,
          moq: v.moq || 1,
          maxOrderQty: v.maxOrderQty ?? null,
          stockQty: existingVar?.stockQty ?? 0,
          imageUrl: v.imageUrl || existingVar?.imageUrl,
          status: v.status,
        });
      }

      product.variants = nextVariants;
      await product.save();

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_VARIANTS_UPDATED',
          targetId: String(product._id),
          details: { count: nextVariants.length },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:variant-updated', 'retailer-product:price-updated'],
          payload: { variantsCount: nextVariants.length },
          publicFacing: true,
        }),
      ]);

      return ok(res, product.variants, 'Product variants saved');
    })
  );

  // 11. Store Product & Variant Discounts
  function validateAndBuildDiscount(
    body: {
      isActive: boolean;
      name?: string;
      discountType: 'percentage' | 'fixed';
      value: number;
      variantId?: string;
      startsAt?: string;
      endsAt?: string;
      minPurchaseQty?: number;
      maxDiscountPaise?: number;
    },
    basePricePaise: number
  ) {
    if (body.startsAt && body.endsAt && new Date(body.startsAt) >= new Date(body.endsAt)) {
      throw new AppError(400, 'Discount end date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (body.isActive) {
      if (body.discountType === 'percentage' && (body.value <= 0 || body.value > 90)) {
        throw new AppError(400, 'Percentage discount must be between 1% and 90%', 'INVALID_DISCOUNT_VALUE');
      }
      if (body.discountType === 'fixed') {
        if (body.value <= 0 || body.value >= basePricePaise) {
          throw new AppError(
            400,
            'Fixed discount must be > ₹0 and less than the product selling price',
            'INVALID_DISCOUNT_VALUE'
          );
        }
      }
    }
    return {
      isActive: body.isActive,
      name: body.name?.trim() || 'Store Offer',
      discountType: body.discountType,
      value: body.value,
      variantId: body.variantId || undefined,
      minPurchaseQty: body.minPurchaseQty || 1,
      maxDiscountPaise: body.maxDiscountPaise || undefined,
      startsAt: body.startsAt ? new Date(body.startsAt) : undefined,
      endsAt: body.endsAt ? new Date(body.endsAt) : undefined,
      updatedAt: new Date(),
    };
  }

  r.put(
    '/my-products/:id/discounts',
    validate(
      z.object({
        isActive: z.boolean(),
        name: z.string().max(80).optional(),
        discountType: z.enum(['percentage', 'fixed']).default('percentage'),
        value: z.number().min(0),
        variantId: z.string().optional(),
        startsAt: z.string().optional().or(z.literal('')),
        endsAt: z.string().optional().or(z.literal('')),
        minPurchaseQty: z.number().int().min(1).default(1),
        maxDiscountPaise: z.number().int().min(0).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'promotions.manage');
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      if (req.body.variantId) {
        const variant = (product.variants || []).find((v) => v.variantId === req.body.variantId);
        if (!variant) throw new AppError(404, 'Variant not found', 'VARIANT_NOT_FOUND');
        const targetSell = variant.sellingPricePaise ?? product.sellingPricePaise;
        const built = validateAndBuildDiscount(req.body, targetSell);
        variant.discountType = built.isActive ? built.discountType : 'none';
        variant.discountValue = built.isActive ? built.value : 0;
        variant.discountStartsAt = built.startsAt;
        variant.discountEndsAt = built.endsAt;
      } else {
        product.storeDiscount = validateAndBuildDiscount(req.body, product.sellingPricePaise);
      }
      await product.save();

      const effectivePricing = computeRetailerProductEffectivePrice({
        product: product.toObject() as Partial<IProduct>,
      });

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_DISCOUNT_UPDATED',
          targetId: String(product._id),
          details: { ...req.body, effectivePricePaise: effectivePricing.effectivePricePaise },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:discount-updated', 'PRODUCT_PRICE_UPDATED'],
          payload: { effectivePricePaise: effectivePricing.effectivePricePaise },
          publicFacing: true,
        }),
      ]);

      return ok(res, { product, effectivePricing }, 'Store discount rules saved');
    })
  );

  // 12. Retailer Product Images Management (Respects Admin Policy & Keeps Master Images Read-Only)
  r.post(
    '/my-products/:id/images',
    uploadProdMedia.single('file'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const policy = await getCataloguePolicy();
      if (policy?.allowSellerCustomImages === false) {
        throw new AppError(
          403,
          'Admin catalogue policy prohibits custom retailer product images. Master Catalogue images are used.',
          'IMAGES_LOCKED_BY_ADMIN'
        );
      }

      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');
      if (!req.file) throw new AppError(400, 'Image file is required', 'FILE_REQUIRED');

      let url = '';
      let fileKey = '';
      if (process.env.NODE_ENV !== 'test' && ensureCloudinaryConfigured()) {
        const uploaded = await uploadImageBuffer(req.file.buffer, `kiranasetu/shops/${String(shop._id)}/products`);
        url = uploaded.url;
        fileKey = uploaded.publicId;
      } else {
        if (!fs.existsSync(CMS_MEDIA_STORAGE_DIR)) {
          fs.mkdirSync(CMS_MEDIA_STORAGE_DIR, { recursive: true });
        }
        const extRaw = path.extname(req.file.originalname || '').toLowerCase();
        const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(extRaw) ? extRaw : '.png';
        fileKey = `rprod-${String(shop._id)}-${Date.now()}-${randomUUID().slice(0, 6)}${safeExt}`;
        fs.writeFileSync(path.join(CMS_MEDIA_STORAGE_DIR, fileKey), req.file.buffer);
        url = `/api/cms/media/${fileKey}`;
      }

      product.retailerImages = product.retailerImages || [];
      if (product.retailerImages.length >= 10) {
        throw new AppError(400, 'Maximum 10 store-specific images allowed per product', 'MAX_IMAGES_REACHED');
      }
      const makePrimary = req.body.isPrimary === 'true' || req.body.isPrimary === true || product.retailerImages.length === 0;
      if (makePrimary) {
        product.retailerImages.forEach((img) => {
          img.isPrimary = false;
        });
        product.primaryImageUrl = url;
      }
      const newEntry = {
        id: randomUUID(),
        url,
        fileKey,
        caption: typeof req.body.caption === 'string' ? req.body.caption.trim() : undefined,
        isPrimary: makePrimary,
        sortOrder: product.retailerImages.length,
        uploadedAt: new Date(),
      };
      product.retailerImages.push(newEntry);

      const master = product.masterProductId ? await MasterProduct.findById(product.masterProductId).lean() : null;
      product.images = resolveProductDisplayImages({
        product: product.toObject() as Partial<IProduct>,
        masterProduct: master as any,
        allowSellerCustomImages: true,
      });
      await product.save();

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'RETAILER_PRODUCT_IMAGE_ADDED',
          targetId: String(product._id),
          details: { imageId: newEntry.id, url },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          productId: product._id,
          events: ['retailer-product:image-updated'],
          payload: { url },
          publicFacing: true,
        }),
      ]);

      return ok(res, { image: newEntry, retailerImages: product.retailerImages, images: product.images }, 'Product image uploaded', 201);
    })
  );

  r.put(
    '/my-products/:id/images/order',
    validate(
      z.object({
        orderedIds: z.array(z.string()).min(1),
        primaryImageId: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const policy = await getCataloguePolicy();
      if (policy?.allowSellerCustomImages === false) {
        throw new AppError(403, 'Admin catalogue policy restricts retailer product image edits', 'IMAGES_LOCKED_BY_ADMIN');
      }
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      const map = new Map((product.retailerImages || []).map((i) => [i.id, i]));
      const reordered = [];
      for (let i = 0; i < req.body.orderedIds.length; i++) {
        const entry = map.get(req.body.orderedIds[i]);
        if (entry) {
          reordered.push({
            id: entry.id,
            url: entry.url,
            fileKey: entry.fileKey,
            caption: entry.caption,
            isPrimary: req.body.primaryImageId ? entry.id === req.body.primaryImageId : Boolean(entry.isPrimary),
            sortOrder: i,
            uploadedAt: entry.uploadedAt || new Date(),
          });
        }
      }
      product.retailerImages = reordered;
      const prim = reordered.find((rImg) => rImg.isPrimary) || reordered[0];
      product.primaryImageUrl = prim?.url;
      const master = product.masterProductId ? await MasterProduct.findById(product.masterProductId).lean() : null;
      product.images = resolveProductDisplayImages({
        product: product.toObject() as Partial<IProduct>,
        masterProduct: master as any,
        allowSellerCustomImages: true,
      });
      await product.save();

      await logCatalogueActivity({ shopId: shop._id, req, roleCode, action: 'RETAILER_PRODUCT_IMAGE_REORDERED', targetId: String(product._id) });
      await emitCatalogueSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        productId: product._id,
        events: ['retailer-product:image-updated'],
        publicFacing: true,
      });

      return ok(res, { retailerImages: product.retailerImages, images: product.images }, 'Image order updated');
    })
  );

  r.delete(
    '/my-products/:id/images/:imageId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'products.manage');
      const product = await Product.findOne({ _id: req.params.id, sellerType: 'shop', sellerId: shop._id });
      if (!product) throw new AppError(404, 'Store product not found', 'NOT_FOUND');

      product.retailerImages = product.retailerImages || [];
      const idx = product.retailerImages.findIndex((img) => img.id === req.params.imageId);
      if (idx < 0) throw new AppError(404, 'Retailer image not found (Admin master images cannot be deleted by retailer)', 'NOT_FOUND');

      const [removed] = product.retailerImages.splice(idx, 1);
      if (removed.fileKey && removed.fileKey.startsWith(`rprod-${String(shop._id)}-`)) {
        const pth = path.join(CMS_MEDIA_STORAGE_DIR, path.basename(removed.fileKey));
        if (fs.existsSync(pth)) {
          try {
            fs.unlinkSync(pth);
          } catch {
            // ignore safe unlink error
          }
        }
      }
      if (product.primaryImageUrl === removed.url) {
        product.primaryImageUrl = product.retailerImages[0]?.url;
        if (product.retailerImages[0]) product.retailerImages[0].isPrimary = true;
      }
      const master = product.masterProductId ? await MasterProduct.findById(product.masterProductId).lean() : null;
      product.images = resolveProductDisplayImages({
        product: product.toObject() as Partial<IProduct>,
        masterProduct: master as any,
        allowSellerCustomImages: true,
      });
      await product.save();

      await logCatalogueActivity({ shopId: shop._id, req, roleCode, action: 'RETAILER_PRODUCT_IMAGE_DELETED', targetId: String(product._id), details: { imageId: removed.id } });
      await emitCatalogueSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        productId: product._id,
        events: ['retailer-product:image-updated'],
        publicFacing: true,
      });

      return ok(res, { retailerImages: product.retailerImages, images: product.images }, 'Retailer product image removed');
    })
  );

  // 13. Bulk Operations (Activate/Deactivate/Availability/Price Update/Discount) + Validated Bulk Import
  r.post(
    '/my-products/bulk-update',
    validate(
      z.object({
        productIds: z.array(z.string()).min(1).max(200),
        operation: z.enum(['activate', 'deactivate', 'mark_available', 'mark_unavailable', 'adjust_price_pct', 'set_discount_pct', 'clear_discount']),
        value: z.number().optional(),
        reason: z.string().max(240).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(
        req.user!._id,
        req.body.operation === 'adjust_price_pct' ? 'pricing.manage' : 'products.manage'
      );

      const validIds = req.body.productIds.filter((id: string) => Types.ObjectId.isValid(id));
      const docs = await Product.find({ _id: { $in: validIds }, sellerType: 'shop', sellerId: shop._id }).populate('masterProductId', 'isActive status').lean();
      const docMap = new Map(docs.map((d) => [String(d._id), d]));

      const succeeded: string[] = [];
      const failed: Array<{ productId: string; name?: string; reason: string }> = [];

      for (const pid of req.body.productIds) {
        const d = docMap.get(pid);
        if (!d) {
          failed.push({ productId: pid, reason: 'Product not found in your store' });
          continue;
        }
        try {
          if (req.body.operation === 'activate') {
            const mp = d.masterProductId as unknown as { isActive?: boolean; status?: string } | null;
            if (d.approvalStatus && d.approvalStatus !== 'approved') {
              throw new Error('Pending or rejected Admin approval');
            }
            if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
              throw new Error('Master product globally deactivated by Admin');
            }
            await Product.updateOne({ _id: d._id }, { $set: { isActive: true, status: 'active' } });
          } else if (req.body.operation === 'deactivate') {
            await Product.updateOne({ _id: d._id }, { $set: { isActive: false, status: 'inactive' } });
          } else if (req.body.operation === 'mark_available') {
            await Product.updateOne({ _id: d._id }, { $set: { isAvailableForOrder: true, availabilityReason: '' } });
          } else if (req.body.operation === 'mark_unavailable') {
            await Product.updateOne({ _id: d._id }, { $set: { isAvailableForOrder: false, availabilityReason: req.body.reason || 'Bulk unavailable' } });
          } else if (req.body.operation === 'adjust_price_pct') {
            const pct = Number(req.body.value ?? 0);
            if (pct < -50 || pct > 100) throw new Error('Percentage adjustment must be between -50% and +100%');
            const newPrice = Math.max(100, Math.round(d.sellingPricePaise * (1 + pct / 100)));
            if (newPrice > d.mrpPaise) throw new Error(`Adjusted price ₹${(newPrice / 100).toFixed(2)} exceeds MRP`);
            await Product.updateOne({ _id: d._id }, { $set: { sellingPricePaise: newPrice } });
            await RetailerPriceHistory.create({
              shopId: shop._id,
              productId: d._id,
              sku: d.sku,
              productName: d.name,
              previousMrpPaise: d.mrpPaise,
              newMrpPaise: d.mrpPaise,
              previousSellingPaise: d.sellingPricePaise,
              newSellingPaise: newPrice,
              changeReason: req.body.reason || `Bulk price change (${pct >= 0 ? '+' : ''}${pct}%)`,
              effectiveFrom: new Date(),
              changedBy: req.user!._id,
              changedByName: req.user!.fullName,
            });
          } else if (req.body.operation === 'set_discount_pct') {
            const discPct = Number(req.body.value ?? 0);
            if (discPct <= 0 || discPct > 80) throw new Error('Discount % must be 1–80');
            await Product.updateOne(
              { _id: d._id },
              {
                $set: {
                  storeDiscount: {
                    isActive: true,
                    name: `${discPct}% Store Offer`,
                    discountType: 'percentage',
                    value: discPct,
                    minPurchaseQty: 1,
                    updatedAt: new Date(),
                  },
                },
              }
            );
          } else if (req.body.operation === 'clear_discount') {
            await Product.updateOne({ _id: d._id }, { $set: { 'storeDiscount.isActive': false } });
          }
          succeeded.push(pid);
        } catch (err) {
          failed.push({ productId: pid, name: d.name, reason: err instanceof Error ? err.message : 'Failed' });
        }
      }

      if (succeeded.length === 0) {
        throw new AppError(400, failed[0]?.reason || 'No records updated in bulk operation', 'BULK_OPERATION_FAILED', { failed });
      }

      await Promise.all([
        logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: `BULK_${req.body.operation.toUpperCase()}`,
          details: { succeededCount: succeeded.length, failedCount: failed.length, value: req.body.value },
        }),
        emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          events: ['retailer-product:updated', 'PRODUCT_PRICE_UPDATED'],
          payload: { operation: req.body.operation, count: succeeded.length },
          publicFacing: true,
        }),
      ]);

      return ok(res, { succeeded, failed, updatedCount: succeeded.length }, `Updated ${succeeded.length} products${failed.length ? ` (${failed.length} skipped)` : ''}`);
    })
  );

  r.post(
    '/my-products/bulk-import',
    validate(
      z.object({
        rows: z
          .array(
            z.object({
              sku: z.string().min(2),
              sellingPricePaise: z.number().int().positive(),
              isActive: z.boolean().optional(),
              isAvailableForOrder: z.boolean().optional(),
            })
          )
          .min(1)
          .max(200),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'pricing.manage');
      const errors: Array<{ row: number; sku: string; reason: string }> = [];
      let updatedCount = 0;

      for (let i = 0; i < req.body.rows.length; i++) {
        const row = req.body.rows[i];
        const cleanSku = row.sku.trim().toUpperCase();
        const prod = await Product.findOne({ sellerType: 'shop', sellerId: shop._id, sku: cleanSku });
        if (!prod) {
          errors.push({ row: i + 1, sku: cleanSku, reason: 'Store SKU not found' });
          continue;
        }
        if (row.sellingPricePaise > prod.mrpPaise) {
          errors.push({ row: i + 1, sku: cleanSku, reason: 'Selling price exceeds MRP' });
          continue;
        }
        const prevPrice = prod.sellingPricePaise;
        prod.sellingPricePaise = row.sellingPricePaise;
        if (row.isActive !== undefined) prod.isActive = row.isActive;
        if (row.isAvailableForOrder !== undefined) prod.isAvailableForOrder = row.isAvailableForOrder;
        await prod.save();
        if (prevPrice !== row.sellingPricePaise) {
          await RetailerPriceHistory.create({
            shopId: shop._id,
            productId: prod._id,
            sku: prod.sku,
            productName: prod.name,
            previousMrpPaise: prod.mrpPaise,
            newMrpPaise: prod.mrpPaise,
            previousSellingPaise: prevPrice,
            newSellingPaise: row.sellingPricePaise,
            changeReason: 'Bulk template import',
            effectiveFrom: new Date(),
            changedBy: req.user!._id,
            changedByName: req.user!.fullName,
          });
        }
        updatedCount += 1;
      }

      if (updatedCount > 0) {
        await logCatalogueActivity({
          shopId: shop._id,
          req,
          roleCode,
          action: 'BULK_IMPORT_CATALOGUE_UPDATES',
          details: { updatedCount, errorCount: errors.length },
        });
        await emitCatalogueSyncEvents({
          shopId: shop._id,
          ownerId: shop.ownerId,
          events: ['retailer-product:updated', 'retailer-product:price-updated', 'PRODUCT_PRICE_UPDATED'],
          publicFacing: true,
        });
      }

      return ok(res, { updatedCount, errors }, `Processed ${updatedCount} product updates`);
    })
  );

  // 14. Activity, Price & Approval History Feed
  r.get(
    '/activity-history',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const shopProducts = await Product.find({ sellerType: 'shop', sellerId: shop._id }).select('_id name sku').lean();
      const prodIds = shopProducts.map((p) => p._id);

      const [auditLogs, priceChanges, statusChanges] = await Promise.all([
        RetailerStaffAuditLog.find({ shopId: shop._id, module: 'catalogue' }).sort({ createdAt: -1 }).limit(80).lean(),
        RetailerPriceHistory.find({ shopId: shop._id }).populate('productId', 'name sku').sort({ createdAt: -1 }).limit(60).lean(),
        prodIds.length
          ? ProductStatusHistory.find({ productId: { $in: prodIds } }).populate('productId', 'name sku').sort({ createdAt: -1 }).limit(60).lean()
          : Promise.resolve([]),
      ]);

      return ok(res, {
        auditLogs,
        priceChanges: priceChanges.map((h) => ({
          ...h,
          previousPricePaise: h.previousSellingPaise,
          newPricePaise: h.newSellingPaise,
          reason: h.changeReason,
          effectiveAt: h.effectiveFrom || (h as { createdAt?: Date }).createdAt,
        })),
        statusChanges,
      });
    })
  );

  return r;
}
