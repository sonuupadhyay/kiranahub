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
  ProductStatusHistory,
  QuantityPriceSlab,
} from '../../models/Catalog.js';
import { CatalogueSettings, CatalogTaxonomy } from '../../models/EnterpriseGovernance.js';
import { Shop, Wholesaler, WholesalerWarehouse } from '../../models/Business.js';
import { Order } from '../../models/Orders.js';
import { AuditLog } from '../../models/Platform.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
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

const MASTER_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'active',
  'inactive',
  'discontinued',
  'suspended',
  'archived',
] as const;

const APPROVAL_STATUSES = [
  'draft',
  'submitted',
  'pending_review',
  'under_review',
  'approved',
  'rejected',
  'changes_requested',
  'suspended',
  'archived',
] as const;

const variantSchema = z.object({
  variantId: z.string().optional(),
  sku: z.string().min(2).max(60),
  barcode: z.string().max(64).optional().or(z.literal('')),
  label: z.string().min(1).max(80),
  unit: z.enum(VALID_UNITS).default('pack'),
  packSize: z.string().min(1).default('1 Unit'),
  packagingType: z.string().default('Pouch'),
  attributes: z.record(z.string()).optional(),
  suggestedMrpPaise: z.number().int().min(100).optional(),
  imageUrl: z.string().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
});

async function getCatalogueSettingsDoc() {
  return CatalogueSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default' } },
    { upsert: true, new: true }
  );
}

async function assertNoCircularCategoryHierarchy(categoryId: string | null, parentCategoryId: string | null | undefined) {
  if (!parentCategoryId) return;
  if (!Types.ObjectId.isValid(parentCategoryId)) {
    throw new AppError(400, 'Invalid parent category ID', 'INVALID_PARENT_CATEGORY');
  }
  if (categoryId && String(categoryId) === String(parentCategoryId)) {
    throw new AppError(400, 'A category cannot be its own parent', 'CIRCULAR_CATEGORY_HIERARCHY');
  }
  let cursorId: string | undefined = String(parentCategoryId);
  const visited = new Set<string>(categoryId ? [String(categoryId)] : []);
  for (let depth = 0; depth < 15 && cursorId; depth++) {
    if (visited.has(cursorId)) {
      throw new AppError(400, 'Circular category parent hierarchy detected', 'CIRCULAR_CATEGORY_HIERARCHY');
    }
    visited.add(cursorId);
    const parentDoc: { parentCategoryId?: Types.ObjectId } | null = await Category.findById(cursorId)
      .select('parentCategoryId')
      .lean();
    if (!parentDoc) {
      throw new AppError(404, 'Parent category not found', 'PARENT_CATEGORY_NOT_FOUND');
    }
    cursorId = parentDoc.parentCategoryId ? String(parentDoc.parentCategoryId) : undefined;
  }
}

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

// ─── 1 & 2. CATEGORIES & SUBCATEGORIES ─────────────────────────────────────────
const categoryCreateSchema = z.object({
  name: z.string().min(2).max(100),
  nameHi: z.string().optional(),
  code: z.string().max(40).optional(),
  description: z.string().optional(),
  descriptionHi: z.string().optional(),
  imageUrl: z.string().optional().nullable(),
  icon: z.string().optional().nullable(),
  parentCategoryId: z.string().optional().nullable(),
  displayOrder: z.number().int().default(0),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  seoKeywords: z.array(z.string()).default([]),
  isActive: z.boolean().default(true),
  isVisible: z.boolean().default(true),
  allowInactiveParent: z.boolean().optional(),
});

async function listCategoriesHandler(req: AuthenticatedRequest, res: any, forceSubcategoriesOnly = false) {
  const parentOnly = !forceSubcategoriesOnly && req.query.parentOnly === 'true';
  const parentId = req.query.parentCategoryId ? String(req.query.parentCategoryId) : '';
  const search = req.query.search ? String(req.query.search).trim() : '';

  const filter: Record<string, unknown> = {};
  if (forceSubcategoriesOnly) {
    filter.parentCategoryId = { $exists: true, $ne: null };
  } else if (parentOnly) {
    filter.parentCategoryId = { $exists: false };
  }
  if (parentId && Types.ObjectId.isValid(parentId)) {
    filter.parentCategoryId = new Types.ObjectId(parentId);
  }
  if (req.query.isActive === 'true') filter.isActive = true;
  else if (req.query.isActive === 'false') filter.isActive = false;
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { 'nameI18n.hi': rx }, { code: rx }, { slug: rx }];
  }

  const [categories, subCounts, masterCounts, productCounts] = await Promise.all([
    Category.find(filter).populate('parentCategoryId', 'name nameI18n slug isActive').sort({ displayOrder: 1, name: 1 }).lean(),
    Category.aggregate([
      { $match: { parentCategoryId: { $exists: true, $ne: null } } },
      { $group: { _id: '$parentCategoryId', count: { $sum: 1 } } },
    ]),
    MasterProduct.aggregate([
      { $group: { _id: { cat: '$categoryId', sub: '$subcategoryId' }, count: { $sum: 1 } } },
    ]),
    Product.aggregate([{ $group: { _id: { cat: '$categoryId', sub: '$subcategoryId' }, count: { $sum: 1 } } }]),
  ]);

  const subMap = new Map(subCounts.map((x) => [String(x._id), x.count]));
  const mpMap = new Map<string, number>();
  for (const row of masterCounts) {
    const cId = String(row._id.cat || '');
    const sId = String(row._id.sub || '');
    if (cId) mpMap.set(cId, (mpMap.get(cId) || 0) + row.count);
    if (sId) mpMap.set(sId, (mpMap.get(sId) || 0) + row.count);
  }
  const prodMap = new Map<string, number>();
  for (const row of productCounts) {
    const cId = String(row._id.cat || '');
    const sId = String(row._id.sub || '');
    if (cId) prodMap.set(cId, (prodMap.get(cId) || 0) + row.count);
    if (sId) prodMap.set(sId, (prodMap.get(sId) || 0) + row.count);
  }

  const items = categories.map((c) => ({
    ...c,
    subcategoriesCount: subMap.get(String(c._id)) || 0,
    masterProductsCount: mpMap.get(String(c._id)) || 0,
    sellerProductsCount: prodMap.get(String(c._id)) || 0,
  }));

  return ok(res, items);
}

router.get(
  '/categories',
  requirePermission('categories.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => listCategoriesHandler(req, res, false))
);

router.get(
  '/subcategories',
  requirePermission('categories.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => listCategoriesHandler(req, res, true))
);

async function getCategoryDetailHandler(req: AuthenticatedRequest, res: any) {
  const id = String(req.params.id);
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid category ID', 'INVALID_ID');
  const category = await Category.findById(id).populate('parentCategoryId', 'name nameI18n slug isActive').lean();
  if (!category) throw new AppError(404, 'Category not found', 'NOT_FOUND');

  const [subcategories, masterProducts, sellerProducts] = await Promise.all([
    Category.find({ parentCategoryId: category._id }).sort({ displayOrder: 1, name: 1 }).lean(),
    MasterProduct.find({ $or: [{ categoryId: category._id }, { subcategoryId: category._id }] })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    Product.find({ $or: [{ categoryId: category._id }, { subcategoryId: category._id }] })
      .select('_id name sku sellingPricePaise sellerType isActive')
      .limit(100)
      .lean(),
  ]);

  const sellerProdIds = sellerProducts.map((p) => p._id);
  const salesAgg = sellerProdIds.length
    ? await Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        { $unwind: '$items' },
        { $match: { 'items.productId': { $in: sellerProdIds } } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalUnits: { $sum: '$items.quantity' },
            totalGmvPaise: { $sum: '$items.totalPaise' },
          },
        },
      ])
    : [];

  return ok(res, {
    record: category,
    subcategories,
    masterProducts,
    sellerProductsCount: sellerProducts.length,
    performance: salesAgg[0] || { totalOrders: 0, totalUnits: 0, totalGmvPaise: 0 },
  });
}

router.get('/categories/:id', requirePermission('categories.manage'), asyncHandler(getCategoryDetailHandler));
router.get('/subcategories/:id', requirePermission('categories.manage'), asyncHandler(getCategoryDetailHandler));

