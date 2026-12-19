import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  Category,
  Inventory,
  MasterProduct,
  Product,
  ProductApprovalRequest,
} from '../../models/Catalog.js';
import { CatalogTaxonomy } from '../../models/EnterpriseGovernance.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import { publishDomainEvent } from '../../services/events.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const VALID_UNITS = [
  'piece',
  'kg',
  'g',
  'l',
  'ml',
  'pack',
  'box',
  'carton',
  'bag',
  'dozen',
  'bottle',
  'packet',
] as const;

const MASTER_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'active',
  'inactive',
  'discontinued',
] as const;

const variantSchema = z.object({
  sku: z.string().min(2).max(60),
  barcode: z.string().max(64).optional().or(z.literal('')),
  label: z.string().min(1).max(80),
  unit: z.enum(VALID_UNITS).default('pack'),
  packSize: z.string().min(1).default('1 Unit'),
  packagingType: z.string().default('Pouch'),
  attributes: z.record(z.string()).optional(),
  suggestedMrpPaise: z.number().int().min(100).optional(),
});

// ─── 1 & 2. CATEGORIES & SUBCATEGORIES ─────────────────────────────────────────
router.get(
  '/categories',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const parentOnly = req.query.parentOnly === 'true';
    const parentId = req.query.parentCategoryId ? String(req.query.parentCategoryId) : '';
    const search = req.query.search ? String(req.query.search).trim() : '';

    const filter: Record<string, unknown> = {};
    if (parentOnly) filter.parentCategoryId = { $exists: false };
    else if (parentId && Types.ObjectId.isValid(parentId)) filter.parentCategoryId = new Types.ObjectId(parentId);
    if (req.query.isActive === 'true') filter.isActive = true;
    else if (req.query.isActive === 'false') filter.isActive = false;
    if (search) filter.name = new RegExp(escapeRegex(search), 'i');

    const [categories, subCounts, masterCounts, productCounts] = await Promise.all([
      Category.find(filter).populate('parentCategoryId', 'name slug').sort({ displayOrder: 1, name: 1 }).lean(),
      Category.aggregate([
        { $match: { parentCategoryId: { $exists: true, $ne: null } } },
        { $group: { _id: '$parentCategoryId', count: { $sum: 1 } } },
      ]),
      MasterProduct.aggregate([
        { $group: { _id: '$categoryId', count: { $sum: 1 } } },
      ]),
      Product.aggregate([{ $group: { _id: '$categoryId', count: { $sum: 1 } } }]),
    ]);

    const subMap = new Map(subCounts.map((x) => [String(x._id), x.count]));
    const mpMap = new Map(masterCounts.map((x) => [String(x._id), x.count]));
    const prodMap = new Map(productCounts.map((x) => [String(x._id), x.count]));

    const items = categories.map((c) => ({
      ...c,
      subcategoriesCount: subMap.get(String(c._id)) || 0,
      masterProductsCount: mpMap.get(String(c._id)) || 0,
      sellerProductsCount: prodMap.get(String(c._id)) || 0,
    }));

    return ok(res, items);
  })
);

