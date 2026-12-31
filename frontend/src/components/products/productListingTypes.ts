export type MediaSlotRole =
  | 'main'
  | 'front'
  | 'back'
  | 'side'
  | 'packaging'
  | 'ingredients'
  | 'label'
  | 'in_use'
  | 'gallery';

export interface MediaSlotItem {
  id: string;
  url: string;
  fileKey?: string;
  role: MediaSlotRole;
  caption?: string;
  filename?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  isPrimary?: boolean;
  sortOrder?: number;
}

export interface IngredientEntry {
  name: string;
  percentageOrQty: string;
  description: string;
  source: string;
}

export interface ComplianceDocItem {
  docId: string;
  label: string;
  docType: string;
  fileKey: string;
  filename?: string;
  mimeType?: string;
}

export interface VariantFormItem {
  variantId: string;
  masterVariantId?: string;
  label: string;
  sku: string;
  barcode: string;
  unit: string;
  packSize: string;
  packagingType: string;
  colour: string;
  size: string;
  dimensions: string;
  weight: string;
  netQuantity: string;
  packQty: string;
  mrpRupees: string;
  sellingRupees: string;
  wholesaleRupees: string;
  stockQty: string;
  moq: string;
  maxOrderQty: string;
  imageUrl: string;
  additionalImages: string[];
  deliveryEligible: boolean;
  returnEligible: boolean;
  isAvailableForOrder: boolean;
  status: 'active' | 'inactive';
}

export interface BulkSlabItem {
  minQty: string;
  maxQty: string;
  priceRupees: string;
}

export interface AmazonProductFormState {
  masterProductId: string;
  // 1. Identity
  name: string;
  nameHi: string;
  brand: string;
  brandId: string;
  modelNumber: string;
  productType: string;
  productClassification: string;
  categoryId: string;
  subcategoryId: string;
  childCategory: string;
  sku: string;
  barcode: string;
  manufacturerName: string;
  manufacturerAddress: string;
  countryOfOrigin: string;
  importerName: string;
  packerName: string;
  collectionSeries: string;
  tagsText: string;
  searchKeywordsText: string;
  shortDescription: string;
  shortDescriptionHi: string;
  description: string;

  // 2. Category Attributes & Structured Specs
  attributes: Record<string, string>;
  specifications: Record<string, string>;

  // 3. Media & Private Compliance Docs
  mediaSlots: MediaSlotItem[];
  videoUrl: string;
  instructionVideoUrl: string;
  complianceDocs: ComplianceDocItem[];

  // 4. Highlights, Marketing & Guidance
  overview: string;
  aboutThisProduct: string;
  highlights: string[];
  keyFeatures: string[];
  benefits: string[];
  uniqueSellingPoints: string[];
  recommendedUsage: string;
  usageInstructions: string;
  careInstructions: string;
  storageInstructions: string;
  safetyPrecautions: string;
  warnings: string;
  targetAudience: string;
  suitableAgeGroup: string;
  genderSuitability: string;
  specialFeaturesText: string;
  additionalInformation: string;

  // 6. Ingredients & Composition
  ingredients: IngredientEntry[];
  allergenInfo: string;
  materialComposition: string;
  chemicalComposition: string;
  additives: string;
  preservatives: string;
  fragranceNotes: string;
  dietaryInfo: string;

  // 7. Variants
  variants: VariantFormItem[];

  // 8. Pricing & Unit Pricing
  mrpRupees: string;
  sellingRupees: string;
  wholesaleRupees: string;
  bulkRupees: string;
  costRupees: string;
  unit: string;
  packSize: string;
  packagingId: string;
  packagingType: string;
  packagingDescription: string;
  netQuantityValue: string;
  netQuantityUnit: string;
  taxInclusive: boolean;
  additionalChargesRupees: string;

  // 9. Promotions
  promoDiscountEnabled: boolean;
  promoDiscountName: string;
  promoDiscountType: 'percentage' | 'fixed';
  promoDiscountValue: string;
  promoMinQty: string;
  promoMaxDiscountRupees: string;
  promoStartsAt: string;
  promoEndsAt: string;

  // 10. Stock & Inventory
  initialStock: string;
  lowStockThreshold: string;
  maxStock: string;
  reorderLevel: string;
  reorderQty: string;
  warehouseId: string;
  storeLocation: string;
  isAvailableForOrder: boolean;
  isFeatured: boolean;
  moq: string;
  maxOrderQty: string;
  unlimitedMaxOrder: boolean;

