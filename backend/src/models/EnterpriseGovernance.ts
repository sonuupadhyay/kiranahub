import mongoose, { Document, Schema, Types } from 'mongoose';

// 1. Hierarchical Location & Delivery Zone Master (Country -> State -> City -> Area -> Delivery Zone -> Serviceability)
export type LocationLevel = 'country' | 'state' | 'city' | 'area' | 'zone' | 'serviceability';

export interface ILocationNode extends Document {
  level: LocationLevel;
  code: string;
  name: string;
  nameHi?: string;
  parentId?: Types.ObjectId;
  country: string;
  iso2?: string;
  iso3?: string;
  dialCode?: string;
  currency?: string;
  currencySymbol?: string;
  timezone?: string;
  state?: string;
  city?: string;
  district?: string;
  cityType?: 'metro' | 'tier_1' | 'tier_2' | 'tier_3' | 'town' | 'rural';
  population?: number;
  areaName?: string;
  zoneName?: string;
  description?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  polygonGeoJson?: unknown;
  pincodes: string[];
  deliveryChargePaise: number;
  expressDeliveryChargePaise?: number;
  freeDeliveryAbovePaise?: number;
  minOrderPaise: number;
  estimatedDeliveryMins?: number;
  operatingDays?: string[];
  operatingHours?: { open: string; close: string };
  b2cAvailable?: boolean;
  b2bAvailable?: boolean;
  pickupAvailable?: boolean;
  homeDeliveryAvailable?: boolean;
  priority?: number;
  assignedDeliveryPartnerIds?: Types.ObjectId[];
  assignedShopIds?: Types.ObjectId[];
  assignedWholesalerIds?: Types.ObjectId[];
  expiryDate?: Date;
  isActive: boolean;
}

