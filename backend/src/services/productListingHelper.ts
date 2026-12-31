import { Types } from 'mongoose';
import { z } from 'zod';
import { Category, MasterProduct, Product, QuantityPriceSlab } from '../models/Catalog.js';
import { CatalogueSettings, CatalogTaxonomy } from '../models/EnterpriseGovernance.js';
import { SystemSetting } from '../models/Platform.js';
import { WholesalerWarehouse } from '../models/Business.js';
import { AppError } from '../utils/errors.js';

export const expandedMediaSlotSchema = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  fileKey: z.string().optional(),
  role: z
    .enum(['main', 'front', 'back', 'side', 'packaging', 'ingredients', 'label', 'in_use', 'gallery'])
    .default('gallery'),
  caption: z.string().max(160).optional(),
  filename: z.string().max(160).optional(),
  mimeType: z.string().max(80).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  isPrimary: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const expandedIngredientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  percentageOrQty: z.string().trim().max(60).optional(),
  description: z.string().trim().max(300).optional(),
  source: z.string().trim().max(120).optional(),
});

export const expandedComplianceDocSchema = z.object({
  docId: z.string().min(1),
  label: z.string().trim().min(1).max(120),
  docType: z.string().trim().min(1).max(60),
  fileKey: z.string().trim().min(1).max(200),
  filename: z.string().trim().max(160).optional(),
  mimeType: z.string().trim().max(80).optional(),
});

export const expandedShippingSchema = z.object({
  weightGrams: z.number().min(0).optional(),
  lengthCm: z.number().min(0).optional(),
  widthCm: z.number().min(0).optional(),
  heightCm: z.number().min(0).optional(),
  numberOfPackages: z.number().int().min(1).optional(),
  isFragile: z.boolean().optional(),
  specialHandling: z.boolean().optional(),
  tempControlled: z.boolean().optional(),
  processingTimeHours: z.number().int().min(0).max(720).optional(),
  deliveryAvailable: z.boolean().optional(),
  storePickupAvailable: z.boolean().optional(),
  freeDeliveryEligible: z.boolean().optional(),
  deliveryRadiusKm: z.number().min(0).max(500).optional(),
  serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
  deliveryAreas: z.array(z.string().max(120)).optional(),
  deliveryFeeNote: z.string().max(300).optional(),
});

export const expandedPolicySchema = z.object({
  isReturnable: z.boolean().optional(),
  returnWindowHours: z.number().int().min(0).max(720).optional(),
  replacementAvailable: z.boolean().optional(),
  replacementWindowHours: z.number().int().min(0).max(720).optional(),
  refundEligible: z.boolean().optional(),
  refundConditions: z.string().max(400).optional(),
  warrantyAvailable: z.boolean().optional(),
  warrantyDuration: z.string().max(120).optional(),
  warrantyProvider: z.string().max(160).optional(),
  warrantyTerms: z.string().max(500).optional(),
  returnRestrictions: z.string().max(400).optional(),
});

export const expandedB2bDetailsSchema = z.object({
  unitsPerCase: z.number().int().min(1).optional(),
  casesPerCarton: z.number().int().min(1).optional(),
  casePricePaise: z.number().int().min(0).optional(),
  cartonPricePaise: z.number().int().min(0).optional(),
  cartonDimensions: z.string().max(120).optional(),
  cartonWeightKg: z.number().min(0).optional(),
  minDispatchQty: z.number().int().min(1).optional(),
  warehouseLocation: z.string().max(160).optional(),
  availableForRetailers: z.boolean().optional(),
  creditPurchaseEligible: z.boolean().optional(),
  retailerVisibility: z.enum(['all', 'approved_only', 'hidden']).optional(),
});