  // 11. Manufacturing, Batch & Expiry
  hasExpiry: boolean;
  manufacturingDate: string;
  packagingDate: string;
  batchNo: string;
  expiryDate: string;
  bestBeforeText: string;
  useByDate: string;
  shelfLife: string;
  shelfLifeDays: string;
  storageTemperature: string;
  storageConditions: string;

  // 12. Tax, GST, HSN & Compliance
  gstApplicable: boolean;
  gstCategoryCode: string;
  gstBps: string;
  hsnCode: string;
  invoiceDescription: string;
  fssaiLicenseNo: string;
  certificationsText: string;
  legalMetrologyDetails: string;

  // 13. Delivery & Shipping
  weightGrams: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  numberOfPackages: string;
  isFragile: boolean;
  specialHandling: boolean;
  tempControlled: boolean;
  processingTimeHours: string;
  deliveryAvailable: boolean;
  storePickupAvailable: boolean;
  freeDeliveryEligible: boolean;
  deliveryRadiusKm: string;
  serviceablePincodesText: string;
  deliveryAreasText: string;
  deliveryFeeNote: string;

  // 14. Returns & Warranty
  isReturnable: boolean;
  returnWindowHours: string;
  replacementAvailable: boolean;
  replacementWindowHours: string;
  refundEligible: boolean;
  refundConditions: string;
  warrantyAvailable: boolean;
  warrantyDuration: string;
  warrantyProvider: string;
  warrantyTerms: string;
  returnRestrictions: string;
  returnPolicyText: string;

  // 16. Wholesaler B2B Fields
  unitsPerCase: string;
  casesPerCarton: string;
  casePriceRupees: string;
  cartonPriceRupees: string;
  cartonDimensions: string;
  cartonWeightKg: string;
  minDispatchQty: string;
  warehouseLocation: string;
  availableForRetailers: boolean;
  creditPurchaseEligible: boolean;
  retailerVisibility: 'all' | 'approved_only' | 'hidden';
  slabs: BulkSlabItem[];
}

export const EMPTY_AMAZON_PRODUCT_FORM: AmazonProductFormState = {
  masterProductId: '',
  name: '',
  nameHi: '',
  brand: '',
  brandId: '',
  modelNumber: '',
  productType: 'both',
  productClassification: 'grocery',
  categoryId: '',
  subcategoryId: '',
  childCategory: '',
  sku: '',
  barcode: '',
  manufacturerName: '',
  manufacturerAddress: '',
  countryOfOrigin: 'India',
  importerName: '',
  packerName: '',
  collectionSeries: '',
  tagsText: '',
  searchKeywordsText: '',
  shortDescription: '',
  shortDescriptionHi: '',
  description: '',
  attributes: {},
  specifications: {},
  mediaSlots: [],
  videoUrl: '',
  instructionVideoUrl: '',
  complianceDocs: [],
  overview: '',
  aboutThisProduct: '',
  highlights: [''],
  keyFeatures: [],
  benefits: [],
  uniqueSellingPoints: [],
  recommendedUsage: '',
  usageInstructions: '',
  careInstructions: '',
  storageInstructions: '',
  safetyPrecautions: '',
  warnings: '',
  targetAudience: '',
  suitableAgeGroup: '',
  genderSuitability: '',
  specialFeaturesText: '',
  additionalInformation: '',
  ingredients: [],
  allergenInfo: '',
  materialComposition: '',
  chemicalComposition: '',
  additives: '',
  preservatives: '',
  fragranceNotes: '',
  dietaryInfo: '',
  variants: [],
  mrpRupees: '',
  sellingRupees: '',
  wholesaleRupees: '',
  bulkRupees: '',
  costRupees: '',
  unit: 'pack',
  packSize: '1 Pack',
  packagingId: '',
  packagingType: 'Pouch',
  packagingDescription: '',
  netQuantityValue: '',
  netQuantityUnit: 'g',
  taxInclusive: true,
  additionalChargesRupees: '0',
  promoDiscountEnabled: false,
  promoDiscountName: '',
  promoDiscountType: 'percentage',
  promoDiscountValue: '5',
  promoMinQty: '1',
  promoMaxDiscountRupees: '',
  promoStartsAt: '',
  promoEndsAt: '',
  initialStock: '25',
  lowStockThreshold: '10',
  maxStock: '',
  reorderLevel: '10',
  reorderQty: '25',
  warehouseId: '',
  storeLocation: '',
  isAvailableForOrder: true,
  isFeatured: false,
  moq: '1',
  maxOrderQty: '100',
  unlimitedMaxOrder: false,
  hasExpiry: false,
  manufacturingDate: '',
  packagingDate: '',
  batchNo: '',
  expiryDate: '',
  bestBeforeText: '',
  useByDate: '',
  shelfLife: '',
  shelfLifeDays: '',
  storageTemperature: '',
  storageConditions: '',
  gstApplicable: true,
  gstCategoryCode: 'GST_5',
  gstBps: '500',
  hsnCode: '',
  invoiceDescription: '',
  fssaiLicenseNo: '',
  certificationsText: '',
  legalMetrologyDetails: '',
  weightGrams: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  numberOfPackages: '1',
  isFragile: false,
  specialHandling: false,
  tempControlled: false,
  processingTimeHours: '24',
  deliveryAvailable: true,
  storePickupAvailable: true,
  freeDeliveryEligible: false,
  deliveryRadiusKm: '',
  serviceablePincodesText: '',
  deliveryAreasText: '',
  deliveryFeeNote: '',
  isReturnable: true,
  returnWindowHours: '48',
  replacementAvailable: true,
  replacementWindowHours: '48',
  refundEligible: true,
  refundConditions: 'Original packaging intact; return within allowed window.',
  warrantyAvailable: false,
  warrantyDuration: '',
  warrantyProvider: '',
  warrantyTerms: '',
  returnRestrictions: '',
  returnPolicyText: 'Returnable within 48 hours if damaged or expired',
  unitsPerCase: '1',
  casesPerCarton: '1',
  casePriceRupees: '',
  cartonPriceRupees: '',
  cartonDimensions: '',
  cartonWeightKg: '',
  minDispatchQty: '1',
  warehouseLocation: '',
  availableForRetailers: true,
  creditPurchaseEligible: true,
  retailerVisibility: 'all',
  slabs: [],
};

