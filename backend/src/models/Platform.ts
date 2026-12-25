import mongoose, { Document, Schema, Types } from 'mongoose';

export type PromotionLifecycleStatus =
  | 'draft'
  | 'scheduled'
  | 'active'
  | 'paused'
  | 'expired'
  | 'completed'
  | 'cancelled'
  | 'archived';

export interface ICoupon extends Document {
  code: string;
  title: string;
  titleHi?: string;
  description: string;
  descriptionHi?: string;
  internalRef?: string;
  imageUrl?: string;
  scope: 'platform' | 'shop' | 'wholesaler';
  promotionType?: 'coupon' | 'discount_rule' | 'flash_sale' | 'referral' | 'loyalty';
  sellerId?: Types.ObjectId;
  discountType: 'percentage' | 'flat';
  discountValue: number; // bps if percentage (1000=10%), paise if flat
  maxDiscountPaise?: number;
  minOrderPaise: number;
  targetChannel?: 'b2c' | 'b2b' | 'both';
  targetPincodes?: string[];
  targetCities?: string[];
  targetCategoryId?: Types.ObjectId;
  applicableCategoryIds?: Types.ObjectId[];
  applicableProductIds?: Types.ObjectId[];
  excludedCategoryIds?: Types.ObjectId[];
  excludedProductIds?: Types.ObjectId[];
  applicablePaymentModes?: string[];
  customerTargeting?: {
    audience: 'all' | 'new' | 'existing' | 'selected_customers' | 'customer_groups' | 'pincode_customers';
    customerIds?: Types.ObjectId[];
    customerGroups?: string[];
    cities?: string[];
  };
  firstOrderOnly?: boolean;
  singleUse?: boolean;
  stackable?: boolean;
  priority?: number;
  perCustomerLimit?: number;
  validFrom: Date;
  validUntil: Date;
  usageLimit: number;
  usedCount: number;
  lifecycleStatus?: PromotionLifecycleStatus;
  isActive: boolean;
  archivedAt?: Date;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const couponSchema = new Schema<ICoupon>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true },
    titleHi: String,
    description: String,
    descriptionHi: String,
    internalRef: String,
    imageUrl: String,
    scope: { type: String, enum: ['platform', 'shop', 'wholesaler'], default: 'platform' },
    promotionType: {
      type: String,
      enum: ['coupon', 'discount_rule', 'flash_sale', 'referral', 'loyalty'],
      default: 'coupon',
    },
    sellerId: Schema.Types.ObjectId,
    discountType: { type: String, enum: ['percentage', 'flat'], required: true },
    discountValue: { type: Number, required: true, min: 1 },
    maxDiscountPaise: Number,
    minOrderPaise: { type: Number, default: 0 },
    targetChannel: { type: String, enum: ['b2c', 'b2b', 'both'], default: 'b2c' },
    targetPincodes: { type: [String], default: [] },
    targetCities: { type: [String], default: [] },
    targetCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    applicableCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    applicableProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    excludedCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    excludedProductIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    applicablePaymentModes: { type: [String], default: [] },
    customerTargeting: {
      audience: {
        type: String,
        enum: ['all', 'new', 'existing', 'selected_customers', 'customer_groups', 'pincode_customers'],
        default: 'all',
      },
      customerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
      customerGroups: { type: [String], default: [] },
      cities: { type: [String], default: [] },
    },
    firstOrderOnly: { type: Boolean, default: false },
    singleUse: { type: Boolean, default: false },
    stackable: { type: Boolean, default: false },
    priority: { type: Number, default: 100 },
    perCustomerLimit: { type: Number, default: 5, min: 1 },
    validFrom: { type: Date, default: Date.now },
    validUntil: { type: Date, required: true },
    usageLimit: { type: Number, default: 1000 },
    usedCount: { type: Number, default: 0 },
    lifecycleStatus: {
      type: String,
      enum: ['draft', 'scheduled', 'active', 'paused', 'expired', 'completed', 'cancelled', 'archived'],
      default: 'active',
      index: true,
    },
    isActive: { type: Boolean, default: true },
    archivedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const Coupon = mongoose.model<ICoupon>('Coupon', couponSchema);

export interface ISubscription extends Document {
  userId: Types.ObjectId;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  quantity: number;
  frequency: 'daily' | 'alternate_days' | 'weekly' | 'monthly';
  deliveryAddressId: Types.ObjectId;
  nextDeliveryDate: Date;
  status: 'active' | 'paused' | 'cancelled';
}