async function createCategoryHandler(req: AuthenticatedRequest, res: any, requireParent = false) {
  const parentId = req.body.parentCategoryId || null;
  if (requireParent && !parentId) {
    throw new AppError(400, 'Parent category is required for a subcategory', 'PARENT_CATEGORY_REQUIRED');
  }
  await assertNoCircularCategoryHierarchy(null, parentId);

  if (parentId) {
    const [parentDoc, settings] = await Promise.all([
      Category.findById(parentId).lean(),
      getCatalogueSettingsDoc(),
    ]);
    if (parentDoc && !parentDoc.isActive && !req.body.allowInactiveParent && !settings.allowInactiveParentAssignment) {
      throw new AppError(400, `Cannot assign subcategory to inactive parent "${parentDoc.name}"`, 'INACTIVE_PARENT_CATEGORY');
    }
  }

  const cleanName = req.body.name.trim();
  const cleanCode = req.body.code?.trim().toUpperCase();
  const dupFilter: Record<string, unknown>[] = [{ name: new RegExp(`^${escapeRegex(cleanName)}$`, 'i'), parentCategoryId: parentId || null }];
  if (cleanCode) dupFilter.push({ code: cleanCode });
  const existing = await Category.findOne({ $or: dupFilter }).lean();
  if (existing) {
    throw new AppError(409, `Duplicate category name or code "${cleanName}"`, 'DUPLICATE_CATEGORY');
  }

  const slug = `${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;
  const cat = await Category.create({
    name: cleanName,
    nameI18n: { en: cleanName, hi: req.body.nameHi || '' },
    code: cleanCode || undefined,
    description: req.body.description || '',
    descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
    slug,
    imageUrl: req.body.imageUrl || undefined,
    icon: req.body.icon || undefined,
    parentCategoryId: parentId || undefined,
    displayOrder: req.body.displayOrder,
    seoTitle: req.body.seoTitle,
    seoDescription: req.body.seoDescription,
    seoKeywords: req.body.seoKeywords || [],
    isActive: req.body.isActive,
    isVisible: req.body.isVisible,
  });

  await recordAudit({
    actorId: req.user!._id,
    actorRole: req.adminStaffRoleCode,
    action: parentId ? 'SUBCATEGORY_CREATED' : 'CATEGORY_CREATED',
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
  return ok(res, cat, parentId ? 'Subcategory created' : 'Category created', 201);
}

router.post(
  '/categories',
  requirePermission('categories.manage'),
  validate(categoryCreateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => createCategoryHandler(req, res, false))
);

router.post(
  '/subcategories',
  requirePermission('categories.manage'),
  validate(categoryCreateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => createCategoryHandler(req, res, true))
);

async function updateCategoryHandler(req: AuthenticatedRequest, res: any) {
  const cat = await Category.findById(req.params.id);
  if (!cat) throw new AppError(404, 'Category not found', 'NOT_FOUND');

  if (req.body.parentCategoryId !== undefined) {
    await assertNoCircularCategoryHierarchy(String(cat._id), req.body.parentCategoryId);
    if (req.body.parentCategoryId) {
      const [parentDoc, settings] = await Promise.all([
        Category.findById(req.body.parentCategoryId).lean(),
        getCatalogueSettingsDoc(),
      ]);
      if (parentDoc && !parentDoc.isActive && !req.body.allowInactiveParent && !settings.allowInactiveParentAssignment) {
        throw new AppError(400, `Cannot assign subcategory to inactive parent "${parentDoc.name}"`, 'INACTIVE_PARENT_CATEGORY');
      }
    }
    cat.parentCategoryId = req.body.parentCategoryId ? new Types.ObjectId(req.body.parentCategoryId) : undefined;
  }

  if (req.body.code !== undefined) {
    const cleanCode = req.body.code.trim().toUpperCase();
    if (cleanCode) {
      const dup = await Category.findOne({ _id: { $ne: cat._id }, code: cleanCode }).lean();
      if (dup) throw new AppError(409, `Duplicate category code "${cleanCode}"`, 'DUPLICATE_CATEGORY');
      cat.code = cleanCode;
    } else {
      cat.code = undefined;
    }
  }

  if (req.body.name !== undefined) {
    const cleanName = req.body.name.trim();
    const dup = await Category.findOne({
      _id: { $ne: cat._id },
      name: new RegExp(`^${escapeRegex(cleanName)}$`, 'i'),
      parentCategoryId: cat.parentCategoryId || null,
    }).lean();
    if (dup) throw new AppError(409, `Duplicate category name "${cleanName}"`, 'DUPLICATE_CATEGORY');
    cat.name = cleanName;
  }
  if (req.body.description !== undefined) cat.description = req.body.description;
  if (req.body.imageUrl !== undefined) cat.imageUrl = req.body.imageUrl || undefined;
  if (req.body.icon !== undefined) cat.icon = req.body.icon || undefined;
  if (req.body.displayOrder !== undefined) cat.displayOrder = req.body.displayOrder;
  if (req.body.seoTitle !== undefined) cat.seoTitle = req.body.seoTitle;
  if (req.body.seoDescription !== undefined) cat.seoDescription = req.body.seoDescription;
  if (req.body.seoKeywords !== undefined) cat.seoKeywords = req.body.seoKeywords;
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
    action: cat.parentCategoryId ? 'SUBCATEGORY_UPDATED' : 'CATEGORY_UPDATED',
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
}

router.patch('/categories/:id', requirePermission('categories.manage'), validate(categoryCreateSchema.partial()), asyncHandler(updateCategoryHandler));
router.put('/categories/:id', requirePermission('categories.manage'), validate(categoryCreateSchema.partial()), asyncHandler(updateCategoryHandler));
router.patch('/subcategories/:id', requirePermission('categories.manage'), validate(categoryCreateSchema.partial()), asyncHandler(updateCategoryHandler));
router.put('/subcategories/:id', requirePermission('categories.manage'), validate(categoryCreateSchema.partial()), asyncHandler(updateCategoryHandler));

router.post(
  '/categories/reorder',
  requirePermission('categories.manage'),
  validate(z.object({ items: z.array(z.object({ id: z.string(), displayOrder: z.number().int() })).min(1) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    for (const item of req.body.items) {
      if (Types.ObjectId.isValid(item.id)) {
        await Category.findByIdAndUpdate(item.id, { displayOrder: item.displayOrder });
      }
    }
    return ok(res, { updated: req.body.items.length }, 'Categories reordered');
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
      Product.countDocuments({ $or: [{ categoryId: id }, { subcategoryId: id }] }),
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
  imageUrl: z.string().optional(),
  assignedCategoryIds: z.array(z.string()).default([]),
  applicableSubcategoryIds: z.array(z.string()).default([]),
  manufacturerName: z.string().optional(),
  manufacturerInfo: z.string().optional(),
  countryOfOrigin: z.string().optional(),
  website: z.string().optional(),
  supportEmail: z.string().optional(),
  supportContact: z.string().optional(),
  verificationStatus: z.enum(['pending', 'verified', 'rejected']).optional(),
  isFeatured: z.boolean().optional(),
  attributeType: z
    .enum(['text', 'number', 'boolean', 'dropdown', 'multi_select', 'date', 'measurement', 'color', 'image'])
    .optional(),
  allowedValues: z.array(z.string()).optional(),
  defaultValue: z.string().optional(),
  unit: z.string().optional(),
  isRequired: z.boolean().optional(),
  isFilterable: z.boolean().optional(),
  isSearchable: z.boolean().optional(),
  displayOnProductPage: z.boolean().optional(),
  isVariantAttribute: z.boolean().optional(),
  validationRules: z.record(z.any()).optional(),
  displayOrder: z.number().int().optional(),
  symbol: z.string().optional(),
  unitType: z.enum(['weight', 'volume', 'count', 'length', 'bulk']).optional(),
  baseUnit: z.string().optional(),
  conversionFactor: z.number().positive().optional(),
  decimalPrecision: z.number().int().min(0).max(6).optional(),
  material: z.string().optional(),
  size: z.string().optional(),
  packagingUnit: z.string().optional(),
  unitsPerPack: z.number().int().min(1).optional(),
  dimensions: z.string().optional(),
  grossWeight: z.string().optional(),
  netWeight: z.string().optional(),
  isRecyclable: z.boolean().optional(),
  isReturnable: z.boolean().optional(),
  depositPaise: z.number().int().min(0).optional(),
  metadata: z.record(z.any()).optional(),
  isActive: z.boolean().default(true),
});

async function listTaxonomyByKind(kind: string | undefined, req: AuthenticatedRequest, res: any) {
  const filter: Record<string, unknown> = {};
  if (kind) filter.kind = kind;
  else if (req.query.kind) filter.kind = String(req.query.kind);
  if (req.query.isActive === 'true') filter.isActive = true;
  else if (req.query.isActive === 'false') filter.isActive = false;
  if (req.query.verificationStatus) filter.verificationStatus = String(req.query.verificationStatus);
  if (req.query.unitType) filter.unitType = String(req.query.unitType);
  if (req.query.attributeType) filter.attributeType = String(req.query.attributeType);
  if (req.query.categoryId && Types.ObjectId.isValid(String(req.query.categoryId))) {
    filter.assignedCategoryIds = new Types.ObjectId(String(req.query.categoryId));
  }
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
    filter.$or = [{ name: rx }, { nameHi: rx }, { code: rx }, { description: rx }, { manufacturerName: rx }];
  }
  const items = await CatalogTaxonomy.find(filter)
    .populate('assignedCategoryIds', 'name nameI18n slug')
    .populate('applicableSubcategoryIds', 'name nameI18n slug')
    .sort({ kind: 1, displayOrder: 1, name: 1 })
    .lean();
  return ok(res, items);
}

router.get('/taxonomy', requirePermission('categories.manage'), asyncHandler((req: AuthenticatedRequest, res) => listTaxonomyByKind(undefined, req, res)));
router.get('/brands', requirePermission('categories.manage'), asyncHandler((req: AuthenticatedRequest, res) => listTaxonomyByKind('brand', req, res)));
router.get('/attributes', requirePermission('categories.manage'), asyncHandler((req: AuthenticatedRequest, res) => listTaxonomyByKind('attribute', req, res)));
router.get('/units', requirePermission('categories.manage'), asyncHandler((req: AuthenticatedRequest, res) => listTaxonomyByKind('unit', req, res)));
router.get('/packaging', requirePermission('categories.manage'), asyncHandler((req: AuthenticatedRequest, res) => listTaxonomyByKind('packaging', req, res)));

async function getTaxonomyDetailHandler(req: AuthenticatedRequest, res: any) {
  const id = String(req.params.id);
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ID', 'INVALID_ID');
  const item = await CatalogTaxonomy.findById(id)
    .populate('assignedCategoryIds', 'name nameI18n slug')
    .populate('applicableSubcategoryIds', 'name nameI18n slug')
    .lean();
  if (!item) throw new AppError(404, 'Taxonomy entry not found', 'NOT_FOUND');

  let productFilter: Record<string, unknown> = {};
  if (item.kind === 'brand') {
    productFilter = { $or: [{ brandId: item._id }, { brand: new RegExp(`^${escapeRegex(item.name)}$`, 'i') }] };
  } else if (item.kind === 'unit') {
    productFilter = { unit: item.code.toLowerCase() };
  } else if (item.kind === 'packaging') {
    productFilter = { packagingType: new RegExp(`^${escapeRegex(item.name)}$`, 'i') };
  } else if (item.kind === 'attribute') {
    productFilter = { [`attributes.${item.name}`]: { $exists: true } };
  }

  const associatedMasterProducts = await MasterProduct.find(productFilter)
    .populate('categoryId', 'name slug')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  return ok(res, { record: item, associatedProducts: associatedMasterProducts });
}

router.get('/brands/:id', requirePermission('categories.manage'), asyncHandler(getTaxonomyDetailHandler));
router.get('/attributes/:id', requirePermission('categories.manage'), asyncHandler(getTaxonomyDetailHandler));
router.get('/units/:id', requirePermission('categories.manage'), asyncHandler(getTaxonomyDetailHandler));
router.get('/packaging/:id', requirePermission('categories.manage'), asyncHandler(getTaxonomyDetailHandler));

async function saveTaxonomyEntry(kindOverride: CatalogTaxonomyKind | undefined, req: AuthenticatedRequest, res: any) {
  const kind = (kindOverride || req.body.kind) as CatalogTaxonomyKind;
  const code = req.body.code.toUpperCase().trim();
  const catIds = (req.body.assignedCategoryIds || []).filter((id: string) => Types.ObjectId.isValid(id));
  const subIds = (req.body.applicableSubcategoryIds || []).filter((id: string) => Types.ObjectId.isValid(id));

  if (kind === 'unit' && req.body.baseUnit && req.body.unitType) {
    const compat = await CatalogTaxonomy.findOne({ kind: 'unit', code: req.body.baseUnit.toUpperCase().trim() }).lean();
    if (compat && compat.unitType && compat.unitType !== req.body.unitType) {
      throw new AppError(
        400,
        `Incompatible unit conversion: base unit "${compat.name}" belongs to "${compat.unitType}", not "${req.body.unitType}"`,
        'INCOMPATIBLE_UNIT_CONVERSION'
      );
    }
  }

  // Prevent duplicate names for brands
  if (kind === 'brand') {
    const dupBrand = await CatalogTaxonomy.findOne({
      kind: 'brand',
      code: { $ne: code },
      name: new RegExp(`^${escapeRegex(req.body.name.trim())}$`, 'i'),
    }).lean();
    if (dupBrand) throw new AppError(409, `Duplicate brand name "${req.body.name.trim()}"`, 'DUPLICATE_BRAND');
  }

  const doc = await CatalogTaxonomy.findOneAndUpdate(
    { kind, code },
    { ...req.body, kind, code, assignedCategoryIds: catIds, applicableSubcategoryIds: subIds },
    { upsert: true, new: true }
  );
  await recordAudit({
    actorId: req.user!._id,
    actorRole: req.adminStaffRoleCode,
    action: `${kind.toUpperCase()}_SAVED`,
    resourceType: 'CatalogTaxonomy',
    resourceId: `${kind}:${code}`,
    req,
  });
  return ok(res, doc, 'Taxonomy entry saved', 201);
}

type CatalogTaxonomyKind = 'brand' | 'attribute' | 'unit' | 'packaging';

router.post('/taxonomy', requirePermission('categories.manage'), validate(taxonomySchema), asyncHandler((req: AuthenticatedRequest, res) => saveTaxonomyEntry(undefined, req, res)));
router.post('/brands', requirePermission('categories.manage'), validate(taxonomySchema.extend({ kind: z.literal('brand').default('brand') })), asyncHandler((req: AuthenticatedRequest, res) => saveTaxonomyEntry('brand', req, res)));
router.post('/attributes', requirePermission('categories.manage'), validate(taxonomySchema.extend({ kind: z.literal('attribute').default('attribute') })), asyncHandler((req: AuthenticatedRequest, res) => saveTaxonomyEntry('attribute', req, res)));
router.post('/units', requirePermission('categories.manage'), validate(taxonomySchema.extend({ kind: z.literal('unit').default('unit') })), asyncHandler((req: AuthenticatedRequest, res) => saveTaxonomyEntry('unit', req, res)));
router.post('/packaging', requirePermission('categories.manage'), validate(taxonomySchema.extend({ kind: z.literal('packaging').default('packaging') })), asyncHandler((req: AuthenticatedRequest, res) => saveTaxonomyEntry('packaging', req, res)));

async function updateTaxonomyHandler(req: AuthenticatedRequest, res: any) {
  const existing = await CatalogTaxonomy.findById(req.params.id);
  if (!existing) throw new AppError(404, 'Taxonomy entry not found', 'NOT_FOUND');

  const updates = { ...req.body };
  if (updates.code) updates.code = updates.code.toUpperCase().trim();
  if (updates.assignedCategoryIds) {
    updates.assignedCategoryIds = updates.assignedCategoryIds.filter((id: string) => Types.ObjectId.isValid(id));
  }
  if (updates.applicableSubcategoryIds) {
    updates.applicableSubcategoryIds = updates.applicableSubcategoryIds.filter((id: string) => Types.ObjectId.isValid(id));
  }
  if (existing.kind === 'unit' && updates.baseUnit) {
    const targetType = updates.unitType || existing.unitType;
    const compat = await CatalogTaxonomy.findOne({ kind: 'unit', code: updates.baseUnit.toUpperCase().trim() }).lean();
    if (compat && compat.unitType && targetType && compat.unitType !== targetType) {
      throw new AppError(400, 'Incompatible base unit type for conversion', 'INCOMPATIBLE_UNIT_CONVERSION');
    }
  }
  const doc = await CatalogTaxonomy.findByIdAndUpdate(req.params.id, updates, { new: true });
  await recordAudit({
    actorId: req.user!._id,
    actorRole: req.adminStaffRoleCode,
    action: `${existing.kind.toUpperCase()}_UPDATED`,
    resourceType: 'CatalogTaxonomy',
    resourceId: String(existing._id),
    details: updates,
    req,
  });
  return ok(res, doc, 'Taxonomy updated');
}

router.patch('/taxonomy/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));
router.put('/taxonomy/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));
router.put('/brands/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));
router.put('/attributes/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));
router.put('/units/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));
router.put('/packaging/:id', requirePermission('categories.manage'), validate(taxonomySchema.partial()), asyncHandler(updateTaxonomyHandler));

router.patch(
  '/brands/:id/verify',
  requirePermission('categories.manage'),
  validate(
    z.object({
      verificationStatus: z.enum(['pending', 'verified', 'rejected']),
      isFeatured: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await CatalogTaxonomy.findOneAndUpdate(
      { _id: req.params.id, kind: 'brand' },
      { $set: req.body },
      { new: true }
    );
    if (!doc) throw new AppError(404, 'Brand not found', 'NOT_FOUND');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BRAND_VERIFICATION_UPDATED',
      resourceType: 'CatalogTaxonomy',
      resourceId: String(doc._id),
      details: req.body,
      req,
    });
    return ok(res, doc, 'Brand verification updated');
  })
);

async function deleteTaxonomyHandler(req: AuthenticatedRequest, res: any) {
  const existing = await CatalogTaxonomy.findById(req.params.id).lean();
  if (!existing) throw new AppError(404, 'Taxonomy entry not found', 'NOT_FOUND');

  if (existing.kind === 'attribute') {
    const inUse = await MasterProduct.countDocuments({ [`attributes.${existing.name}`]: { $exists: true } });
    if (inUse > 0) {
      throw new AppError(409, `Attribute "${existing.name}" is used by ${inUse} master products and cannot be deleted.`, 'ATTRIBUTE_IN_USE');
    }
  } else if (existing.kind === 'brand') {
    const inUse = await MasterProduct.countDocuments({ brand: new RegExp(`^${escapeRegex(existing.name)}$`, 'i') });
    if (inUse > 0) {
      throw new AppError(409, `Brand "${existing.name}" is referenced by ${inUse} master products. Deactivate instead.`, 'BRAND_IN_USE');
    }
  }

  await CatalogTaxonomy.findByIdAndDelete(existing._id);
  await recordAudit({
    actorId: req.user!._id,
    actorRole: req.adminStaffRoleCode,
    action: `${existing.kind.toUpperCase()}_DELETED`,
    resourceType: 'CatalogTaxonomy',
    resourceId: String(existing._id),
    req,
  });
  return ok(res, { deleted: true }, 'Taxonomy entry removed');
}

router.delete('/taxonomy/:id', requirePermission('categories.manage'), asyncHandler(deleteTaxonomyHandler));
router.delete('/attributes/:id', requirePermission('categories.manage'), asyncHandler(deleteTaxonomyHandler));

// ─── 7–13. CENTRALIZED MASTER PRODUCT CATALOGUE ────────────────────────────────
const masterProductCreateSchema = z.object({
  name: z.string().min(2).max(160),
  nameHi: z.string().optional(),
  sku: z.string().min(2).max(60),
  barcode: z.string().max(64).optional().or(z.literal('')),
  images: z.array(z.string()).default([]),
  gallery: z.array(z.string()).default([]),
  videoUrl: z.string().optional(),
  shortDescription: z.string().optional(),
  description: z.string().default(''),
  descriptionHi: z.string().optional(),
  categoryId: z.string(),
  subcategoryId: z.string().optional().nullable(),
  subcategory: z.string().optional(),
  brandId: z.string().optional().nullable(),
  brand: z.string().min(1).max(80),
  manufacturer: z.string().optional(),
  countryOfOrigin: z.string().optional(),
  productType: z.enum(['b2c', 'b2b', 'both', 'raw_material']).default('both'),
  tags: z.array(z.string()).default([]),
  attributes: z.record(z.string()).default({}),
  unit: z.enum(VALID_UNITS).default('pack'),
  baseMeasurement: z.string().optional(),
  weight: z.string().optional(),
  dimensions: z.string().optional(),
  packSize: z.string().default('1 Pack'),
  packagingType: z.string().default('Pouch'),
  hsnCode: z.string().optional(),
  taxClass: z.string().default('GST 5%'),
  gstBps: z.number().int().min(0).max(2800).default(500),
  complianceInfo: z.string().optional(),
  certifications: z.array(z.string()).default([]),
  expiryTrackingRequired: z.boolean().default(true),
  batchTrackingRequired: z.boolean().default(false),
  shelfLife: z.string().optional(),
  storageInstructions: z.string().optional(),
  moq: z.number().int().min(1).default(1),
  maxOrderQty: z.number().int().min(1).default(500),
  suggestedMrpPaise: z.number().int().min(100),
  variants: z.array(variantSchema).default([]),
  visibility: z.enum(['public', 'b2c_only', 'b2b_only', 'hidden']).default('public'),
  status: z.enum(MASTER_STATUSES).default('active'),
  approvalStatus: z.enum(APPROVAL_STATUSES).optional(),
});

async function listMasterProductsHandler(req: AuthenticatedRequest, res: any) {
  const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
  const search = req.query.search ? String(req.query.search).trim() : '';
  const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
  const subcategoryId = req.query.subcategoryId ? String(req.query.subcategoryId) : '';
  const brand = req.query.brand ? String(req.query.brand).trim() : '';
  const status = req.query.status ? String(req.query.status) : '';
  const approvalStatus = req.query.approvalStatus ? String(req.query.approvalStatus) : '';
  const taxClass = req.query.taxClass ? String(req.query.taxClass) : '';
  const unit = req.query.unit ? String(req.query.unit) : '';
  const packagingType = req.query.packagingType ? String(req.query.packagingType) : '';
  const sellerType = req.query.sellerType ? String(req.query.sellerType) : '';
  const visibility = req.query.visibility ? String(req.query.visibility) : '';
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;
  const sortBy = ['name', 'sku', 'suggestedMrpPaise', 'status', 'createdAt', 'updatedAt'].includes(String(req.query.sortBy || ''))
    ? String(req.query.sortBy)
    : 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 1 : -1;

  const filter: Record<string, unknown> = {};
  if (categoryId && Types.ObjectId.isValid(categoryId)) filter.categoryId = new Types.ObjectId(categoryId);
  if (subcategoryId && Types.ObjectId.isValid(subcategoryId)) filter.subcategoryId = new Types.ObjectId(subcategoryId);
  if (brand) filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i');
  if (status) filter.status = status;
  if (approvalStatus) filter.approvalStatus = approvalStatus;
  if (taxClass) filter.taxClass = new RegExp(`^${escapeRegex(taxClass)}$`, 'i');
  if (unit) filter.unit = unit;
  if (packagingType) filter.packagingType = new RegExp(`^${escapeRegex(packagingType)}$`, 'i');
  if (visibility) filter.visibility = visibility;
  if (from || to) {
    filter.createdAt = {
      ...(from && !Number.isNaN(from.getTime()) ? { $gte: from } : {}),
      ...(to && !Number.isNaN(to.getTime()) ? { $lte: to } : {}),
    };
  }
  if (sellerType === 'shop' || sellerType === 'wholesaler') {
    const sellerMpIds = await Product.distinct('masterProductId', { sellerType, masterProductId: { $ne: null } });
    filter._id = { $in: sellerMpIds };
  }
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    const matchingSellerProds = await Product.distinct('masterProductId', {
      masterProductId: { $ne: null },
      $or: [{ name: rx }, { sku: rx }],
    });
    const orList: Record<string, unknown>[] = [
      { name: rx },
      { 'nameI18n.hi': rx },
      { sku: rx },
      { barcode: rx },
      { brand: rx },
      { unit: rx },
      { packagingType: rx },
      { 'variants.sku': rx },
      { 'variants.barcode': rx },
    ];
    if (Types.ObjectId.isValid(search)) {
      orList.push({ _id: new Types.ObjectId(search) });
    }
    if (matchingSellerProds.length > 0) {
      orList.push({ _id: { $in: matchingSellerProds } });
    }
    filter.$or = orList;
  }

  const [items, total] = await Promise.all([
    MasterProduct.find(filter)
      .populate('categoryId', 'name nameI18n slug')
      .populate('subcategoryId', 'name nameI18n slug')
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
}

router.get('/master-products', requirePermission('products.moderate'), asyncHandler(listMasterProductsHandler));
router.get('/products', requirePermission('products.moderate'), asyncHandler(listMasterProductsHandler));

router.get(
  '/master-products/export',
  requirePermission('products.moderate'),
  asyncHandler(async (_req, res) => {
    const items = await MasterProduct.find().populate('categoryId', 'name').populate('subcategoryId', 'name').sort({ createdAt: -1 }).lean();
    const header =
      'sku,barcode,name,brand,category,subcategory,unit,packSize,packagingType,taxClass,gstBps,suggestedMrpPaise,status,approvalStatus,visibility,variantsCount\n';
    const body = items
      .map((m) =>
        [
          m.sku,
          m.barcode || '',
          `"${String(m.name).replace(/"/g, '""')}"`,
          `"${String(m.brand).replace(/"/g, '""')}"`,
          `"${String((m.categoryId as { name?: string })?.name || '').replace(/"/g, '""')}"`,
          `"${String((m.subcategoryId as { name?: string })?.name || m.subcategory || '').replace(/"/g, '""')}"`,
          m.unit,
          `"${String(m.packSize || '').replace(/"/g, '""')}"`,
          m.packagingType || 'Pouch',
          m.taxClass || 'GST 5%',
          m.gstBps || 500,
          m.suggestedMrpPaise,
          m.status,
          m.approvalStatus || 'approved',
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
  ['/master-products/duplicates', '/products/duplicates'],
  requirePermission('products.moderate'),
  asyncHandler(async (_req, res) => {
    const activeMasters = await MasterProduct.find({ status: { $ne: 'archived' } })
      .select('name sku barcode brand packSize unit status suggestedMrpPaise categoryId')
      .populate('categoryId', 'name')
      .lean();

    const groups = new Map<string, typeof activeMasters>();
    for (const m of activeMasters) {
      const normKey = `${m.brand.toLowerCase().trim()}|${m.name.toLowerCase().replace(/\s+/g, ' ').trim()}|${(m.packSize || '').toLowerCase().trim()}`;
      const list = groups.get(normKey) || [];
      list.push(m);
      groups.set(normKey, list);
    }
    const potentialDuplicates = Array.from(groups.entries())
      .filter(([, list]) => list.length > 1)
      .map(([matchKey, records]) => ({ matchKey, records }));

    return ok(res, potentialDuplicates);
  })
);