export interface SpecFieldDef {
  key: string;
  en: string;
  hi: string;
  placeholder: string;
  type?: 'text' | 'select';
  options?: string[];
}

export const GENERAL_SPEC_FIELDS: SpecFieldDef[] = [
  { key: 'size', en: 'Size', hi: 'आकार (Size)', placeholder: 'e.g. Standard / 200g' },
  { key: 'weight', en: 'Net Weight', hi: 'शुद्ध वज़न', placeholder: 'e.g. 200 g' },
  { key: 'grossWeight', en: 'Gross Weight', hi: 'कुल वज़न', placeholder: 'e.g. 225 g' },
  { key: 'dimensions', en: 'Product Dimensions', hi: 'उत्पाद आयाम', placeholder: 'e.g. 12 x 8 x 4 cm' },
  { key: 'colour', en: 'Colour', hi: 'रंग', placeholder: 'e.g. Golden Sandalwood' },
  { key: 'material', en: 'Material', hi: 'सामग्री', placeholder: 'e.g. Natural Herbal Base / HDPE' },
  { key: 'shape', en: 'Shape / Form', hi: 'आकार / रूप', placeholder: 'e.g. Bar / Powder / Liquid' },
  { key: 'packageContents', en: 'Package Contents', hi: 'पैकेज सामग्री', placeholder: 'e.g. 2 Bath Bars (100g each)' },
  { key: 'netQuantity', en: 'Net Quantity Label', hi: 'शुद्ध मात्रा लेबल', placeholder: 'e.g. 200 g (Pack of 2)' },
];