router.post(
  '/categories',
  requirePermission('categories.manage'),
  validate(
    z.object({
      name: z.string().min(2).max(100),
      nameHi: z.string().optional(),
      description: z.string().optional(),
      descriptionHi: z.string().optional(),
      imageUrl: z.string().optional(),
      icon: z.string().optional(),
      parentCategoryId: z.string().optional().nullable(),
      displayOrder: z.number().int().default(0),
      isActive: z.boolean().default(true),
      isVisible: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.body.parentCategoryId && !Types.ObjectId.isValid(req.body.parentCategoryId)) {
      throw new AppError(400, 'Invalid parent category ID', 'INVALID_PARENT_CATEGORY');
    }
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;
    const cat = await Category.create({
      name: req.body.name.trim(),
      nameI18n: { en: req.body.name.trim(), hi: req.body.nameHi || '' },
      description: req.body.description || '',
      descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
      slug,
      imageUrl: req.body.imageUrl || undefined,
      icon: req.body.icon || undefined,
      parentCategoryId: req.body.parentCategoryId || undefined,
      displayOrder: req.body.displayOrder,
      isActive: req.body.isActive,
      isVisible: req.body.isVisible,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: req.body.parentCategoryId ? 'SUBCATEGORY_CREATED' : 'CATEGORY_CREATED',
      resourceType: 'Category',
      resourceId: String(cat._id),
      details: req.body,
      req,
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Category',
      aggregateId: String(cat._id),
      payload: { kind: 'CATEGORY_CREATED', name: cat.name },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    return ok(res, cat, 'Category created', 201);
  })
);

router.patch(
  '/categories/:id',
  requirePermission('categories.manage'),
  validate(
    z.object({
      name: z.string().min(2).max(100).optional(),
      nameHi: z.string().optional(),
      description: z.string().optional(),
      descriptionHi: z.string().optional(),
      imageUrl: z.string().optional().nullable(),
      icon: z.string().optional().nullable(),
      parentCategoryId: z.string().nullable().optional(),
      displayOrder: z.number().int().optional(),
      isActive: z.boolean().optional(),
      isVisible: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cat = await Category.findById(req.params.id);
    if (!cat) throw new AppError(404, 'Category not found', 'NOT_FOUND');

    if (req.body.name !== undefined) cat.name = req.body.name.trim();
    if (req.body.description !== undefined) cat.description = req.body.description;
    if (req.body.imageUrl !== undefined) cat.imageUrl = req.body.imageUrl || undefined;
    if (req.body.icon !== undefined) cat.icon = req.body.icon || undefined;
    if (req.body.parentCategoryId !== undefined) {
      cat.parentCategoryId = req.body.parentCategoryId ? new Types.ObjectId(req.body.parentCategoryId) : undefined;
    }
    if (req.body.displayOrder !== undefined) cat.displayOrder = req.body.displayOrder;
    if (req.body.isActive !== undefined) cat.isActive = req.body.isActive;
    if (req.body.isVisible !== undefined) cat.isVisible = req.body.isVisible;
    if (req.body.name !== undefined || req.body.nameHi !== undefined) {
      cat.nameI18n = { en: cat.name, hi: req.body.nameHi ?? cat.nameI18n?.hi ?? '' };
    }
    if (req.body.description !== undefined || req.body.descriptionHi !== undefined) {
      cat.descriptionI18n = { en: cat.description || '', hi: req.body.descriptionHi ?? cat.descriptionI18n?.hi ?? '' };
    }
    await cat.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CATEGORY_UPDATED',
      resourceType: 'Category',
      resourceId: String(cat._id),
      details: req.body,
      req,
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Category',
      aggregateId: String(cat._id),
      payload: { kind: 'CATEGORY_UPDATED', name: cat.name },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    return ok(res, cat, 'Category updated');
  })
);

router.delete(
  '/categories/:id',
  requirePermission('categories.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid category ID', 'INVALID_ID');

    const [subCount, mpCount, prodCount] = await Promise.all([
      Category.countDocuments({ parentCategoryId: id }),
      MasterProduct.countDocuments({ $or: [{ categoryId: id }, { subcategoryId: id }] }),
      Product.countDocuments({ categoryId: id }),
    ]);

    if (subCount > 0 || mpCount > 0 || prodCount > 0) {
      throw new AppError(
        409,
        `Cannot delete category: linked to ${subCount} subcategories, ${mpCount} master products, and ${prodCount} seller products. Disable instead.`,
        'REFERENCED_RECORD'
      );
    }

    const deleted = await Category.findByIdAndDelete(id);
    if (!deleted) throw new AppError(404, 'Category not found', 'NOT_FOUND');

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CATEGORY_DELETED',
      resourceType: 'Category',
      resourceId: id,
      req,
    });
    return ok(res, { deleted: true }, 'Category safely deleted');
  })
);