export const expandedListingFieldsSchema = {
  modelNumber: z.string().trim().max(80).optional(),
  productClassification: z.string().trim().max(80).optional(),
  childCategory: z.string().trim().max(80).optional(),
  manufacturerName: z.string().trim().max(160).optional(),
  manufacturerAddress: z.string().trim().max(300).optional(),
  countryOfOrigin: z.string().trim().max(80).optional(),
  importerName: z.string().trim().max(160).optional(),
  packerName: z.string().trim().max(160).optional(),
  collectionSeries: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().max(60)).max(30).optional(),
  searchKeywords: z.array(z.string().trim().max(60)).max(40).optional(),
  shortDescription: z.string().trim().max(500).optional(),
  shortDescriptionHi: z.string().trim().max(500).optional(),
  overview: z.string().trim().max(2500).optional(),
  aboutThisProduct: z.string().trim().max(3000).optional(),
  highlights: z.array(z.string().trim().max(240)).max(20).optional(),
  keyFeatures: z.array(z.string().trim().max(240)).max(20).optional(),
  benefits: z.array(z.string().trim().max(240)).max(20).optional(),
  uniqueSellingPoints: z.array(z.string().trim().max(240)).max(15).optional(),
  recommendedUsage: z.string().trim().max(1000).optional(),
  usageInstructions: z.string().trim().max(1500).optional(),
  careInstructions: z.string().trim().max(1000).optional(),
  storageInstructions: z.string().trim().max(1000).optional(),
  safetyPrecautions: z.string().trim().max(1000).optional(),
  warnings: z.string().trim().max(1000).optional(),
  targetAudience: z.string().trim().max(160).optional(),
  suitableAgeGroup: z.string().trim().max(120).optional(),
  genderSuitability: z.string().trim().max(80).optional(),
  specialFeatures: z.array(z.string().trim().max(160)).max(20).optional(),
  additionalInformation: z.string().trim().max(2000).optional(),
  specifications: z.record(z.string().max(400)).optional(),
  ingredients: z.array(expandedIngredientSchema).max(60).optional(),
  allergenInfo: z.string().trim().max(400).optional(),
  materialComposition: z.string().trim().max(400).optional(),
  chemicalComposition: z.string().trim().max(400).optional(),
  additives: z.string().trim().max(300).optional(),
  preservatives: z.string().trim().max(300).optional(),
  fragranceNotes: z.string().trim().max(240).optional(),
  dietaryInfo: z.string().trim().max(240).optional(),
  mediaSlots: z.array(expandedMediaSlotSchema).max(20).optional(),
  videoUrl: z.string().trim().max(400).optional().or(z.literal('')),
  instructionVideoUrl: z.string().trim().max(400).optional().or(z.literal('')),
  complianceDocs: z.array(expandedComplianceDocSchema).max(15).optional(),
  fssaiLicenseNo: z.string().trim().max(40).optional(),
  certifications: z.array(z.string().trim().max(120)).max(20).optional(),
  legalMetrologyDetails: z.string().trim().max(500).optional(),
  packagingDate: z.string().optional().or(z.literal('')),
  bestBeforeText: z.string().trim().max(120).optional(),
  useByDate: z.string().optional().or(z.literal('')),
  storageTemperature: z.string().trim().max(120).optional(),
  storageConditions: z.string().trim().max(300).optional(),
  shelfLife: z.string().trim().max(120).optional(),
  costPricePaise: z.number().int().min(0).optional(),
  netQuantityValue: z.number().positive().optional(),
  netQuantityUnit: z.string().trim().max(40).optional(),
  taxInclusive: z.boolean().optional(),
  additionalChargesPaise: z.number().int().min(0).optional(),
  gstApplicable: z.boolean().optional(),
  invoiceDescription: z.string().trim().max(300).optional(),
  shippingDetails: expandedShippingSchema.optional(),
  policyDetails: expandedPolicySchema.optional(),
  b2bDetails: expandedB2bDetailsSchema.optional(),
};

const EXPANDED_KEYS = Object.keys(expandedListingFieldsSchema);

export function sanitizeListingText(raw?: string): string {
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

export function extractExpandedListingFields(body: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of EXPANDED_KEYS) {
    if (body[key] === undefined) continue;
    if (key === 'packagingDate' || key === 'useByDate') {
      const rawDate = String(body[key] || '').trim();
      out[key] = rawDate ? new Date(rawDate) : undefined;
    } else if (typeof body[key] === 'string') {
      out[key] = sanitizeListingText(body[key]);
    } else if (Array.isArray(body[key])) {
      if (typeof body[key][0] === 'string') {
        out[key] = body[key].map((s: string) => sanitizeListingText(s)).filter(Boolean);
      } else {
        out[key] = body[key];
      }
    } else {
      out[key] = body[key];
    }
  }
  return out;
}