export const CATEGORY_SPEC_GROUPS: Record<'grocery' | 'personal_care' | 'electronics' | 'household', SpecFieldDef[]> = {
  grocery: [
    { key: 'dietaryClass', en: 'Veg / Non-Veg / Vegan', hi: 'शाकाहारी / मांसाहारी', placeholder: 'Vegetarian', type: 'select', options: ['Vegetarian', 'Vegan', 'Non-Vegetarian', 'Eggitarian'] },
    { key: 'organicClass', en: 'Organic Classification', hi: 'ऑर्गेनिक वर्गीकरण', placeholder: 'Conventional / Certified Organic', type: 'select', options: ['Certified Organic', 'Natural', 'Conventional'] },
    { key: 'servingSize', en: 'Serving Size', hi: 'सर्विंग साइज़', placeholder: 'e.g. 30g per serving' },
    { key: 'energyKcal', en: 'Energy (kcal / 100g)', hi: 'ऊर्जा (kcal / 100g)', placeholder: 'e.g. 345 kcal' },
    { key: 'proteinG', en: 'Protein', hi: 'प्रोटीन', placeholder: 'e.g. 11.5 g' },
    { key: 'carbohydratesG', en: 'Carbohydrates', hi: 'कार्बोहाइड्रेट', placeholder: 'e.g. 68 g' },
    { key: 'totalFatG', en: 'Total Fat', hi: 'कुल फैट', placeholder: 'e.g. 1.8 g' },
    { key: 'saturatedFatG', en: 'Saturated Fat', hi: 'सैचुरेटेड फैट', placeholder: 'e.g. 0.4 g' },
    { key: 'sugarG', en: 'Sugar', hi: 'शक्कर (Sugar)', placeholder: 'e.g. 2.1 g' },
    { key: 'sodiumMg', en: 'Sodium', hi: 'सोडियम', placeholder: 'e.g. 12 mg' },
  ],
  personal_care: [
    { key: 'skinType', en: 'Skin Type', hi: 'त्वचा प्रकार', placeholder: 'e.g. All Skin Types, Dry, Oily' },
    { key: 'hairType', en: 'Hair Type', hi: 'बाल प्रकार', placeholder: 'e.g. Normal / Dry / Frizzy' },
    { key: 'fragrance', en: 'Fragrance / Scent', hi: 'सुगंध', placeholder: 'e.g. Sandalwood & Saffron' },
    { key: 'itemForm', en: 'Form', hi: 'स्वरूप', placeholder: 'e.g. Bar / Gel / Cream / Oil' },
    { key: 'applicationArea', en: 'Application Area', hi: 'उपयोग क्षेत्र', placeholder: 'e.g. Body, Face, Hair' },
    { key: 'dermatologicalNotes', en: 'Dermatological Info', hi: 'डर्मेटोलॉजिकल जानकारी', placeholder: 'e.g. Paraben-Free, Sulphate-Free' },
  ],
  electronics: [
    { key: 'powerWatts', en: 'Power / Wattage', hi: 'पावर / वॉट', placeholder: 'e.g. 65W / 1200W' },
    { key: 'voltage', en: 'Voltage / Input', hi: 'वोल्टेज', placeholder: 'e.g. 220-240V AC 50Hz' },
    { key: 'connectivity', en: 'Connectivity', hi: 'कनेक्टिविटी', placeholder: 'e.g. USB-C / Bluetooth 5.3 / Wi-Fi' },
    { key: 'compatibility', en: 'Compatibility', hi: 'अनुकूलता', placeholder: 'e.g. Android, iOS, Type-C Laptops' },
    { key: 'includedAccessories', en: 'Included Accessories', hi: 'साथ में एक्सेसरीज़', placeholder: 'e.g. 1x Braided Cable, Manual' },
    { key: 'manufacturerSupport', en: 'Manufacturer Support', hi: 'निर्माता सहायता', placeholder: 'e.g. Toll-free support 1800-xxx' },
  ],
  household: [
    { key: 'includedComponents', en: 'Included Components', hi: 'शामिल घटक', placeholder: 'e.g. 1 Bottle + Trigger Spray' },
    { key: 'surfaceCompatibility', en: 'Surface / Usage', hi: 'सतह / उपयोग', placeholder: 'e.g. Marble, Tiles, Stainless Steel' },
    { key: 'cleaningInstructions', en: 'Cleaning Instructions', hi: 'सफाई निर्देश', placeholder: 'e.g. Rinse with clean water' },
    { key: 'safetyInfo', en: 'Household Safety Info', hi: 'घरेलू सुरक्षा जानकारी', placeholder: 'e.g. Keep away from children' },
  ],
};

export function inferCategoryGroup(categoryName?: string, classification?: string): 'grocery' | 'personal_care' | 'electronics' | 'household' {
  const hay = `${categoryName || ''} ${classification || ''}`.toLowerCase();
  if (/electronic|mobile|appliance|computer|gadget|cable|charger|led/.test(hay)) return 'electronics';
  if (/personal|care|soap|shampoo|skin|face|cosmetic|hair|beauty|hygiene/.test(hay)) return 'personal_care';
  if (/house|clean|detergent|kitchen|home|utensil|mop/.test(hay)) return 'household';
  return 'grocery';
}