// ─── 3–6. BRANDS, ATTRIBUTES, UNITS & PACKAGING TAXONOMY ───────────────────────
const taxonomySchema = z.object({
  kind: z.enum(['brand', 'attribute', 'unit', 'packaging']),
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(100),
  nameHi: z.string().optional(),
  description: z.string().optional(),
  logoUrl: z.string().optional(),
  assignedCategoryIds: z.array(z.string()).default([]),
  metadata: z.record(z.any()).optional(),
  isActive: z.boolean().default(true),
});

router.get(
  '/taxonomy',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.kind) filter.kind = String(req.query.kind);
    if (req.query.isActive === 'true') filter.isActive = true;
    else if (req.query.isActive === 'false') filter.isActive = false;
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { description: rx }];
    }
    const items = await CatalogTaxonomy.find(filter)
      .populate('assignedCategoryIds', 'name slug')
      .sort({ kind: 1, name: 1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/taxonomy',
  requirePermission('categories.manage'),
  validate(taxonomySchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase().trim();
    const catIds = (req.body.assignedCategoryIds || []).filter((id: string) => Types.ObjectId.isValid(id));
    const doc = await CatalogTaxonomy.findOneAndUpdate(
      { kind: req.body.kind, code },
      { ...req.body, code, assignedCategoryIds: catIds },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'TAXONOMY_SAVED',
      resourceType: 'CatalogTaxonomy',
      resourceId: `${req.body.kind}:${code}`,
      req,
    });
    return ok(res, doc, 'Taxonomy entry saved', 201);
  })
);

router.patch(
  '/taxonomy/:id',
  requirePermission('categories.manage'),
  validate(taxonomySchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updates = { ...req.body };
    if (updates.code) updates.code = updates.code.toUpperCase().trim();
    if (updates.assignedCategoryIds) {
      updates.assignedCategoryIds = updates.assignedCategoryIds.filter((id: string) => Types.ObjectId.isValid(id));
    }
    const doc = await CatalogTaxonomy.findByIdAndUpdate(req.params.id, updates, { new: true });
    if (!doc) throw new AppError(404, 'Taxonomy entry not found', 'NOT_FOUND');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'TAXONOMY_UPDATED',
      resourceType: 'CatalogTaxonomy',
      resourceId: String(doc._id),
      details: updates,
      req,
    });
    return ok(res, doc, 'Taxonomy updated');
  })
);

router.delete(
  '/taxonomy/:id',
  requirePermission('categories.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await CatalogTaxonomy.findByIdAndDelete(req.params.id);
    if (!doc) throw new AppError(404, 'Taxonomy entry not found', 'NOT_FOUND');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'TAXONOMY_DELETED',
      resourceType: 'CatalogTaxonomy',
      resourceId: String(doc._id),
      req,
    });
    return ok(res, { deleted: true }, 'Taxonomy entry removed');
  })
);

// ─── 7 & 9. CENTRALIZED MASTER PRODUCT CATALOGUE ───────────────────────────────
const masterProductCreateSchema = z.object({
  name: z.string().min(2).max(160),
  nameHi: z.string().optional(),
  sku: z.string().min(2).max(60),
  barcode: z.string().max(64).optional().or(z.literal('')),
  images: z.array(z.string()).default([]),
  description: z.string().default(''),
  descriptionHi: z.string().optional(),
  categoryId: z.string(),
  subcategoryId: z.string().optional().nullable(),
  subcategory: z.string().optional(),
  brandId: z.string().optional().nullable(),
  brand: z.string().min(1).max(80),
  attributes: z.record(z.string()).default({}),
  unit: z.enum(VALID_UNITS).default('pack'),
  packSize: z.string().default('1 Pack'),
  packagingType: z.string().default('Pouch'),
  hsnCode: z.string().optional(),
  taxClass: z.string().default('GST 5%'),
  gstBps: z.number().int().min(0).max(2800).default(500),
  suggestedMrpPaise: z.number().int().min(100),
  variants: z.array(variantSchema).default([]),
  visibility: z.enum(['public', 'b2c_only', 'b2b_only', 'hidden']).default('public'),
  status: z.enum(MASTER_STATUSES).default('active'),
});