const subscriptionSchema = new Schema<ISubscription>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 1 },
    frequency: { type: String, enum: ['daily', 'alternate_days', 'weekly', 'monthly'], default: 'daily' },
    deliveryAddressId: { type: Schema.Types.ObjectId, ref: 'Address' },
    nextDeliveryDate: { type: Date, required: true },
    status: { type: String, enum: ['active', 'paused', 'cancelled'], default: 'active' },
  },
  { timestamps: true }
);

export const Subscription = mongoose.model<ISubscription>('Subscription', subscriptionSchema);

export interface IFamilyList extends Document {
  ownerId: Types.ObjectId;
  name: string;
  sharedWithMobiles: string[];
  items: {
    productId?: Types.ObjectId;
    name: string;
    quantity: number;
    unit: string;
    addedByName: string;
    isChecked: boolean;
  }[];
}

const familyListSchema = new Schema<IFamilyList>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, default: 'Monthly Family Groceries' },
    sharedWithMobiles: { type: [String], default: [] },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product' },
        name: { type: String, required: true },
        quantity: { type: Number, default: 1 },
        unit: { type: String, default: 'pack' },
        addedByName: String,
        isChecked: { type: Boolean, default: false },
      },
    ],
  },
  { timestamps: true }
);

export const FamilyList = mongoose.model<IFamilyList>('FamilyList', familyListSchema);

export interface IMonthlyBudget extends Document {
  userId: Types.ObjectId;
  monthKey: string; // e.g., "2026-12"
  budgetPaise: number;
}

const monthlyBudgetSchema = new Schema<IMonthlyBudget>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    monthKey: { type: String, required: true },
    budgetPaise: { type: Number, required: true, min: 0 },
  },
  { timestamps: true }
);
monthlyBudgetSchema.index({ userId: 1, monthKey: 1 }, { unique: true });

export const MonthlyBudget = mongoose.model<IMonthlyBudget>('MonthlyBudget', monthlyBudgetSchema);

export interface IReview extends Document {
  authorId: Types.ObjectId;
  targetType: 'product' | 'shop' | 'wholesaler';
  targetId: Types.ObjectId;
  orderId?: Types.ObjectId;
  rating: number;
  comment: string;
}

const reviewSchema = new Schema<IReview>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['product', 'shop', 'wholesaler'], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true },
  },
  { timestamps: true }
);

export const Review = mongoose.model<IReview>('Review', reviewSchema);

export type NotificationCategory =
  | 'orders'
  | 'delivery'
  | 'payments'
  | 'credit'
  | 'repayments'
  | 'refunds'
  | 'promotions'
  | 'support'
  | 'security'
  | 'system';

export interface INotification extends Document {
  userId: Types.ObjectId;
  event: string;
  category?: NotificationCategory;
  title: string;
  message: string;
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  isRead: boolean;
  readAt?: Date;
  isArchived?: boolean;
  entityType?: string;
  entityId?: string;
  actionUrl?: string;
  deliveryStatus?: 'delivered' | 'sandbox' | 'failed' | 'pending';
  dedupeKey?: string;
  metadata?: Record<string, unknown>;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: String, required: true },
    category: {
      type: String,
      enum: ['orders', 'delivery', 'payments', 'credit', 'repayments', 'refunds', 'promotions', 'support', 'security', 'system'],
      default: 'system',
      index: true,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    channel: { type: String, enum: ['in_app', 'email', 'sms', 'whatsapp'], default: 'in_app' },
    isRead: { type: Boolean, default: false, index: true },
    readAt: Date,
    isArchived: { type: Boolean, default: false, index: true },
    entityType: String,
    entityId: String,
    actionUrl: String,
    deliveryStatus: { type: String, enum: ['delivered', 'sandbox', 'failed', 'pending'], default: 'delivered' },
    dedupeKey: { type: String, sparse: true, unique: true },
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);
notificationSchema.index({ userId: 1, isArchived: 1, category: 1, isRead: 1, createdAt: -1 });

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);

export interface IContactEnquiry extends Document {
  enquiryNumber: string;
  userId?: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  subject: string;
  message: string;
  status: 'new' | 'in_review' | 'responded' | 'closed';
  adminNotes?: string;
  respondedBy?: Types.ObjectId;
  respondedAt?: Date;
  ipAddress?: string;
}

