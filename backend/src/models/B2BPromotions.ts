import mongoose, { Document, Schema, Types } from 'mongoose';
import type { PromotionLifecycleStatus } from './Platform.js';

const B2B_LIFECYCLE_ENUM = [
  'draft',
  'scheduled',
  'active',
  'paused',
  'expired',
  'completed',
  'cancelled',
  'archived',
] as const;

// 1. Wholesale Coupons
export interface IWholesaleCoupon extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  couponType: 'wholesale_order' | 'bulk_tier' | 'supplier_specific' | 'category_specific';
  discountType: 'flat' | 'percentage';
  discountValue: number; // paise if flat, bps if percentage (500 = 5%)
  maxDiscountPaise?: number;
  minPurchasePaise: number;
  minProductQty: number;
  minOrderQty: number;
  usageLimit: number;
  usedCount: number;
  perRetailerLimit: number;
  perWholesalerLimit: number;
  retailerScope: 'all' | 'selected';
  targetRetailerIds: Types.ObjectId[];
  wholesalerScope: 'all' | 'selected';
  targetWholesalerIds: Types.ObjectId[];
  targetProductIds: Types.ObjectId[];
  targetCategoryIds: Types.ObjectId[];
  targetPincodes: string[];
  targetBusinessSegments: string[];
  ownerWholesalerId?: Types.ObjectId;
  internalCode?: string;
  customerDescription?: string;
  bannerImageUrl?: string;
  termsAndConditions?: string;
  applicableDays?: number[];
  startTime?: string;
  endTime?: string;
  timezone?: string;
  autoActivate?: boolean;
  autoExpire?: boolean;
  minDistinctProducts?: number;
  minCategoryQty?: number;
  conditionOperator?: 'AND' | 'OR';
  firstOrderOnly?: boolean;
  minPriorOrdersCount?: number;
  perOrderLimit?: number;
  taxTreatment?: 'before_tax' | 'after_tax';
  applicableBrands?: string[];
  eligibleWarehouseIds?: Types.ObjectId[];
  stackable: boolean;
  priority: number;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  archivedAt?: Date;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const wholesaleCouponSchema = new Schema<IWholesaleCoupon>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    descriptionHi: String,
    couponType: {
      type: String,
      enum: ['wholesale_order', 'bulk_tier', 'supplier_specific', 'category_specific'],
      default: 'wholesale_order',
    },
    discountType: { type: String, enum: ['flat', 'percentage'], required: true },
    discountValue: { type: Number, required: true, min: 1 },
    maxDiscountPaise: Number,
    minPurchasePaise: { type: Number, default: 0, min: 0 },
    minProductQty: { type: Number, default: 0, min: 0 },
    minOrderQty: { type: Number, default: 0, min: 0 },
    usageLimit: { type: Number, default: 1000, min: 1 },
    usedCount: { type: Number, default: 0, min: 0 },
    perRetailerLimit: { type: Number, default: 5, min: 1 },
    perWholesalerLimit: { type: Number, default: 500, min: 1 },
    retailerScope: { type: String, enum: ['all', 'selected'], default: 'all' },
    targetRetailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    wholesalerScope: { type: String, enum: ['all', 'selected'], default: 'all' },
    targetWholesalerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }], default: [] },
    targetProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    targetCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    targetBusinessSegments: { type: [String], default: [] },
    ownerWholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    internalCode: String,
    customerDescription: String,
    bannerImageUrl: String,
    termsAndConditions: String,
    applicableDays: { type: [Number], default: [] },
    startTime: String,
    endTime: String,
    timezone: { type: String, default: 'Asia/Kolkata' },
    autoActivate: { type: Boolean, default: true },
    autoExpire: { type: Boolean, default: true },
    minDistinctProducts: { type: Number, default: 0 },
    minCategoryQty: { type: Number, default: 0 },
    conditionOperator: { type: String, enum: ['AND', 'OR'], default: 'AND' },
    firstOrderOnly: { type: Boolean, default: false },
    minPriorOrdersCount: { type: Number, default: 0 },
    perOrderLimit: { type: Number, default: 1 },
    taxTreatment: { type: String, enum: ['before_tax', 'after_tax'], default: 'before_tax' },
    applicableBrands: { type: [String], default: [] },
    eligibleWarehouseIds: { type: [{ type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' }], default: [] },
    stackable: { type: Boolean, default: false },
    priority: { type: Number, default: 100 },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    archivedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesaleCoupon = mongoose.model<IWholesaleCoupon>('WholesaleCoupon', wholesaleCouponSchema);

// 2. Wholesale Coupon Redemption Ledger
export interface IWholesaleCouponRedemption extends Document {
  couponId: Types.ObjectId;
  couponCode: string;
  retailerUserId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  orderAmountPaise: number;
  discountPaise: number;
  pincode?: string;
  status: 'applied' | 'reversed';
  redeemedAt: Date;
  reversedAt?: Date;
}

const wholesaleCouponRedemptionSchema = new Schema<IWholesaleCouponRedemption>(
  {
    couponId: { type: Schema.Types.ObjectId, ref: 'WholesaleCoupon', required: true, index: true },
    couponCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    retailerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    orderAmountPaise: { type: Number, required: true, min: 0 },
    discountPaise: { type: Number, required: true, min: 0 },
    pincode: String,
    status: { type: String, enum: ['applied', 'reversed'], default: 'applied', index: true },
    redeemedAt: { type: Date, default: Date.now },
    reversedAt: Date,
  },
  { timestamps: true }
);
wholesaleCouponRedemptionSchema.index({ couponId: 1, orderId: 1 }, { unique: true });

export const WholesaleCouponRedemption = mongoose.model<IWholesaleCouponRedemption>(
  'WholesaleCouponRedemption',
  wholesaleCouponRedemptionSchema
);

// 3. Bulk Purchase Discount Engine (Quantity Slabs + Unit/Packaging Conversions)
export interface IBulkDiscountRule extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  scope: 'product' | 'category' | 'all_wholesale';
  productId?: Types.ObjectId;
  categoryId?: Types.ObjectId;
  ownerWholesalerId?: Types.ObjectId;
  applicableBrands?: string[];
  eligibleWarehouseIds?: Types.ObjectId[];
  applicableDays?: number[];
  firstOrderOnly?: boolean;
  minPurchasePaise?: number;
  customerDescription?: string;
  termsAndConditions?: string;
  eligibleWholesalerIds: Types.ObjectId[];
  eligibleRetailerIds: Types.ObjectId[];
  targetPincodes: string[];
  applicableUnit?: string;
  packagingType?: string;
  unitConversionFactor: number;
  slabs: Array<{
    minQty: number;
    maxQty?: number;
    discountType: 'flat' | 'percentage';
    discountValue: number;
    maxDiscountPaise?: number;
  }>;
  priority: number;
  stackable: boolean;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  usedCount: number;
  totalDiscountGivenPaise: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const bulkDiscountRuleSchema = new Schema<IBulkDiscountRule>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    scope: { type: String, enum: ['product', 'category', 'all_wholesale'], default: 'product' },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', index: true },
    ownerWholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    applicableBrands: { type: [String], default: [] },
    eligibleWarehouseIds: { type: [{ type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' }], default: [] },
    applicableDays: { type: [Number], default: [] },
    firstOrderOnly: { type: Boolean, default: false },
    minPurchasePaise: { type: Number, default: 0 },
    customerDescription: String,
    termsAndConditions: String,
    eligibleWholesalerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }], default: [] },
    eligibleRetailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    applicableUnit: String,
    packagingType: String,
    unitConversionFactor: { type: Number, default: 1, min: 1 },
    slabs: [
      {
        minQty: { type: Number, required: true, min: 1 },
        maxQty: Number,
        discountType: { type: String, enum: ['flat', 'percentage'], required: true },
        discountValue: { type: Number, required: true, min: 1 },
        maxDiscountPaise: Number,
      },
    ],
    priority: { type: Number, default: 50 },
    stackable: { type: Boolean, default: false },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    usedCount: { type: Number, default: 0 },
    totalDiscountGivenPaise: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const BulkDiscountRule = mongoose.model<IBulkDiscountRule>('BulkDiscountRule', bulkDiscountRuleSchema);

// 4. Retailer-Specific Exclusive Offers
export interface IRetailerSpecificOffer extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  retailerIds: Types.ObjectId[];
  retailerGroups: string[];
  wholesalerIds: Types.ObjectId[];
  productIds: Types.ObjectId[];
  categoryIds: Types.ObjectId[];
  ownerWholesalerId?: Types.ObjectId;
  firstOrderOnly?: boolean;
  applicableDays?: number[];
  termsAndConditions?: string;
  targetPincodes: string[];
  discountType: 'flat' | 'percentage' | 'negotiated_price';
  discountValue: number;
  negotiatedPricePaise?: number;
  minPurchasePaise: number;
  minQuantity: number;
  maxDiscountPaise?: number;
  usageLimit: number;
  usedCount: number;
  stackable: boolean;
  priority: number;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const retailerSpecificOfferSchema = new Schema<IRetailerSpecificOffer>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    retailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [], index: true },
    retailerGroups: { type: [String], default: [] },
    wholesalerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }], default: [] },
    productIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    categoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    ownerWholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    firstOrderOnly: { type: Boolean, default: false },
    applicableDays: { type: [Number], default: [] },
    termsAndConditions: String,
    targetPincodes: { type: [String], default: [] },
    discountType: { type: String, enum: ['flat', 'percentage', 'negotiated_price'], default: 'percentage' },
    discountValue: { type: Number, default: 0, min: 0 },
    negotiatedPricePaise: Number,
    minPurchasePaise: { type: Number, default: 0, min: 0 },
    minQuantity: { type: Number, default: 1, min: 1 },
    maxDiscountPaise: Number,
    usageLimit: { type: Number, default: 500, min: 1 },
    usedCount: { type: Number, default: 0 },
    stackable: { type: Boolean, default: false },
    priority: { type: Number, default: 30 },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerSpecificOffer = mongoose.model<IRetailerSpecificOffer>(
  'RetailerSpecificOffer',
  retailerSpecificOfferSchema
);