async function assertUniqueMasterSkuAndBarcode(sku: string, barcode?: string, excludeId?: string) {
  const cleanSku = sku.trim().toUpperCase();
  const skuMatch: Record<string, unknown> = {
    $or: [{ sku: cleanSku }, { 'variants.sku': cleanSku }],
  };
  if (excludeId && Types.ObjectId.isValid(excludeId)) {
    skuMatch._id = { $ne: new Types.ObjectId(excludeId) };
  }
  const existingSku = await MasterProduct.findOne(skuMatch).select('name sku').lean();
  if (existingSku) {
    throw new AppError(409, `Duplicate Master SKU "${cleanSku}" already assigned to "${existingSku.name}"`, 'DUPLICATE_SKU');
  }

  const cleanBarcode = barcode?.trim();
  if (cleanBarcode) {
    const barcodeMatch: Record<string, unknown> = {
      $or: [{ barcode: cleanBarcode }, { 'variants.barcode': cleanBarcode }],
    };
    if (excludeId && Types.ObjectId.isValid(excludeId)) {
      barcodeMatch._id = { $ne: new Types.ObjectId(excludeId) };
    }
    const existingBarcode = await MasterProduct.findOne(barcodeMatch).select('name barcode').lean();
    if (existingBarcode) {
      throw new AppError(409, `Duplicate Barcode "${cleanBarcode}" already exists on "${existingBarcode.name}"`, 'DUPLICATE_BARCODE');
    }
  }
}