export function buildSuggestedProductTitle(form: AmazonProductFormState): string {
  const parts = [
    form.brand.trim(),
    form.name.trim(),
    form.modelNumber.trim(),
    form.netQuantityValue && form.netQuantityUnit ? `${form.netQuantityValue}${form.netQuantityUnit}` : form.packSize.trim(),
  ].filter(Boolean);
  const feat = form.highlights.find((h) => h.trim().length > 2)?.trim();
  const base = parts.join(' ').replace(/\s+/g, ' ').trim();
  return feat ? `${base} — ${feat}`.slice(0, 180) : base.slice(0, 180);
}

export function computeSavingsAndUnitPricing(params: {
  mrpRupees: string;
  sellingRupees: string;
  costRupees: string;
  netQuantityValue: string;
  netQuantityUnit: string;
}) {
  const mrp = Math.max(0, Number(params.mrpRupees || 0));
  const sell = Math.max(0, Number(params.sellingRupees || 0));
  const cost = Math.max(0, Number(params.costRupees || 0));
  const discountAmt = mrp > sell && sell > 0 ? Number((mrp - sell).toFixed(2)) : 0;
  const discountPct = mrp > 0 && sell > 0 && mrp >= sell ? Number((((mrp - sell) / mrp) * 100).toFixed(1)) : 0;
  const grossProfit = sell > 0 && cost > 0 ? Number((sell - cost).toFixed(2)) : null;
  const marginPct = grossProfit !== null && sell > 0 ? Number(((grossProfit / sell) * 100).toFixed(1)) : null;

  const qty = Number(params.netQuantityValue || 0);
  const unit = (params.netQuantityUnit || '').trim();
  let unitPriceFormatted = '';
  if (sell > 0 && qty > 0 && unit) {
    const perUnit = (sell / qty).toFixed(2);
    unitPriceFormatted = `₹${sell.toFixed(2)} / ${qty}${unit} (₹${perUnit} per ${unit})`;
  } else if (sell > 0) {
    unitPriceFormatted = `₹${sell.toFixed(2)} per ${unit || 'unit'}`;
  }

  return { discountAmt, discountPct, grossProfit, marginPct, unitPriceFormatted };
}