export function computeUnitPriceDisplay(params: {
  sellingPricePaise: number;
  netQuantityValue?: number;
  netQuantityUnit?: string;
  packSize?: string;
  unit?: string;
}): { unitPricePaise: number; formattedLabel: string } | null {
  const pricePaise = Number(params.sellingPricePaise || 0);
  if (pricePaise <= 0) return null;

  let qty = Number(params.netQuantityValue || 0);
  let unit = (params.netQuantityUnit || params.unit || '').trim();

  if (qty <= 0 && params.packSize) {
    const m = String(params.packSize).trim().match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)$/);
    if (m) {
      qty = Number(m[1]);
      unit = m[2];
    }
  }

  if (qty <= 0 || !Number.isFinite(qty)) {
    return {
      unitPricePaise: pricePaise,
      formattedLabel: `₹${(pricePaise / 100).toFixed(2)} / ${unit || 'unit'}`,
    };
  }

  const unitPricePaise = Math.round(pricePaise / qty);
  const rupeesPerUnit = (pricePaise / 100 / qty).toFixed(2);
  return {
    unitPricePaise,
    formattedLabel: `₹${rupeesPerUnit} per ${unit || 'unit'} (₹${(pricePaise / 100).toFixed(2)} / ${qty}${unit})`,
  };
}

export function validateAndNormalizeSlabs(
  slabs: Array<{ minQty: number; maxQty?: number | null; pricePaise: number }>,
  maxPricePaise?: number
) {
  if (!Array.isArray(slabs) || slabs.length === 0) return [];
  const sorted = [...slabs]
    .map((s) => ({
      minQty: Math.max(1, Math.floor(Number(s.minQty || 1))),
      maxQty: s.maxQty !== undefined && s.maxQty !== null && Number(s.maxQty) > 0 ? Math.floor(Number(s.maxQty)) : undefined,
      pricePaise: Math.max(1, Math.floor(Number(s.pricePaise || 0))),
    }))
    .sort((a, b) => a.minQty - b.minQty);

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur.maxQty !== undefined && cur.maxQty < cur.minQty) {
      throw new AppError(400, `Slab ${cur.minQty}-${cur.maxQty}: maxQty cannot be less than minQty`, 'INVALID_SLAB_RANGE');
    }
    if (maxPricePaise && cur.pricePaise > maxPricePaise) {
      throw new AppError(400, `Slab price cannot exceed MRP (₹${(maxPricePaise / 100).toFixed(2)})`, 'SLAB_EXCEEDS_MRP');
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.maxQty === undefined) {
        throw new AppError(400, `Open-ended slab (${prev.minQty}+) cannot have subsequent slabs`, 'OVERLAPPING_SLABS');
      }
      if (cur.minQty <= prev.maxQty) {
        throw new AppError(
          400,
          `Overlapping quantity slabs: ${prev.minQty}-${prev.maxQty} conflicts with ${cur.minQty}${cur.maxQty ? `-${cur.maxQty}` : '+'}`,
          'OVERLAPPING_SLABS'
        );
      }
    }
  }
  return sorted;
}

export async function syncWholesaleQuantitySlabs(params: {
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  slabs: Array<{ minQty: number; maxQty?: number | null; pricePaise: number }>;
  mrpPaise?: number;
}) {
  const normalized = validateAndNormalizeSlabs(params.slabs, params.mrpPaise);
  await QuantityPriceSlab.deleteMany({ wholesalerId: params.wholesalerId, productId: params.productId });
  if (normalized.length === 0) return [];
  const docs = normalized.map((s, idx) => ({
    wholesalerId: params.wholesalerId,
    productId: params.productId,
    minQty: s.minQty,
    ...(s.maxQty ? { maxQty: s.maxQty } : {}),
    pricePaise: s.pricePaise,
    displayOrder: idx,
    status: 'active' as const,
    isActive: true,
  }));
  return QuantityPriceSlab.insertMany(docs);
}

/**
 * Removes seller-private cost, profit estimates, and internal compliance file references
 * before returning product data to public customers or anonymous previewers.
 */
export function sanitizePublicProductView(product: Record<string, any>): Record<string, any> {
  if (!product) return product;
  const copy = { ...product };
  delete copy.costPricePaise;
  if (Array.isArray(copy.complianceDocs)) {
    copy.complianceDocsCount = copy.complianceDocs.length;
    delete copy.complianceDocs;
  }
  return copy;
}

