import mongoose, { Document, Schema, Types } from 'mongoose';

// 1. Hierarchical Location & Delivery Zone Master (Country -> State -> City -> Area -> Delivery Zone)
export interface ILocationNode extends Document {
  level: 'country' | 'state' | 'city' | 'area' | 'zone';
  code: string;
  name: string;
  nameHi?: string;
  country: string;
  state?: string;
  city?: string;
  areaName?: string;
  zoneName?: string;
  pincodes: string[];
  deliveryChargePaise: number;
  minOrderPaise: number;
  isActive: boolean;
}

const locationNodeSchema = new Schema<ILocationNode>(
  {
    level: { type: String, enum: ['country', 'state', 'city', 'area', 'zone'], required: true, index: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, trim: true },
    country: { type: String, default: 'India', trim: true },
    state: { type: String, trim: true },
    city: { type: String, trim: true },
    areaName: { type: String, trim: true },
    zoneName: { type: String, trim: true },
    pincodes: { type: [String], default: [], index: true },
    deliveryChargePaise: { type: Number, default: 0, min: 0 },
    minOrderPaise: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const LocationNode = mongoose.model<ILocationNode>('LocationNode', locationNodeSchema);

// 2. Master Catalogue Taxonomy (Subcategories, Brands, Attributes, Units, Packaging Types)
export interface ICatalogTaxonomy extends Document {
  kind: 'brand' | 'attribute' | 'unit' | 'packaging';
  code: string;
  name: string;
  nameHi?: string;
  metadata?: Record<string, unknown>;
  isActive: boolean;
}

const catalogTaxonomySchema = new Schema<ICatalogTaxonomy>(
  {
    kind: { type: String, enum: ['brand', 'attribute', 'unit', 'packaging'], required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, trim: true },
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