const locationNodeSchema = new Schema<ILocationNode>(
  {
    level: { type: String, enum: ['country', 'state', 'city', 'area', 'zone', 'serviceability'], required: true, index: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, trim: true },
    parentId: { type: Schema.Types.ObjectId, ref: 'LocationNode', index: true },
    country: { type: String, default: 'India', trim: true },
    iso2: { type: String, uppercase: true, trim: true },
    iso3: { type: String, uppercase: true, trim: true },
    dialCode: { type: String, trim: true },
    currency: { type: String, uppercase: true, trim: true, default: 'INR' },
    currencySymbol: { type: String, default: '₹' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    state: { type: String, trim: true },
    city: { type: String, trim: true },
    district: { type: String, trim: true },
    cityType: { type: String, enum: ['metro', 'tier_1', 'tier_2', 'tier_3', 'town', 'rural'], default: 'tier_2' },
    population: { type: Number, min: 0 },
    areaName: { type: String, trim: true },
    zoneName: { type: String, trim: true },
    description: { type: String, trim: true },
    lat: { type: Number },
    lng: { type: Number },
    radiusKm: { type: Number, default: 6, min: 0 },
    polygonGeoJson: { type: Schema.Types.Mixed },
    pincodes: { type: [String], default: [], index: true },
    deliveryChargePaise: { type: Number, default: 0, min: 0 },
    expressDeliveryChargePaise: { type: Number, default: 0, min: 0 },
    freeDeliveryAbovePaise: { type: Number, default: 39900, min: 0 },
    minOrderPaise: { type: Number, default: 0, min: 0 },
    estimatedDeliveryMins: { type: Number, default: 25, min: 1 },
    operatingDays: { type: [String], default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
    operatingHours: {
      open: { type: String, default: '06:00' },
      close: { type: String, default: '23:00' },
    },
    b2cAvailable: { type: Boolean, default: true },
    b2bAvailable: { type: Boolean, default: true },
    pickupAvailable: { type: Boolean, default: true },
    homeDeliveryAvailable: { type: Boolean, default: true },
    priority: { type: Number, default: 10 },
    assignedDeliveryPartnerIds: [{ type: Schema.Types.ObjectId, ref: 'DeliveryPartner' }],
    assignedShopIds: [{ type: Schema.Types.ObjectId, ref: 'Shop' }],
    assignedWholesalerIds: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }],
    expiryDate: Date,
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
locationNodeSchema.index({ level: 1, country: 1, state: 1, city: 1 });

export const LocationNode = mongoose.model<ILocationNode>('LocationNode', locationNodeSchema);

// 2. Master Catalogue Taxonomy (Brands, Attributes, Units, Packaging Types)
export interface ICatalogTaxonomy extends Document {
  kind: 'brand' | 'attribute' | 'unit' | 'packaging';
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  logoUrl?: string;
  assignedCategoryIds?: Types.ObjectId[];
  metadata?: Record<string, unknown>;
  isActive: boolean;
}

const catalogTaxonomySchema = new Schema<ICatalogTaxonomy>(
  {
    kind: { type: String, enum: ['brand', 'attribute', 'unit', 'packaging'], required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, trim: true },
    description: { type: String, trim: true },
    logoUrl: String,
    assignedCategoryIds: [{ type: Schema.Types.ObjectId, ref: 'Category' }],
    metadata: { type: Schema.Types.Mixed, default: {} },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
catalogTaxonomySchema.index({ kind: 1, code: 1 }, { unique: true });

export const CatalogTaxonomy = mongoose.model<ICatalogTaxonomy>('CatalogTaxonomy', catalogTaxonomySchema);

// 3. Dedicated B2C vs B2B Promotions, Flash Sales, Banners, Referrals & Loyalty Campaigns
export interface IPromotionCampaign extends Document {
  code: string;
  title: string;
  titleHi?: string;
  channel: 'b2c' | 'b2b';
  campaignType: 'discount_rule' | 'flash_sale' | 'banner' | 'referral' | 'loyalty' | 'product_offer' | 'category_offer';
  discountType: 'percentage' | 'flat';
  discountValue: number; // bps if percentage, paise if flat
  minOrderPaise: number;
  maxDiscountPaise?: number;
  usageLimit: number;
  usedCount: number;
  targetPincodes: string[];
  targetCategoryId?: Types.ObjectId;
  targetProductId?: Types.ObjectId;
  targetSellerId?: Types.ObjectId;
  bannerImageUrl?: string;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
}

const promotionCampaignSchema = new Schema<IPromotionCampaign>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true },
    titleHi: { type: String, trim: true },
    channel: { type: String, enum: ['b2c', 'b2b'], required: true, index: true },
    campaignType: {
      type: String,
      enum: ['discount_rule', 'flash_sale', 'banner', 'referral', 'loyalty', 'product_offer', 'category_offer'],
      default: 'discount_rule',
    },
    discountType: { type: String, enum: ['percentage', 'flat'], default: 'percentage' },
    discountValue: { type: Number, required: true, min: 0 },
    minOrderPaise: { type: Number, default: 0 },
    maxDiscountPaise: { type: Number },
    usageLimit: { type: Number, default: 1000 },
    usedCount: { type: Number, default: 0 },
    targetPincodes: { type: [String], default: [] },
    targetCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    targetProductId: { type: Schema.Types.ObjectId, ref: 'Product' },
    targetSellerId: { type: Schema.Types.ObjectId },
    bannerImageUrl: String,
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const PromotionCampaign = mongoose.model<IPromotionCampaign>('PromotionCampaign', promotionCampaignSchema);

// 4. Legal & Agreement Management
export interface IAgreementTemplate extends Document {
  code: string;
  agreementType: 'retailer' | 'wholesaler' | 'lender' | 'platform' | 'commission';
  title: string;
  titleHi?: string;
  body: string;
  bodyHi?: string;
  version: number;
  effectiveFrom: Date;
  expiresAt?: Date;
  isActive: boolean;
}

const agreementTemplateSchema = new Schema<IAgreementTemplate>(
  {
    code: { type: String, required: true, uppercase: true, trim: true },
    agreementType: { type: String, enum: ['retailer', 'wholesaler', 'lender', 'platform', 'commission'], required: true, index: true },
    title: { type: String, required: true },
    titleHi: String,
    body: { type: String, required: true },
    bodyHi: String,
    version: { type: Number, default: 1 },
    effectiveFrom: { type: Date, default: Date.now },
    expiresAt: Date,
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
agreementTemplateSchema.index({ code: 1, version: 1 }, { unique: true });

export const AgreementTemplate = mongoose.model<IAgreementTemplate>('AgreementTemplate', agreementTemplateSchema);

export interface ISignedAgreement extends Document {
  templateId: Types.ObjectId;
  agreementType: 'retailer' | 'wholesaler' | 'lender' | 'platform' | 'commission';
  partyType: 'shop' | 'wholesaler' | 'lender' | 'business_buyer' | 'user';
  partyId: Types.ObjectId;
  partyName: string;
  templateVersion: number;
  status: 'pending' | 'signed' | 'expired' | 'revoked';
  signedAt?: Date;
  expiresAt?: Date;
  acceptedIp?: string;
  acceptedByUserId?: Types.ObjectId;
  auditNotes?: string;
}

const signedAgreementSchema = new Schema<ISignedAgreement>(
  {
    templateId: { type: Schema.Types.ObjectId, ref: 'AgreementTemplate', required: true, index: true },
    agreementType: { type: String, enum: ['retailer', 'wholesaler', 'lender', 'platform', 'commission'], required: true },
    partyType: { type: String, enum: ['shop', 'wholesaler', 'lender', 'business_buyer', 'user'], required: true },
    partyId: { type: Schema.Types.ObjectId, required: true, index: true },
    partyName: { type: String, required: true },
    templateVersion: { type: Number, required: true },
    status: { type: String, enum: ['pending', 'signed', 'expired', 'revoked'], default: 'pending', index: true },
    signedAt: Date,
    expiresAt: Date,
    acceptedIp: String,
    acceptedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    auditNotes: String,
  },
  { timestamps: true }
);

export const SignedAgreement = mongoose.model<ISignedAgreement>('SignedAgreement', signedAgreementSchema);
