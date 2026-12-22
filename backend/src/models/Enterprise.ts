import mongoose, { Document, Schema, Types } from 'mongoose';

export const ALL_ADMIN_PERMISSIONS = [
  'dashboard.view',
  'customers.manage',
  'customers.view',
  'customers.view_sensitive',
  'customers.verify',
  'customers.approve',
  'customers.block',
  'customers.unblock',
  'customers.suspend',
  'customers.manage_addresses',
  'customers.view_orders',
  'customers.view_payments',
  'customers.view_wallet',
  'customers.manage_wallet',
  'customers.view_credit',
  'customers.view_complaints',
  'customers.manage_complaints',
  'customers.export',
  'businesses.manage',
  'shops.manage',
  'retailers.view',
  'retailers.view_sensitive',
  'retailers.approve',
  'retailers.reject',
  'retailers.verify_documents',
  'retailers.manage_status',
  'retailers.manage_products',
  'retailers.view_inventory',
  'retailers.view_orders',
  'retailers.view_payouts',
  'retailers.manage_commission',
  'retailers.view_credit',
  'retailers.manage_service_areas',
  'retailers.manage_agreements',
  'retailers.export',
  'wholesalers.manage',
  'wholesalers.view',
  'wholesalers.view_sensitive',
  'wholesalers.approve',
  'wholesalers.reject',
  'wholesalers.verify_documents',
  'wholesalers.manage_status',
  'wholesalers.manage_products',
  'wholesalers.manage_inventory',
  'wholesalers.view_orders',
  'wholesalers.manage_commission',
  'wholesalers.view_payout',
  'wholesalers.manage_payout',
  'wholesalers.view_credit',
  'wholesalers.manage_service_areas',
  'wholesalers.manage_agreements',
  'wholesalers.export',
  'delivery.manage',
  'sellers.verify',
  'pincodes.manage',
  'categories.manage',
  'products.moderate',
  'orders.view',
  'orders.manage',
  'orders.view_sensitive',
  'orders.update_status',
  'orders.cancel',
  'orders.manage_returns',
  'orders.manage_refunds',
  'orders.manage_disputes',
  'orders.export',
  'b2b_orders.view',
  'b2b_orders.view_sensitive',
  'b2b_orders.manage',
  'b2b_orders.update_status',
  'b2b_orders.cancel',
  'b2b_orders.manage_returns',
  'b2b_orders.manage_disputes',
  'b2b_orders.export',
  'rfqs.view',
  'payments.view',
  'refunds.manage',
  'settlements.manage',
  'credit.monitor',
  'lenders.view_restricted',
  'lenders.manage',
  'promotions.view',
  'promotions.manage',
  'promotions.create',
  'promotions.edit',
  'promotions.pause',
  'promotions.archive',
  'promotions.notifications',
  'promotions.analytics',
  'promotions.settings',
  'promotions.export',
  'b2b_promotions.view',
  'b2b_promotions.manage',
  'b2b_promotions.create',
  'b2b_promotions.edit',
  'b2b_promotions.pause',
  'b2b_promotions.archive',
  'b2b_promotions.analytics',
  'b2b_promotions.settings',
  'b2b_promotions.export',
  'memberships.manage',
  'commissions.manage',
  'commissions.view',
  'commissions.create',
  'commissions.approve',
  'commissions.reverse',
  'commissions.adjust',
  'commissions.settle',
  'commissions.settings',
  'commissions.export',
  'finance.view',
  'finance.manage',
  'finance.verify_payments',
  'finance.approve_payouts',
  'finance.reconcile',
  'finance.post_journal',
  'finance.approve_journal',
  'finance.manage_tax',
  'finance.export',
  'finance.settings',
  'credit.view',
  'credit.manage',
  'credit.approve_requests',
  'credit.manage_limits',
  'credit.record_repayment',
  'credit.adjust',
  'credit.approve_adjustment',
  'credit.reconcile',
  'credit.settings',
  'credit.export',
  'lenders.view',
  'lenders.onboard',
  'lenders.approve_onboarding',
  'lenders.configure_api',
  'lenders.manage_credentials',
  'lenders.test_sandbox',
  'lenders.configure_production',
  'lenders.approve_production',
  'lenders.agreements',
  'lenders.export',
  'lenders.settings',
  'subscriptions.manage',
  'advertising.manage',
  'reviews.manage',
  'reports.view',
  'reports.dashboard',
  'reports.customer',
  'reports.retailer',
  'reports.wholesaler',
  'reports.financial',
  'reports.analytics',
  'reports.custom_builder',
  'reports.schedule',
  'reports.export',
  'reports.settings',
  'locations.view',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.export',
  'catalogue.view',
  'catalogue.create',
  'catalogue.edit',
  'catalogue.delete',
  'catalogue.approve',
  'catalogue.reject',
  'catalogue.export',
  'rbac.view',
  'rbac.create',
  'rbac.edit',
  'rbac.delete',
  'rbac.approve',
  'rbac.reject',
  'rbac.export',
  'rbac.manage_finance',
  'rbac.manage_security',
  'rbac.assign_roles',
  'rbac.override_permissions',
  'governance.view',
  'governance.edit',
  'governance.delete',
  'governance.export',
  'cms.view',
  'cms.create',
  'cms.edit',
  'cms.delete',
  'cms.approve',
  'cms.publish',
  'cms.unpublish',
  'cms.export',
  'cms.manage_media',
  'cms.manage_settings',
  'cms.manage_versions',
  'cms.manage',
  'agreements.view',
  'agreements.create',
  'agreements.edit',
  'agreements.delete',
  'agreements.approve',
  'agreements.reject',
  'agreements.issue',
  'agreements.publish',
  'agreements.acceptance.view',
  'agreements.export',
  'agreements.manage_templates',
  'agreements.manage_versions',
  'agreements.manage_expiry',
  'agreements.terminate',
  'agreements.manage_settings',
  'support.view',
  'support.create',
  'support.edit',
  'support.assign',
  'support.reassign',
  'support.reply',
  'support.internal_note',
  'support.change_priority',
  'support.change_status',
  'support.escalate',
  'support.resolve',
  'support.close',
  'support.reopen',
  'support.manage_sla',
  'support.export',
  'support.manage_settings',
  'disputes.view',
  'disputes.create',
  'disputes.investigate',
  'disputes.resolve',
  'disputes.approve',
  'disputes.reject',
  'notifications.manage',
  'staff.manage',
  'audit.view',
  'settings.manage',
] as const;