// 5. B2B Product-Level Promotions (Atomic Promotional Stock)
export interface IB2BProductPromotion extends Document {
  code: string;
  name: string;
  nameHi?: string;
  productId: Types.ObjectId;
  masterProductId?: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  eligibleRetailerGroups: string[];
  eligibleRetailerIds: Types.ObjectId[];
  targetPincodes: string[];
  description?: string;
  customerDescription?: string;
  termsAndConditions?: string;
  applicableDays?: number[];
  minOrderValuePaise?: number;
  maxDiscountPaise?: number;
  firstOrderOnly?: boolean;
  autoActivate?: boolean;
  autoExpire?: boolean;
  originalWholesalePricePaise: number;
  promotionalPricePaise: number;
  discountType: 'fixed_price' | 'flat' | 'percentage';
  discountValue: number;
  minPurchaseQty: number;
  maxPurchaseQty: number;
  totalPromoStock: number;
  remainingPromoStock: number;
  soldPromoQty: number;
  stackable: boolean;
  priority: number;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const b2bProductPromotionSchema = new Schema<IB2BProductPromotion>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    masterProductId: { type: Schema.Types.ObjectId, ref: 'MasterProduct' },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    eligibleRetailerGroups: { type: [String], default: ['all'] },
    eligibleRetailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    description: String,
    customerDescription: String,
    termsAndConditions: String,
    applicableDays: { type: [Number], default: [] },
    minOrderValuePaise: { type: Number, default: 0 },
    maxDiscountPaise: Number,
    firstOrderOnly: { type: Boolean, default: false },
    autoActivate: { type: Boolean, default: true },
    autoExpire: { type: Boolean, default: true },
    originalWholesalePricePaise: { type: Number, required: true, min: 1 },
    promotionalPricePaise: { type: Number, required: true, min: 1 },
    discountType: { type: String, enum: ['fixed_price', 'flat', 'percentage'], default: 'fixed_price' },
    discountValue: { type: Number, default: 0, min: 0 },
    minPurchaseQty: { type: Number, default: 1, min: 1 },
    maxPurchaseQty: { type: Number, default: 1000, min: 1 },
    totalPromoStock: { type: Number, required: true, min: 1 },
    remainingPromoStock: { type: Number, required: true, min: 0 },
    soldPromoQty: { type: Number, default: 0, min: 0 },
    stackable: { type: Boolean, default: false },
    priority: { type: Number, default: 20 },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const B2BProductPromotion = mongoose.model<IB2BProductPromotion>(
  'B2BProductPromotion',
  b2bProductPromotionSchema
);

// 6. B2B Category & Subcategory Offers
export interface IB2BCategoryOffer extends Document {
  code: string;
  name: string;
  nameHi?: string;
  categoryIds: Types.ObjectId[];
  subcategoryIds: Types.ObjectId[];
  wholesalerIds: Types.ObjectId[];
  retailerIds: Types.ObjectId[];
  ownerWholesalerId?: Types.ObjectId;
  applicableBrands?: string[];
  applicableDays?: number[];
  description?: string;
  termsAndConditions?: string;
  usageLimit?: number;
  perRetailerLimit?: number;
  firstOrderOnly?: boolean;
  targetPincodes: string[];
  discountType: 'flat' | 'percentage';
  discountValue: number;
  minPurchasePaise: number;
  minQuantity: number;
  maxDiscountPaise?: number;
  priority: number;
  stackable: boolean;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  usedCount: number;
  totalDiscountGivenPaise: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const b2bCategoryOfferSchema = new Schema<IB2BCategoryOffer>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    categoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [], index: true },
    subcategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    wholesalerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }], default: [] },
    retailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    ownerWholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    applicableBrands: { type: [String], default: [] },
    applicableDays: { type: [Number], default: [] },
    description: String,
    termsAndConditions: String,
    usageLimit: { type: Number, default: 10000 },
    perRetailerLimit: { type: Number, default: 500 },
    firstOrderOnly: { type: Boolean, default: false },
    targetPincodes: { type: [String], default: [] },
    discountType: { type: String, enum: ['flat', 'percentage'], required: true },
    discountValue: { type: Number, required: true, min: 1 },
    minPurchasePaise: { type: Number, default: 0, min: 0 },
    minQuantity: { type: Number, default: 1, min: 1 },
    maxDiscountPaise: Number,
    priority: { type: Number, default: 60 },
    stackable: { type: Boolean, default: false },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    usedCount: { type: Number, default: 0 },
    totalDiscountGivenPaise: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const B2BCategoryOffer = mongoose.model<IB2BCategoryOffer>('B2BCategoryOffer', b2bCategoryOfferSchema);

