import mongoose, { Document, Schema, Types } from 'mongoose';

export const HOMEPAGE_SECTION_KEYS = [
  'hero_banners',
  'categories',
  'popular_brands',
  'featured_products',
  'nearby_shops',
  'best_selling',
  'special_offers',
  'flash_sales',
  'recently_purchased',
  'recommended',
] as const;

export type HomepageSectionKey = (typeof HOMEPAGE_SECTION_KEYS)[number];

export interface IHomepageSectionSnapshot {
  isEnabled: boolean;
  title: string;
  titleHi: string;
  subtitle: string;
  subtitleHi: string;
  itemLimit: number;
  rankingMethod?: 'units_sold' | 'revenue' | 'rating' | 'featured' | 'personalized';
  bestSellerDays?: number;
  visibilityRule: 'all' | 'authenticated' | 'guest';
  targetPincodes: string[];
  targetCities: string[];
  startsAt?: Date | null;
  endsAt?: Date | null;
  customConfig?: Record<string, unknown>;
}

export interface IHomepageSectionConfig extends Document {
  key: HomepageSectionKey;
  displayOrder: number;
  draftOrder: number;
  isPublished: boolean;
  isEnabled: boolean;
  title: string;
  titleHi: string;
  subtitle: string;
  subtitleHi: string;
  itemLimit: number;
  rankingMethod?: 'units_sold' | 'revenue' | 'rating' | 'featured' | 'personalized';
  bestSellerDays?: number;
  visibilityRule: 'all' | 'authenticated' | 'guest';
  targetPincodes: string[];
  targetCities: string[];
  startsAt?: Date | null;
  endsAt?: Date | null;
  customConfig?: Record<string, unknown>;
  draft: IHomepageSectionSnapshot;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const snapshotSchemaFields = {
  isEnabled: { type: Boolean, default: true },
  title: { type: String, required: true, trim: true },
  titleHi: { type: String, default: '', trim: true },
  subtitle: { type: String, default: '', trim: true },
  subtitleHi: { type: String, default: '', trim: true },
  itemLimit: { type: Number, default: 8, min: 1, max: 32 },
  rankingMethod: {
    type: String,
    enum: ['units_sold', 'revenue', 'rating', 'featured', 'personalized'] as const,
    default: 'featured' as const,
  },
  bestSellerDays: { type: Number, default: 30, min: 1, max: 365 },
  visibilityRule: {
    type: String,
    enum: ['all', 'authenticated', 'guest'] as const,
    default: 'all' as const,
  },
  targetPincodes: { type: [String], default: [] },
  targetCities: { type: [String], default: [] },
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  customConfig: { type: Schema.Types.Mixed, default: {} },
};

const homepageSectionConfigSchema = new Schema<IHomepageSectionConfig>(
  {
    key: { type: String, enum: HOMEPAGE_SECTION_KEYS, required: true, unique: true, index: true },
    displayOrder: { type: Number, default: 0, index: true },
    draftOrder: { type: Number, default: 0 },
    isPublished: { type: Boolean, default: true },
    ...snapshotSchemaFields,
    draft: {
      type: new Schema(snapshotSchemaFields, { _id: false }),
      required: true,
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const HomepageSectionConfig = mongoose.model<IHomepageSectionConfig>(
  'HomepageSectionConfig',
  homepageSectionConfigSchema
);

export interface IHomepageConfig extends Document {
  configKey: string;
  sectionLayoutOrder: HomepageSectionKey[];
  draftLayoutOrder: HomepageSectionKey[];
  hasUnpublishedChanges: boolean;
  lastDraftSavedAt?: Date;
  lastPublishedAt?: Date;
  lastPublishedBy?: Types.ObjectId;
  lastPublishedByName?: string;
  defaultGuestPincode: string;
  enableGuestCart: boolean;
  enableAnalyticsTracking: boolean;
  autoRefreshSeconds: number;
  defaultRankingWindowDays: number;
  heroAutoRotateMs: number;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const homepageConfigSchema = new Schema<IHomepageConfig>(
  {
    configKey: { type: String, default: 'default', unique: true },
    sectionLayoutOrder: { type: [String], default: [...HOMEPAGE_SECTION_KEYS] },
    draftLayoutOrder: { type: [String], default: [...HOMEPAGE_SECTION_KEYS] },
    hasUnpublishedChanges: { type: Boolean, default: false },
    lastDraftSavedAt: Date,
    lastPublishedAt: { type: Date, default: Date.now },
    lastPublishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    lastPublishedByName: String,
    defaultGuestPincode: { type: String, default: '462001' },
    enableGuestCart: { type: Boolean, default: true },
    enableAnalyticsTracking: { type: Boolean, default: true },
    autoRefreshSeconds: { type: Number, default: 30, min: 5, max: 300 },
    defaultRankingWindowDays: { type: Number, default: 30, min: 1, max: 365 },
    heroAutoRotateMs: { type: Number, default: 5000, min: 2000, max: 20000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const HomepageConfig = mongoose.model<IHomepageConfig>('HomepageConfig', homepageConfigSchema);

export interface IHomepageActivityLog extends Document {
  logRef: string;
  action: string;
  sectionKey?: string;
  summary: string;
  changes?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName: string;
  ipAddress?: string;
}

const homepageActivityLogSchema = new Schema<IHomepageActivityLog>(
  {
    logRef: { type: String, required: true, unique: true, index: true },
    action: { type: String, required: true, index: true },
    sectionKey: { type: String, index: true },
    summary: { type: String, required: true },
    changes: Schema.Types.Mixed,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true, default: 'Admin' },
    ipAddress: String,
  },
  { timestamps: true }
);
homepageActivityLogSchema.index({ createdAt: -1 });

export const HomepageActivityLog = mongoose.model<IHomepageActivityLog>(
  'HomepageActivityLog',
  homepageActivityLogSchema
);

export interface IHomepageAnalyticsEvent extends Document {
  eventType: 'homepage_view' | 'banner_impression' | 'banner_click' | 'product_click' | 'add_to_cart' | 'shop_click';
  sectionKey?: string;
  entityType?: 'banner' | 'product' | 'category' | 'brand' | 'shop' | 'flash_sale' | 'offer';
  entityId?: string;
  pincode?: string;
  userId?: Types.ObjectId;
  sessionId?: string;
}

const homepageAnalyticsEventSchema = new Schema<IHomepageAnalyticsEvent>(
  {
    eventType: {
      type: String,
      enum: ['homepage_view', 'banner_impression', 'banner_click', 'product_click', 'add_to_cart', 'shop_click'],
      required: true,
      index: true,
    },
    sectionKey: { type: String, index: true },
    entityType: {
      type: String,
      enum: ['banner', 'product', 'category', 'brand', 'shop', 'flash_sale', 'offer'],
    },
    entityId: { type: String, index: true },
    pincode: { type: String, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    sessionId: { type: String, trim: true },
  },
  { timestamps: true }
);
homepageAnalyticsEventSchema.index({ createdAt: -1, eventType: 1 });

export const HomepageAnalyticsEvent = mongoose.model<IHomepageAnalyticsEvent>(
  'HomepageAnalyticsEvent',
  homepageAnalyticsEventSchema
);