export type AdminPermission = (typeof ALL_ADMIN_PERMISSIONS)[number];

export interface IAdminStaffRole extends Document {
  code: string;
  name: string;
  description: string;
  department?: string;
  permissions: string[];
  isSystemRole: boolean;
  isProtected?: boolean;
  isActive?: boolean;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  updatedBy?: Types.ObjectId;
}

const adminStaffRoleSchema = new Schema<IAdminStaffRole>(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    department: { type: String, default: 'Operations', trim: true },
    permissions: { type: [String], default: [] },
    isSystemRole: { type: Boolean, default: false, index: true },
    isProtected: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const AdminStaffRole = mongoose.model<IAdminStaffRole>('AdminStaffRole', adminStaffRoleSchema);

export interface IAdminStaffAssignment extends Document {
  userId: Types.ObjectId;
  staffId?: string;
  employeeId?: string;
  staffRoleCode: string;
  department?: string;
  designation?: string;
  address?: string;
  notes?: string;
  status?: 'active' | 'inactive' | 'deactivated' | 'pending_activation';
  customPermissions: string[];
  deniedPermissions?: string[];
  assignedBy?: Types.ObjectId;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  deactivatedBy?: Types.ObjectId;
  deactivatedAt?: Date;
  deactivationReason?: string;
  reactivatedBy?: Types.ObjectId;
  reactivatedAt?: Date;
  invitationTokenHash?: string;
  invitationExpiresAt?: Date;
  activatedAt?: Date;
  overrideHistory?: Array<{
    actorId?: Types.ObjectId;
    actorName: string;
    action: 'grant' | 'deny' | 'reset';
    permissionsChanged: string[];
    reason: string;
    previousGrants: string[];
    previousDenies: string[];
    newGrants: string[];
    newDenies: string[];
    timestamp: Date;
  }>;
  isActive: boolean;
}

const adminStaffAssignmentSchema = new Schema<IAdminStaffAssignment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    staffId: { type: String, trim: true, index: true },
    employeeId: { type: String, trim: true },
    staffRoleCode: { type: String, required: true, lowercase: true, index: true },
    department: { type: String, default: 'Operations', trim: true, index: true },
    designation: { type: String, default: 'Staff Executive', trim: true },
    address: { type: String, trim: true },
    notes: { type: String, trim: true },
    status: {
      type: String,
      enum: ['active', 'inactive', 'deactivated', 'pending_activation'],
      default: 'active',
      index: true,
    },
    customPermissions: { type: [String], default: [] },
    deniedPermissions: { type: [String], default: [] },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
    deactivatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    deactivatedAt: Date,
    deactivationReason: String,
    reactivatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reactivatedAt: Date,
    invitationTokenHash: { type: String, select: false },
    invitationExpiresAt: Date,
    activatedAt: Date,
    overrideHistory: [
      {
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        action: { type: String, enum: ['grant', 'deny', 'reset'] },
        permissionsChanged: [String],
        reason: String,
        previousGrants: [String],
        previousDenies: [String],
        newGrants: [String],
        newDenies: [String],
        timestamp: { type: Date, default: Date.now },
      },
    ],
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const AdminStaffAssignment = mongoose.model<IAdminStaffAssignment>(
  'AdminStaffAssignment',
  adminStaffAssignmentSchema
);

export interface ICommissionRule extends Document {
  code: string;
  name: string;
  description?: string;
  version: number;
  commissionType?: 'retailer' | 'wholesaler' | 'category' | 'product' | 'city' | 'contract';
  channel: 'b2c' | 'b2b' | 'both' | 'pos' | 'khata' | 'lender' | 'advertising' | 'subscription' | 'delivery';
  revenueType:
    | 'order_commission'
    | 'seller_subscription'
    | 'featured_listing'
    | 'sponsored_product'
    | 'delivery_charge'
    | 'wholesaler_subscription'
    | 'premium_listing'
    | 'sponsored_supplier'
    | 'business_membership'
    | 'pos_subscription'
    | 'khata_premium'
    | 'lender_partnership_fee'
    | 'advertising';
  feeMode: 'percentage' | 'fixed' | 'tier';
  rateBps: number;
  fixedPaise: number;
  fixedApplyScope?: 'per_transaction' | 'per_line_item' | 'per_unit';
  tierMetric?: 'transaction_amount' | 'product_quantity' | 'monthly_sales_volume' | 'transaction_count';
  tiers?: Array<{
    label: string;
    minThreshold: number;
    maxThreshold?: number;
    calculationMethod: 'percentage' | 'fixed';
    rateBps: number;
    fixedPaise: number;
  }>;
  minFeePaise: number;
  maxFeePaise?: number;
  minTransactionPaise?: number;
  baseType?: 'product_subtotal' | 'line_item_value' | 'net_order_value';
  includeGst?: boolean;
  includeDelivery?: boolean;
  sellerType?: 'all' | 'shop' | 'wholesaler';
  sellerId?: Types.ObjectId;
  categoryId?: Types.ObjectId;
  subcategoryId?: Types.ObjectId;
  productId?: Types.ObjectId;
  city?: string;
  beneficiary?: 'platform' | 'retailer' | 'wholesaler';
  payer?: 'retailer' | 'wholesaler';
  eligibilityEvent?: 'order_accepted' | 'order_dispatched' | 'order_delivered' | 'payment_captured' | 'payment_settled' | 'return_window_completed';
  combineMode?: 'replace' | 'stack';
  priority?: number;
  contractId?: Types.ObjectId;
  status?: 'draft' | 'scheduled' | 'active' | 'paused' | 'expired';
  approvalStatus?: 'pending_approval' | 'approved' | 'rejected';
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  tierMinPaise?: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  isActive: boolean;
  createdBy?: Types.ObjectId;
}

const commissionRuleSchema = new Schema<ICommissionRule>(
  {
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true },
    description: String,
    version: { type: Number, required: true, default: 1 },
    commissionType: {
      type: String,
      enum: ['retailer', 'wholesaler', 'category', 'product', 'city', 'contract'],
    },
    channel: {
      type: String,
      enum: ['b2c', 'b2b', 'both', 'pos', 'khata', 'lender', 'advertising', 'subscription', 'delivery'],
      required: true,
      index: true,
    },
    revenueType: {
      type: String,
      enum: [
        'order_commission',
        'seller_subscription',
        'featured_listing',
        'sponsored_product',
        'delivery_charge',
        'wholesaler_subscription',
        'premium_listing',
        'sponsored_supplier',
        'business_membership',
        'pos_subscription',
        'khata_premium',
        'lender_partnership_fee',
        'advertising',
      ],
      default: 'order_commission',
    },
    feeMode: { type: String, enum: ['percentage', 'fixed', 'tier'], default: 'percentage' },
    rateBps: { type: Number, default: 0, min: 0, max: 5000 },
    fixedPaise: { type: Number, default: 0, min: 0 },
    fixedApplyScope: {
      type: String,
      enum: ['per_transaction', 'per_line_item', 'per_unit'],
      default: 'per_transaction',
    },
    tierMetric: {
      type: String,
      enum: ['transaction_amount', 'product_quantity', 'monthly_sales_volume', 'transaction_count'],
      default: 'transaction_amount',
    },
    tiers: {
      type: [
        {
          label: String,
          minThreshold: Number,
          maxThreshold: Number,
          calculationMethod: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
          rateBps: Number,
          fixedPaise: Number,
        },
      ],
      default: [],
    },
    minFeePaise: { type: Number, default: 0, min: 0 },
    maxFeePaise: { type: Number, min: 0 },
    minTransactionPaise: { type: Number, default: 0, min: 0 },
    baseType: {
      type: String,
      enum: ['product_subtotal', 'line_item_value', 'net_order_value'],
      default: 'product_subtotal',
    },
    includeGst: { type: Boolean, default: false },
    includeDelivery: { type: Boolean, default: false },
    sellerType: { type: String, enum: ['all', 'shop', 'wholesaler'], default: 'all' },
    sellerId: { type: Schema.Types.ObjectId, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', index: true },
    subcategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', index: true },
    city: { type: String, trim: true, index: true },
    beneficiary: { type: String, enum: ['platform', 'retailer', 'wholesaler'], default: 'platform' },
    payer: { type: String, enum: ['retailer', 'wholesaler'], default: 'retailer' },
    eligibilityEvent: {
      type: String,
      enum: ['order_accepted', 'order_dispatched', 'order_delivered', 'payment_captured', 'payment_settled', 'return_window_completed'],
      default: 'order_delivered',
    },
    combineMode: { type: String, enum: ['replace', 'stack'], default: 'replace' },
    priority: { type: Number, default: 100 },
    contractId: { type: Schema.Types.ObjectId, ref: 'CommissionContract' },
    status: { type: String, enum: ['draft', 'scheduled', 'active', 'paused', 'expired'], default: 'active' },
    approvalStatus: { type: String, enum: ['pending_approval', 'approved', 'rejected'], default: 'approved' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    tierMinPaise: { type: Number, default: 0 },
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: Date,
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
commissionRuleSchema.index({ code: 1, version: 1 }, { unique: true });

export const CommissionRule = mongoose.model<ICommissionRule>('CommissionRule', commissionRuleSchema);

export interface ICommissionCalculationLog extends Document {
  orderId?: Types.ObjectId;
  orderNumber: string;
  ruleId?: Types.ObjectId;
  ruleCode: string;
  ruleVersion: number;
  channel: string;
  sellerId?: Types.ObjectId;
  grossOrderPaise: number;
  discountPaise: number;
  taxPaise: number;
  deliveryChargesPaise: number;
  platformFeePaise: number;
  sellerPayablePaise: number;
  refundPaise: number;
  netSettlementPaise: number;
  isReversal?: boolean;
  reversalReason?: string;
}

const commissionCalcLogSchema = new Schema<ICommissionCalculationLog>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: { type: String, required: true, index: true },
    ruleId: { type: Schema.Types.ObjectId, ref: 'CommissionRule' },
    ruleCode: { type: String, required: true },
    ruleVersion: { type: Number, required: true },
    channel: { type: String, required: true },
    sellerId: { type: Schema.Types.ObjectId },
    grossOrderPaise: { type: Number, required: true },
    discountPaise: { type: Number, default: 0 },
    taxPaise: { type: Number, default: 0 },
    deliveryChargesPaise: { type: Number, default: 0 },
    platformFeePaise: { type: Number, required: true },
    sellerPayablePaise: { type: Number, required: true },
    refundPaise: { type: Number, default: 0 },
    netSettlementPaise: { type: Number, required: true },
    isReversal: { type: Boolean, default: false },
    reversalReason: String,
  },
  { timestamps: true }
);

export const CommissionCalculationLog = mongoose.model<ICommissionCalculationLog>(
  'CommissionCalculationLog',
  commissionCalcLogSchema
);

export interface IMembershipPlan extends Document {
  code: string;
  name: string;
  targetRole: 'customer' | 'business_buyer' | 'retail_shopkeeper' | 'wholesaler';
  pricePaise: number;
  billingCycle: 'monthly' | 'quarterly' | 'yearly';
  commissionDiscountBps: number;
  benefits: string[];
  isActive: boolean;
}

const membershipPlanSchema = new Schema<IMembershipPlan>(
  {
    code: { type: String, required: true, unique: true, uppercase: true },
    name: { type: String, required: true },
    targetRole: {
      type: String,
      enum: ['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
      required: true,
    },
    pricePaise: { type: Number, required: true, min: 0 },
    billingCycle: { type: String, enum: ['monthly', 'quarterly', 'yearly'], default: 'monthly' },
    commissionDiscountBps: { type: Number, default: 0 },
    benefits: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const MembershipPlan = mongoose.model<IMembershipPlan>('MembershipPlan', membershipPlanSchema);

export interface ISellerSubscription extends Document {
  subscriberId: Types.ObjectId;
  planId: Types.ObjectId;
  targetRole: string;
  status: 'active' | 'paused' | 'cancelled' | 'expired';
  amountPaidPaise: number;
  startedAt: Date;
  expiresAt: Date;
}

const sellerSubscriptionSchema = new Schema<ISellerSubscription>(
  {
    subscriberId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    planId: { type: Schema.Types.ObjectId, ref: 'MembershipPlan', required: true },
    targetRole: { type: String, required: true },
    status: { type: String, enum: ['active', 'paused', 'cancelled', 'expired'], default: 'active' },
    amountPaidPaise: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

export const SellerSubscription = mongoose.model<ISellerSubscription>(
  'SellerSubscription',
  sellerSubscriptionSchema
);

export interface IAdCampaign extends Document {
  title: string;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  adType: 'featured_listing' | 'sponsored_product' | 'sponsored_supplier' | 'banner';
  targetProductId?: Types.ObjectId;
  budgetPaise: number;
  spentPaise: number;
  impressions: number;
  clicks: number;
  status: 'pending' | 'active' | 'paused' | 'completed';
  startDate: Date;
  endDate: Date;
}

const adCampaignSchema = new Schema<IAdCampaign>(
  {
    title: { type: String, required: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true },
    adType: {
      type: String,
      enum: ['featured_listing', 'sponsored_product', 'sponsored_supplier', 'banner'],
      default: 'featured_listing',
    },
    targetProductId: { type: Schema.Types.ObjectId, ref: 'Product' },
    budgetPaise: { type: Number, required: true, min: 0 },
    spentPaise: { type: Number, default: 0 },
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    status: { type: String, enum: ['pending', 'active', 'paused', 'completed'], default: 'active' },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date, required: true },
  },
  { timestamps: true }
);

export const AdCampaign = mongoose.model<IAdCampaign>('AdCampaign', adCampaignSchema);

export interface INotificationTemplate extends Document {
  event: string;
  category?: 'order' | 'payment' | 'credit' | 'promotional' | 'general';
  titleTemplate: string;
  bodyTemplate: string;
  titleTemplateHi?: string;
  bodyTemplateHi?: string;
  enabledChannels: ('in_app' | 'email' | 'sms' | 'whatsapp')[];
  isActive: boolean;
}

const notificationTemplateSchema = new Schema<INotificationTemplate>(
  {
    event: { type: String, required: true, unique: true, uppercase: true },
    category: { type: String, enum: ['order', 'payment', 'credit', 'promotional', 'general'], default: 'general' },
    titleTemplate: { type: String, required: true },
    bodyTemplate: { type: String, required: true },
    titleTemplateHi: { type: String },
    bodyTemplateHi: { type: String },
    enabledChannels: {
      type: [String],
      enum: ['in_app', 'email', 'sms', 'whatsapp'],
      default: ['in_app'],
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const NotificationTemplate = mongoose.model<INotificationTemplate>(
  'NotificationTemplate',
  notificationTemplateSchema
);

export interface INotificationLog extends Document {
  notificationId?: Types.ObjectId;
  userId: Types.ObjectId;
  event: string;
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  status: 'delivered' | 'sandbox' | 'failed' | 'retrying';
  attempts: number;
  lastError?: string;
  dedupeKey?: string;
}

const notificationLogSchema = new Schema<INotificationLog>(
  {
    notificationId: { type: Schema.Types.ObjectId, ref: 'Notification' },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: String, required: true },
    channel: { type: String, enum: ['in_app', 'email', 'sms', 'whatsapp'], required: true },
    status: { type: String, enum: ['delivered', 'sandbox', 'failed', 'retrying'], default: 'delivered' },
    attempts: { type: Number, default: 1 },
    lastError: String,
    dedupeKey: { type: String, sparse: true, unique: true },
  },
  { timestamps: true }
);

export const NotificationLog = mongoose.model<INotificationLog>('NotificationLog', notificationLogSchema);

export interface IDomainEventOutbox extends Document {
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  targetRoles: string[];
  targetUserIds: string[];
  status: 'pending' | 'dispatched' | 'dead_letter';
  attempts: number;
  lastError?: string;
  dispatchedAt?: Date;
}

const domainEventOutboxSchema = new Schema<IDomainEventOutbox>(
  {
    eventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true, index: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    targetRoles: { type: [String], default: [] },
    targetUserIds: { type: [String], default: [] },
    status: { type: String, enum: ['pending', 'dispatched', 'dead_letter'], default: 'pending', index: true },
    attempts: { type: Number, default: 0 },
    lastError: String,
    dispatchedAt: Date,
  },
  { timestamps: true }
);

export const DomainEventOutbox = mongoose.model<IDomainEventOutbox>('DomainEventOutbox', domainEventOutboxSchema);