async function getMasterProductDetailHandler(req: AuthenticatedRequest, res: any) {
  const id = String(req.params.id);
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid master product ID', 'INVALID_ID');
  const mp = await MasterProduct.findById(id)
    .populate('categoryId', 'name nameI18n slug')
    .populate('subcategoryId', 'name nameI18n slug')
    .populate('brandId', 'name logoUrl manufacturerName countryOfOrigin verificationStatus')
    .lean();
  if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

  const [brandDoc, packagingDoc, categoryAttributes, rawSellerListings, statusHistory, auditLogs] = await Promise.all([
    CatalogTaxonomy.findOne({ kind: 'brand', name: new RegExp(`^${escapeRegex(mp.brand)}$`, 'i') }).lean(),
    mp.packagingType
      ? CatalogTaxonomy.findOne({ kind: 'packaging', name: new RegExp(`^${escapeRegex(mp.packagingType)}$`, 'i') }).lean()
      : Promise.resolve(null),
    CatalogTaxonomy.find({ kind: 'attribute', assignedCategoryIds: (mp.categoryId as { _id?: Types.ObjectId })?._id || mp.categoryId }).lean(),
    Product.find({ masterProductId: mp._id }).lean(),
    ProductStatusHistory.find({ masterProductId: mp._id }).sort({ createdAt: -1 }).limit(50).lean(),
    AuditLog.find({ resourceId: String(mp._id), resourceType: 'MasterProduct' }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);

  const shopIds = rawSellerListings.filter((l) => l.sellerType === 'shop').map((l) => l.sellerId);
  const wsIds = rawSellerListings.filter((l) => l.sellerType === 'wholesaler').map((l) => l.sellerId);
  const listingProdIds = rawSellerListings.map((l) => l._id);

  const [shops, wholesalers, inventories, slabs, recentOrders, salesAgg] = await Promise.all([
    shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('name city pincode mobile approvalStatus').lean() : Promise.resolve([]),
    wsIds.length
      ? Wholesaler.find({ _id: { $in: wsIds } }).select('companyName city pincode mobile approvalStatus').lean()
      : Promise.resolve([]),
    listingProdIds.length ? Inventory.find({ productId: { $in: listingProdIds } }).lean() : Promise.resolve([]),
    listingProdIds.length ? QuantityPriceSlab.find({ productId: { $in: listingProdIds } }).sort({ minQty: 1 }).lean() : Promise.resolve([]),
    listingProdIds.length
      ? Order.find({ 'items.productId': { $in: listingProdIds } })
          .select('orderNumber orderType status totalPaise createdAt buyerName sellerType')
          .sort({ createdAt: -1 })
          .limit(20)
          .lean()
      : Promise.resolve([]),
    listingProdIds.length
      ? Order.aggregate([
          { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
          { $unwind: '$items' },
          { $match: { 'items.productId': { $in: listingProdIds } } },
          {
            $group: {
              _id: '$orderType',
              ordersCount: { $sum: 1 },
              unitsSold: { $sum: '$items.quantity' },
              gmvPaise: { $sum: '$items.totalPaise' },
            },
          },
        ])
      : Promise.resolve([]),
  ]);

  const shopMap = new Map(shops.map((s) => [String(s._id), s]));
  const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
  const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
  const slabMap = new Map<string, typeof slabs>();
  for (const sl of slabs) {
    const k = String(sl.productId);
    const list = slabMap.get(k) || [];
    list.push(sl);
    slabMap.set(k, list);
  }

  const sellerListings = rawSellerListings.map((l) => {
    const sellerObj = l.sellerType === 'shop' ? shopMap.get(String(l.sellerId)) : wsMap.get(String(l.sellerId));
    const inv = invMap.get(String(l._id));
    return {
      ...l,
      sellerName:
        (sellerObj as { name?: string; companyName?: string } | undefined)?.name ||
        (sellerObj as { companyName?: string } | undefined)?.companyName ||
        'Seller',
      sellerCity: sellerObj?.city || 'Bhopal',
      sellerPincode: sellerObj?.pincode || '',
      availableStock: inv?.availableStock ?? 0,
      reservedStock: inv?.reservedStock ?? 0,
      warehouseStocks: inv?.warehouseStocks || [],
      slabs: slabMap.get(String(l._id)) || [],
    };
  });

  const analyticsSummary = {
    b2cOrders: salesAgg.find((a) => a._id === 'b2c')?.ordersCount || 0,
    b2bOrders: salesAgg.find((a) => a._id === 'b2b')?.ordersCount || 0,
    totalUnitsSold: salesAgg.reduce((acc, a) => acc + (a.unitsSold || 0), 0),
    totalGmvPaise: salesAgg.reduce((acc, a) => acc + (a.gmvPaise || 0), 0),
    totalStockAcrossSellers: sellerListings.reduce((acc, s) => acc + (s.availableStock || 0), 0),
  };

  return ok(res, {
    record: mp,
    brandDoc: brandDoc || mp.brandId || null,
    packagingDoc,
    categoryAttributes,
    sellerListings,
    associatedRetailers: sellerListings.filter((s) => s.sellerType === 'shop'),
    associatedWholesalers: sellerListings.filter((s) => s.sellerType === 'wholesaler'),
    statusHistory,
    recentOrders,
    salesAnalytics: analyticsSummary,
    auditLogs,
  });
}

router.get('/master-products/:id', requirePermission('products.moderate'), asyncHandler(getMasterProductDetailHandler));
router.get('/products/:id', requirePermission('products.moderate'), asyncHandler(getMasterProductDetailHandler));

async function createMasterProductHandler(req: AuthenticatedRequest, res: any) {
  if (!Types.ObjectId.isValid(req.body.categoryId)) {
    throw new AppError(400, 'Invalid category ID', 'INVALID_CATEGORY');
  }
  const cat = await Category.findById(req.body.categoryId);
  if (!cat) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');

  const cleanSku = req.body.sku.trim().toUpperCase();
  const cleanBarcode = req.body.barcode?.trim() || undefined;
  await assertUniqueMasterSkuAndBarcode(cleanSku, cleanBarcode);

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
    gallery: req.body.gallery || [],
    videoUrl: req.body.videoUrl,
    shortDescription: req.body.shortDescription,
    description: req.body.description,
    descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
    categoryId: cat._id,
    subcategoryId: req.body.subcategoryId && Types.ObjectId.isValid(req.body.subcategoryId) ? req.body.subcategoryId : undefined,
    subcategory: req.body.subcategory,
    brandId: req.body.brandId && Types.ObjectId.isValid(req.body.brandId) ? req.body.brandId : undefined,
    brand: req.body.brand.trim(),
    manufacturer: req.body.manufacturer,
    countryOfOrigin: req.body.countryOfOrigin || 'India',
    productType: req.body.productType || 'both',
    tags: req.body.tags || [],
    attributes: req.body.attributes,
    unit: req.body.unit,
    baseMeasurement: req.body.baseMeasurement,
    weight: req.body.weight,
    dimensions: req.body.dimensions,
    packSize: req.body.packSize,
    packagingType: req.body.packagingType,
    hsnCode: req.body.hsnCode,
    taxClass: req.body.taxClass,
    gstBps: req.body.gstBps,
    complianceInfo: req.body.complianceInfo,
    certifications: req.body.certifications || [],
    expiryTrackingRequired: req.body.expiryTrackingRequired ?? true,
    batchTrackingRequired: req.body.batchTrackingRequired ?? false,
    shelfLife: req.body.shelfLife,
    storageInstructions: req.body.storageInstructions,
    moq: req.body.moq || 1,
    maxOrderQty: req.body.maxOrderQty || 500,
    suggestedMrpPaise: req.body.suggestedMrpPaise,
    variants: (req.body.variants || []).map((v: z.infer<typeof variantSchema>) => ({
      ...v,
      variantId: v.variantId || generateRef('VAR'),
      sku: v.sku.trim().toUpperCase(),
      barcode: v.barcode?.trim() || undefined,
    })),
    visibility: req.body.visibility,
    status: req.body.status,
    approvalStatus: req.body.approvalStatus || (isActiveStatus ? 'approved' : 'pending_review'),
    isActive: isActiveStatus,
    createdBy: req.user!._id,
    updatedBy: req.user!._id,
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

  await ProductStatusHistory.create({
    masterProductId: mp._id,
    newStatus: mp.status,
    newApprovalStatus: mp.approvalStatus,
    reason: 'Initial creation by Admin',
    actorId: req.user!._id,
    actorName: req.user!.fullName,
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
    eventType: 'master-product:created',
    aggregateType: 'MasterProduct',
    aggregateId: String(mp._id),
    payload: { kind: 'MASTER_PRODUCT_CREATED', sku: mp.sku, status: mp.status },
    targetRoles: ['super_admin', 'admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
  });
  await publishDomainEvent({
    eventType: 'STOCK_UPDATED',
    aggregateType: 'MasterProduct',
    aggregateId: String(mp._id),
    payload: { kind: 'MASTER_PRODUCT_CREATED', sku: mp.sku, status: mp.status },
    targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
  });
  return ok(res, mp, 'Master product created', 201);
}

router.post('/master-products', requirePermission('products.moderate'), validate(masterProductCreateSchema), asyncHandler(createMasterProductHandler));
router.post('/products', requirePermission('products.moderate'), validate(masterProductCreateSchema), asyncHandler(createMasterProductHandler));

async function updateMasterProductHandler(req: AuthenticatedRequest, res: any) {
  const mp = await MasterProduct.findById(req.params.id);
  if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

  if (req.body.sku || req.body.barcode) {
    await assertUniqueMasterSkuAndBarcode(
      req.body.sku || mp.sku,
      req.body.barcode !== undefined ? req.body.barcode : mp.barcode,
      String(mp._id)
    );
  }

  const prevStatus = mp.status;
  const prevApproval = mp.approvalStatus;
  const { reason, ...updates } = req.body;
  if (updates.sku) updates.sku = updates.sku.trim().toUpperCase();
  if (updates.barcode === '') updates.barcode = undefined;
  if (updates.status) {
    (updates as Record<string, unknown>).isActive = ['active', 'approved'].includes(updates.status);
  }

  Object.assign(mp, updates);
  mp.updatedBy = req.user!._id;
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

  if (updates.status && updates.status !== prevStatus) {
    await ProductStatusHistory.create({
      masterProductId: mp._id,
      previousStatus: prevStatus,
      newStatus: mp.status,
      previousApprovalStatus: prevApproval,
      newApprovalStatus: mp.approvalStatus,
      reason: reason || 'Admin status update',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
  }

  // Propagate shared identity fields or visibility/status to seller listings WITHOUT touching seller prices or stock
  const sharedUpdate: Record<string, unknown> = {
    name: mp.name,
    nameI18n: mp.nameI18n,
    description: mp.description,
    brand: mp.brand,
    unit: mp.unit,
    packSize: mp.packSize,
    packagingType: mp.packagingType,
    taxClass: mp.taxClass,
    attributes: mp.attributes,
  };
  if (updates.status) {
    const sellerActive = ['active', 'approved'].includes(updates.status);
    const modStat = ['rejected', 'discontinued', 'suspended', 'archived'].includes(updates.status)
      ? 'flagged'
      : sellerActive
      ? 'approved'
      : 'pending';
    sharedUpdate.isActive = sellerActive;
    sharedUpdate.moderationStatus = modStat;
    sharedUpdate.status = ['discontinued', 'suspended', 'archived'].includes(updates.status)
      ? updates.status
      : sellerActive
      ? 'active'
      : 'inactive';
  }
  await Product.updateMany({ masterProductId: mp._id }, { $set: sharedUpdate });

  if (updates.status && ['suspended', 'inactive', 'discontinued', 'archived'].includes(updates.status)) {
    const linked = await Product.find({ masterProductId: mp._id }).select('sellerType sellerId').lean();
    const shopIds = linked.filter((l) => l.sellerType === 'shop').map((l) => l.sellerId);
    const wsIds = linked.filter((l) => l.sellerType === 'wholesaler').map((l) => l.sellerId);
    const [shops, wholesalers] = await Promise.all([
      shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('ownerId').lean() : Promise.resolve([]),
      wsIds.length ? Wholesaler.find({ _id: { $in: wsIds } }).select('ownerId').lean() : Promise.resolve([]),
    ]);
    for (const owner of [...shops, ...wholesalers]) {
      if (owner.ownerId) {
        await notificationService.dispatch({
          userId: owner.ownerId,
          event: 'MASTER_PRODUCT_STATUS_CHANGED',
          title: `Catalogue Notice: ${mp.name}`,
          titleHi: `कैटलॉग सूचना: ${mp.name}`,
          message: `Master product "${mp.name}" (${mp.sku}) was marked ${mp.status}.${reason ? ` Reason: ${reason}` : ''}`,
          messageHi: `मास्टर उत्पाद "${mp.name}" (${mp.sku}) को ${mp.status} किया गया है।`,
          metadata: { masterProductId: String(mp._id), status: mp.status },
        });
      }
    }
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
    eventType: mp.isActive ? 'master-product:updated' : 'master-product:deactivated',
    aggregateType: 'MasterProduct',
    aggregateId: String(mp._id),
    payload: { kind: 'MASTER_PRODUCT_UPDATED', status: mp.status, isActive: mp.isActive },
    targetRoles: ['super_admin', 'admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
  });
  await publishDomainEvent({
    eventType: 'STOCK_UPDATED',
    aggregateType: 'MasterProduct',
    aggregateId: String(mp._id),
    payload: { kind: 'MASTER_PRODUCT_UPDATED', status: mp.status },
    targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
  });
  return ok(res, mp, 'Master product updated');
}

router.patch('/master-products/:id', requirePermission('products.moderate'), validate(masterProductCreateSchema.partial().extend({ reason: z.string().optional() })), asyncHandler(updateMasterProductHandler));
router.put('/master-products/:id', requirePermission('products.moderate'), validate(masterProductCreateSchema.partial().extend({ reason: z.string().optional() })), asyncHandler(updateMasterProductHandler));
router.put('/products/:id', requirePermission('products.moderate'), validate(masterProductCreateSchema.partial().extend({ reason: z.string().optional() })), asyncHandler(updateMasterProductHandler));
router.patch(
  ['/master-products/:id/status', '/products/:id/status'],
  requirePermission('products.moderate'),
  validate(z.object({ status: z.enum(MASTER_STATUSES), reason: z.string().optional() })),
  asyncHandler(updateMasterProductHandler)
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
        $set: { status: req.body.status, isActive, updatedBy: req.user!._id },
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
    await ProductStatusHistory.insertMany(
      validIds.map((id: string) => ({
        masterProductId: new Types.ObjectId(id),
        newStatus: req.body.status,
        reason: req.body.reason || 'Bulk status change',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      }))
    );
    await Product.updateMany(
      { masterProductId: { $in: validIds } },
      {
        $set: {
          isActive,
          moderationStatus: isActive ? 'approved' : 'flagged',
          status: isActive
            ? 'active'
            : ['discontinued', 'suspended', 'archived'].includes(req.body.status)
            ? req.body.status
            : 'inactive',
        },
      }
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

router.post(
  ['/master-products/merge', '/products/merge'],
  requirePermission('products.moderate'),
  validate(
    z.object({
      sourceMasterId: z.string(),
      targetMasterId: z.string(),
      reason: z.string().default('Duplicate master product merged by Admin'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { sourceMasterId, targetMasterId, reason } = req.body;
    if (sourceMasterId === targetMasterId) {
      throw new AppError(400, 'Cannot merge a master product into itself', 'INVALID_MERGE');
    }
    const [sourceMp, targetMp] = await Promise.all([
      MasterProduct.findById(sourceMasterId),
      MasterProduct.findById(targetMasterId),
    ]);
    if (!sourceMp || !targetMp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

    const movedProducts = await Product.updateMany(
      { masterProductId: sourceMp._id },
      { $set: { masterProductId: targetMp._id } }
    );
    await ProductApprovalRequest.updateMany(
      { masterProductId: sourceMp._id },
      { $set: { masterProductId: targetMp._id } }
    );

    const prevStatus = sourceMp.status;
    sourceMp.status = 'archived';
    sourceMp.isActive = false;
    sourceMp.mergedIntoMasterId = targetMp._id;
    sourceMp.approvalHistory.push({
      action: 'MERGED_INTO_TARGET',
      status: 'archived',
      reason: `Merged into ${targetMp.sku}: ${reason}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await sourceMp.save();

    await ProductStatusHistory.create({
      masterProductId: sourceMp._id,
      previousStatus: prevStatus,
      newStatus: 'archived',
      reason: `Merged into ${targetMp.sku}: ${reason}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'MASTER_PRODUCT_MERGED',
      resourceType: 'MasterProduct',
      resourceId: String(targetMp._id),
      details: { sourceMasterId, targetMasterId, reassignedListings: movedProducts.modifiedCount, reason },
      req,
    });
    return ok(
      res,
      { targetMaster: targetMp, archivedSource: sourceMp, reassignedListings: movedProducts.modifiedCount },
      'Master products merged safely'
    );
  })
);

router.post(
  ['/master-products/bulk-import', '/products/bulk-import'],
  requirePermission('products.moderate'),
  validate(
    z.object({
      rows: z
        .array(
          z.object({
            name: z.string(),
            nameHi: z.string().optional(),
            sku: z.string(),
            barcode: z.string().optional(),
            category: z.string(),
            brand: z.string(),
            unit: z.string().default('pack'),
            packSize: z.string().default('1 Pack'),
            packagingType: z.string().default('Pouch'),
            taxClass: z.string().default('GST 5%'),
            suggestedMrpPaise: z.number(),
            description: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const errors: Array<{ row: number; sku: string; message: string }> = [];
    let created = 0;

    const allCats = await Category.find().lean();
    const catByName = new Map(allCats.map((c) => [c.name.toLowerCase(), c]));
    const catBySlug = new Map(allCats.map((c) => [c.slug.toLowerCase(), c]));

    for (let i = 0; i < req.body.rows.length; i++) {
      const r = req.body.rows[i];
      try {
        const cleanSku = String(r.sku || '').trim().toUpperCase();
        if (!cleanSku || !r.name?.trim()) {
          errors.push({ row: i + 1, sku: cleanSku, message: 'Name and SKU are required' });
          continue;
        }
        const cat =
          (Types.ObjectId.isValid(r.category) ? allCats.find((c) => String(c._id) === r.category) : null) ||
          catBySlug.get(r.category.toLowerCase()) ||
          catByName.get(r.category.toLowerCase()) ||
          allCats[0];
        if (!cat) {
          errors.push({ row: i + 1, sku: cleanSku, message: 'No matching category found' });
          continue;
        }
        await assertUniqueMasterSkuAndBarcode(cleanSku, r.barcode || undefined);
        const unitNorm = VALID_UNITS.includes(r.unit as (typeof VALID_UNITS)[number]) ? r.unit : 'pack';
        await MasterProduct.create({
          name: r.name.trim(),
          nameI18n: { en: r.name.trim(), hi: r.nameHi || '' },
          slug: `${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}-${i}`,
          sku: cleanSku,
          barcode: r.barcode?.trim() || undefined,
          categoryId: cat._id,
          brand: r.brand.trim() || 'Generic',
          unit: unitNorm,
          packSize: r.packSize || '1 Pack',
          packagingType: r.packagingType || 'Pouch',
          taxClass: r.taxClass || 'GST 5%',
          suggestedMrpPaise: Math.max(100, Math.round(Number(r.suggestedMrpPaise || 100))),
          description: r.description || '',
          status: 'active',
          approvalStatus: 'approved',
          isActive: true,
          createdBy: req.user!._id,
        });
        created += 1;
      } catch (err) {
        errors.push({ row: i + 1, sku: r.sku || '', message: err instanceof Error ? err.message : 'Validation failed' });
      }
    }

    return ok(res, { created, skipped: errors.length, errors }, `Imported ${created} master products`);
  })
);

router.delete(
  ['/master-products/:id', '/products/:id'],
  requirePermission('products.moderate'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mp = await MasterProduct.findById(req.params.id);
    if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

    const [linkedListings, linkedReqs] = await Promise.all([
      Product.countDocuments({ masterProductId: mp._id }),
      ProductApprovalRequest.countDocuments({ masterProductId: mp._id }),
    ]);

    if (linkedListings > 0 || linkedReqs > 0) {
      const prev = mp.status;
      mp.status = 'archived';
      mp.isActive = false;
      mp.approvalHistory.push({
        action: 'SAFE_ARCHIVE',
        status: 'archived',
        reason: `Archived instead of delete because ${linkedListings} seller listings reference it`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        timestamp: new Date(),
      });
      await mp.save();
      await ProductStatusHistory.create({
        masterProductId: mp._id,
        previousStatus: prev,
        newStatus: 'archived',
        reason: 'Safe archival requested',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, { archived: true, record: mp }, 'Referenced master product safely archived');
    }

    await MasterProduct.findByIdAndDelete(mp._id);
    return ok(res, { deleted: true }, 'Master product deleted');
  })
);

// ─── 8. PRODUCT APPROVAL REQUEST QUEUE ─────────────────────────────────────────
async function listApprovalRequestsHandler(req: AuthenticatedRequest, res: any) {
  const filter: Record<string, unknown> = {};
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.sellerType) filter.sellerType = String(req.query.sellerType);
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
    filter.$or = [{ name: rx }, { sku: rx }, { brand: rx }, { sellerName: rx }, { requestNumber: rx }];
  }
  const items = await ProductApprovalRequest.find(filter)
    .populate('categoryId', 'name nameI18n')
    .populate('requestedBy', 'fullName mobile')
    .populate('masterProductId', 'name sku status')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  return ok(res, items);
}

router.get('/approval-requests', requirePermission('products.moderate'), asyncHandler(listApprovalRequestsHandler));
router.get('/approvals', requirePermission('products.moderate'), asyncHandler(listApprovalRequestsHandler));

async function reviewApprovalRequest(
  reqId: string,
  action: 'approve' | 'reject' | 'request_modifications',
  req: AuthenticatedRequest,
  res: any,
  notes?: string,
  rejectionReason?: string
) {
  const reqDoc = await ProductApprovalRequest.findById(reqId);
  if (!reqDoc) throw new AppError(404, 'Product approval request not found', 'NOT_FOUND');

  if (action === 'reject') {
    if (!rejectionReason?.trim()) {
      throw new AppError(400, 'Rejection reason is required', 'REJECTION_REASON_REQUIRED');
    }
    reqDoc.status = 'rejected';
    reqDoc.rejectionReason = rejectionReason.trim();
    reqDoc.adminNotes = notes;
    reqDoc.reviewedBy = req.user!._id;
    reqDoc.reviewedAt = new Date();
    reqDoc.history.push({ action: 'REJECTED', notes: reqDoc.rejectionReason, actorId: req.user!._id, timestamp: new Date() });
    await reqDoc.save();

    const linkedProd = await Product.findOne({
      sellerId: reqDoc.sellerId,
      $or: [{ approvalRequestId: reqDoc._id }, { sku: reqDoc.sku }],
    });
    if (linkedProd) {
      const prevStatus = linkedProd.status;
      linkedProd.status = 'rejected';
      linkedProd.approvalStatus = 'rejected';
      linkedProd.moderationStatus = 'flagged';
      linkedProd.isActive = false;
      linkedProd.rejectionReason = reqDoc.rejectionReason;
      linkedProd.reviewedAt = new Date();
      await linkedProd.save();
      await ProductStatusHistory.create({
        productId: linkedProd._id,
        previousStatus: prevStatus,
        newStatus: 'rejected',
        newApprovalStatus: 'rejected',
        reason: reqDoc.rejectionReason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }
  } else if (action === 'request_modifications') {
    reqDoc.status = 'modification_requested';
    reqDoc.adminNotes = notes || 'Please update images or product attributes.';
    reqDoc.reviewedBy = req.user!._id;
    reqDoc.reviewedAt = new Date();
    reqDoc.history.push({ action: 'MODIFICATION_REQUESTED', notes: reqDoc.adminNotes, actorId: req.user!._id, timestamp: new Date() });
    await reqDoc.save();

    const linkedProd = await Product.findOne({
      sellerId: reqDoc.sellerId,
      $or: [{ approvalRequestId: reqDoc._id }, { sku: reqDoc.sku }],
    });
    if (linkedProd) {
      linkedProd.status = 'rejected';
      linkedProd.approvalStatus = 'rejected';
      linkedProd.moderationStatus = 'flagged';
      linkedProd.isActive = false;
      linkedProd.rejectionReason = reqDoc.adminNotes;
      linkedProd.reviewedAt = new Date();
      await linkedProd.save();
    }
  } else {
    let mp = reqDoc.masterProductId
      ? await MasterProduct.findById(reqDoc.masterProductId)
      : await MasterProduct.findOne({ sku: reqDoc.sku.toUpperCase() });
    if (!mp) {
      if (reqDoc.barcode) {
        const dupBar = await MasterProduct.findOne({ barcode: reqDoc.barcode }).lean();
        if (dupBar) throw new AppError(409, `Barcode ${reqDoc.barcode} already belongs to another Master Product`, 'DUPLICATE_BARCODE');
      }
      const reqMeta = (reqDoc.listingMetadata && typeof reqDoc.listingMetadata === 'object' ? { ...reqDoc.listingMetadata } : {}) as Record<string, any>;
      delete reqMeta._id;
      delete reqMeta.costPricePaise;
      delete reqMeta.complianceDocs;
      delete reqMeta.slabs;
      delete reqMeta.status;
      delete reqMeta.approvalStatus;
      delete reqMeta.submitForApproval;
      const normalizedVariants = ((reqDoc.variants as Array<Record<string, any>>) || []).map((v) => ({
        ...v,
        sellingPricePaise: v.sellingPricePaise ?? reqDoc.sellerPricePaise ?? v.wholesalePricePaise ?? reqDoc.suggestedMrpPaise,
        wholesalePricePaise: v.wholesalePricePaise ?? reqDoc.wholesalePricePaise ?? v.sellingPricePaise ?? reqDoc.sellerPricePaise ?? reqDoc.suggestedMrpPaise,
      }));
      mp = await MasterProduct.create({
        ...reqMeta,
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
        variants: normalizedVariants,
        visibility: 'public',
        status: 'active',
        approvalStatus: 'approved',
        isActive: true,
        createdBy: reqDoc.requestedBy,
        updatedBy: req.user!._id,
        approvedBy: req.user!._id,
        approvedAt: new Date(),
        approvalHistory: [
          {
            action: 'APPROVED_FROM_SELLER_REQUEST',
            status: 'active',
            reason: notes || `Approved request ${reqDoc.requestNumber}`,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            timestamp: new Date(),
          },
        ],
      });
    }

    const existingSellerProd = await Product.findOne({
      sellerId: reqDoc.sellerId,
      $or: [{ approvalRequestId: reqDoc._id }, { sku: reqDoc.sku }, { masterProductId: mp._id }],
    });
    if (existingSellerProd) {
      const invDoc = await Inventory.findOne({ sellerId: reqDoc.sellerId, productId: existingSellerProd._id }).lean();
      const hasStock = (invDoc?.availableStock ?? reqDoc.initialStock ?? 0) > 0;
      const prevStatus = existingSellerProd.status;
      existingSellerProd.masterProductId = mp._id;
      existingSellerProd.approvalStatus = 'approved';
      existingSellerProd.moderationStatus = 'approved';
      existingSellerProd.rejectionReason = undefined;
      existingSellerProd.reviewedAt = new Date();
      existingSellerProd.status = hasStock ? 'active' : 'out_of_stock';
      existingSellerProd.isActive = hasStock;
      await existingSellerProd.save();
      await ProductStatusHistory.create({
        productId: existingSellerProd._id,
        masterProductId: mp._id,
        previousStatus: prevStatus,
        newStatus: existingSellerProd.status,
        newApprovalStatus: 'approved',
        reason: notes || `Approved by Admin (${reqDoc.requestNumber})`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      await publishDomainEvent({
        eventType: 'retailer-product:activated',
        aggregateType: 'Product',
        aggregateId: String(existingSellerProd._id),
        payload: { shopId: String(reqDoc.sellerId), productId: String(existingSellerProd._id), status: existingSellerProd.status },
        targetRoles: ['super_admin', 'admin', 'customer', 'retail_shopkeeper'],
        targetUserIds: [String(reqDoc.requestedBy)],
      });
    } else {
      const sellerReqMeta = (reqDoc.listingMetadata && typeof reqDoc.listingMetadata === 'object' ? { ...reqDoc.listingMetadata } : {}) as Record<string, any>;
      delete sellerReqMeta._id;
      delete sellerReqMeta.slabs;
      delete sellerReqMeta.status;
      delete sellerReqMeta.approvalStatus;
      delete sellerReqMeta.submitForApproval;
      const sellerVariants = (((reqDoc.variants as Array<Record<string, any>>) || mp.variants || []) as Array<Record<string, any>>).map((v) => ({
        ...v,
        sellingPricePaise: v.sellingPricePaise ?? reqDoc.sellerPricePaise ?? v.wholesalePricePaise ?? reqDoc.suggestedMrpPaise,
        wholesalePricePaise: v.wholesalePricePaise ?? reqDoc.wholesalePricePaise ?? v.sellingPricePaise ?? reqDoc.sellerPricePaise ?? reqDoc.suggestedMrpPaise,
      }));
      const prod = await Product.create({
        ...sellerReqMeta,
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
        variants: sellerVariants,
        // Preserve seller-specific price & MOQ untouched
        mrpPaise: reqDoc.suggestedMrpPaise,
        sellingPricePaise: reqDoc.sellerPricePaise,
        wholesalePricePaise: reqDoc.wholesalePricePaise ?? reqDoc.sellerPricePaise ?? reqDoc.suggestedMrpPaise,
        moq: reqDoc.moq || 1,
        approvalStatus: 'approved',
        approvalRequestId: reqDoc._id,
        reviewedAt: new Date(),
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
    reqDoc.adminNotes = notes || 'Approved & published to Master Catalogue';
    reqDoc.reviewedBy = req.user!._id;
    reqDoc.reviewedAt = new Date();
    reqDoc.history.push({ action: 'APPROVED', notes: reqDoc.adminNotes, actorId: req.user!._id, timestamp: new Date() });
    await reqDoc.save();
  }

  await notificationService.dispatch({
    userId: reqDoc.requestedBy,
    event: `PRODUCT_REQUEST_${action.toUpperCase()}`,
    title: `Product Request ${reqDoc.status === 'approved' ? 'Approved' : reqDoc.status === 'rejected' ? 'Rejected' : 'Needs Updates'}`,
    titleHi: `उत्पाद अनुरोध ${reqDoc.status === 'approved' ? 'स्वीकृत' : reqDoc.status === 'rejected' ? 'अस्वीकृत' : 'संशोधन आवश्यक'}`,
    message: `"${reqDoc.name}" (${reqDoc.requestNumber}) status: ${reqDoc.status}.${reqDoc.rejectionReason ? ` Reason: ${reqDoc.rejectionReason}` : ''}`,
    messageHi: `"${reqDoc.name}" (${reqDoc.requestNumber}) की स्थिति: ${reqDoc.status}।`,
    metadata: { requestId: String(reqDoc._id), status: reqDoc.status },
  });

  await recordAudit({
    actorId: req.user!._id,
    actorRole: req.adminStaffRoleCode,
    action: `PRODUCT_REQUEST_${action.toUpperCase()}`,
    resourceType: 'ProductApprovalRequest',
    resourceId: String(reqDoc._id),
    details: { action, notes, rejectionReason },
    req,
  });
  await publishDomainEvent({
    eventType: 'retailer-product:approval-updated',
    aggregateType: 'ProductApprovalRequest',
    aggregateId: String(reqDoc._id),
    payload: { status: reqDoc.status, sellerId: String(reqDoc.sellerId), masterProductId: reqDoc.masterProductId ? String(reqDoc.masterProductId) : undefined },
    targetRoles: ['super_admin', 'admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    targetUserIds: [String(reqDoc.requestedBy)],
  });
  await publishDomainEvent({
    eventType: action === 'approve' ? 'PRODUCT_APPROVED' : action === 'reject' ? 'PRODUCT_REJECTED' : 'STOCK_UPDATED',
    aggregateType: 'MasterProduct',
    aggregateId: String(reqDoc.masterProductId || reqDoc._id),
    payload: { kind: 'PRODUCT_APPROVAL_UPDATED', status: reqDoc.status, sellerId: String(reqDoc.sellerId) },
    targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    targetUserIds: [String(reqDoc.requestedBy)],
  });

  return ok(res, reqDoc, `Request ${reqDoc.status}`);
}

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
  asyncHandler((req: AuthenticatedRequest, res) =>
    reviewApprovalRequest(String(req.params.id), req.body.action, req, res, req.body.notes, req.body.rejectionReason)
  )
);

router.put(
  '/approvals/:id/approve',
  requirePermission('products.moderate'),
  validate(z.object({ notes: z.string().optional() }).default({})),
  asyncHandler((req: AuthenticatedRequest, res) => reviewApprovalRequest(String(req.params.id), 'approve', req, res, req.body.notes))
);

router.put(
  '/approvals/:id/reject',
  requirePermission('products.moderate'),
  validate(z.object({ rejectionReason: z.string().min(2), notes: z.string().optional() })),
  asyncHandler((req: AuthenticatedRequest, res) =>
    reviewApprovalRequest(String(req.params.id), 'reject', req, res, req.body.notes, req.body.rejectionReason)
  )
);

router.put(
  '/approvals/:id/request-changes',
  requirePermission('products.moderate'),
  validate(z.object({ notes: z.string().min(2) })),
  asyncHandler((req: AuthenticatedRequest, res) =>
    reviewApprovalRequest(String(req.params.id), 'request_modifications', req, res, req.body.notes)
  )
);

router.post(
  '/approvals/bulk-approve',
  requirePermission('products.moderate'),
  validate(z.object({ ids: z.array(z.string()).min(1), notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let approvedCount = 0;
    const errors: Array<{ id: string; message: string }> = [];
    for (const id of req.body.ids) {
      try {
        const doc = await ProductApprovalRequest.findById(id);
        if (!doc || !['pending', 'modification_requested', 'pending_review', 'under_review', 'changes_requested'].includes(doc.status)) {
          continue;
        }
        // Create or reuse master product inline without calling res multiple times
        let mp = await MasterProduct.findOne({ sku: doc.sku.toUpperCase() });
        if (!mp) {
          mp = await MasterProduct.create({
            name: doc.name,
            sku: doc.sku.toUpperCase(),
            slug: `${doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
            categoryId: doc.categoryId,
            brand: doc.brand,
            unit: doc.unit,
            packSize: doc.packSize,
            suggestedMrpPaise: doc.suggestedMrpPaise,
            status: 'active',
            approvalStatus: 'approved',
            isActive: true,
            approvedBy: req.user!._id,
            approvedAt: new Date(),
          });
        }
        doc.status = 'approved';
        doc.masterProductId = mp._id;
        doc.reviewedBy = req.user!._id;
        doc.reviewedAt = new Date();
        doc.adminNotes = req.body.notes || 'Bulk approved';
        await doc.save();
        approvedCount += 1;
      } catch (e) {
        errors.push({ id, message: e instanceof Error ? e.message : 'Error' });
      }
    }
    return ok(res, { approvedCount, errors }, `Bulk approved ${approvedCount} requests`);
  })
);

// ─── 14. CATALOGUE ANALYTICS ───────────────────────────────────────────────────
router.get(
  '/analytics',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const days = req.query.days ? Number(req.query.days) : 0;
    const dateFilter =
      days > 0 ? { createdAt: { $gte: new Date(Date.now() - days * 86400000) } } : {};

    const [
      totalMasterProducts,
      activeMasterProducts,
      inactiveProducts,
      pendingApproval,
      approvedProducts,
      rejectedProducts,
      suspendedProducts,
      totalCategories,
      totalSubcategories,
      brandsCount,
      attributesCount,
      unitsCount,
      packagingCount,
      variantsAgg,
      retailerListingsCount,
      wholesalerListingsCount,
      awaitingRequestsCount,
      byCategoryAgg,
      byBrandAgg,
      byStatusAgg,
      byApprovalAgg,
      topListedAgg,
      categorySalesAgg,
      dupNameBrandGroups,
    ] = await Promise.all([
      MasterProduct.countDocuments(),
      MasterProduct.countDocuments({ status: 'active' }),
      MasterProduct.countDocuments({ status: { $in: ['inactive', 'discontinued', 'archived'] } }),
      MasterProduct.countDocuments({ status: 'pending_approval' }),
      MasterProduct.countDocuments({ status: { $in: ['approved', 'active'] } }),
      MasterProduct.countDocuments({ status: 'rejected' }),
      MasterProduct.countDocuments({ status: 'suspended' }),
      Category.countDocuments({ parentCategoryId: { $exists: false } }),
      Category.countDocuments({ parentCategoryId: { $exists: true, $ne: null } }),
      CatalogTaxonomy.countDocuments({ kind: 'brand' }),
      CatalogTaxonomy.countDocuments({ kind: 'attribute' }),
      CatalogTaxonomy.countDocuments({ kind: 'unit' }),
      CatalogTaxonomy.countDocuments({ kind: 'packaging' }),
      MasterProduct.aggregate([{ $project: { count: { $size: { $ifNull: ['$variants', []] } } } }, { $group: { _id: null, total: { $sum: '$count' } } }]),
      Product.countDocuments({ sellerType: 'shop' }),
      Product.countDocuments({ sellerType: 'wholesaler' }),
      ProductApprovalRequest.countDocuments({ status: { $in: ['pending', 'pending_review', 'under_review', 'submitted'] } }),
      MasterProduct.aggregate([
        { $group: { _id: '$categoryId', count: { $sum: 1 } } },
        { $lookup: { from: 'categories', localField: '_id', foreignField: '_id', as: 'cat' } },
        { $unwind: { path: '$cat', preserveNullAndEmptyArrays: true } },
        { $project: { name: { $ifNull: ['$cat.name', 'Uncategorized'] }, count: 1 } },
        { $sort: { count: -1 } },
        { $limit: 12 },
      ]),
      MasterProduct.aggregate([
        { $group: { _id: '$brand', count: { $sum: 1 } } },
        { $project: { name: '$_id', count: 1 } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]),
      MasterProduct.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }, { $project: { name: '$_id', value: '$count' } }]),
      ProductApprovalRequest.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }, { $project: { name: '$_id', value: '$count' } }]),
      Product.aggregate([
        { $match: { masterProductId: { $ne: null } } },
        { $group: { _id: '$masterProductId', listingsCount: { $sum: 1 }, retailers: { $sum: { $cond: [{ $eq: ['$sellerType', 'shop'] }, 1, 0] } }, wholesalers: { $sum: { $cond: [{ $eq: ['$sellerType', 'wholesaler'] }, 1, 0] } } } },
        { $sort: { listingsCount: -1 } },
        { $limit: 8 },
        { $lookup: { from: 'masterproducts', localField: '_id', foreignField: '_id', as: 'mp' } },
        { $unwind: { path: '$mp', preserveNullAndEmptyArrays: true } },
        { $project: { _id: 1, name: '$mp.name', sku: '$mp.sku', brand: '$mp.brand', listingsCount: 1, retailers: 1, wholesalers: 1 } },
      ]),
      Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] }, ...dateFilter } },
        { $unwind: '$items' },
        { $lookup: { from: 'products', localField: 'items.productId', foreignField: '_id', as: 'prod' } },
        { $unwind: { path: '$prod', preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'categories', localField: 'prod.categoryId', foreignField: '_id', as: 'cat' } },
        { $unwind: { path: '$cat', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$cat.name', 'Other'] },
            gmvPaise: { $sum: '$items.totalPaise' },
            units: { $sum: '$items.quantity' },
          },
        },
        { $sort: { gmvPaise: -1 } },
        { $limit: 10 },
      ]),
      MasterProduct.aggregate([
        { $match: { status: { $ne: 'archived' } } },
        { $group: { _id: { b: { $toLower: '$brand' }, n: { $toLower: '$name' } }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $count: 'dupGroups' },
      ]),
    ]);

    return ok(res, {
      kpis: {
        totalMasterProducts,
        activeMasterProducts,
        inactiveProducts,
        pendingApproval,
        approvedProducts,
        rejectedProducts,
        suspendedProducts,
        totalCategories,
        totalSubcategories,
        totalBrands: brandsCount,
        totalAttributes: attributesCount,
        totalUnits: unitsCount,
        totalPackagingTypes: packagingCount,
        totalVariants: variantsAgg[0]?.total || 0,
        totalRetailerListings: retailerListingsCount,
        totalWholesalerListings: wholesalerListingsCount,
        productsWithDuplicates: dupNameBrandGroups[0]?.dupGroups || 0,
        productsAwaitingReview: awaitingRequestsCount,
      },
      charts: {
        productsByCategory: byCategoryAgg,
        productsByBrand: byBrandAgg,
        productsByStatus: byStatusAgg,
        productsByApprovalStatus: byApprovalAgg,
        topListedProducts: topListedAgg,
        retailerVsWholesalerDistribution: [
          { name: 'Retailer Listings', value: retailerListingsCount },
          { name: 'Wholesaler Listings', value: wholesalerListingsCount },
        ],
        categorySalesAndGmv: categorySalesAgg.map((c) => ({
          name: c._id,
          gmvRupees: Math.round((c.gmvPaise || 0) / 100),
          units: c.units || 0,
        })),
      },
    });
  })
);

// ─── 15. CATALOGUE SETTINGS ────────────────────────────────────────────────────
router.get(
  '/settings',
  requirePermission('categories.manage'),
  asyncHandler(async (_req, res) => {
    const settings = await getCatalogueSettingsDoc();
    return ok(res, settings);
  })
);

router.put(
  '/settings',
  requirePermission('categories.manage'),
  validate(
    z.object({
      autoApproveTrustedSellers: z.boolean().optional(),
      requireBarcodeForMaster: z.boolean().optional(),
      requireHsnForB2B: z.boolean().optional(),
      allowSellerCustomImages: z.boolean().optional(),
      allowRetailerMrpOverride: z.boolean().optional(),
      requireApprovalForNewRetailerListing: z.boolean().optional(),
      allowInactiveParentAssignment: z.boolean().optional(),
      allowMultiLevelCategories: z.boolean().optional(),
      duplicateDetectionStrictness: z.enum(['strict', 'warn', 'off']).optional(),
      defaultTaxClass: z.string().optional(),
      defaultGstBps: z.number().int().min(0).max(2800).optional(),
      maxVariantsPerProduct: z.number().int().min(1).max(100).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await CatalogueSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: { ...req.body, updatedBy: req.user!._id } },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CATALOGUE_SETTINGS_UPDATED',
      resourceType: 'CatalogueSettings',
      resourceId: 'default',
      details: req.body,
      req,
    });
    return ok(res, doc, 'Catalogue settings saved');
  })
);

// Master Catalogue Approval & Alias Routes (for /api/admin/master-catalogue & /api/admin/catalogue/master-products/:id/approval)
async function masterProductApprovalHandler(req: AuthenticatedRequest, res: any) {
  const mp = await MasterProduct.findById(req.params.id);
  if (!mp) throw new AppError(404, 'Master product not found', 'NOT_FOUND');

  const prevStatus = mp.status;
  const prevApproval = mp.approvalStatus;
  const nextApproval = req.body.approvalStatus as 'approved' | 'rejected' | 'pending_review' | 'suspended';
  const approveBool = nextApproval === 'approved';

  mp.approvalStatus = nextApproval;
  mp.status = approveBool ? 'active' : nextApproval === 'rejected' ? 'rejected' : nextApproval === 'suspended' ? 'suspended' : 'pending_approval';
  mp.isActive = approveBool;
  mp.updatedBy = req.user!._id;
  if (approveBool) {
    mp.approvedBy = req.user!._id;
    mp.approvedAt = new Date();
    mp.rejectionReason = undefined;
  } else if (req.body.reason) {
    mp.rejectionReason = req.body.reason;
  }
  mp.approvalHistory.push({
    action: `ADMIN_${nextApproval.toUpperCase()}`,
    status: mp.status,
    reason: req.body.reason || `Approval status set to ${nextApproval}`,
    actorId: req.user!._id,
    actorName: req.user!.fullName,
    timestamp: new Date(),
  });
  await mp.save();

  await ProductStatusHistory.create({
    masterProductId: mp._id,
    previousStatus: prevStatus,
    newStatus: mp.status,
    previousApprovalStatus: prevApproval,
    newApprovalStatus: mp.approvalStatus,
    reason: req.body.reason || `Admin ${nextApproval}`,
    actorId: req.user!._id,
    actorName: req.user!.fullName,
  });

  if (!approveBool) {
    await Product.updateMany(
      { masterProductId: mp._id },
      { $set: { isActive: false, status: nextApproval === 'suspended' ? 'suspended' : 'inactive', moderationStatus: 'flagged' } }
    );
  }

  await publishDomainEvent({
    eventType: approveBool ? 'master-product:approved' : 'master-product:deactivated',
    aggregateType: 'MasterProduct',
    aggregateId: String(mp._id),
    payload: { status: mp.status, approvalStatus: mp.approvalStatus },
    targetRoles: ['super_admin', 'admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
  });

  return ok(res, mp, `Master product ${nextApproval}`);
}

const masterApprovalSchema = z.object({
  approvalStatus: z.enum(['approved', 'rejected', 'pending_review', 'suspended']),
  reason: z.string().max(400).optional(),
});

router.patch('/master-products/:id/approval', requirePermission('products.moderate'), validate(masterApprovalSchema), asyncHandler(masterProductApprovalHandler));
router.patch('/products/:id/approval', requirePermission('products.moderate'), validate(masterApprovalSchema), asyncHandler(masterProductApprovalHandler));
router.get('/', requirePermission('products.moderate'), asyncHandler(listMasterProductsHandler));
router.post('/', requirePermission('products.moderate'), validate(masterProductCreateSchema), asyncHandler(createMasterProductHandler));
router.put('/:id', requirePermission('products.moderate'), validate(masterProductCreateSchema.partial().extend({ reason: z.string().optional() })), asyncHandler(updateMasterProductHandler));
router.patch('/:id/status', requirePermission('products.moderate'), validate(z.object({ status: z.enum(MASTER_STATUSES), reason: z.string().optional() })), asyncHandler(updateMasterProductHandler));
router.patch('/:id/approval', requirePermission('products.moderate'), validate(masterApprovalSchema), asyncHandler(masterProductApprovalHandler));

export default router;