export async function checkProductIdentityAvailability(params: {
  sellerId: Types.ObjectId;
  title?: string;
  sku?: string;
  barcode?: string;
  excludeProductId?: string;
}) {
  const excludeFilter =
    params.excludeProductId && Types.ObjectId.isValid(params.excludeProductId)
      ? { _id: { $ne: new Types.ObjectId(params.excludeProductId) } }
      : {};

  let duplicateTitleWarning = false;
  let similarProducts: Array<{ _id: string; name: string; sku: string }> = [];
  if (params.title && params.title.trim().length >= 3) {
    const clean = params.title.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = await Product.find({
      sellerId: params.sellerId,
      name: new RegExp(`^${clean}$`, 'i'),
      ...excludeFilter,
    })
      .select('name sku')
      .limit(5)
      .lean();
    if (found.length > 0) {
      duplicateTitleWarning = true;
      similarProducts = found.map((p) => ({ _id: String(p._id), name: p.name, sku: p.sku }));
    }
  }

  let skuUnique = true;
  if (params.sku && params.sku.trim().length >= 2) {
    const cleanSku = params.sku.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingSku = await Product.findOne({
      sellerId: params.sellerId,
      sku: new RegExp(`^${cleanSku}$`, 'i'),
      ...excludeFilter,
    })
      .select('_id name')
      .lean();
    skuUnique = !existingSku;
  }

  let barcodeMatchMaster: { _id: string; name: string; sku: string } | null = null;
  if (params.barcode && params.barcode.trim().length >= 4) {
    const mp = await MasterProduct.findOne({ barcode: params.barcode.trim(), isActive: true })
      .select('_id name sku')
      .lean();
    if (mp) {
      barcodeMatchMaster = { _id: String(mp._id), name: mp.name, sku: mp.sku };
    }
  }

  return {
    duplicateTitleWarning,
    similarProducts,
    skuUnique,
    barcodeMatchMaster,
  };
}

export async function getUnifiedProductFormMetadata(params: {
  sellerType: 'shop' | 'wholesaler';
  wholesalerId?: Types.ObjectId;
}) {
  const [allCategories, taxonomies, taxDoc, catSettings, warehouses] = await Promise.all([
    Category.find({ isActive: true, isVisible: { $ne: false } }).sort({ displayOrder: 1, name: 1 }).lean(),
    CatalogTaxonomy.find({
      isActive: true,
      $or: [{ kind: { $ne: 'brand' } }, { verificationStatus: { $ne: 'rejected' } }],
    })
      .sort({ displayOrder: 1, name: 1 })
      .lean(),
    SystemSetting.findOne({ section: 'tax' }).lean(),
    CatalogueSettings.findOne({ key: 'default' }).lean(),
    params.sellerType === 'wholesaler' && params.wholesalerId
      ? WholesalerWarehouse.find({ wholesalerId: params.wholesalerId, isActive: true }).sort({ isPrimary: -1, name: 1 }).lean()
      : Promise.resolve([]),
  ]);

  const taxVal = (taxDoc?.value || {}) as {
    gstEnabled?: boolean;
    defaultGstBps?: number;
    gstCategories?: Array<{ code: string; label: string; ratePct: number; gstBps: number }>;
  };

  const gstCategories =
    Array.isArray(taxVal.gstCategories) && taxVal.gstCategories.length > 0
      ? taxVal.gstCategories
      : [
          { code: 'GST_0', label: 'GST 0% (Essential / Exempt)', ratePct: 0, gstBps: 0 },
          { code: 'GST_5', label: 'GST 5% (Staple Groceries & Spices)', ratePct: 5, gstBps: 500 },
          { code: 'GST_12', label: 'GST 12% (Processed Foods & Ghee)', ratePct: 12, gstBps: 1200 },
          { code: 'GST_18', label: 'GST 18% (Packaged Beverages, Hygiene & FMCG)', ratePct: 18, gstBps: 1800 },
          { code: 'GST_28', label: 'GST 28% (Aerated & Luxury FMCG)', ratePct: 28, gstBps: 2800 },
        ];

  return {
    categories: allCategories.filter((c) => !c.parentCategoryId),
    subcategories: allCategories.filter((c) => Boolean(c.parentCategoryId)),
    brands: taxonomies.filter((t) => t.kind === 'brand' && t.verificationStatus !== 'pending'),
    units: taxonomies.filter((t) => t.kind === 'unit'),
    packagingTypes: taxonomies.filter((t) => t.kind === 'packaging'),
    attributes: taxonomies.filter((t) => t.kind === 'attribute'),
    gstCategories,
    gstEnabled: taxVal.gstEnabled ?? true,
    defaultGstBps: taxVal.defaultGstBps ?? catSettings?.defaultGstBps ?? 500,
    warehouses,
    catalogueSettings: {
      allowSellerCustomImages: catSettings?.allowSellerCustomImages ?? true,
      allowRetailerMrpOverride: catSettings?.allowRetailerMrpOverride ?? true,
      requireApprovalForNewRetailerListing: Boolean(catSettings?.requireApprovalForNewRetailerListing),
      requireHsnForB2B: catSettings?.requireHsnForB2B ?? true,
      requireBarcodeForMaster: catSettings?.requireBarcodeForMaster ?? false,
      maxVariantsPerProduct: catSettings?.maxVariantsPerProduct ?? 25,
    },
  };
}