export async function compressAndMeasureImageFile(file: File): Promise<{ file: File; width: number; height: number }> {
  const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  if (!allowed.has(file.type.toLowerCase())) {
    throw new Error('Only JPG, PNG, or WEBP images are supported.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid or corrupted image file.'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || 0;
    const height = img.naturalHeight || 0;
    const maxDim = 1600;
    const needsResize = width > maxDim || height > maxDim || file.size > 1.5 * 1024 * 1024;
    if (!needsResize) {
      return { file, width, height };
    }
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { file, width, height };
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const outType = file.type === 'image/png' ? 'image/png' : 'image/webp';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outType, 0.85));
    if (!blob) return { file, width, height };
    const compressed = new File([blob], file.name.replace(/\.[^.]+$/, outType === 'image/png' ? '.png' : '.webp'), {
      type: outType,
    });
    return { file: compressed, width: targetW, height: targetH };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function mapProductRecordToFormState(
  p: Record<string, any>,
  slabs: Array<{ minQty: number; maxQty?: number; pricePaise: number }> = []
): AmazonProductFormState {
  const catId = typeof p.categoryId === 'object' ? String(p.categoryId?._id || '') : String(p.categoryId || '');
  const subId = typeof p.subcategoryId === 'object' ? String(p.subcategoryId?._id || '') : String(p.subcategoryId || '');
  const inv = p.inventory || {};
  const ship = (p.shippingDetails || {}) as Record<string, any>;
  const pol = (p.policyDetails || {}) as Record<string, any>;
  const b2b = (p.b2bDetails || {}) as Record<string, any>;
  const rawSlots: MediaSlotItem[] =
    Array.isArray(p.retailerImages) && p.retailerImages.length > 0
      ? p.retailerImages.map((m: Record<string, any>, idx: number) => ({
          id: m.id || `img-${idx}`,
          url: m.url,
          fileKey: m.fileKey,
          role: m.role || (idx === 0 ? 'main' : 'gallery'),
          caption: m.caption || '',
          filename: m.filename || '',
          mimeType: m.mimeType || '',
          width: m.width,
          height: m.height,
          isPrimary: Boolean(m.isPrimary || idx === 0),
          sortOrder: m.sortOrder ?? idx,
        }))
      : (Array.isArray(p.images) ? p.images : []).map((url: string, idx: number) => ({
          id: `img-${idx}`,
          url,
          role: idx === 0 ? 'main' : 'gallery',
          isPrimary: idx === 0,
          sortOrder: idx,
        }));

  return {
    ...EMPTY_AMAZON_PRODUCT_FORM,
    masterProductId: typeof p.masterProductId === 'object' ? String(p.masterProductId?._id || '') : String(p.masterProductId || ''),
    name: p.name || '',
    nameHi: p.nameI18n?.hi || '',
    brand: p.brand || '',
    brandId: String(p.brandId || ''),
    modelNumber: p.modelNumber || '',
    productType: p.productType || 'both',
    productClassification: p.productClassification || 'grocery',
    categoryId: catId,
    subcategoryId: subId,
    childCategory: p.childCategory || '',
    sku: p.sku || '',
    barcode: p.barcode || '',
    manufacturerName: p.manufacturerName || p.manufacturer || '',
    manufacturerAddress: p.manufacturerAddress || '',
    countryOfOrigin: p.countryOfOrigin || 'India',
    importerName: p.importerName || '',
    packerName: p.packerName || '',
    collectionSeries: p.collectionSeries || '',
    tagsText: Array.isArray(p.tags) ? p.tags.join(', ') : '',
    searchKeywordsText: Array.isArray(p.searchKeywords) ? p.searchKeywords.join(', ') : '',
    shortDescription: p.shortDescription || '',
    shortDescriptionHi: p.shortDescriptionHi || '',
    description: p.descriptionOverride || p.description || '',
    attributes: p.attributes && typeof p.attributes === 'object' ? { ...p.attributes } : {},
    specifications: p.specifications && typeof p.specifications === 'object' ? { ...p.specifications } : {},
    mediaSlots: rawSlots,
    videoUrl: p.videoUrl || '',
    instructionVideoUrl: p.instructionVideoUrl || '',
    complianceDocs: Array.isArray(p.complianceDocs) ? p.complianceDocs : [],
    overview: p.overview || '',
    aboutThisProduct: p.aboutThisProduct || '',
    highlights: Array.isArray(p.highlights) && p.highlights.length > 0 ? p.highlights : [''],
    keyFeatures: Array.isArray(p.keyFeatures) ? p.keyFeatures : [],
    benefits: Array.isArray(p.benefits) ? p.benefits : [],
    uniqueSellingPoints: Array.isArray(p.uniqueSellingPoints) ? p.uniqueSellingPoints : [],
    recommendedUsage: p.recommendedUsage || '',
    usageInstructions: p.usageInstructions || '',
    careInstructions: p.careInstructions || '',
    storageInstructions: p.storageInstructions || '',
    safetyPrecautions: p.safetyPrecautions || '',
    warnings: p.warnings || '',
    targetAudience: p.targetAudience || '',
    suitableAgeGroup: p.suitableAgeGroup || '',
    genderSuitability: p.genderSuitability || '',
    specialFeaturesText: Array.isArray(p.specialFeatures) ? p.specialFeatures.join(', ') : '',
    additionalInformation: p.additionalInformation || '',
    ingredients: Array.isArray(p.ingredients)
      ? p.ingredients.map((ing: Record<string, any>) => ({
          name: ing.name || '',
          percentageOrQty: ing.percentageOrQty || '',
          description: ing.description || '',
          source: ing.source || '',
        }))
      : [],
    allergenInfo: p.allergenInfo || '',
    materialComposition: p.materialComposition || '',
    chemicalComposition: p.chemicalComposition || '',
    additives: p.additives || '',
    preservatives: p.preservatives || '',
    fragranceNotes: p.fragranceNotes || '',
    dietaryInfo: p.dietaryInfo || '',
    variants: Array.isArray(p.variants)
      ? p.variants.map((v: Record<string, any>, idx: number) => ({
          variantId: v.variantId || `VAR-${idx + 1}`,
          masterVariantId: v.masterVariantId || '',
          label: v.label || '',
          sku: v.sku || '',
          barcode: v.barcode || '',
          unit: v.unit || p.unit || 'pack',
          packSize: v.packSize || '',
          packagingType: v.packagingType || p.packagingType || '',
          colour: v.colour || '',
          size: v.size || '',
          dimensions: v.dimensions || '',
          weight: v.weight || '',
          netQuantity: v.netQuantity || '',
          packQty: String(v.packQty || 1),
          mrpRupees: v.mrpPaise ? (v.mrpPaise / 100).toFixed(2) : '',
          sellingRupees: v.sellingPricePaise ? (v.sellingPricePaise / 100).toFixed(2) : '',
          wholesaleRupees: v.wholesalePricePaise ? (v.wholesalePricePaise / 100).toFixed(2) : '',
          stockQty: String(v.stockQty ?? 0),
          moq: String(v.moq || 1),
          maxOrderQty: v.maxOrderQty ? String(v.maxOrderQty) : '',
          imageUrl: v.imageUrl || '',
          additionalImages: Array.isArray(v.additionalImages) ? v.additionalImages : [],
          deliveryEligible: v.deliveryEligible !== false,
          returnEligible: v.returnEligible !== false,
          isAvailableForOrder: v.isAvailableForOrder !== false,
          status: v.status === 'inactive' ? 'inactive' : 'active',
        }))
      : [],
    mrpRupees: p.mrpPaise ? (p.mrpPaise / 100).toFixed(2) : '',
    sellingRupees: p.sellingPricePaise ? (p.sellingPricePaise / 100).toFixed(2) : '',
    wholesaleRupees: (p.wholesalePricePaise ?? p.sellingPricePaise) ? ((p.wholesalePricePaise ?? p.sellingPricePaise) / 100).toFixed(2) : '',
    bulkRupees: p.bulkPricePaise ? (p.bulkPricePaise / 100).toFixed(2) : '',
    costRupees: p.costPricePaise ? (p.costPricePaise / 100).toFixed(2) : '',
    unit: p.unit || 'pack',
    packSize: p.packSize || '1 Pack',
    packagingId: String(p.packagingId || ''),
    packagingType: p.packagingType || 'Pouch',
    packagingDescription: p.packagingDescription || '',
    netQuantityValue: p.netQuantityValue ? String(p.netQuantityValue) : '',
    netQuantityUnit: p.netQuantityUnit || p.unit || 'g',
    taxInclusive: p.taxInclusive !== false,
    additionalChargesRupees: p.additionalChargesPaise ? (p.additionalChargesPaise / 100).toFixed(2) : '0',
    promoDiscountEnabled: Boolean(p.storeDiscount?.isActive),
    promoDiscountName: p.storeDiscount?.name || '',
    promoDiscountType: p.storeDiscount?.discountType || 'percentage',
    promoDiscountValue: p.storeDiscount?.value
      ? p.storeDiscount.discountType === 'fixed'
        ? (p.storeDiscount.value / 100).toFixed(2)
        : String(p.storeDiscount.value)
      : '5',
    promoMinQty: String(p.storeDiscount?.minPurchaseQty || 1),
    promoMaxDiscountRupees: p.storeDiscount?.maxDiscountPaise ? (p.storeDiscount.maxDiscountPaise / 100).toFixed(2) : '',
    promoStartsAt: p.storeDiscount?.startsAt ? String(p.storeDiscount.startsAt).slice(0, 10) : '',
    promoEndsAt: p.storeDiscount?.endsAt ? String(p.storeDiscount.endsAt).slice(0, 10) : '',
    initialStock: String(inv.totalStock ?? p.totalStock ?? inv.availableStock ?? 0),
    lowStockThreshold: String(inv.lowStockThreshold ?? p.lowStockThreshold ?? 10),
    isAvailableForOrder: p.isAvailableForOrder !== false,
    isFeatured: Boolean(p.isFeatured),
    moq: String(p.moq || 1),
    maxOrderQty: p.maxOrderQty ? String(p.maxOrderQty) : '',
    unlimitedMaxOrder: !p.maxOrderQty,
    hasExpiry: Boolean(p.hasExpiry || p.expiryDate),
    manufacturingDate: p.manufacturingDate ? String(p.manufacturingDate).slice(0, 10) : '',
    packagingDate: p.packagingDate ? String(p.packagingDate).slice(0, 10) : '',
    batchNo: p.batchNo || '',
    expiryDate: p.expiryDate ? String(p.expiryDate).slice(0, 10) : '',
    bestBeforeText: p.bestBeforeText || '',
    useByDate: p.useByDate ? String(p.useByDate).slice(0, 10) : '',
    shelfLife: p.shelfLife || '',
    shelfLifeDays: p.shelfLifeDays ? String(p.shelfLifeDays) : '',
    storageTemperature: p.storageTemperature || '',
    storageConditions: p.storageConditions || '',
    gstApplicable: p.gstApplicable !== false,
    gstCategoryCode: p.gstCategoryCode || 'GST_5',
    gstBps: String(p.gstBps ?? 500),
    hsnCode: p.hsnCode || '',
    invoiceDescription: p.invoiceDescription || '',
    fssaiLicenseNo: p.fssaiLicenseNo || '',
    certificationsText: Array.isArray(p.certifications) ? p.certifications.join(', ') : '',
    legalMetrologyDetails: p.legalMetrologyDetails || '',
    weightGrams: ship.weightGrams ? String(ship.weightGrams) : '',
    lengthCm: ship.lengthCm ? String(ship.lengthCm) : '',
    widthCm: ship.widthCm ? String(ship.widthCm) : '',
    heightCm: ship.heightCm ? String(ship.heightCm) : '',
    numberOfPackages: String(ship.numberOfPackages || 1),
    isFragile: Boolean(ship.isFragile),
    specialHandling: Boolean(ship.specialHandling),
    tempControlled: Boolean(ship.tempControlled),
    processingTimeHours: String(ship.processingTimeHours ?? p.dispatchTimeHours ?? 24),
    deliveryAvailable: ship.deliveryAvailable !== false,
    storePickupAvailable: ship.storePickupAvailable !== false,
    freeDeliveryEligible: Boolean(ship.freeDeliveryEligible),
    deliveryRadiusKm: ship.deliveryRadiusKm ? String(ship.deliveryRadiusKm) : '',
    serviceablePincodesText: Array.isArray(ship.serviceablePincodes) ? ship.serviceablePincodes.join(', ') : '',
    deliveryAreasText: Array.isArray(ship.deliveryAreas) ? ship.deliveryAreas.join(', ') : '',
    deliveryFeeNote: ship.deliveryFeeNote || '',
    isReturnable: pol.isReturnable !== false,
    returnWindowHours: String(pol.returnWindowHours ?? 48),
    replacementAvailable: pol.replacementAvailable !== false,
    replacementWindowHours: String(pol.replacementWindowHours ?? 48),
    refundEligible: pol.refundEligible !== false,
    refundConditions: pol.refundConditions || '',
    warrantyAvailable: Boolean(pol.warrantyAvailable),
    warrantyDuration: pol.warrantyDuration || '',
    warrantyProvider: pol.warrantyProvider || '',
    warrantyTerms: pol.warrantyTerms || '',
    returnRestrictions: pol.returnRestrictions || '',
    returnPolicyText: p.returnPolicy || 'Returnable within 48 hours if damaged or expired',
    unitsPerCase: String(b2b.unitsPerCase ?? p.cartonQuantity ?? 1),
    casesPerCarton: String(b2b.casesPerCarton ?? 1),
    casePriceRupees: b2b.casePricePaise ? (b2b.casePricePaise / 100).toFixed(2) : '',
    cartonPriceRupees: b2b.cartonPricePaise ? (b2b.cartonPricePaise / 100).toFixed(2) : '',
    cartonDimensions: b2b.cartonDimensions || '',
    cartonWeightKg: b2b.cartonWeightKg ? String(b2b.cartonWeightKg) : '',
    minDispatchQty: String(b2b.minDispatchQty ?? 1),
    warehouseLocation: b2b.warehouseLocation || '',
    availableForRetailers: b2b.availableForRetailers !== false,
    creditPurchaseEligible: b2b.creditPurchaseEligible !== false,
    retailerVisibility: b2b.retailerVisibility || 'all',
    slabs: slabs.map((s) => ({
      minQty: String(s.minQty),
      maxQty: s.maxQty ? String(s.maxQty) : '',
      priceRupees: (s.pricePaise / 100).toFixed(2),
    })),
  };
}