// 7. B2B Flash Sales & Flash Sale Product Inventory
export interface IB2BFlashSale extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  wholesalerId?: Types.ObjectId;
  targetCategoryIds: Types.ObjectId[];
  eligibleRetailerIds: Types.ObjectId[];
  targetPincodes: string[];
  eligibleWarehouseIds?: Types.ObjectId[];
  applicableDays?: number[];
  maxDiscountPaise?: number;
  discountType?: 'fixed_price' | 'flat' | 'percentage';
  discountValue?: number;
  autoActivate?: boolean;
  autoExpire?: boolean;
  termsAndConditions?: string;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  priority: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const b2bFlashSaleSchema = new Schema<IB2BFlashSale>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    targetCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    eligibleRetailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    eligibleWarehouseIds: { type: [{ type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' }], default: [] },
    applicableDays: { type: [Number], default: [] },
    maxDiscountPaise: Number,
    discountType: { type: String, enum: ['fixed_price', 'flat', 'percentage'], default: 'fixed_price' },
    discountValue: { type: Number, default: 0 },
    autoActivate: { type: Boolean, default: true },
    autoExpire: { type: Boolean, default: true },
    termsAndConditions: String,
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'scheduled', index: true },
    isActive: { type: Boolean, default: false, index: true },
    priority: { type: Number, default: 10 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const B2BFlashSale = mongoose.model<IB2BFlashSale>('B2BFlashSale', b2bFlashSaleSchema);

export interface IB2BFlashSaleProduct extends Document {
  flashSaleId: Types.ObjectId;
  productId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  originalWholesalePricePaise: number;
  promotionalWholesalePricePaise: number;
  discountType: 'fixed_price' | 'flat' | 'percentage';
  discountValue: number;
  maxDiscountPaise?: number;
  totalPromoQty: number;
  remainingPromoQty: number;
  soldQty: number;
  perRetailerLimit: number;
  isActive: boolean;
}

const b2bFlashSaleProductSchema = new Schema<IB2BFlashSaleProduct>(
  {
    flashSaleId: { type: Schema.Types.ObjectId, ref: 'B2BFlashSale', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    originalWholesalePricePaise: { type: Number, required: true, min: 1 },
    promotionalWholesalePricePaise: { type: Number, required: true, min: 1 },
    discountType: { type: String, enum: ['fixed_price', 'flat', 'percentage'], default: 'fixed_price' },
    discountValue: { type: Number, default: 0, min: 0 },
    maxDiscountPaise: Number,
    totalPromoQty: { type: Number, required: true, min: 1 },
    remainingPromoQty: { type: Number, required: true, min: 0 },
    soldQty: { type: Number, default: 0, min: 0 },
    perRetailerLimit: { type: Number, default: 100, min: 1 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
b2bFlashSaleProductSchema.index({ flashSaleId: 1, productId: 1 }, { unique: true });

export const B2BFlashSaleProduct = mongoose.model<IB2BFlashSaleProduct>(
  'B2BFlashSaleProduct',
  b2bFlashSaleProductSchema
);

// 8. B2B Promotional Banners (Retailer Portal / Wholesaler Portal / Both)
export interface IB2BPromotionalBanner extends Document {
  code: string;
  title: string;
  titleHi?: string;
  subtitle?: string;
  description?: string;
  desktopImageUrl: string;
  mobileImageUrl?: string;
  thumbnailUrl?: string;
  ctaText: string;
  ctaTextHi?: string;
  ctaDestination: string;
  linkedPromotionCode?: string;
  linkedProductId?: Types.ObjectId;
  linkedCategoryId?: Types.ObjectId;
  targetPortal: 'retailer' | 'wholesaler' | 'both';
  targetRetailerGroup: string;
  targetWholesalerGroup: string;
  targetPincodes: string[];
  displayPosition: 'hero' | 'top_strip' | 'mid_banner' | 'flash_section' | 'checkout_banner';
  displayPriority: number;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  impressions: number;
  clicks: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const b2bPromotionalBannerSchema = new Schema<IB2BPromotionalBanner>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true },
    titleHi: String,
    subtitle: String,
    description: String,
    desktopImageUrl: { type: String, required: true },
    mobileImageUrl: String,
    thumbnailUrl: String,
    ctaText: { type: String, default: 'Explore B2B Offer' },
    ctaTextHi: { type: String, default: 'B2B ऑफ़र देखें' },
    ctaDestination: { type: String, default: '/b2b' },
    linkedPromotionCode: String,
    linkedProductId: { type: Schema.Types.ObjectId, ref: 'Product' },
    linkedCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    targetPortal: { type: String, enum: ['retailer', 'wholesaler', 'both'], default: 'both', index: true },
    targetRetailerGroup: { type: String, default: 'all' },
    targetWholesalerGroup: { type: String, default: 'all' },
    targetPincodes: { type: [String], default: [] },
    displayPosition: {
      type: String,
      enum: ['hero', 'top_strip', 'mid_banner', 'flash_section', 'checkout_banner'],
      default: 'hero',
    },
    displayPriority: { type: Number, default: 100 },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: B2B_LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const B2BPromotionalBanner = mongoose.model<IB2BPromotionalBanner>(
  'B2BPromotionalBanner',
  b2bPromotionalBannerSchema
);

// 9. B2B Promotion Usage, Events, Audit Logs & Global Settings
export interface IB2BPromotionUsage extends Document {
  promotionKind: 'coupon' | 'bulk_discount' | 'retailer_offer' | 'product_promotion' | 'category_offer' | 'flash_sale';
  promotionId: Types.ObjectId;
  promotionCode: string;
  retailerUserId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  quantity: number;
  grossAmountPaise: number;
  discountPaise: number;
  pincode?: string;
  status: 'applied' | 'reversed';
}

const b2bPromotionUsageSchema = new Schema<IB2BPromotionUsage>(
  {
    promotionKind: {
      type: String,
      enum: ['coupon', 'bulk_discount', 'retailer_offer', 'product_promotion', 'category_offer', 'flash_sale'],
      required: true,
      index: true,
    },
    promotionId: { type: Schema.Types.ObjectId, required: true, index: true },
    promotionCode: { type: String, required: true },
    retailerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    quantity: { type: Number, default: 0 },
    grossAmountPaise: { type: Number, default: 0 },
    discountPaise: { type: Number, default: 0 },
    pincode: String,
    status: { type: String, enum: ['applied', 'reversed'], default: 'applied', index: true },
  },
  { timestamps: true }
);

export const B2BPromotionUsage = mongoose.model<IB2BPromotionUsage>('B2BPromotionUsage', b2bPromotionUsageSchema);

export interface IB2BPromotionEvent extends Document {
  entityType: string;
  entityId: Types.ObjectId;
  code?: string;
  eventType: 'impression' | 'click' | 'apply' | 'redeem' | 'conversion';
  actorUserId?: Types.ObjectId;
  wholesalerId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  orderValuePaise?: number;
  discountPaise?: number;
  pincode?: string;
  portal?: string;
}

const b2bPromotionEventSchema = new Schema<IB2BPromotionEvent>(
  {
    entityType: { type: String, required: true, index: true },
    entityId: { type: Schema.Types.ObjectId, required: true, index: true },
    code: String,
    eventType: { type: String, enum: ['impression', 'click', 'apply', 'redeem', 'conversion'], required: true, index: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    orderValuePaise: { type: Number, default: 0 },
    discountPaise: { type: Number, default: 0 },
    pincode: String,
    portal: String,
  },
  { timestamps: true }
);

export const B2BPromotionEvent = mongoose.model<IB2BPromotionEvent>('B2BPromotionEvent', b2bPromotionEventSchema);

export interface IB2BPromotionAuditLog extends Document {
  entityType: string;
  entityId: Types.ObjectId;
  entityCode?: string;
  action: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName?: string;
  actorRole?: string;
  reason?: string;
  timestamp: Date;
}

const b2bPromotionAuditLogSchema = new Schema<IB2BPromotionAuditLog>(
  {
    entityType: { type: String, required: true, index: true },
    entityId: { type: Schema.Types.ObjectId, required: true, index: true },
    entityCode: String,
    action: { type: String, required: true },
    previousState: Schema.Types.Mixed,
    newState: Schema.Types.Mixed,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    actorRole: String,
    reason: String,
    timestamp: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

export const B2BPromotionAuditLog = mongoose.model<IB2BPromotionAuditLog>(
  'B2BPromotionAuditLog',
  b2bPromotionAuditLogSchema
);

export interface IB2BPromotionGlobalSettings extends Document {
  key: string;
  allowCouponWithBulkDiscounts: boolean;
  allowCouponWithCategoryOffers: boolean;
  allowFlashSaleWithCoupon: boolean;
  allowStackWithContractPricing: boolean;
  maxCombinedB2BDiscountPct: number;
  autoLifecycleSyncEnabled: boolean;
  defaultPriorityOrder: string[];
  updatedBy?: Types.ObjectId;
}

const b2bPromotionGlobalSettingsSchema = new Schema<IB2BPromotionGlobalSettings>(
  {
    key: { type: String, default: 'default', unique: true },
    allowCouponWithBulkDiscounts: { type: Boolean, default: true },
    allowCouponWithCategoryOffers: { type: Boolean, default: true },
    allowFlashSaleWithCoupon: { type: Boolean, default: false },
    allowStackWithContractPricing: { type: Boolean, default: false },
    maxCombinedB2BDiscountPct: { type: Number, default: 50, min: 1, max: 100 },
    autoLifecycleSyncEnabled: { type: Boolean, default: true },
    defaultPriorityOrder: {
      type: [String],
      default: ['flash_sale', 'product_promotion', 'bulk_discount', 'retailer_offer', 'category_offer', 'wholesale_coupon'],
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const B2BPromotionGlobalSettings = mongoose.model<IB2BPromotionGlobalSettings>(
  'B2BPromotionGlobalSettings',
  b2bPromotionGlobalSettingsSchema
);

// 10. Per-Wholesaler Minimum Order Condition Rules (AND/OR combinable)
export interface IWholesalerMinOrderCondition extends Document {
  code: string;
  wholesalerId: Types.ObjectId;
  name: string;
  nameHi?: string;
  description?: string;
  conditionOperator: 'AND' | 'OR';
  minOrderValuePaise: number;
  minProductQty: number;
  minCategoryQty: number;
  minDistinctProducts: number;
  selectedProductIds: Types.ObjectId[];
  selectedCategoryIds: Types.ObjectId[];
  retailerIds: Types.ObjectId[];
  firstOrderOnly: boolean;
  minPriorOrdersCount: number;
  linkedPromotionCode?: string;
  isActive: boolean;
  createdBy?: Types.ObjectId;
}

const wholesalerMinOrderConditionSchema = new Schema<IWholesalerMinOrderCondition>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    conditionOperator: { type: String, enum: ['AND', 'OR'], default: 'AND' },
    minOrderValuePaise: { type: Number, default: 0, min: 0 },
    minProductQty: { type: Number, default: 0, min: 0 },
    minCategoryQty: { type: Number, default: 0, min: 0 },
    minDistinctProducts: { type: Number, default: 0, min: 0 },
    selectedProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    selectedCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    retailerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    firstOrderOnly: { type: Boolean, default: false },
    minPriorOrdersCount: { type: Number, default: 0, min: 0 },
    linkedPromotionCode: String,
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerMinOrderCondition = mongoose.model<IWholesalerMinOrderCondition>(
  'WholesalerMinOrderCondition',
  wholesalerMinOrderConditionSchema
);

// 11. Per-Wholesaler Promotion Stacking, Precedence & Notification Settings
export interface IWholesalerPromotionSettings extends Document {
  wholesalerId: Types.ObjectId;
  allowCouponWithBulkDiscounts: boolean;
  allowCouponWithCategoryOffers: boolean;
  allowFlashSaleWithCoupon: boolean;
  allowStackWithContractPricing: boolean;
  maxCombinedDiscountPct: number;
  autoLifecycleSyncEnabled: boolean;
  notifyRetailersOnLaunch: boolean;
  defaultPriorityOrder: string[];
  updatedBy?: Types.ObjectId;
}

const wholesalerPromotionSettingsSchema = new Schema<IWholesalerPromotionSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true, index: true },
    allowCouponWithBulkDiscounts: { type: Boolean, default: false },
    allowCouponWithCategoryOffers: { type: Boolean, default: false },
    allowFlashSaleWithCoupon: { type: Boolean, default: false },
    allowStackWithContractPricing: { type: Boolean, default: false },
    maxCombinedDiscountPct: { type: Number, default: 50, min: 1, max: 100 },
    autoLifecycleSyncEnabled: { type: Boolean, default: true },
    notifyRetailersOnLaunch: { type: Boolean, default: true },
    defaultPriorityOrder: {
      type: [String],
      default: ['flash_sale', 'product_promotion', 'bulk_discount', 'retailer_offer', 'category_offer', 'wholesale_coupon'],
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerPromotionSettings = mongoose.model<IWholesalerPromotionSettings>(
  'WholesalerPromotionSettings',
  wholesalerPromotionSettingsSchema
);