router.get(
  '/master-products',
  requirePermission('products.moderate'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
    const subcategoryId = req.query.subcategoryId ? String(req.query.subcategoryId) : '';
    const brand = req.query.brand ? String(req.query.brand).trim() : '';
    const status = req.query.status ? String(req.query.status) : '';
    const visibility = req.query.visibility ? String(req.query.visibility) : '';
    const sortBy = ['name', 'sku', 'suggestedMrpPaise', 'status', 'createdAt', 'updatedAt'].includes(String(req.query.sortBy || ''))
      ? String(req.query.sortBy)
      : 'createdAt';
    const sortDir = req.query.sortDir === 'asc' ? 1 : -1;

    const filter: Record<string, unknown> = {};
    if (categoryId && Types.ObjectId.isValid(categoryId)) filter.categoryId = new Types.ObjectId(categoryId);
    if (subcategoryId && Types.ObjectId.isValid(subcategoryId)) filter.subcategoryId = new Types.ObjectId(subcategoryId);
    if (brand) filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i');
    if (status) filter.status = status;
    if (visibility) filter.visibility = visibility;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { sku: rx }, { barcode: rx }, { brand: rx }, { 'variants.sku': rx }];
    }

    const [items, total] = await Promise.all([
      MasterProduct.find(filter)
        .populate('categoryId', 'name slug')
        .populate('subcategoryId', 'name slug')
        .sort({ [sortBy]: sortDir })
        .skip(skip)
        .limit(limit)
        .lean(),
      MasterProduct.countDocuments(filter),
    ]);

    const mpIds = items.map((m) => m._id);
    const listingCounts = mpIds.length
      ? await Product.aggregate([
          { $match: { masterProductId: { $in: mpIds } } },
          {
            $group: {
              _id: { masterProductId: '$masterProductId', sellerType: '$sellerType' },
              count: { $sum: 1 },
            },
          },
        ])
      : [];

    const countMap = new Map<string, { retail: number; wholesale: number }>();
    for (const row of listingCounts) {
      const k = String(row._id.masterProductId);
      const cur = countMap.get(k) || { retail: 0, wholesale: 0 };
      if (row._id.sellerType === 'shop') cur.retail = row.count;
      else cur.wholesale = row.count;
      countMap.set(k, cur);
    }

    const enriched = items.map((m) => {
      const c = countMap.get(String(m._id)) || { retail: 0, wholesale: 0 };
      return {
        ...m,
        retailerListingsCount: c.retail,
        wholesalerListingsCount: c.wholesale,
      };
    });

    return ok(res, {
      items: enriched,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.get(
  '/master-products/export',
  requirePermission('products.moderate'),
  asyncHandler(async (_req, res) => {
    const items = await MasterProduct.find().populate('categoryId', 'name').sort({ createdAt: -1 }).lean();
    const header = 'sku,barcode,name,brand,category,unit,packSize,packagingType,taxClass,suggestedMrpPaise,status,visibility,variantsCount\n';
    const body = items
      .map((m) =>
        [
          m.sku,
          m.barcode || '',
          `"${String(m.name).replace(/"/g, '""')}"`,
          `"${String(m.brand).replace(/"/g, '""')}"`,
          `"${String((m.categoryId as { name?: string })?.name || '').replace(/"/g, '""')}"`,
          m.unit,
          `"${String(m.packSize || '').replace(/"/g, '""')}"`,
          m.packagingType || 'Pouch',
          m.taxClass || 'GST 5%',
          m.suggestedMrpPaise,
          m.status,
          m.visibility,
          (m.variants || []).length,
        ].join(',')
      )
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-master-catalogue-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.status(200).send(`\uFEFF${header}${body}\n`);
  })
);

router.get(
  '/master-products/:id',
  requirePermission('products.moderate'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid master product ID', 'INVALID_ID');
    const mp = await MasterProduct.findById(id)
      .populate('categoryId', 'name slug')
      .populate('subcategoryId', 'name slug')
      .populate('brandId', 'name logoUrl')
      .lean();
    if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

    const sellerListings = await Product.find({ masterProductId: mp._id })
      .select('sellerType sellerId sellingPricePaise wholesalePricePaise mrpPaise isActive status moderationStatus moq')
      .lean();

    return ok(res, { record: mp, sellerListings });
  })
);

router.post(
  '/master-products',
  requirePermission('products.moderate'),
  validate(masterProductCreateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.body.categoryId)) {
      throw new AppError(400, 'Invalid category ID', 'INVALID_CATEGORY');
    }
    const cat = await Category.findById(req.body.categoryId);
    if (!cat) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');

    const cleanSku = req.body.sku.trim().toUpperCase();
    const cleanBarcode = req.body.barcode?.trim() || undefined;
    await assertUniqueMasterSkuAndBarcode(cleanSku, cleanBarcode);

    // Also verify variant SKUs don't duplicate master SKU or other variants
    const seenSkus = new Set<string>([cleanSku]);
    for (const v of req.body.variants || []) {
      const vSku = v.sku.trim().toUpperCase();
      if (seenSkus.has(vSku)) {
        throw new AppError(409, `Duplicate variant SKU "${vSku}"`, 'DUPLICATE_SKU');
      }
      seenSkus.add(vSku);
      await assertUniqueMasterSkuAndBarcode(vSku, v.barcode || undefined);
    }

    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const isActiveStatus = ['active', 'approved'].includes(req.body.status);

    const mp = await MasterProduct.create({
      name: req.body.name.trim(),
      nameI18n: { en: req.body.name.trim(), hi: req.body.nameHi || '' },
      slug,
      sku: cleanSku,
      barcode: cleanBarcode,
      images: req.body.images,
      description: req.body.description,
      descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
      categoryId: cat._id,
      subcategoryId: req.body.subcategoryId && Types.ObjectId.isValid(req.body.subcategoryId) ? req.body.subcategoryId : undefined,
      subcategory: req.body.subcategory,
      brandId: req.body.brandId && Types.ObjectId.isValid(req.body.brandId) ? req.body.brandId : undefined,
      brand: req.body.brand.trim(),
      attributes: req.body.attributes,
      unit: req.body.unit,
      packSize: req.body.packSize,
      packagingType: req.body.packagingType,
      hsnCode: req.body.hsnCode,
      taxClass: req.body.taxClass,
      gstBps: req.body.gstBps,
      suggestedMrpPaise: req.body.suggestedMrpPaise,
      variants: (req.body.variants || []).map((v: z.infer<typeof variantSchema>) => ({
        ...v,
        sku: v.sku.trim().toUpperCase(),
        barcode: v.barcode?.trim() || undefined,
      })),
      visibility: req.body.visibility,
      status: req.body.status,
      isActive: isActiveStatus,
      createdBy: req.user!._id,
      approvedBy: isActiveStatus ? req.user!._id : undefined,
      approvedAt: isActiveStatus ? new Date() : undefined,
      approvalHistory: [
        {
          action: 'CREATED',
          status: req.body.status,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          timestamp: new Date(),
        },
      ],
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'MASTER_PRODUCT_CREATED',
      resourceType: 'MasterProduct',
      resourceId: String(mp._id),
      details: { sku: mp.sku, name: mp.name, status: mp.status },
      req,
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'MasterProduct',
      aggregateId: String(mp._id),
      payload: { kind: 'MASTER_PRODUCT_CREATED', sku: mp.sku, status: mp.status },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    return ok(res, mp, 'Master product created', 201);
  })
);