const contactEnquirySchema = new Schema<IContactEnquiry>(
  {
    enquiryNumber: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    phone: { type: String, trim: true, maxlength: 20 },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    message: { type: String, required: true, trim: true, maxlength: 3000 },
    status: { type: String, enum: ['new', 'in_review', 'responded', 'closed'], default: 'new', index: true },
    adminNotes: String,
    respondedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    respondedAt: Date,
    ipAddress: String,
  },
  { timestamps: true }
);

export const ContactEnquiry = mongoose.model<IContactEnquiry>('ContactEnquiry', contactEnquirySchema);

export type SupportCategory =
  | 'order'
  | 'payment'
  | 'credit'
  | 'lending'
  | 'seller'
  | 'other'
  | 'order_issue'
  | 'payment_issue'
  | 'refund_issue'
  | 'delivery_issue'
  | 'product_quality'
  | 'missing_products'
  | 'damaged_products'
  | 'account_issue'
  | 'wallet_issue'
  | 'credit_issue'
  | 'registration_login'
  | 'product_listing'
  | 'inventory'
  | 'commission'
  | 'payout'
  | 'technical';

export type SupportStatus =
  | 'new'
  | 'open'
  | 'pending'
  | 'under_review'
  | 'assigned'
  | 'in_progress'
  | 'waiting_for_customer'
  | 'waiting_for_retailer'
  | 'waiting_for_internal'
  | 'escalated'
  | 'resolved'
  | 'rejected'
  | 'closed'
  | 'reopened';

