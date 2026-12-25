import mongoose, { Document, Schema, Types } from 'mongoose';
import type { PromotionLifecycleStatus } from './Platform.js';

const LIFECYCLE_ENUM = [
  'draft',
  'scheduled',
  'active',
  'paused',
  'expired',
  'completed',
  'cancelled',
  'archived',
] as const;

// 1. Coupon Redemption Ledger (prevents duplicate & exceeds-limit redemptions)
export interface ICouponRedemption extends Document {
  couponId: Types.ObjectId;
  couponCode: string;
  customerId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  orderAmountPaise: number;
  discountPaise: number;
  pincode?: string;
  status: 'applied' | 'reversed';
  redeemedAt: Date;
  reversedAt?: Date;
}

const couponRedemptionSchema = new Schema<ICouponRedemption>(
  {
    couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true, index: true },
    couponCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    orderAmountPaise: { type: Number, required: true, min: 0 },
    discountPaise: { type: Number, required: true, min: 0 },
    pincode: { type: String, trim: true },
    status: { type: String, enum: ['applied', 'reversed'], default: 'applied', index: true },
    redeemedAt: { type: Date, default: Date.now },
    reversedAt: Date,
  },
  { timestamps: true }
);
couponRedemptionSchema.index({ couponId: 1, orderId: 1 }, { unique: true });

export const CouponRedemption = mongoose.model<ICouponRedemption>('CouponRedemption', couponRedemptionSchema);

// 2. Dynamic Discount Rules Engine
export interface IDiscountRule extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  ruleType:
    | 'cart_value'
    | 'product'
    | 'category'
    | 'brand'
    | 'first_order'
    | 'customer_segment'
    | 'pincode'
    | 'quantity'
    | 'time_window';
  discountType: 'flat' | 'percentage';
  discountValue: number; // paise if flat, bps if percentage (1000 = 10%)
  maxDiscountPaise?: number;
  minCartPaise: number;
  minQuantity: number;
  targetProductIds: Types.ObjectId[];
  targetCategoryIds: Types.ObjectId[];
  targetBrands: string[];
  excludedProductIds: Types.ObjectId[];
  excludedCategoryIds: Types.ObjectId[];
  customerSegment: 'all' | 'new' | 'existing' | 'vip' | 'returning' | 'selected_customers';
  targetCustomerIds: Types.ObjectId[];
  targetPincodes: string[];
  targetCities: string[];
  timeWindow?: {
    startHour?: number;
    endHour?: number;
    daysOfWeek?: number[];
  };
  priority: number;
  stackable: boolean;
  stackWithCoupon: boolean;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  usedCount: number;
  totalDiscountGivenPaise: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const discountRuleSchema = new Schema<IDiscountRule>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, trim: true },
    description: String,
    descriptionHi: String,
    ruleType: {
      type: String,
      enum: ['cart_value', 'product', 'category', 'brand', 'first_order', 'customer_segment', 'pincode', 'quantity', 'time_window'],
      default: 'cart_value',
      index: true,
    },
    discountType: { type: String, enum: ['flat', 'percentage'], required: true },
    discountValue: { type: Number, required: true, min: 1 },
    maxDiscountPaise: Number,
    minCartPaise: { type: Number, default: 0, min: 0 },
    minQuantity: { type: Number, default: 1, min: 1 },
    targetProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    targetCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    targetBrands: { type: [String], default: [] },
    excludedProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    excludedCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    customerSegment: {
      type: String,
      enum: ['all', 'new', 'existing', 'vip', 'returning', 'selected_customers'],
      default: 'all',
    },
    targetCustomerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    timeWindow: {
      startHour: Number,
      endHour: Number,
      daysOfWeek: [Number],
    },
    priority: { type: Number, default: 100, index: true },
    stackable: { type: Boolean, default: false },
    stackWithCoupon: { type: Boolean, default: true },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    usedCount: { type: Number, default: 0 },
    totalDiscountGivenPaise: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const DiscountRule = mongoose.model<IDiscountRule>('DiscountRule', discountRuleSchema);