router.patch(
  '/master-products/:id',
  requirePermission('products.moderate'),
  validate(masterProductCreateSchema.partial().extend({ reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mp = await MasterProduct.findById(req.params.id);
    if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

    if (req.body.sku || req.body.barcode) {
      await assertUniqueMasterSkuAndBarcode(
        req.body.sku || mp.sku,
        req.body.barcode !== undefined ? req.body.barcode : mp.barcode,
        String(mp._id)
      );
    }

    const { reason, ...updates } = req.body;
    if (updates.sku) updates.sku = updates.sku.trim().toUpperCase();
    if (updates.barcode === '') updates.barcode = undefined;
    if (updates.status) {
      (updates as Record<string, unknown>).isActive = ['active', 'approved'].includes(updates.status);
    }

    Object.assign(mp, updates);
    if (updates.name || updates.nameHi !== undefined) {
      mp.nameI18n = { en: mp.name, hi: updates.nameHi ?? mp.nameI18n?.hi ?? '' };
    }
    mp.approvalHistory.push({
      action: updates.status ? 'STATUS_OR_EDIT' : 'UPDATED',
      status: mp.status,
      reason: reason || 'Updated by Admin',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await mp.save();

    // Sync status propagation cleanly across linked seller Product listings
    if (updates.status) {
      const sellerActive = ['active', 'approved'].includes(updates.status);
      const modStat = updates.status === 'rejected' || updates.status === 'discontinued' ? 'flagged' : sellerActive ? 'approved' : 'pending';
      await Product.updateMany(
        { masterProductId: mp._id },
        {
          $set: {
            isActive: sellerActive,
            moderationStatus: modStat,
            ...(updates.status === 'discontinued' ? { status: 'discontinued' } : sellerActive ? { status: 'active' } : { status: 'inactive' }),
          },
        }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'MASTER_PRODUCT_UPDATED',
      resourceType: 'MasterProduct',
      resourceId: String(mp._id),
      details: { updates, reason },
      req,
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'MasterProduct',
      aggregateId: String(mp._id),
      payload: { kind: 'MASTER_PRODUCT_UPDATED', status: mp.status },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    return ok(res, mp, 'Master product updated');
  })
);

router.post(
  '/master-products/bulk-status',
  requirePermission('products.moderate'),
  validate(
    z.object({
      ids: z.array(z.string()).min(1),
      status: z.enum(MASTER_STATUSES),
      reason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const validIds = req.body.ids.filter((id: string) => Types.ObjectId.isValid(id));
    const isActive = ['active', 'approved'].includes(req.body.status);
    await MasterProduct.updateMany(
      { _id: { $in: validIds } },
      {
        $set: { status: req.body.status, isActive },
        $push: {
          approvalHistory: {
            action: 'BULK_STATUS',
            status: req.body.status,
            reason: req.body.reason || 'Bulk status change',
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            timestamp: new Date(),
          },
        },
      }
    );
    await Product.updateMany(
      { masterProductId: { $in: validIds } },
      { $set: { isActive, status: isActive ? 'active' : req.body.status === 'discontinued' ? 'discontinued' : 'inactive' } }
    );
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'MasterProduct',
      aggregateId: 'bulk',
      payload: { kind: 'MASTER_PRODUCT_BULK_STATUS', status: req.body.status },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    return ok(res, { updatedCount: validIds.length }, 'Bulk status updated');
  })
);

// ─── 8. PRODUCT APPROVAL REQUEST QUEUE ─────────────────────────────────────────
router.get(
  '/approval-requests',
  requirePermission('products.moderate'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.sellerType) filter.sellerType = String(req.query.sellerType);
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
      filter.$or = [{ name: rx }, { sku: rx }, { brand: rx }, { sellerName: rx }, { requestNumber: rx }];
    }
    const items = await ProductApprovalRequest.find(filter)
      .populate('categoryId', 'name')
      .populate('requestedBy', 'fullName mobile')
      .populate('masterProductId', 'name sku status')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.patch(
  '/approval-requests/:id/review',
  requirePermission('products.moderate'),
  validate(
    z.object({
      action: z.enum(['approve', 'reject', 'request_modifications']),
      notes: z.string().optional(),
      rejectionReason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reqDoc = await ProductApprovalRequest.findById(req.params.id);
    if (!reqDoc) throw new AppError(404, 'Product approval request not found', 'NOT_FOUND');

    if (req.body.action === 'reject') {
      if (!req.body.rejectionReason?.trim()) {
        throw new AppError(400, 'Rejection reason is required', 'REJECTION_REASON_REQUIRED');
      }
      reqDoc.status = 'rejected';
      reqDoc.rejectionReason = req.body.rejectionReason.trim();
      reqDoc.adminNotes = req.body.notes;
      reqDoc.reviewedBy = req.user!._id;
      reqDoc.reviewedAt = new Date();
      reqDoc.history.push({ action: 'REJECTED', notes: reqDoc.rejectionReason, actorId: req.user!._id, timestamp: new Date() });
      await reqDoc.save();
    } else if (req.body.action === 'request_modifications') {
      reqDoc.status = 'modification_requested';
      reqDoc.adminNotes = req.body.notes || 'Please update images or product attributes.';
      reqDoc.reviewedBy = req.user!._id;
      reqDoc.reviewedAt = new Date();
      reqDoc.history.push({ action: 'MODIFICATION_REQUESTED', notes: reqDoc.adminNotes, actorId: req.user!._id, timestamp: new Date() });
      await reqDoc.save();
    } else {
      // Approve -> Reuse or Create MasterProduct + Create Seller Listing + Inventory
      let mp = await MasterProduct.findOne({ sku: reqDoc.sku.toUpperCase() });
      if (!mp) {
        if (reqDoc.barcode) {
          const dupBar = await MasterProduct.findOne({ barcode: reqDoc.barcode }).lean();
          if (dupBar) throw new AppError(409, `Barcode ${reqDoc.barcode} already belongs to another Master Product`, 'DUPLICATE_BARCODE');
        }
        mp = await MasterProduct.create({
          name: reqDoc.name,
          nameI18n: { en: reqDoc.name, hi: reqDoc.nameHi || '' },
          slug: `${reqDoc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
          sku: reqDoc.sku.toUpperCase(),
          barcode: reqDoc.barcode || undefined,
          images: reqDoc.images,
          description: reqDoc.description || '',
          categoryId: reqDoc.categoryId,
          subcategoryId: reqDoc.subcategoryId,
          brand: reqDoc.brand,
          attributes: reqDoc.attributes || {},
          unit: reqDoc.unit,
          packSize: reqDoc.packSize,
          packagingType: reqDoc.packagingType || 'Pouch',
          taxClass: reqDoc.taxClass || 'GST 5%',
          gstBps: reqDoc.gstBps || 500,
          suggestedMrpPaise: reqDoc.suggestedMrpPaise,
          variants: reqDoc.variants || [],
          visibility: 'public',
          status: 'active',
          isActive: true,
          createdBy: reqDoc.requestedBy,
          approvedBy: req.user!._id,
          approvedAt: new Date(),
          approvalHistory: [
            {
              action: 'APPROVED_FROM_SELLER_REQUEST',
              status: 'active',
              reason: req.body.notes || `Approved request ${reqDoc.requestNumber}`,
              actorId: req.user!._id,
              actorName: req.user!.fullName,
              timestamp: new Date(),
            },
          ],
        });
      }

      // Create seller's listing linked to MasterProduct if not already listed
      const existingSellerProd = await Product.findOne({ sellerId: reqDoc.sellerId, masterProductId: mp._id });
      if (!existingSellerProd) {
        const prod = await Product.create({
          masterProductId: mp._id,
          sellerType: reqDoc.sellerType,
          sellerId: reqDoc.sellerId,
          categoryId: mp.categoryId,
          subcategoryId: mp.subcategoryId,
          name: mp.name,
          nameI18n: mp.nameI18n,
          slug: `${mp.slug}-${String(reqDoc.sellerId).slice(-4)}`,
          description: mp.description,
          brand: mp.brand,
          sku: `${mp.sku}-${String(reqDoc.sellerId).slice(-4).toUpperCase()}`,
          barcode: mp.barcode,
          images: mp.images,
          unit: mp.unit,
          packSize: mp.packSize,
          packagingType: mp.packagingType,
          taxClass: mp.taxClass,
          attributes: mp.attributes,
          gstBps: mp.gstBps,
          mrpPaise: reqDoc.suggestedMrpPaise,
          sellingPricePaise: reqDoc.sellerPricePaise,
          wholesalePricePaise: reqDoc.wholesalePricePaise,
          moq: reqDoc.moq || 1,
          status: 'active',
          isActive: true,
          moderationStatus: 'approved',
        });

        let whDoc = null;
        if (reqDoc.sellerType === 'wholesaler') {
          whDoc = await WholesalerWarehouse.findOne({ wholesalerId: reqDoc.sellerId, isPrimary: true });
        }
        await Inventory.create({
          sellerType: reqDoc.sellerType,
          sellerId: reqDoc.sellerId,
          productId: prod._id,
          totalStock: reqDoc.initialStock || 0,
          reservedStock: 0,
          availableStock: reqDoc.initialStock || 0,
          warehouseStocks: whDoc ? [{ warehouseId: whDoc._id, warehouseName: whDoc.name, qty: reqDoc.initialStock || 0 }] : [],
          batches: reqDoc.initialStock > 0 ? [{ batchNo: generateRef('REQ'), qty: reqDoc.initialStock }] : [],
        });
      }

      reqDoc.status = 'approved';
      reqDoc.masterProductId = mp._id;
      reqDoc.adminNotes = req.body.notes || 'Approved & published to Master Catalogue';
      reqDoc.reviewedBy = req.user!._id;
      reqDoc.reviewedAt = new Date();
      reqDoc.history.push({ action: 'APPROVED', notes: reqDoc.adminNotes, actorId: req.user!._id, timestamp: new Date() });
      await reqDoc.save();
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `PRODUCT_REQUEST_${req.body.action.toUpperCase()}`,
      resourceType: 'ProductApprovalRequest',
      resourceId: String(reqDoc._id),
      details: { action: req.body.action, notes: req.body.notes, rejectionReason: req.body.rejectionReason },
      req,
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'MasterProduct',
      aggregateId: String(reqDoc.masterProductId || reqDoc._id),
      payload: { kind: 'PRODUCT_APPROVAL_UPDATED', status: reqDoc.status },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
      targetUserIds: [String(reqDoc.requestedBy)],
    });

    return ok(res, reqDoc, `Request ${reqDoc.status}`);
  })
);

export default router;