export interface ISupportTicket extends Document {
  ticketNumber: string;
  userId: Types.ObjectId;
  ticketType?: 'customer' | 'retailer' | 'wholesaler' | 'payment' | 'credit' | 'order' | 'refund';
  portalSource?: 'customer' | 'retailer' | 'wholesaler' | 'business_buyer' | 'admin';
  priority?: 'low' | 'medium' | 'high' | 'critical' | 'urgent';
  priorityReason?: string;
  priorityHistory?: Array<{
    previousPriority?: string;
    newPriority: string;
    reason?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  department?: string;
  assignedTo?: Types.ObjectId;
  assignedToName?: string;
  assignedTeam?: string;
  assignedAt?: Date;
  category: SupportCategory;
  subject: string;
  description: string;
  orderId?: Types.ObjectId;
  relatedOrderNumber?: string;
  relatedTransactionRef?: string;
  linkedEntityType?: string;
  linkedEntityId?: Types.ObjectId;
  linkedEntityRef?: string;
  preferredContactMethod?: 'in_app' | 'email' | 'sms' | 'phone';
  city?: string;
  pincode?: string;
  status: SupportStatus;
  resolutionNotes?: string;
  resolvedAt?: Date;
  resolvedBy?: Types.ObjectId;
  resolvedByName?: string;
  closedAt?: Date;
  expectedResolutionAt?: Date;
  customerFeedback?: {
    rating: number;
    comment?: string;
    submittedAt: Date;
  };
  firstResponseAt?: Date;
  firstResponseDeadline?: Date;
  slaDeadline?: Date;
  slaStatus?: 'within_sla' | 'approaching_deadline' | 'overdue' | 'resolved_within_sla' | 'resolved_outside_sla';
  escalationLevel?: number;
  escalatedToTeam?: string;
  escalatedAt?: Date;
  escalatedReason?: string;
  internalNotes?: string;
  attachments?: string[];
  conversationHistory?: Array<{
    senderId?: Types.ObjectId;
    senderName?: string;
    senderRole?: string;
    message: string;
    isInternal?: boolean;
    createdAt: Date;
  }>;
  statusHistory?: Array<{
    previousStatus?: string;
    newStatus: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    actorRole?: string;
    notes?: string;
    timestamp: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const supportTicketSchema = new Schema<ISupportTicket>(
  {
    ticketNumber: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    ticketType: {
      type: String,
      enum: ['customer', 'retailer', 'wholesaler', 'payment', 'credit', 'order', 'refund'],
      default: 'customer',
      index: true,
    },
    portalSource: {
      type: String,
      enum: ['customer', 'retailer', 'wholesaler', 'business_buyer', 'admin'],
      default: 'customer',
    },
    priority: { type: String, enum: ['low', 'medium', 'high', 'critical', 'urgent'], default: 'medium', index: true },
    priorityReason: String,
    priorityHistory: [
      {
        previousPriority: String,
        newPriority: String,
        reason: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    department: { type: String, default: 'Customer Support', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    assignedToName: String,
    assignedTeam: String,
    assignedAt: Date,
    category: {
      type: String,
      enum: [
        'order',
        'payment',
        'credit',
        'lending',
        'seller',
        'other',
        'order_issue',
        'payment_issue',
        'refund_issue',
        'delivery_issue',
        'product_quality',
        'missing_products',
        'damaged_products',
        'account_issue',
        'wallet_issue',
        'credit_issue',
        'registration_login',
        'product_listing',
        'inventory',
        'commission',
        'payout',
        'technical',
      ],
      default: 'other',
      index: true,
    },
    subject: { type: String, required: true },
    description: { type: String, required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    relatedOrderNumber: { type: String, index: true },
    relatedTransactionRef: { type: String, index: true },
    linkedEntityType: String,
    linkedEntityId: Schema.Types.ObjectId,
    linkedEntityRef: String,
    preferredContactMethod: { type: String, enum: ['in_app', 'email', 'sms', 'phone'], default: 'in_app' },
    city: String,
    pincode: String,
    status: {
      type: String,
      enum: [
        'new',
        'open',
        'pending',
        'under_review',
        'assigned',
        'in_progress',
        'waiting_for_customer',
        'waiting_for_retailer',
        'waiting_for_internal',
        'escalated',
        'resolved',
        'rejected',
        'closed',
        'reopened',
      ],
      default: 'open',
      index: true,
    },
    resolutionNotes: String,
    resolvedAt: Date,
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedByName: String,
    closedAt: Date,
    expectedResolutionAt: Date,
    customerFeedback: {
      rating: { type: Number, min: 1, max: 5 },
      comment: String,
      submittedAt: Date,
    },
    firstResponseAt: Date,
    firstResponseDeadline: { type: Date, index: true },
    slaDeadline: { type: Date, index: true },
    slaStatus: {
      type: String,
      enum: ['within_sla', 'approaching_deadline', 'overdue', 'resolved_within_sla', 'resolved_outside_sla'],
      default: 'within_sla',
      index: true,
    },
    escalationLevel: { type: Number, default: 0 },
    escalatedToTeam: String,
    escalatedAt: Date,
    escalatedReason: String,
    internalNotes: String,
    attachments: { type: [String], default: [] },
    conversationHistory: [
      {
        senderId: { type: Schema.Types.ObjectId, ref: 'User' },
        senderName: String,
        senderRole: String,
        message: { type: String, required: true },
        isInternal: { type: Boolean, default: false },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    statusHistory: [
      {
        previousStatus: String,
        newStatus: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        actorRole: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const SupportTicket = mongoose.model<ISupportTicket>('SupportTicket', supportTicketSchema);

export interface IAuditLog extends Document {
  actorId?: Types.ObjectId;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    actorRole: String,
    action: { type: String, required: true, index: true },
    resourceType: { type: String, required: true },
    resourceId: String,
    ipAddress: String,
    details: Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', auditLogSchema);

export type CmsLifecycleStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'published'
  | 'unpublished'
  | 'archived';

export interface ICMSPage extends Document {
  slug: string;
  title: string;
  titleI18n?: { en?: string; hi?: string };
  content: string;
  contentI18n?: { en?: string; hi?: string };
  sanitizedHtml?: string;
  sanitizedHtmlHi?: string;
  shortDescription?: string;
  shortDescriptionI18n?: { en?: string; hi?: string };
  sectionType: 'legal' | 'info';
  category?: 'company' | 'legal' | 'policy' | 'credit' | 'seller' | 'lender' | 'general';
  audience?: 'all' | 'customer' | 'retailer' | 'wholesaler' | 'business_buyer' | 'lender';
  structuredData?: Record<string, unknown>;
  seo?: {
    seoTitle?: string;
    seoTitleHi?: string;
    metaDescription?: string;
    metaDescriptionHi?: string;
    canonicalUrl?: string;
    ogTitle?: string;
    ogDescription?: string;
    ogImageUrl?: string;
    noIndex?: boolean;
  };
  status?: CmsLifecycleStatus;
  version?: number;
  effectiveDate?: Date;
  reviewDate?: Date;
  lastSavedAt?: Date;
  publishedAt?: Date;
  publishedBy?: Types.ObjectId;
  publishedByName?: string;
  unpublishedAt?: Date;
  unpublishedBy?: Types.ObjectId;
  unpublishedByName?: string;
  unpublishReason?: string;
  approvedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  rejectionReason?: string;
  scheduledAt?: Date;
  policyMismatchFlags?: string[];
  history?: {
    version: number;
    title: string;
    titleHi?: string;
    content: string;
    contentHi?: string;
    savedAt: Date;
    savedBy?: Types.ObjectId;
  }[];
  isPublished: boolean;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const cmsPageSchema = new Schema<ICMSPage>(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    title: { type: String, required: true, trim: true },
    titleI18n: { en: String, hi: String },
    content: { type: String, required: true },
    contentI18n: { en: String, hi: String },
    sanitizedHtml: String,
    sanitizedHtmlHi: String,
    shortDescription: String,
    shortDescriptionI18n: { en: String, hi: String },
    sectionType: { type: String, enum: ['legal', 'info'], default: 'info' },
    category: {
      type: String,
      enum: ['company', 'legal', 'policy', 'credit', 'seller', 'lender', 'general'],
      default: 'general',
      index: true,
    },
    audience: {
      type: String,
      enum: ['all', 'customer', 'retailer', 'wholesaler', 'business_buyer', 'lender'],
      default: 'all',
      index: true,
    },
    structuredData: { type: Schema.Types.Mixed, default: {} },
    seo: {
      seoTitle: String,
      seoTitleHi: String,
      metaDescription: String,
      metaDescriptionHi: String,
      canonicalUrl: String,
      ogTitle: String,
      ogDescription: String,
      ogImageUrl: String,
      noIndex: { type: Boolean, default: false },
    },
    status: {
      type: String,
      enum: ['draft', 'pending_review', 'approved', 'published', 'unpublished', 'archived'],
      default: 'published',
      index: true,
    },
    version: { type: Number, default: 1 },
    effectiveDate: Date,
    reviewDate: Date,
    lastSavedAt: Date,
    publishedAt: Date,
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedByName: String,
    unpublishedAt: Date,
    unpublishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    unpublishedByName: String,
    unpublishReason: String,
    approvedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    rejectionReason: String,
    scheduledAt: { type: Date, index: true },
    policyMismatchFlags: { type: [String], default: [] },
    history: [
      {
        version: Number,
        title: String,
        titleHi: String,
        content: String,
        contentHi: String,
        savedAt: { type: Date, default: Date.now },
        savedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    isPublished: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const CMSPage = mongoose.model<ICMSPage>('CMSPage', cmsPageSchema);

export interface IFAQ extends Document {
  question: string;
  questionI18n?: { en?: string; hi?: string };
  answer: string;
  answerI18n?: { en?: string; hi?: string };
  answerHtml?: string;
  answerHtmlHi?: string;
  category: string;
  audience?: 'all' | 'customer' | 'retailer' | 'wholesaler' | 'business_buyer';
  displayOrder: number;
  status?: 'draft' | 'published' | 'archived';
  isActive?: boolean;
  isPublished: boolean;
  updatedBy?: Types.ObjectId;
  publishedAt?: Date;
}

const faqSchema = new Schema<IFAQ>(
  {
    question: { type: String, required: true, trim: true },
    questionI18n: { en: String, hi: String },
    answer: { type: String, required: true },
    answerI18n: { en: String, hi: String },
    answerHtml: String,
    answerHtmlHi: String,
    category: { type: String, default: 'General', index: true },
    audience: {
      type: String,
      enum: ['all', 'customer', 'retailer', 'wholesaler', 'business_buyer'],
      default: 'all',
      index: true,
    },
    displayOrder: { type: Number, default: 0, index: true },
    status: { type: String, enum: ['draft', 'published', 'archived'], default: 'published', index: true },
    isActive: { type: Boolean, default: true, index: true },
    isPublished: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedAt: Date,
  },
  { timestamps: true }
);

export const FAQ = mongoose.model<IFAQ>('FAQ', faqSchema);

export interface ISystemSetting extends Document {
  key: string;
  value: unknown;
  description?: string;
}

const systemSettingSchema = new Schema<ISystemSetting>(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true },
    description: String,
  },
  { timestamps: true }
);

export const SystemSetting = mongoose.model<ISystemSetting>('SystemSetting', systemSettingSchema);