// 3. Flash Sales & Atomic Flash Sale Product Inventory
export interface IFlashSale extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  bannerImageUrl?: string;
  targetCategoryIds: Types.ObjectId[];
  targetPincodes: string[];
  targetCities: string[];
  customerSegment: string;
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  priority: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const flashSaleSchema = new Schema<IFlashSale>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    descriptionHi: String,
    bannerImageUrl: String,
    targetCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    customerSegment: { type: String, default: 'all' },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: LIFECYCLE_ENUM, default: 'scheduled', index: true },
    isActive: { type: Boolean, default: false, index: true },
    priority: { type: Number, default: 10 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const FlashSale = mongoose.model<IFlashSale>('FlashSale', flashSaleSchema);

export interface IFlashSaleProduct extends Document {
  flashSaleId: Types.ObjectId;
  productId: Types.ObjectId;
  categoryId?: Types.ObjectId;
  sellerId?: Types.ObjectId;
  originalPricePaise: number;
  promotionalPricePaise: number;
  discountType: 'flat' | 'percentage' | 'fixed_price';
  discountValue: number;
  maxDiscountPaise?: number;
  totalPromoQty: number;
  remainingPromoQty: number;
  soldQty: number;
  perCustomerLimit: number;
  isActive: boolean;
}

const flashSaleProductSchema = new Schema<IFlashSaleProduct>(
  {
    flashSaleId: { type: Schema.Types.ObjectId, ref: 'FlashSale', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    sellerId: { type: Schema.Types.ObjectId },
    originalPricePaise: { type: Number, required: true, min: 0 },
    promotionalPricePaise: { type: Number, required: true, min: 0 },
    discountType: { type: String, enum: ['flat', 'percentage', 'fixed_price'], default: 'fixed_price' },
    discountValue: { type: Number, default: 0, min: 0 },
    maxDiscountPaise: Number,
    totalPromoQty: { type: Number, required: true, min: 1 },
    remainingPromoQty: { type: Number, required: true, min: 0 },
    soldQty: { type: Number, default: 0, min: 0 },
    perCustomerLimit: { type: Number, default: 5, min: 1 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
flashSaleProductSchema.index({ flashSaleId: 1, productId: 1 }, { unique: true });

export const FlashSaleProduct = mongoose.model<IFlashSaleProduct>('FlashSaleProduct', flashSaleProductSchema);

// 4. Promotional Banners
export interface IPromotionalBanner extends Document {
  code: string;
  title: string;
  titleHi?: string;
  subtitle?: string;
  subtitleHi?: string;
  description?: string;
  desktopImageUrl: string;
  mobileImageUrl?: string;
  thumbnailUrl?: string;
  ctaText?: string;
  ctaTextHi?: string;
  ctaDestination: string;
  linkedProductId?: Types.ObjectId;
  linkedCategoryId?: Types.ObjectId;
  linkedPromotionId?: Types.ObjectId;
  linkedCouponCode?: string;
  displayPosition: 'hero' | 'top_strip' | 'mid_banner' | 'category_spotlight' | 'flash_section' | 'checkout_banner';
  displayPriority: number;
  customerSegment: string;
  targetPincodes: string[];
  targetCities: string[];
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  impressions: number;
  clicks: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const promotionalBannerSchema = new Schema<IPromotionalBanner>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true },
    titleHi: String,
    subtitle: String,
    subtitleHi: String,
    description: String,
    desktopImageUrl: { type: String, required: true },
    mobileImageUrl: String,
    thumbnailUrl: String,
    ctaText: { type: String, default: 'Shop Now' },
    ctaTextHi: { type: String, default: 'अभी खरीदें' },
    ctaDestination: { type: String, default: '/marketplace' },
    linkedProductId: { type: Schema.Types.ObjectId, ref: 'Product' },
    linkedCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    linkedPromotionId: { type: Schema.Types.ObjectId, ref: 'PromotionCampaign' },
    linkedCouponCode: String,
    displayPosition: {
      type: String,
      enum: ['hero', 'top_strip', 'mid_banner', 'category_spotlight', 'flash_section', 'checkout_banner'],
      default: 'hero',
      index: true,
    },
    displayPriority: { type: Number, default: 100 },
    customerSegment: { type: String, default: 'all' },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const PromotionalBanner = mongoose.model<IPromotionalBanner>('PromotionalBanner', promotionalBannerSchema);

// 5. Referral Campaigns, Referral Codes & Referral Transactions
export interface IReferralCampaign extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  rewardType: 'wallet_credit' | 'loyalty_points' | 'coupon';
  rewardValueType: 'flat' | 'percentage';
  referrerRewardValue: number;
  referredRewardValue: number;
  maxRewardPaise?: number;
  minQualifyingOrderPaise: number;
  qualifyingAction: 'first_delivered_order' | 'first_paid_order';
  maxReferralsPerCustomer: number;
  totalUsageLimit: number;
  usedCount: number;
  targetCustomerGroup: string;
  targetPincodes: string[];
  targetCities: string[];
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const referralCampaignSchema = new Schema<IReferralCampaign>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    descriptionHi: String,
    rewardType: { type: String, enum: ['wallet_credit', 'loyalty_points', 'coupon'], default: 'wallet_credit' },
    rewardValueType: { type: String, enum: ['flat', 'percentage'], default: 'flat' },
    referrerRewardValue: { type: Number, required: true, min: 0 },
    referredRewardValue: { type: Number, required: true, min: 0 },
    maxRewardPaise: Number,
    minQualifyingOrderPaise: { type: Number, default: 29900, min: 0 },
    qualifyingAction: { type: String, enum: ['first_delivered_order', 'first_paid_order'], default: 'first_delivered_order' },
    maxReferralsPerCustomer: { type: Number, default: 25, min: 1 },
    totalUsageLimit: { type: Number, default: 5000, min: 1 },
    usedCount: { type: Number, default: 0 },
    targetCustomerGroup: { type: String, default: 'all' },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const ReferralCampaign = mongoose.model<IReferralCampaign>('ReferralCampaign', referralCampaignSchema);

export interface IReferralCode extends Document {
  campaignId?: Types.ObjectId;
  customerId: Types.ObjectId;
  code: string;
  usesCount: number;
  totalEarnedPaise: number;
  isActive: boolean;
}

const referralCodeSchema = new Schema<IReferralCode>(
  {
    campaignId: { type: Schema.Types.ObjectId, ref: 'ReferralCampaign' },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    usesCount: { type: Number, default: 0 },
    totalEarnedPaise: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const ReferralCode = mongoose.model<IReferralCode>('ReferralCode', referralCodeSchema);

export interface IReferralTransaction extends Document {
  campaignId: Types.ObjectId;
  referralCode: string;
  referrerId: Types.ObjectId;
  referredCustomerId: Types.ObjectId;
  qualifyingOrderId?: Types.ObjectId;
  qualifyingOrderNumber?: string;
  orderAmountPaise?: number;
  referrerRewardPaise: number;
  referredRewardPaise: number;
  referrerRewardPoints: number;
  referredRewardPoints: number;
  status: 'registered' | 'pending_qualification' | 'qualified' | 'rewarded' | 'reversed' | 'rejected';
  rewardWalletTxnId?: Types.ObjectId;
  referredWalletTxnId?: Types.ObjectId;
  notes?: string;
  rewardedAt?: Date;
  reversedAt?: Date;
}

const referralTransactionSchema = new Schema<IReferralTransaction>(
  {
    campaignId: { type: Schema.Types.ObjectId, ref: 'ReferralCampaign', required: true, index: true },
    referralCode: { type: String, required: true, uppercase: true, trim: true },
    referrerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    referredCustomerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    qualifyingOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    qualifyingOrderNumber: String,
    orderAmountPaise: Number,
    referrerRewardPaise: { type: Number, default: 0 },
    referredRewardPaise: { type: Number, default: 0 },
    referrerRewardPoints: { type: Number, default: 0 },
    referredRewardPoints: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['registered', 'pending_qualification', 'qualified', 'rewarded', 'reversed', 'rejected'],
      default: 'registered',
      index: true,
    },
    rewardWalletTxnId: { type: Schema.Types.ObjectId, ref: 'WalletTransaction' },
    referredWalletTxnId: { type: Schema.Types.ObjectId, ref: 'WalletTransaction' },
    notes: String,
    rewardedAt: Date,
    reversedAt: Date,
  },
  { timestamps: true }
);
referralTransactionSchema.index({ campaignId: 1, referredCustomerId: 1 }, { unique: true });

export const ReferralTransaction = mongoose.model<IReferralTransaction>('ReferralTransaction', referralTransactionSchema);

// 6. Loyalty Campaigns, Auditable Accounts & Ledger Transactions
export interface ILoyaltyCampaign extends Document {
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  pointsPerPurchase: number;
  spendUnitPaise: number;
  minOrderPaise: number;
  pointValuePaise: number;
  bonusPoints: number;
  firstOrderBonusPoints: number;
  birthdayBonusPoints: number;
  tierThresholds: { silver: number; gold: number; platinum: number };
  expiryDays: number;
  minRedemptionPoints: number;
  maxRedemptionPerOrderPoints: number;
  customerSegment: string;
  targetPincodes: string[];
  targetCities: string[];
  startsAt: Date;
  endsAt: Date;
  lifecycleStatus: PromotionLifecycleStatus;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const loyaltyCampaignSchema = new Schema<ILoyaltyCampaign>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    descriptionHi: String,
    pointsPerPurchase: { type: Number, default: 1, min: 0 },
    spendUnitPaise: { type: Number, default: 10000, min: 100 },
    minOrderPaise: { type: Number, default: 10000, min: 0 },
    pointValuePaise: { type: Number, default: 100, min: 1 }, // default 1 pt = Rs 1 (100 paise)
    bonusPoints: { type: Number, default: 0, min: 0 },
    firstOrderBonusPoints: { type: Number, default: 0, min: 0 },
    birthdayBonusPoints: { type: Number, default: 0, min: 0 },
    tierThresholds: {
      silver: { type: Number, default: 500 },
      gold: { type: Number, default: 2000 },
      platinum: { type: Number, default: 5000 },
    },
    expiryDays: { type: Number, default: 365, min: 1 },
    minRedemptionPoints: { type: Number, default: 25, min: 1 },
    maxRedemptionPerOrderPoints: { type: Number, default: 500, min: 1 },
    customerSegment: { type: String, default: 'all' },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    lifecycleStatus: { type: String, enum: LIFECYCLE_ENUM, default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const LoyaltyCampaign = mongoose.model<ILoyaltyCampaign>('LoyaltyCampaign', loyaltyCampaignSchema);

export interface ILoyaltyAccount extends Document {
  customerId: Types.ObjectId;
  availablePoints: number;
  lifetimeEarnedPoints: number;
  lifetimeRedeemedPoints: number;
  expiredPoints: number;
  reversedPoints: number;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  lastActivityAt: Date;
}

const loyaltyAccountSchema = new Schema<ILoyaltyAccount>(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    availablePoints: { type: Number, default: 0, min: 0 },
    lifetimeEarnedPoints: { type: Number, default: 0, min: 0 },
    lifetimeRedeemedPoints: { type: Number, default: 0, min: 0 },
    expiredPoints: { type: Number, default: 0, min: 0 },
    reversedPoints: { type: Number, default: 0, min: 0 },
    tier: { type: String, enum: ['bronze', 'silver', 'gold', 'platinum'], default: 'bronze' },
    lastActivityAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const LoyaltyAccount = mongoose.model<ILoyaltyAccount>('LoyaltyAccount', loyaltyAccountSchema);

export interface ILoyaltyTransaction extends Document {
  accountId: Types.ObjectId;
  customerId: Types.ObjectId;
  campaignId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  type: 'earn' | 'bonus' | 'first_order_bonus' | 'redeem' | 'expire' | 'reverse' | 'adjust';
  points: number;
  balanceBefore: number;
  balanceAfter: number;
  valuePaise: number;
  description: string;
  expiresAt?: Date;
  idempotencyKey?: string;
  createdBy?: Types.ObjectId;
}

const loyaltyTransactionSchema = new Schema<ILoyaltyTransaction>(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'LoyaltyAccount', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'LoyaltyCampaign' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: String,
    type: {
      type: String,
      enum: ['earn', 'bonus', 'first_order_bonus', 'redeem', 'expire', 'reverse', 'adjust'],
      required: true,
    },
    points: { type: Number, required: true },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    valuePaise: { type: Number, default: 0 },
    description: { type: String, required: true },
    expiresAt: Date,
    idempotencyKey: { type: String, sparse: true, unique: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const LoyaltyTransaction = mongoose.model<ILoyaltyTransaction>('LoyaltyTransaction', loyaltyTransactionSchema);

// 7. Promotional Notifications
export interface IPromotionalNotification extends Document {
  code: string;
  campaignName: string;
  title: string;
  titleHi?: string;
  message: string;
  messageHi?: string;
  imageUrl?: string;
  ctaText?: string;
  ctaDestination?: string;
  linkedCouponCode?: string;
  linkedPromotionId?: Types.ObjectId;
  channels: ('push' | 'in_app' | 'sms' | 'email')[];
  targetCustomerGroup: string;
  selectedCustomerIds: Types.ObjectId[];
  targetPincodes: string[];
  targetCities: string[];
  scheduledAt?: Date;
  expiresAt?: Date;
  lifecycleStatus: 'draft' | 'scheduled' | 'sending' | 'sent' | 'partially_failed' | 'failed' | 'paused' | 'cancelled';
  sentAt?: Date;
  stats: {
    targetedCount: number;
    sentCount: number;
    deliveredCount: number;
    failedCount: number;
    openedCount: number;
    clickedCount: number;
  };
  providerResults: Array<{
    channel: string;
    status: 'delivered' | 'sandbox' | 'failed' | 'skipped';
    count: number;
    error?: string;
  }>;
  lastError?: string;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const promotionalNotificationSchema = new Schema<IPromotionalNotification>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    campaignName: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    titleHi: String,
    message: { type: String, required: true, trim: true },
    messageHi: String,
    imageUrl: String,
    ctaText: String,
    ctaDestination: String,
    linkedCouponCode: String,
    linkedPromotionId: { type: Schema.Types.ObjectId },
    channels: { type: [String], enum: ['push', 'in_app', 'sms', 'email'], default: ['in_app'] },
    targetCustomerGroup: { type: String, default: 'all' },
    selectedCustomerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    scheduledAt: Date,
    expiresAt: Date,
    lifecycleStatus: {
      type: String,
      enum: ['draft', 'scheduled', 'sending', 'sent', 'partially_failed', 'failed', 'paused', 'cancelled'],
      default: 'draft',
      index: true,
    },
    sentAt: Date,
    stats: {
      targetedCount: { type: Number, default: 0 },
      sentCount: { type: Number, default: 0 },
      deliveredCount: { type: Number, default: 0 },
      failedCount: { type: Number, default: 0 },
      openedCount: { type: Number, default: 0 },
      clickedCount: { type: Number, default: 0 },
    },
    providerResults: [
      {
        channel: String,
        status: { type: String, enum: ['delivered', 'sandbox', 'failed', 'skipped'] },
        count: { type: Number, default: 0 },
        error: String,
      },
    ],
    lastError: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const PromotionalNotification = mongoose.model<IPromotionalNotification>(
  'PromotionalNotification',
  promotionalNotificationSchema
);

// 8. Promotion Events, Audit Logs & Global Settings
export interface IPromotionEvent extends Document {
  entityType: 'coupon' | 'discount_rule' | 'flash_sale' | 'banner' | 'referral' | 'loyalty' | 'notification' | 'campaign';
  entityId: Types.ObjectId;
  code?: string;
  eventType: 'impression' | 'click' | 'apply' | 'redeem' | 'conversion';
  customerId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  orderValuePaise?: number;
  discountPaise?: number;
  pincode?: string;
  metadata?: Record<string, unknown>;
}

const promotionEventSchema = new Schema<IPromotionEvent>(
  {
    entityType: {
      type: String,
      enum: ['coupon', 'discount_rule', 'flash_sale', 'banner', 'referral', 'loyalty', 'notification', 'campaign'],
      required: true,
      index: true,
    },
    entityId: { type: Schema.Types.ObjectId, required: true, index: true },
    code: String,
    eventType: { type: String, enum: ['impression', 'click', 'apply', 'redeem', 'conversion'], required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    orderValuePaise: { type: Number, default: 0 },
    discountPaise: { type: Number, default: 0 },
    pincode: String,
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const PromotionEvent = mongoose.model<IPromotionEvent>('PromotionEvent', promotionEventSchema);

export interface IPromotionAuditLog extends Document {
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

const promotionAuditLogSchema = new Schema<IPromotionAuditLog>(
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

export const PromotionAuditLog = mongoose.model<IPromotionAuditLog>('PromotionAuditLog', promotionAuditLogSchema);

export interface IPromotionGlobalSettings extends Document {
  key: string;
  allowCouponWithDiscountRules: boolean;
  maxStackableDiscountPct: number;
  autoLifecycleSyncEnabled: boolean;
  defaultPointValuePaise: number;
  defaultLoyaltyExpiryDays: number;
  defaultMaxReferralsPerCustomer: number;
  couponAttemptLimitPerMinute: number;
  allowFlashSaleWithCoupon: boolean;
  reverseLoyaltyOnCancelOrRefund: boolean;
  updatedBy?: Types.ObjectId;
}

const promotionGlobalSettingsSchema = new Schema<IPromotionGlobalSettings>(
  {
    key: { type: String, default: 'default', unique: true },
    allowCouponWithDiscountRules: { type: Boolean, default: true },
    maxStackableDiscountPct: { type: Number, default: 60, min: 1, max: 100 },
    autoLifecycleSyncEnabled: { type: Boolean, default: true },
    defaultPointValuePaise: { type: Number, default: 100, min: 1 },
    defaultLoyaltyExpiryDays: { type: Number, default: 365, min: 1 },
    defaultMaxReferralsPerCustomer: { type: Number, default: 25, min: 1 },
    couponAttemptLimitPerMinute: { type: Number, default: 15, min: 1 },
    allowFlashSaleWithCoupon: { type: Boolean, default: false },
    reverseLoyaltyOnCancelOrRefund: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const PromotionGlobalSettings = mongoose.model<IPromotionGlobalSettings>(
  'PromotionGlobalSettings',
  promotionGlobalSettingsSchema
);
