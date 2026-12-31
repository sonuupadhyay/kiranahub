import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICategory extends Document {
  name: string;
  nameI18n?: { en?: string; hi?: string };
  code?: string;
  slug: string;
  description?: string;
  descriptionI18n?: { en?: string; hi?: string };
  imageUrl?: string;
  bannerUrl?: string;
  icon?: string;
  parentCategoryId?: Types.ObjectId;
  displayOrder: number;
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string[];
  isActive: boolean;
  isVisible?: boolean;
}

const categorySchema = new Schema<ICategory>(
  {
    name: { type: String, required: true, trim: true },
    nameI18n: { en: String, hi: String },
    code: { type: String, uppercase: true, trim: true, unique: true, sparse: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: String,
    descriptionI18n: { en: String, hi: String },
    imageUrl: String,
    bannerUrl: String,
    icon: String,
    parentCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    displayOrder: { type: Number, default: 0 },
    seoTitle: String,
    seoDescription: String,
    seoKeywords: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, index: true },
    isVisible: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const Category = mongoose.model<ICategory>('Category', categorySchema);

export type ProductUnit =
  | 'piece'
  | 'kg'
  | 'g'
  | 'mg'
  | 'l'
  | 'ml'
  | 'pack'
  | 'box'
  | 'carton'
  | 'bag'
  | 'dozen'
  | 'bottle'
  | 'packet'
  | 'quintal'
  | 'metric_ton';

export type MasterProductStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'active'
  | 'inactive'
  | 'discontinued'
  | 'suspended'
  | 'archived';

export interface IMasterProductVariant {
  _id?: Types.ObjectId;
  variantId?: string;
  sku: string;
  barcode?: string;
  label: string;
  unit: ProductUnit;
  packSize: string;
  packagingType?: string;
  attributes?: Record<string, string>;
  suggestedMrpPaise?: number;
  imageUrl?: string;
  status?: 'active' | 'inactive';
}

export interface IMasterProduct extends Document {
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  sku: string;
  barcode?: string;
  images: string[];
  gallery?: string[];
  videoUrl?: string;
  shortDescription?: string;
  description: string;
  descriptionI18n?: { en?: string; hi?: string };
  categoryId: Types.ObjectId;
  subcategoryId?: Types.ObjectId;
  subcategory?: string;
  brandId?: Types.ObjectId;
  brand: string;
  manufacturer?: string;
  countryOfOrigin?: string;
  productType?: 'b2c' | 'b2b' | 'both' | 'raw_material';
  tags?: string[];
  searchKeywords?: string[];
  modelNumber?: string;
  productClassification?: string;
  childCategory?: string;
  manufacturerName?: string;
  manufacturerAddress?: string;
  importerName?: string;
  packerName?: string;
  collectionSeries?: string;
  shortDescriptionHi?: string;
  overview?: string;
  aboutThisProduct?: string;
  highlights?: string[];
  keyFeatures?: string[];
  benefits?: string[];
  uniqueSellingPoints?: string[];
  recommendedUsage?: string;
  usageInstructions?: string;
  careInstructions?: string;
  safetyPrecautions?: string;
  warnings?: string;
  targetAudience?: string;
  suitableAgeGroup?: string;
  genderSuitability?: string;
  specialFeatures?: string[];
  additionalInformation?: string;
  specifications?: Record<string, string>;
  ingredients?: Array<{ name: string; percentageOrQty?: string; description?: string; source?: string }>;
  allergenInfo?: string;
  materialComposition?: string;
  chemicalComposition?: string;
  additives?: string;
  preservatives?: string;
  fragranceNotes?: string;
  dietaryInfo?: string;
  mediaSlots?: IRetailerProductImage[];
  instructionVideoUrl?: string;
  fssaiLicenseNo?: string;
  legalMetrologyDetails?: string;
  netQuantityValue?: number;
  netQuantityUnit?: string;
  shippingDetails?: Record<string, unknown>;
  policyDetails?: Record<string, unknown>;
  attributes?: Record<string, string>;
  unit: ProductUnit;
  baseMeasurement?: string;
  weight?: string;
  dimensions?: string;
  packSize: string;
  packagingType?: string;
  hsnCode?: string;
  taxClass?: string;
  gstBps: number;
  complianceInfo?: string;
  certifications?: string[];
  expiryTrackingRequired?: boolean;
  batchTrackingRequired?: boolean;
  shelfLife?: string;
  storageInstructions?: string;
  moq?: number;
  maxOrderQty?: number;
  suggestedMrpPaise: number;
  variants: IMasterProductVariant[];
  visibility: 'public' | 'b2c_only' | 'b2b_only' | 'hidden';
  status: MasterProductStatus;
  approvalStatus?:
    | 'draft'
    | 'submitted'
    | 'pending_review'
    | 'under_review'
    | 'approved'
    | 'rejected'
    | 'changes_requested'
    | 'suspended'
    | 'archived';
  isActive: boolean;
  mergedIntoMasterId?: Types.ObjectId;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  approvalHistory: {
    action: string;
    status: string;
    reason?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const masterProductSchema = new Schema<IMasterProduct>(
  {
    name: { type: String, required: true, trim: true },
    nameI18n: { en: String, hi: String },
    slug: { type: String, required: true, unique: true, lowercase: true },
    sku: { type: String, required: true, unique: true, uppercase: true, trim: true },
    barcode: { type: String, trim: true, unique: true, sparse: true },
    images: { type: [String], default: [] },
    gallery: { type: [String], default: [] },
    videoUrl: String,
    shortDescription: String,
    description: { type: String, default: '' },
    descriptionI18n: { en: String, hi: String },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    subcategoryId: { type: Schema.Types.ObjectId, ref: 'Category', index: true },
    subcategory: { type: String, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'CatalogTaxonomy', index: true },
    brand: { type: String, required: true, trim: true, index: true },
    manufacturer: String,
    countryOfOrigin: { type: String, default: 'India' },
    productType: { type: String, enum: ['b2c', 'b2b', 'both', 'raw_material'], default: 'both' },
    tags: { type: [String], default: [] },
    searchKeywords: { type: [String], default: [] },
    modelNumber: String,
    productClassification: String,
    childCategory: String,
    manufacturerName: String,
    manufacturerAddress: String,
    importerName: String,
    packerName: String,
    collectionSeries: String,
    shortDescriptionHi: String,
    overview: String,
    aboutThisProduct: String,
    highlights: { type: [String], default: [] },
    keyFeatures: { type: [String], default: [] },
    benefits: { type: [String], default: [] },
    uniqueSellingPoints: { type: [String], default: [] },
    recommendedUsage: String,
    usageInstructions: String,
    careInstructions: String,
    safetyPrecautions: String,
    warnings: String,
    targetAudience: String,
    suitableAgeGroup: String,
    genderSuitability: String,
    specialFeatures: { type: [String], default: [] },
    additionalInformation: String,
    specifications: { type: Schema.Types.Mixed, default: {} },
    ingredients: {
      type: [{ name: String, percentageOrQty: String, description: String, source: String }],
      default: [],
    },
    allergenInfo: String,
    materialComposition: String,
    chemicalComposition: String,
    additives: String,
    preservatives: String,
    fragranceNotes: String,
    dietaryInfo: String,
    mediaSlots: { type: [Schema.Types.Mixed], default: [] },
    instructionVideoUrl: String,
    fssaiLicenseNo: String,
    legalMetrologyDetails: String,
    netQuantityValue: Number,
    netQuantityUnit: String,
    shippingDetails: { type: Schema.Types.Mixed, default: {} },
    policyDetails: { type: Schema.Types.Mixed, default: {} },
    attributes: { type: Schema.Types.Mixed, default: {} },
    unit: {
      type: String,
      enum: ['piece', 'kg', 'g', 'mg', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet', 'quintal', 'metric_ton'],
      default: 'pack',
    },
    baseMeasurement: String,
    weight: String,
    dimensions: String,
    packSize: { type: String, required: true, default: '1 Unit' },
    packagingType: { type: String, default: 'Pouch' },
    hsnCode: { type: String, trim: true },
    taxClass: { type: String, default: 'GST 5%' },
    gstBps: { type: Number, default: 500, min: 0 },
    complianceInfo: String,
    certifications: { type: [String], default: [] },
    expiryTrackingRequired: { type: Boolean, default: true },
    batchTrackingRequired: { type: Boolean, default: false },
    shelfLife: String,
    storageInstructions: String,
    moq: { type: Number, default: 1, min: 1 },
    maxOrderQty: { type: Number, default: 500, min: 1 },
    suggestedMrpPaise: { type: Number, required: true, min: 1 },
    variants: [
      {
        variantId: String,
        sku: { type: String, required: true, uppercase: true, trim: true },
        barcode: { type: String, trim: true },
        label: { type: String, required: true },
        unit: { type: String, default: 'pack' },
        packSize: { type: String, default: '1 Unit' },
        packagingType: { type: String, default: 'Pouch' },
        attributes: { type: Schema.Types.Mixed, default: {} },
        suggestedMrpPaise: Number,
        imageUrl: String,
        status: { type: String, enum: ['active', 'inactive'], default: 'active' },
      },
    ],
    visibility: { type: String, enum: ['public', 'b2c_only', 'b2b_only', 'hidden'], default: 'public', index: true },
    status: {
      type: String,
      enum: ['draft', 'pending_approval', 'approved', 'rejected', 'active', 'inactive', 'discontinued', 'suspended', 'archived'],
      default: 'active',
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: ['draft', 'submitted', 'pending_review', 'under_review', 'approved', 'rejected', 'changes_requested', 'suspended', 'archived'],
      default: 'approved',
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
    mergedIntoMasterId: { type: Schema.Types.ObjectId, ref: 'MasterProduct' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    rejectionReason: String,
    approvalHistory: [
      {
        action: { type: String, required: true },
        status: { type: String, required: true },
        reason: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
masterProductSchema.index({ name: 'text', brand: 'text', description: 'text', sku: 'text' });

export const MasterProduct = mongoose.model<IMasterProduct>('MasterProduct', masterProductSchema);

export interface IProductStatusHistory extends Document {
  masterProductId?: Types.ObjectId;
  productId?: Types.ObjectId;
  previousStatus?: string;
  newStatus: string;
  previousApprovalStatus?: string;
  newApprovalStatus?: string;
  reason?: string;
  actorId?: Types.ObjectId;
  actorName?: string;
  createdAt?: Date;
}

const productStatusHistorySchema = new Schema<IProductStatusHistory>(
  {
    masterProductId: { type: Schema.Types.ObjectId, ref: 'MasterProduct', index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', index: true },
    previousStatus: String,
    newStatus: { type: String, required: true },
    previousApprovalStatus: String,
    newApprovalStatus: String,
    reason: String,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
  },
  { timestamps: true }
);

export const ProductStatusHistory = mongoose.model<IProductStatusHistory>(
  'ProductStatusHistory',
  productStatusHistorySchema
);

export interface IProductApprovalRequest extends Document {
  requestNumber: string;
  requestedBy: Types.ObjectId;
  requesterRole: 'retail_shopkeeper' | 'wholesaler';
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  sellerName: string;
  name: string;
  nameHi?: string;
  sku: string;
  barcode?: string;
  description?: string;
  categoryId: Types.ObjectId;
  subcategoryId?: Types.ObjectId;
  brand: string;
  unit: ProductUnit;
  packSize: string;
  packagingType?: string;
  taxClass?: string;
  gstBps: number;
  suggestedMrpPaise: number;
  sellerPricePaise: number;
  wholesalePricePaise?: number;
  initialStock: number;
  moq?: number;
  attributes?: Record<string, string>;
  images: string[];
  variants?: IMasterProductVariant[];
  listingMetadata?: Record<string, unknown>;
  status:
    | 'draft'
    | 'submitted'
    | 'pending'
    | 'pending_review'
    | 'under_review'
    | 'approved'
    | 'rejected'
    | 'modification_requested'
    | 'changes_requested'
    | 'suspended'
    | 'archived';
  masterProductId?: Types.ObjectId;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  adminNotes?: string;
  rejectionReason?: string;
  history: {
    action: string;
    notes?: string;
    actorId?: Types.ObjectId;
    timestamp: Date;
  }[];
}

const productApprovalRequestSchema = new Schema<IProductApprovalRequest>(
  {
    requestNumber: { type: String, required: true, unique: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requesterRole: { type: String, enum: ['retail_shopkeeper', 'wholesaler'], required: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    sellerName: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    sku: { type: String, required: true, uppercase: true, trim: true },
    barcode: { type: String, trim: true },
    description: { type: String, default: '' },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
    subcategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    brand: { type: String, required: true, trim: true },
    unit: { type: String, default: 'pack' },
    packSize: { type: String, default: '1 Unit' },
    packagingType: { type: String, default: 'Pouch' },
    taxClass: { type: String, default: 'GST 5%' },
    gstBps: { type: Number, default: 500 },
    suggestedMrpPaise: { type: Number, required: true, min: 1 },
    sellerPricePaise: { type: Number, required: true, min: 1 },
    wholesalePricePaise: Number,
    initialStock: { type: Number, default: 25, min: 0 },
    moq: { type: Number, default: 1, min: 1 },
    attributes: { type: Schema.Types.Mixed, default: {} },
    images: { type: [String], default: [] },
    variants: { type: [Schema.Types.Mixed], default: [] },
    listingMetadata: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: [
        'draft',
        'submitted',
        'pending',
        'pending_review',
        'under_review',
        'approved',
        'rejected',
        'modification_requested',
        'changes_requested',
        'suspended',
        'archived',
      ],
      default: 'pending',
      index: true,
    },
    masterProductId: { type: Schema.Types.ObjectId, ref: 'MasterProduct' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    adminNotes: String,
    rejectionReason: String,
    history: [
      {
        action: { type: String, required: true },
        notes: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const ProductApprovalRequest = mongoose.model<IProductApprovalRequest>(
  'ProductApprovalRequest',
  productApprovalRequestSchema
);

export interface IProductVariant {
  variantId: string;
  masterVariantId?: string;
  label: string;
  sku: string;
  barcode?: string;
  unit: ProductUnit;
  packSize: string;
  packagingType?: string;
  colour?: string;
  size?: string;
  dimensions?: string;
  weight?: string;
  netQuantity?: string;
  packQty?: number;
  attributes?: Record<string, string>;
  mrpPaise: number;
  sellingPricePaise?: number;
  wholesalePricePaise: number;
  discountType?: 'none' | 'percentage' | 'fixed';
  discountValue?: number;
  discountStartsAt?: Date;
  discountEndsAt?: Date;
  isAvailableForOrder?: boolean;
  moq: number;
  maxOrderQty?: number | null;
  stockQty: number;
  batchNo?: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  imageUrl?: string;
  additionalImages?: string[];
  deliveryEligible?: boolean;
  returnEligible?: boolean;
  status: 'active' | 'inactive' | 'out_of_stock';
}

export interface IProductIngredient {
  name: string;
  percentageOrQty?: string;
  description?: string;
  source?: string;
}

export interface IProductComplianceDoc {
  docId: string;
  label: string;
  docType: string;
  fileKey: string;
  filename?: string;
  mimeType?: string;
  uploadedAt?: Date;
}

export interface IRetailerProductImage {
  id: string;
  url: string;
  fileKey?: string;
  role?: 'main' | 'front' | 'back' | 'side' | 'packaging' | 'ingredients' | 'label' | 'in_use' | 'gallery';
  caption?: string;
  filename?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  isPrimary?: boolean;
  sortOrder?: number;
  uploadedAt?: Date;
}

export interface IRetailerStoreDiscount {
  isActive: boolean;
  name?: string;
  discountType: 'percentage' | 'fixed';
  value: number; // percentage (0-90) when percentage, paise when fixed
  variantId?: string;
  minPurchaseQty?: number;
  maxDiscountPaise?: number;
  startsAt?: Date;
  endsAt?: Date;
  updatedAt?: Date;
}

export interface IProduct extends Document {
  masterProductId?: Types.ObjectId;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  categoryId: Types.ObjectId;
  subcategoryId?: Types.ObjectId;
  subcategory?: string;
  brandId?: Types.ObjectId;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  description: string;
  descriptionOverride?: string;
  descriptionI18n?: { en?: string; hi?: string };
  brand: string;
  sku: string;
  barcode?: string;
  images: string[];
  retailerImages?: IRetailerProductImage[];
  primaryImageUrl?: string;
  unit: ProductUnit;
  packSize: string;
  packagingId?: Types.ObjectId;
  packagingType?: string;
  packagingDescription?: string;
  hsnCode?: string;
  taxClass?: string;
  gstCategoryCode?: string;
  attributes?: Record<string, string>;
  cartonQuantity?: number;
  mrpPaise: number;
  sellingPricePaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  promotionalPricePaise?: number;
  promotionalStartsAt?: Date;
  promotionalEndsAt?: Date;
  storeDiscount?: IRetailerStoreDiscount;
  isAvailableForOrder?: boolean;
  scheduledAvailableFrom?: Date;
  scheduledAvailableTo?: Date;
  availabilityReason?: string;
  status?:
    | 'draft'
    | 'pending'
    | 'pending_approval'
    | 'under_review'
    | 'approved'
    | 'active'
    | 'rejected'
    | 'inactive'
    | 'discontinued'
    | 'suspended'
    | 'archived'
    | 'out_of_stock';
  approvalStatus?:
    | 'draft'
    | 'submitted'
    | 'pending_approval'
    | 'under_review'
    | 'approved'
    | 'rejected';
  approvalRequestId?: Types.ObjectId;
  submittedAt?: Date;
  reviewedAt?: Date;
  rejectionReason?: string;
  gstBps: number; // e.g., 500 = 5%
  moq: number;
  maxOrderQty?: number | null;
  dispatchTimeHours?: number;
  returnPolicy?: string;
  hasExpiry?: boolean;
  manufacturingDate?: Date;
  expiryDate?: Date;
  shelfLifeDays?: number;
  batchNo?: string;
  expiryTrackingStatus?: 'none' | 'active' | 'near_expiry' | 'expired';
  // Amazon-style expanded identity, specifications, composition, compliance, shipping, policy & B2B fields
  modelNumber?: string;
  productClassification?: string;
  childCategory?: string;
  manufacturerName?: string;
  manufacturerAddress?: string;
  countryOfOrigin?: string;
  importerName?: string;
  packerName?: string;
  collectionSeries?: string;
  tags?: string[];
  searchKeywords?: string[];
  shortDescription?: string;
  shortDescriptionHi?: string;
  overview?: string;
  aboutThisProduct?: string;
  highlights?: string[];
  keyFeatures?: string[];
  benefits?: string[];
  uniqueSellingPoints?: string[];
  recommendedUsage?: string;
  usageInstructions?: string;
  careInstructions?: string;
  storageInstructions?: string;
  safetyPrecautions?: string;
  warnings?: string;
  targetAudience?: string;
  suitableAgeGroup?: string;
  genderSuitability?: string;
  specialFeatures?: string[];
  additionalInformation?: string;
  specifications?: Record<string, string>;
  ingredients?: IProductIngredient[];
  allergenInfo?: string;
  materialComposition?: string;
  chemicalComposition?: string;
  additives?: string;
  preservatives?: string;
  fragranceNotes?: string;
  dietaryInfo?: string;
  videoUrl?: string;
  instructionVideoUrl?: string;
  complianceDocs?: IProductComplianceDoc[];
  fssaiLicenseNo?: string;
  certifications?: string[];
  legalMetrologyDetails?: string;
  packagingDate?: Date;
  bestBeforeText?: string;
  useByDate?: Date;
  storageTemperature?: string;
  storageConditions?: string;
  shelfLife?: string;
  costPricePaise?: number;
  netQuantityValue?: number;
  netQuantityUnit?: string;
  taxInclusive?: boolean;
  additionalChargesPaise?: number;
  gstApplicable?: boolean;
  invoiceDescription?: string;
  shippingDetails?: {
    weightGrams?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    numberOfPackages?: number;
    isFragile?: boolean;
    specialHandling?: boolean;
    tempControlled?: boolean;
    processingTimeHours?: number;
    deliveryAvailable?: boolean;
    storePickupAvailable?: boolean;
    freeDeliveryEligible?: boolean;
    deliveryRadiusKm?: number;
    serviceablePincodes?: string[];
    deliveryAreas?: string[];
    deliveryFeeNote?: string;
  };
  policyDetails?: {
    isReturnable?: boolean;
    returnWindowHours?: number;
    replacementAvailable?: boolean;
    replacementWindowHours?: number;
    refundEligible?: boolean;
    refundConditions?: string;
    warrantyAvailable?: boolean;
    warrantyDuration?: string;
    warrantyProvider?: string;
    warrantyTerms?: string;
    returnRestrictions?: string;
  };
  b2bDetails?: {
    unitsPerCase?: number;
    casesPerCarton?: number;
    casePricePaise?: number;
    cartonPricePaise?: number;
    cartonDimensions?: string;
    cartonWeightKg?: number;
    minDispatchQty?: number;
    warehouseLocation?: string;
    availableForRetailers?: boolean;
    creditPurchaseEligible?: boolean;
    retailerVisibility?: 'all' | 'approved_only' | 'hidden';
  };
  variants?: IProductVariant[];
  isActive: boolean;
  isFeatured: boolean;
  isBestSeller: boolean;
  moderationStatus: 'approved' | 'pending' | 'flagged';
  ratingAvg: number;
  ratingCount: number;
}

const productSchema = new Schema<IProduct>(
  {
    masterProductId: { type: Schema.Types.ObjectId, ref: 'MasterProduct', index: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    subcategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    subcategory: { type: String, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'CatalogTaxonomy' },
    name: { type: String, required: true, trim: true },
    nameI18n: { en: String, hi: String },
    slug: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    descriptionOverride: { type: String, default: '' },
    descriptionI18n: { en: String, hi: String },
    brand: { type: String, required: true, trim: true, index: true },
    sku: { type: String, required: true, trim: true },
    barcode: { type: String, trim: true, index: true },
    images: { type: [String], default: [] },
    retailerImages: {
      type: [
        {
          id: { type: String, required: true },
          url: { type: String, required: true },
          fileKey: String,
          role: {
            type: String,
            enum: ['main', 'front', 'back', 'side', 'packaging', 'ingredients', 'label', 'in_use', 'gallery'],
            default: 'gallery',
          },
          caption: String,
          filename: String,
          mimeType: String,
          width: Number,
          height: Number,
          isPrimary: { type: Boolean, default: false },
          sortOrder: { type: Number, default: 0 },
          uploadedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    primaryImageUrl: String,
    unit: {
      type: String,
      enum: ['piece', 'kg', 'g', 'mg', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet', 'quintal', 'metric_ton'],
      default: 'pack',
    },
    packSize: { type: String, required: true, default: '1 Unit' },
    packagingId: { type: Schema.Types.ObjectId, ref: 'CatalogTaxonomy' },
    packagingType: { type: String, default: 'Standard Pack' },
    packagingDescription: String,
    hsnCode: { type: String, trim: true },
    taxClass: { type: String, default: 'GST 5%' },
    gstCategoryCode: { type: String, default: 'GST_5' },
    attributes: { type: Schema.Types.Mixed, default: {} },
    cartonQuantity: Number,
    mrpPaise: { type: Number, required: true, min: 0 },
    sellingPricePaise: { type: Number, required: true, min: 0 },
    wholesalePricePaise: { type: Number, min: 0 },
    bulkPricePaise: { type: Number, min: 0 },
    promotionalPricePaise: { type: Number, min: 0 },
    promotionalStartsAt: Date,
    promotionalEndsAt: Date,
    storeDiscount: {
      isActive: { type: Boolean, default: false },
      name: String,
      discountType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
      value: { type: Number, default: 0, min: 0 },
      variantId: String,
      minPurchaseQty: { type: Number, default: 1, min: 1 },
      maxDiscountPaise: { type: Number, min: 0 },
      startsAt: Date,
      endsAt: Date,
      updatedAt: Date,
    },
    isAvailableForOrder: { type: Boolean, default: true, index: true },
    scheduledAvailableFrom: Date,
    scheduledAvailableTo: Date,
    availabilityReason: String,
    status: {
      type: String,
      enum: [
        'draft',
        'pending',
        'pending_approval',
        'under_review',
        'approved',
        'active',
        'rejected',
        'inactive',
        'discontinued',
        'suspended',
        'archived',
        'out_of_stock',
      ],
      default: 'active',
    },
    approvalStatus: {
      type: String,
      enum: ['draft', 'submitted', 'pending_approval', 'under_review', 'approved', 'rejected'],
      default: 'approved',
      index: true,
    },
    approvalRequestId: { type: Schema.Types.ObjectId, ref: 'ProductApprovalRequest' },
    submittedAt: Date,
    reviewedAt: Date,
    rejectionReason: String,
    gstBps: { type: Number, default: 500, min: 0 },
    moq: { type: Number, default: 1, min: 1 },
    maxOrderQty: { type: Number, default: 500, min: 1 },
    dispatchTimeHours: { type: Number, default: 24 },
    returnPolicy: { type: String, default: 'Returnable within 48 hours if damaged or expired' },
    hasExpiry: { type: Boolean, default: false },
    manufacturingDate: Date,
    expiryDate: Date,
    shelfLifeDays: Number,
    batchNo: String,
    expiryTrackingStatus: {
      type: String,
      enum: ['none', 'active', 'near_expiry', 'expired'],
      default: 'none',
    },
    modelNumber: { type: String, trim: true },
    productClassification: { type: String, trim: true },
    childCategory: { type: String, trim: true },
    manufacturerName: { type: String, trim: true },
    manufacturerAddress: { type: String, trim: true },
    countryOfOrigin: { type: String, trim: true, default: 'India' },
    importerName: { type: String, trim: true },
    packerName: { type: String, trim: true },
    collectionSeries: { type: String, trim: true },
    tags: { type: [String], default: [] },
    searchKeywords: { type: [String], default: [] },
    shortDescription: { type: String, trim: true },
    shortDescriptionHi: { type: String, trim: true },
    overview: { type: String, trim: true },
    aboutThisProduct: { type: String, trim: true },
    highlights: { type: [String], default: [] },
    keyFeatures: { type: [String], default: [] },
    benefits: { type: [String], default: [] },
    uniqueSellingPoints: { type: [String], default: [] },
    recommendedUsage: { type: String, trim: true },
    usageInstructions: { type: String, trim: true },
    careInstructions: { type: String, trim: true },
    storageInstructions: { type: String, trim: true },
    safetyPrecautions: { type: String, trim: true },
    warnings: { type: String, trim: true },
    targetAudience: { type: String, trim: true },
    suitableAgeGroup: { type: String, trim: true },
    genderSuitability: { type: String, trim: true },
    specialFeatures: { type: [String], default: [] },
    additionalInformation: { type: String, trim: true },
    specifications: { type: Schema.Types.Mixed, default: {} },
    ingredients: {
      type: [
        {
          name: { type: String, required: true },
          percentageOrQty: String,
          description: String,
          source: String,
        },
      ],
      default: [],
    },
    allergenInfo: { type: String, trim: true },
    materialComposition: { type: String, trim: true },
    chemicalComposition: { type: String, trim: true },
    additives: { type: String, trim: true },
    preservatives: { type: String, trim: true },
    fragranceNotes: { type: String, trim: true },
    dietaryInfo: { type: String, trim: true },
    videoUrl: { type: String, trim: true },
    instructionVideoUrl: { type: String, trim: true },
    complianceDocs: {
      type: [
        {
          docId: { type: String, required: true },
          label: { type: String, required: true },
          docType: { type: String, required: true },
          fileKey: { type: String, required: true },
          filename: String,
          mimeType: String,
          uploadedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    fssaiLicenseNo: { type: String, trim: true },
    certifications: { type: [String], default: [] },
    legalMetrologyDetails: { type: String, trim: true },
    packagingDate: Date,
    bestBeforeText: { type: String, trim: true },
    useByDate: Date,
    storageTemperature: { type: String, trim: true },
    storageConditions: { type: String, trim: true },
    shelfLife: { type: String, trim: true },
    costPricePaise: { type: Number, min: 0 },
    netQuantityValue: { type: Number, min: 0.001 },
    netQuantityUnit: { type: String, trim: true },
    taxInclusive: { type: Boolean, default: true },
    additionalChargesPaise: { type: Number, min: 0, default: 0 },
    gstApplicable: { type: Boolean, default: true },
    invoiceDescription: { type: String, trim: true },
    shippingDetails: { type: Schema.Types.Mixed, default: {} },
    policyDetails: { type: Schema.Types.Mixed, default: {} },
    b2bDetails: { type: Schema.Types.Mixed, default: {} },
    variants: [
      {
        variantId: { type: String, required: true },
        masterVariantId: String,
        label: { type: String, required: true },
        sku: { type: String, required: true, trim: true },
        barcode: { type: String, trim: true },
        unit: { type: String, default: 'pack' },
        packSize: { type: String, default: '1 Unit' },
        packagingType: String,
        colour: String,
        size: String,
        dimensions: String,
        weight: String,
        netQuantity: String,
        packQty: { type: Number, min: 1 },
        attributes: { type: Schema.Types.Mixed, default: {} },
        mrpPaise: { type: Number, required: true, min: 1 },
        sellingPricePaise: { type: Number, min: 1 },
        wholesalePricePaise: { type: Number, required: true, min: 1 },
        discountType: { type: String, enum: ['none', 'percentage', 'fixed'], default: 'none' },
        discountValue: { type: Number, default: 0, min: 0 },
        discountStartsAt: Date,
        discountEndsAt: Date,
        isAvailableForOrder: { type: Boolean, default: true },
        moq: { type: Number, default: 1, min: 1 },
        maxOrderQty: { type: Number, default: null },
        stockQty: { type: Number, default: 0, min: 0 },
        batchNo: String,
        manufacturingDate: Date,
        expiryDate: Date,
        imageUrl: String,
        additionalImages: { type: [String], default: [] },
        deliveryEligible: { type: Boolean, default: true },
        returnEligible: { type: Boolean, default: true },
        status: { type: String, enum: ['active', 'inactive', 'out_of_stock'], default: 'active' },
      },
    ],
    isActive: { type: Boolean, default: true, index: true },
    isFeatured: { type: Boolean, default: false },
    isBestSeller: { type: Boolean, default: false },
    moderationStatus: { type: String, enum: ['approved', 'pending', 'flagged'], default: 'approved' },
    ratingAvg: { type: Number, default: 4.4 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);
productSchema.index({ name: 'text', brand: 'text', description: 'text', sku: 'text', subcategory: 'text' });
productSchema.index({ sellerType: 1, sellerId: 1, categoryId: 1, isActive: 1 });
productSchema.index({ sellerType: 1, isActive: 1, moderationStatus: 1, categoryId: 1, brand: 1 });
productSchema.index({ isActive: 1, moderationStatus: 1, unit: 1, sellingPricePaise: 1 });
productSchema.index({ sellerId: 1, sku: 1 }, { unique: true });
productSchema.index({ sellerType: 1, sellerId: 1, masterProductId: 1 });

export const Product = mongoose.model<IProduct>('Product', productSchema);

export interface IQuantityPriceSlab extends Document {
  productId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  variantId?: string;
  minQty: number;
  maxQty?: number;
  pricePaise: number;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  displayOrder?: number;
  status?: 'active' | 'inactive' | 'scheduled' | 'expired';
  isActive?: boolean;
}

const quantityPriceSlabSchema = new Schema<IQuantityPriceSlab>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    variantId: { type: String, trim: true },
    minQty: { type: Number, required: true, min: 1 },
    maxQty: { type: Number },
    pricePaise: { type: Number, required: true, min: 1 },
    effectiveFrom: Date,
    effectiveTo: Date,
    displayOrder: { type: Number, default: 0 },
    status: { type: String, enum: ['active', 'inactive', 'scheduled', 'expired'], default: 'active' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);
quantityPriceSlabSchema.index({ productId: 1, minQty: 1 });
quantityPriceSlabSchema.index({ wholesalerId: 1, productId: 1, isActive: 1 });

export const QuantityPriceSlab = mongoose.model<IQuantityPriceSlab>('QuantityPriceSlab', quantityPriceSlabSchema);

export interface IContractPrice extends Document {
  contractNumber?: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  contractPricePaise: number;
  slabs?: { minQty: number; maxQty?: number; pricePaise: number }[];
  minPurchaseQty?: number;
  maxPurchaseQty?: number | null;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  validUntil?: Date;
  status?: 'draft' | 'submitted' | 'active' | 'expired' | 'terminated';
  terms?: string;
  requiresLegalApproval?: boolean;
  signedAgreementId?: Types.ObjectId;
  submittedAt?: Date;
  activatedAt?: Date;
  isActive: boolean;
}

const contractPriceSchema = new Schema<IContractPrice>(
  {
    contractNumber: { type: String, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: String, trim: true },
    contractPricePaise: { type: Number, required: true, min: 1 },
    slabs: [
      {
        minQty: { type: Number, required: true, min: 1 },
        maxQty: Number,
        pricePaise: { type: Number, required: true, min: 1 },
      },
    ],
    minPurchaseQty: { type: Number, default: 1, min: 1 },
    maxPurchaseQty: { type: Number, default: null },
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: Date,
    validUntil: Date,
    status: {
      type: String,
      enum: ['draft', 'submitted', 'active', 'expired', 'terminated'],
      default: 'active',
      index: true,
    },
    terms: String,
    requiresLegalApproval: { type: Boolean, default: false },
    signedAgreementId: { type: Schema.Types.ObjectId, ref: 'SignedAgreement' },
    submittedAt: Date,
    activatedAt: Date,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);
contractPriceSchema.index({ wholesalerId: 1, buyerId: 1, productId: 1 }, { unique: true });

export const ContractPrice = mongoose.model<IContractPrice>('ContractPrice', contractPriceSchema);

export interface IInventory extends Document {
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  productId: Types.ObjectId;
  totalStock: number;
  reservedStock: number;
  availableStock: number;
  damagedStock: number;
  expiredStock?: number;
  lowStockThreshold: number;
  warehouseStocks?: {
    warehouseId: Types.ObjectId;
    warehouseName: string;
    qty: number;
  }[];
  batches: {
    batchNo: string;
    qty: number;
    warehouseId?: Types.ObjectId;
    expiryDate?: Date;
    purchasePricePaise?: number;
    receivedAt: Date;
  }[];
}

const inventorySchema = new Schema<IInventory>(
  {
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    totalStock: { type: Number, required: true, default: 0, min: 0 },
    reservedStock: { type: Number, required: true, default: 0, min: 0 },
    availableStock: { type: Number, required: true, default: 0, min: 0 },
    damagedStock: { type: Number, required: true, default: 0, min: 0 },
    expiredStock: { type: Number, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 10, min: 0 },
    warehouseStocks: [
      {
        warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
        warehouseName: String,
        qty: { type: Number, default: 0, min: 0 },
      },
    ],
    batches: [
      {
        batchNo: { type: String, required: true },
        qty: { type: Number, required: true, min: 0 },
        warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
        expiryDate: Date,
        purchasePricePaise: Number,
        receivedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
inventorySchema.index({ sellerId: 1, productId: 1 }, { unique: true });

export const Inventory = mongoose.model<IInventory>('Inventory', inventorySchema);

export interface IStockMovement extends Document {
  ledgerEntryId: string;
  transactionId: string;
  inventoryId: Types.ObjectId;
  sellerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId?: Types.ObjectId;
  warehouseName?: string;
  batchId?: Types.ObjectId;
  type: 'stock_in' | 'stock_out' | 'reserve' | 'release' | 'sale' | 'return' | 'damaged' | 'expired' | 'adjustment' | 'transfer';
  movementType?: string;
  deltaQty: number;
  qtyIn?: number;
  qtyOut?: number;
  unit?: string;
  previousStock?: number;
  updatedStock?: number;
  previousQty?: number;
  newQty?: number;
  batchNo?: string;
  expiryDate?: Date;
  referenceType?: string;
  referenceId?: string;
  relatedOrderId?: Types.ObjectId;
  relatedTransferId?: Types.ObjectId;
  idempotencyKey?: string;
  notes?: string;
  reason?: string;
  createdBy: Types.ObjectId;
  staffMemberName?: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
}

const stockMovementSchema = new Schema<IStockMovement>(
  {
    ledgerEntryId: { type: String, index: true },
    transactionId: { type: String, index: true },
    inventoryId: { type: Schema.Types.ObjectId, ref: 'Inventory', required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, index: true },
    warehouseId: { type: Schema.Types.ObjectId, index: true },
    warehouseName: String,
    batchId: { type: Schema.Types.ObjectId, index: true },
    type: {
      type: String,
      enum: ['stock_in', 'stock_out', 'reserve', 'release', 'sale', 'return', 'damaged', 'expired', 'adjustment', 'transfer'],
      required: true,
      index: true,
    },
    movementType: { type: String, index: true },
    deltaQty: { type: Number, required: true },
    qtyIn: { type: Number, default: 0, min: 0 },
    qtyOut: { type: Number, default: 0, min: 0 },
    unit: String,
    previousStock: Number,
    updatedStock: Number,
    previousQty: Number,
    newQty: Number,
    batchNo: String,
    expiryDate: Date,
    referenceType: String,
    referenceId: { type: String, index: true },
    relatedOrderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    relatedTransferId: { type: Schema.Types.ObjectId, index: true },
    idempotencyKey: { type: String, sparse: true },
    notes: String,
    reason: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    staffMemberName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
  },
  { timestamps: true }
);

stockMovementSchema.pre('validate', function (next) {
  if (!this.ledgerEntryId) {
    this.ledgerEntryId = `LED-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  }
  if (!this.transactionId) {
    this.transactionId = this.referenceId || `TXN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  }
  if (this.qtyIn === undefined || this.qtyOut === undefined) {
    this.qtyIn = this.deltaQty > 0 ? this.deltaQty : 0;
    this.qtyOut = this.deltaQty < 0 ? Math.abs(this.deltaQty) : 0;
  }
  if (this.previousQty === undefined && this.previousStock !== undefined) this.previousQty = this.previousStock;
  if (this.newQty === undefined && this.updatedStock !== undefined) this.newQty = this.updatedStock;
  if (!this.movementType) this.movementType = this.type;
  next();
});

const rejectLedgerMutation = function (next: (err?: Error) => void) {
  next(new Error('Inventory ledger entries are strictly append-only and cannot be edited or deleted'));
};
stockMovementSchema.pre('updateOne', rejectLedgerMutation);
stockMovementSchema.pre('updateMany', rejectLedgerMutation);
stockMovementSchema.pre('findOneAndUpdate', rejectLedgerMutation);
stockMovementSchema.pre('deleteOne', rejectLedgerMutation);
stockMovementSchema.pre('deleteMany', rejectLedgerMutation);
stockMovementSchema.pre('findOneAndDelete', rejectLedgerMutation);

stockMovementSchema.index({ sellerId: 1, createdAt: -1 });
stockMovementSchema.index({ sellerId: 1, productId: 1, createdAt: -1 });
stockMovementSchema.index({ sellerId: 1, warehouseId: 1, createdAt: -1 });
stockMovementSchema.index({ sellerId: 1, type: 1, createdAt: -1 });
stockMovementSchema.index(
  { sellerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const StockMovement = mongoose.model<IStockMovement>('StockMovement', stockMovementSchema);

export interface IWholesalePriceHistory extends Document {
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  priceType: 'wholesale' | 'bulk' | 'slab' | 'contract' | 'promotional' | 'scheduled' | 'retailer_specific';
  previousPricePaise: number;
  newPricePaise: number;
  slabLabel?: string;
  buyerId?: Types.ObjectId;
  retailerName?: string;
  contractRef?: string;
  promotionRef?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  approvalStatus?: string;
  reason?: string;
  changedBy: Types.ObjectId;
  changedByName?: string;
}

const wholesalePriceHistorySchema = new Schema<IWholesalePriceHistory>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    priceType: {
      type: String,
      enum: ['wholesale', 'bulk', 'slab', 'contract', 'promotional', 'scheduled', 'retailer_specific'],
      default: 'wholesale',
    },
    previousPricePaise: { type: Number, required: true },
    newPricePaise: { type: Number, required: true },
    slabLabel: String,
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    retailerName: String,
    contractRef: String,
    promotionRef: String,
    effectiveFrom: Date,
    effectiveTo: Date,
    approvalStatus: String,
    reason: String,
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changedByName: String,
  },
  { timestamps: true }
);
wholesalePriceHistorySchema.index({ wholesalerId: 1, createdAt: -1 });

export const WholesalePriceHistory = mongoose.model<IWholesalePriceHistory>(
  'WholesalePriceHistory',
  wholesalePriceHistorySchema
);

export interface IWholesalePriceSchedule extends Document {
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  retailerId?: Types.ObjectId;
  title: string;
  scheduleType: 'promotional' | 'scheduled' | 'bulk_discount' | 'retailer_specific' | 'contract';
  pricePaise: number;
  minQty: number;
  timezone?: string;
  startsAt: Date;
  endsAt: Date;
  status?: 'scheduled' | 'active' | 'expired' | 'cancelled';
  executedAt?: Date;
  isActive: boolean;
  createdBy: Types.ObjectId;
}

const wholesalePriceScheduleSchema = new Schema<IWholesalePriceSchedule>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    retailerId: { type: Schema.Types.ObjectId, ref: 'User' },
    title: { type: String, required: true, trim: true },
    scheduleType: {
      type: String,
      enum: ['promotional', 'scheduled', 'bulk_discount', 'retailer_specific', 'contract'],
      default: 'promotional',
    },
    pricePaise: { type: Number, required: true, min: 1 },
    minQty: { type: Number, default: 1, min: 1 },
    timezone: { type: String, default: 'Asia/Kolkata' },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: ['scheduled', 'active', 'expired', 'cancelled'], default: 'scheduled', index: true },
    executedAt: Date,
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
wholesalePriceScheduleSchema.index({ wholesalerId: 1, status: 1, startsAt: 1, endsAt: 1 });

export const WholesalePriceSchedule = mongoose.model<IWholesalePriceSchedule>(
  'WholesalePriceSchedule',
  wholesalePriceScheduleSchema
);
