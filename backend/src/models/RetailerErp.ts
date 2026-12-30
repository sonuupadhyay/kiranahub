import mongoose, { Document, Schema, Types } from 'mongoose';

export const RETAILER_PERMISSIONS = [
  'dashboard.view',
  'store.manage',
  'products.manage',
  'pricing.manage',
  'inventory.view',
  'inventory.manage',
  'inventory.add',
  'inventory.adjust',
  'inventory.alerts',
  'inventory.reports',
  'inventory.export',
  'orders.b2c.view',
  'orders.b2c.manage',
  'orders.b2c.accept',
  'orders.b2c.reject',
  'orders.b2c.status',
  'orders.b2c.cancel',
  'orders.b2c.export',
  'orders.pos.manage',
  'refunds.manage',
  'wholesale.browse',
  'wholesale.orders.manage',
  'wholesale.credit.manage',
  'b2b.marketplace.view',
  'b2b.marketplace.order',
  'b2b.grn.manage',
  'khata.manage',
  'credit.approve',
  'credit.limit.manage',
  'credit.repayment.record',
  'credit.reverse',
  'credit.adjust',
  'delivery.view',
  'delivery.manage',
  'packaging.manage',
  'finance.view',
  'finance.manage',
  'finance.bank.manage',
  'finance.payout.manage',
  'finance.export',
  'commission.view',
  'promotions.manage',
  'customers.view',
  'customers.manage',
  'customers.sensitive',
  'reports.view',
  'reports.export',
  'reports.financial',
  'reports.customer',
  'reports.inventory',
  'staff.manage',
  'staff.view',
  'staff.create',
  'staff.edit',
  'staff.roles.manage',
  'staff.permissions.manage',
  'staff.suspend',
  'staff.logs.view',
  'staff.sessions.manage',
  'documents.manage',
  'settings.manage',
] as const;

export type RetailerPermission = (typeof RETAILER_PERMISSIONS)[number];

export interface IRetailerOnboardingDraft extends Document {
  userId: Types.ObjectId;
  currentStep: number;
  formData: Record<string, unknown>;
  lastSavedAt: Date;
}

const retailerOnboardingDraftSchema = new Schema<IRetailerOnboardingDraft>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    currentStep: { type: Number, default: 1, min: 1, max: 8 },
    formData: { type: Schema.Types.Mixed, default: {} },
    lastSavedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const RetailerOnboardingDraft = mongoose.model<IRetailerOnboardingDraft>(
  'RetailerOnboardingDraft',
  retailerOnboardingDraftSchema
);

export interface IRetailerStaffRole extends Document {
  shopId: Types.ObjectId;
  roleCode: string;
  name: string;
  nameHi?: string;
  description?: string;
  isSystemPreset: boolean;
  isProtectedSystemRole?: boolean;
  permissions: string[];
  isActive: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerStaffRoleSchema = new Schema<IRetailerStaffRole>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    roleCode: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    nameHi: String,
    description: String,
    isSystemPreset: { type: Boolean, default: false },
    isProtectedSystemRole: { type: Boolean, default: false },
    permissions: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
retailerStaffRoleSchema.index({ shopId: 1, roleCode: 1 }, { unique: true });

export const RetailerStaffRole = mongoose.model<IRetailerStaffRole>('RetailerStaffRole', retailerStaffRoleSchema);

export interface IRetailerStaffMember extends Document {
  shopId: Types.ObjectId;
  userId?: Types.ObjectId;
  staffCode: string;
  fullName: string;
  mobile: string;
  email?: string;
  avatarUrl?: string;
  address?: string;
  designation?: string;
  department?: string;
  joiningDate?: Date;
  employmentStatus?: 'full_time' | 'part_time' | 'contract' | 'probation';
  roleId?: Types.ObjectId;
  roleCode: string;
  roleName: string;
  customPermissions: string[];
  deniedPermissions: string[];
  status: 'pending_invitation' | 'active' | 'inactive' | 'suspended' | 'removed';
  invitationStatus?: 'none' | 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedBy: Types.ObjectId;
  lastActiveAt?: Date;
  lastLoginAt?: Date;
  suspendedAt?: Date;
  suspensionReason?: string;
  deactivatedAt?: Date;
  removedAt?: Date;
}

const retailerStaffMemberSchema = new Schema<IRetailerStaffMember>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    staffCode: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    avatarUrl: { type: String, default: '' },
    address: { type: String, default: '' },
    designation: { type: String, default: '' },
    department: { type: String, default: 'Store Operations', index: true },
    joiningDate: { type: Date, default: Date.now },
    employmentStatus: {
      type: String,
      enum: ['full_time', 'part_time', 'contract', 'probation'],
      default: 'full_time',
    },
    roleId: { type: Schema.Types.ObjectId, ref: 'RetailerStaffRole' },
    roleCode: { type: String, required: true, trim: true, lowercase: true },
    roleName: { type: String, required: true, trim: true },
    customPermissions: { type: [String], default: [] },
    deniedPermissions: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['pending_invitation', 'active', 'inactive', 'suspended', 'removed'],
      default: 'active',
      index: true,
    },
    invitationStatus: {
      type: String,
      enum: ['none', 'pending', 'accepted', 'revoked', 'expired'],
      default: 'none',
    },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lastActiveAt: Date,
    lastLoginAt: Date,
    suspendedAt: Date,
    suspensionReason: String,
    deactivatedAt: Date,
    removedAt: Date,
  },
  { timestamps: true }
);
retailerStaffMemberSchema.index({ shopId: 1, mobile: 1 });
retailerStaffMemberSchema.index({ shopId: 1, userId: 1 }, { unique: true, sparse: true });
retailerStaffMemberSchema.index({ shopId: 1, staffCode: 1 }, { unique: true });

export const RetailerStaffMember = mongoose.model<IRetailerStaffMember>(
  'RetailerStaffMember',
  retailerStaffMemberSchema
);

export interface IRetailerStaffAuditLog extends Document {
  shopId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  roleCode: string;
  staffMemberId?: Types.ObjectId;
  staffCodeSnapshot?: string;
  targetStaffId?: Types.ObjectId;
  targetStaffName?: string;
  action: string;
  actionType?: string;
  module: string;
  description?: string;
  resourceType?: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  deviceInfo?: string;
  outcome?: 'success' | 'failure';
  isImmutable?: boolean;
}

const retailerStaffAuditLogSchema = new Schema<IRetailerStaffAuditLog>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    actorName: { type: String, required: true },
    roleCode: { type: String, required: true },
    staffMemberId: { type: Schema.Types.ObjectId, ref: 'RetailerStaffMember', index: true },
    staffCodeSnapshot: String,
    targetStaffId: { type: Schema.Types.ObjectId, ref: 'RetailerStaffMember' },
    targetStaffName: String,
    action: { type: String, required: true, index: true },
    actionType: { type: String, index: true },
    module: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    resourceType: String,
    resourceId: String,
    details: { type: Schema.Types.Mixed, default: {} },
    ipAddress: String,
    deviceInfo: String,
    outcome: { type: String, enum: ['success', 'failure'], default: 'success', index: true },
    isImmutable: { type: Boolean, default: true, immutable: true },
  },
  { timestamps: true }
);
retailerStaffAuditLogSchema.index({ shopId: 1, createdAt: -1 });
retailerStaffAuditLogSchema.index({ shopId: 1, module: 1, createdAt: -1 });

retailerStaffAuditLogSchema.pre(['deleteOne', 'findOneAndDelete', 'deleteMany'], function () {
  if (process.env.NODE_ENV !== 'test' || this.getOptions()?.strictImmutable) {
    throw new Error('Staff audit log entries are strictly immutable and cannot be deleted');
  }
});

retailerStaffAuditLogSchema.pre(['updateOne', 'findOneAndUpdate', 'updateMany'], function () {
  throw new Error('Staff audit log entries are strictly append-only and cannot be modified');
});

export const RetailerStaffAuditLog = mongoose.model<IRetailerStaffAuditLog>(
  'RetailerStaffAuditLog',
  retailerStaffAuditLogSchema
);

export interface IRetailerPriceHistory extends Document {
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  variantLabel?: string;
  sku: string;
  productName: string;
  previousMrpPaise: number;
  newMrpPaise: number;
  previousSellingPaise: number;
  newSellingPaise: number;
  previousCostPaise?: number;
  newCostPaise?: number;
  changeReason?: string;
  effectiveFrom: Date;
  effectiveTo?: Date;
  changedBy: Types.ObjectId;
  changedByName: string;
}

const retailerPriceHistorySchema = new Schema<IRetailerPriceHistory>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    variantLabel: String,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    previousMrpPaise: { type: Number, required: true },
    newMrpPaise: { type: Number, required: true },
    previousSellingPaise: { type: Number, required: true },
    newSellingPaise: { type: Number, required: true },
    previousCostPaise: Number,
    newCostPaise: Number,
    changeReason: String,
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: Date,
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changedByName: { type: String, required: true },
  },
  { timestamps: true }
);

export const RetailerPriceHistory = mongoose.model<IRetailerPriceHistory>(
  'RetailerPriceHistory',
  retailerPriceHistorySchema
);

export interface IRetailerScheduledPrice extends Document {
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  mrpPaise: number;
  sellingPricePaise: number;
  costPricePaise?: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  reason?: string;
  status: 'scheduled' | 'applied' | 'cancelled';
  createdBy: Types.ObjectId;
}

const retailerScheduledPriceSchema = new Schema<IRetailerScheduledPrice>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    mrpPaise: { type: Number, required: true, min: 1 },
    sellingPricePaise: { type: Number, required: true, min: 1 },
    costPricePaise: { type: Number, min: 0 },
    effectiveFrom: { type: Date, required: true, index: true },
    effectiveTo: Date,
    reason: String,
    status: { type: String, enum: ['scheduled', 'applied', 'cancelled'], default: 'scheduled', index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export const RetailerScheduledPrice = mongoose.model<IRetailerScheduledPrice>(
  'RetailerScheduledPrice',
  retailerScheduledPriceSchema
);

export interface IRetailerPackagingTask extends Document {
  shopId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  packagingType: string;
  packageCount: number;
  weightKg?: number;
  dimensionsCm?: string;
  checklistCompleted: boolean;
  checklistItems: Array<{ label: string; checked: boolean }>;
  sealVerified: boolean;
  notes?: string;
  packedBy: Types.ObjectId;
  packedByName: string;
  packedAt: Date;
}

const retailerPackagingTaskSchema = new Schema<IRetailerPackagingTask>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    orderNumber: { type: String, required: true },
    packagingType: { type: String, default: 'Carry Bag' },
    packageCount: { type: Number, default: 1, min: 1 },
    weightKg: { type: Number, min: 0 },
    dimensionsCm: String,
    checklistCompleted: { type: Boolean, default: true },
    checklistItems: [{ label: String, checked: Boolean }],
    sealVerified: { type: Boolean, default: false },
    notes: String,
    packedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    packedByName: { type: String, required: true },
    packedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const RetailerPackagingTask = mongoose.model<IRetailerPackagingTask>(
  'RetailerPackagingTask',
  retailerPackagingTaskSchema
);

export interface IRetailerB2BPurchaseReceipt extends Document {
  grnNumber: string;
  shopId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  wholesalerId: Types.ObjectId;
  warehouseId?: Types.ObjectId;
  receivedBy: Types.ObjectId;
  receivedByName: string;
  grnType?: 'full' | 'partial';
  idempotencyKey?: string;
  items: Array<{
    wholesalerProductId: Types.ObjectId;
    shopProductId?: Types.ObjectId;
    name: string;
    sku: string;
    orderedQty: number;
    receivedQty: number;
    damagedQty: number;
    missingQty?: number;
    rejectedQty?: number;
    acceptedIntoShopQty: number;
    batchNo: string;
    expiryDate?: Date;
    costPricePaise: number;
  }>;
  totalAcceptedQty: number;
  totalDamagedQty: number;
  totalMissingQty?: number;
  totalRejectedQty?: number;
  discrepancyReported: boolean;
  notes?: string;
  receivedAt: Date;
}

const retailerB2BPurchaseReceiptSchema = new Schema<IRetailerB2BPurchaseReceipt>(
  {
    grnNumber: { type: String, required: true, unique: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse' },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    receivedByName: { type: String, required: true },
    grnType: { type: String, enum: ['full', 'partial'], default: 'full' },
    idempotencyKey: { type: String, trim: true },
    items: [
      {
        wholesalerProductId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        shopProductId: { type: Schema.Types.ObjectId, ref: 'Product' },
        name: { type: String, required: true },
        sku: { type: String, required: true },
        orderedQty: { type: Number, required: true, min: 0 },
        receivedQty: { type: Number, required: true, min: 0 },
        damagedQty: { type: Number, default: 0, min: 0 },
        missingQty: { type: Number, default: 0, min: 0 },
        rejectedQty: { type: Number, default: 0, min: 0 },
        acceptedIntoShopQty: { type: Number, required: true, min: 0 },
        batchNo: { type: String, required: true },
        expiryDate: Date,
        costPricePaise: { type: Number, required: true, min: 0 },
      },
    ],
    totalAcceptedQty: { type: Number, required: true, min: 0 },
    totalDamagedQty: { type: Number, default: 0, min: 0 },
    totalMissingQty: { type: Number, default: 0, min: 0 },
    totalRejectedQty: { type: Number, default: 0, min: 0 },
    discrepancyReported: { type: Boolean, default: false },
    notes: String,
    receivedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
retailerB2BPurchaseReceiptSchema.index({ shopId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });

export const RetailerB2BPurchaseReceipt = mongoose.model<IRetailerB2BPurchaseReceipt>(
  'RetailerB2BPurchaseReceipt',
  retailerB2BPurchaseReceiptSchema
);

export interface IRetailerOrderSettings extends Document {
  shopId: Types.ObjectId;
  autoAcceptOrders: boolean;
  autoAssignDelivery: boolean;
  defaultPrepTimeMins: number;
  requirePickupCode: boolean;
  requireDeliveryOtp: boolean;
  requireProofOfDelivery: boolean;
  allowCancellationBeforeStatuses: string[];
  returnWindowDays: number;
  codEnabled: boolean;
  maxCodAmountPaise: number;
  soundAlertEnabled: boolean;
  notifyOnNewOrder: boolean;
  notifyOnReturn: boolean;
  orderPrefix: string;
  updatedBy?: Types.ObjectId;
}

const retailerOrderSettingsSchema = new Schema<IRetailerOrderSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    autoAcceptOrders: { type: Boolean, default: false },
    autoAssignDelivery: { type: Boolean, default: false },
    defaultPrepTimeMins: { type: Number, default: 20, min: 5, max: 240 },
    requirePickupCode: { type: Boolean, default: true },
    requireDeliveryOtp: { type: Boolean, default: true },
    requireProofOfDelivery: { type: Boolean, default: false },
    allowCancellationBeforeStatuses: {
      type: [String],
      default: ['pending', 'pending_acceptance', 'confirmed', 'accepted', 'processing'],
    },
    returnWindowDays: { type: Number, default: 7, min: 0, max: 30 },
    codEnabled: { type: Boolean, default: true },
    maxCodAmountPaise: { type: Number, default: 1000000, min: 0 },
    soundAlertEnabled: { type: Boolean, default: true },
    notifyOnNewOrder: { type: Boolean, default: true },
    notifyOnReturn: { type: Boolean, default: true },
    orderPrefix: { type: String, default: 'B2C', trim: true, uppercase: true, maxlength: 10 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerOrderSettings = mongoose.model<IRetailerOrderSettings>(
  'RetailerOrderSettings',
  retailerOrderSettingsSchema
);

export interface IRetailerCustomerNote {
  noteId: string;
  content: string;
  authorId: Types.ObjectId;
  authorName: string;
  authorRole: string;
  isPrivate: boolean;
  isDeleted: boolean;
  editHistory: Array<{
    previousContent: string;
    editedBy: Types.ObjectId;
    editedByName: string;
    editedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface IRetailerCustomerRelation extends Document {
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  associationSource: 'b2c_order' | 'pos_bill' | 'khata_credit' | 'manual_sync';
  status: 'active' | 'inactive' | 'restricted';
  firstOrderId?: Types.ObjectId;
  firstOrderAt?: Date;
  latestOrderId?: Types.ObjectId;
  latestOrderAt?: Date;
  tags: string[];
  manualCreditRestriction?: {
    restricted: boolean;
    reason?: string;
    updatedBy?: Types.ObjectId;
    updatedAt?: Date;
  };
  internalNotes: IRetailerCustomerNote[];
  createdAt: Date;
  updatedAt: Date;
}

const retailerCustomerRelationSchema = new Schema<IRetailerCustomerRelation>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    associationSource: {
      type: String,
      enum: ['b2c_order', 'pos_bill', 'khata_credit', 'manual_sync'],
      default: 'b2c_order',
    },
    status: { type: String, enum: ['active', 'inactive', 'restricted'], default: 'active', index: true },
    firstOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    firstOrderAt: { type: Date, index: true },
    latestOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    latestOrderAt: { type: Date, index: true },
    tags: { type: [String], default: [] },
    manualCreditRestriction: {
      restricted: { type: Boolean, default: false },
      reason: String,
      updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      updatedAt: Date,
    },
    internalNotes: [
      {
        noteId: { type: String, required: true },
        content: { type: String, required: true, maxlength: 1500 },
        authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        authorName: { type: String, required: true },
        authorRole: { type: String, required: true },
        isPrivate: { type: Boolean, default: true },
        isDeleted: { type: Boolean, default: false },
        editHistory: [
          {
            previousContent: String,
            editedBy: { type: Schema.Types.ObjectId, ref: 'User' },
            editedByName: String,
            editedAt: { type: Date, default: Date.now },
          },
        ],
        createdAt: { type: Date, default: Date.now },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
retailerCustomerRelationSchema.index({ shopId: 1, customerId: 1 }, { unique: true });
retailerCustomerRelationSchema.index({ shopId: 1, latestOrderAt: -1 });
retailerCustomerRelationSchema.index({ shopId: 1, firstOrderAt: -1 });
retailerCustomerRelationSchema.index({ shopId: 1, tags: 1 });

export const RetailerCustomerRelation = mongoose.model<IRetailerCustomerRelation>(
  'RetailerCustomerRelation',
  retailerCustomerRelationSchema
);

export interface IRetailerCustomerSettings extends Document {
  shopId: Types.ObjectId;
  newCustomerWindowDays: number;
  regularMinCompletedOrders: number;
  regularEvaluationDays: number;
  regularRecentActivityDays: number;
  highValueMinSpentPaise: number;
  inactiveAfterDays: number;
  creditEligibilityMinOrders: number;
  creditEligibilityMinSpendPaise: number;
  maskContactForBasicStaff: boolean;
  auditSensitiveReads: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerCustomerSettingsSchema = new Schema<IRetailerCustomerSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    newCustomerWindowDays: { type: Number, default: 30, min: 1, max: 180 },
    regularMinCompletedOrders: { type: Number, default: 3, min: 2, max: 50 },
    regularEvaluationDays: { type: Number, default: 90, min: 7, max: 730 },
    regularRecentActivityDays: { type: Number, default: 45, min: 1, max: 365 },
    highValueMinSpentPaise: { type: Number, default: 500000, min: 10000 },
    inactiveAfterDays: { type: Number, default: 60, min: 7, max: 730 },
    creditEligibilityMinOrders: { type: Number, default: 2, min: 0, max: 50 },
    creditEligibilityMinSpendPaise: { type: Number, default: 100000, min: 0 },
    maskContactForBasicStaff: { type: Boolean, default: true },
    auditSensitiveReads: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerCustomerSettings = mongoose.model<IRetailerCustomerSettings>(
  'RetailerCustomerSettings',
  retailerCustomerSettingsSchema
);

export interface IRetailerMarketplaceSettings extends Document {
  shopId: Types.ObjectId;
  defaultDeliveryAddressId?: Types.ObjectId;
  preferredFulfillmentType: 'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup';
  preferredPaymentMethod: 'upi' | 'card' | 'netbanking' | 'gateway' | 'supplier_credit';
  autoCreateMissingProducts: boolean;
  allowPartialGrn: boolean;
  requireDamageNotesOnGrn: boolean;
  lowStockAutoReorderAlert: boolean;
  showGstInclusivePrices: boolean;
  notifyOrderUpdates: boolean;
  notifyPriceSlabs: boolean;
  notifyCreditDue: boolean;
  maxDistanceKm: number;
  defaultSort: 'recommended' | 'nearest' | 'rating' | 'lowest_min_order' | 'fastest_dispatch';
  updatedBy?: Types.ObjectId;
}

const retailerMarketplaceSettingsSchema = new Schema<IRetailerMarketplaceSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    defaultDeliveryAddressId: { type: Schema.Types.ObjectId, ref: 'Address' },
    preferredFulfillmentType: {
      type: String,
      enum: ['wholesaler_delivery', 'third_party_transport', 'buyer_pickup'],
      default: 'wholesaler_delivery',
    },
    preferredPaymentMethod: {
      type: String,
      enum: ['upi', 'card', 'netbanking', 'gateway', 'supplier_credit'],
      default: 'upi',
    },
    autoCreateMissingProducts: { type: Boolean, default: true },
    allowPartialGrn: { type: Boolean, default: true },
    requireDamageNotesOnGrn: { type: Boolean, default: true },
    lowStockAutoReorderAlert: { type: Boolean, default: true },
    showGstInclusivePrices: { type: Boolean, default: false },
    notifyOrderUpdates: { type: Boolean, default: true },
    notifyPriceSlabs: { type: Boolean, default: true },
    notifyCreditDue: { type: Boolean, default: true },
    maxDistanceKm: { type: Number, default: 50, min: 1, max: 500 },
    defaultSort: {
      type: String,
      enum: ['recommended', 'nearest', 'rating', 'lowest_min_order', 'fastest_dispatch'],
      default: 'recommended',
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerMarketplaceSettings = mongoose.model<IRetailerMarketplaceSettings>(
  'RetailerMarketplaceSettings',
  retailerMarketplaceSettingsSchema
);

export interface IRetailerB2BCreditSettings extends Document {
  shopId: Types.ObjectId;
  warningThresholdPct: number;
  highUtilizationThresholdPct: number;
  upcomingDueWindowDays: number;
  defaultRepaymentMethod: 'upi' | 'bank_transfer' | 'online';
  notifyOnApproval: boolean;
  notifyOnLimitChange: boolean;
  notifyOnPurchase: boolean;
  notifyOnRepayment: boolean;
  notifyOnDueApproaching: boolean;
  notifyOnOverdue: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerB2BCreditSettingsSchema = new Schema<IRetailerB2BCreditSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    warningThresholdPct: { type: Number, default: 70, min: 30, max: 95 },
    highUtilizationThresholdPct: { type: Number, default: 85, min: 50, max: 99 },
    upcomingDueWindowDays: { type: Number, default: 7, min: 1, max: 30 },
    defaultRepaymentMethod: { type: String, enum: ['upi', 'bank_transfer', 'online'], default: 'upi' },
    notifyOnApproval: { type: Boolean, default: true },
    notifyOnLimitChange: { type: Boolean, default: true },
    notifyOnPurchase: { type: Boolean, default: true },
    notifyOnRepayment: { type: Boolean, default: true },
    notifyOnDueApproaching: { type: Boolean, default: true },
    notifyOnOverdue: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerB2BCreditSettings = mongoose.model<IRetailerB2BCreditSettings>(
  'RetailerB2BCreditSettings',
  retailerB2BCreditSettingsSchema
);

// MODULE 12: RETAILER FINANCE & SETTLEMENT MODELS
export const RETAILER_PAYOUT_STATUSES = [
  'pending',
  'processing',
  'paid',
  'failed',
  'on_hold',
] as const;

export type RetailerPayoutStatus = (typeof RETAILER_PAYOUT_STATUSES)[number];

export interface IRetailerBankAccount extends Document {
  shopId: Types.ObjectId;
  accountHolderName: string;
  accountNumberEncrypted: string;
  accountNumberMasked: string;
  bankName: string;
  bankCode?: string;
  branchName?: string;
  branchAddress?: string;
  bankCity?: string;
  bankDistrict?: string;
  bankState?: string;
  ifscCode: string;
  micrCode?: string;
  bankContact?: string;
  upiId?: string;
  accountType: 'current' | 'savings' | 'overdraft';
  isPrimary: boolean;
  verificationStatus: 'pending_verification' | 'verified' | 'rejected';
  verificationMethod?: 'admin_manual' | 'penny_drop_gateway';
  verificationNotes?: string;
  verifiedBy?: Types.ObjectId;
  verifiedByName?: string;
  verifiedAt?: Date;
  isActive: boolean;
  updatedBy?: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
}

const retailerBankAccountSchema = new Schema<IRetailerBankAccount>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    accountHolderName: { type: String, required: true, trim: true },
    accountNumberEncrypted: { type: String, required: true },
    accountNumberMasked: { type: String, required: true },
    bankName: { type: String, required: true, trim: true },
    bankCode: { type: String, trim: true },
    branchName: { type: String, trim: true },
    branchAddress: { type: String, trim: true },
    bankCity: { type: String, trim: true },
    bankDistrict: { type: String, trim: true },
    bankState: { type: String, trim: true },
    ifscCode: { type: String, required: true, uppercase: true, trim: true },
    micrCode: { type: String, trim: true },
    bankContact: { type: String, trim: true },
    upiId: { type: String, trim: true },
    accountType: { type: String, enum: ['current', 'savings', 'overdraft'], default: 'current' },
    isPrimary: { type: Boolean, default: false, index: true },
    verificationStatus: {
      type: String,
      enum: ['pending_verification', 'verified', 'rejected'],
      default: 'pending_verification',
      index: true,
    },
    verificationMethod: {
      type: String,
      enum: ['admin_manual', 'penny_drop_gateway'],
      default: 'admin_manual',
    },
    verificationNotes: String,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedByName: String,
    verifiedAt: Date,
    isActive: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
retailerBankAccountSchema.index({ shopId: 1, isPrimary: 1, isActive: 1 });

export const RetailerBankAccount = mongoose.model<IRetailerBankAccount>(
  'RetailerBankAccount',
  retailerBankAccountSchema
);

export interface IRetailerPayout extends Document {
  payoutId: string;
  idempotencyKey?: string;
  shopId: Types.ObjectId;
  settlementId?: Types.ObjectId;
  settlementIds: Types.ObjectId[];
  settlementRef: string;
  bankAccountId?: Types.ObjectId;
  bankAccountMasked: string;
  beneficiaryName: string;
  bankName: string;
  ifscCode: string;
  upiId?: string;
  grossPaise: number;
  commissionPaise: number;
  commissionTaxPaise: number;
  taxDeductionPaise: number;
  refundDeductionPaise: number;
  amountPaise: number;
  payoutMethod: 'bank_transfer' | 'imps' | 'neft' | 'rtgs' | 'upi';
  providerMode: 'gateway_payout' | 'manual_settlement';
  providerReference?: string;
  utrNumber?: string;
  status: RetailerPayoutStatus;
  holdReason?: string;
  failureReason?: string;
  requestedBy: Types.ObjectId;
  requestedByName?: string;
  processedBy?: Types.ObjectId;
  processedByName?: string;
  processedAt?: Date;
  paidAt?: Date;
  retryCount: number;
  notes?: string;
  history: Array<{
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const retailerPayoutSchema = new Schema<IRetailerPayout>(
  {
    payoutId: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement' },
    settlementIds: [{ type: Schema.Types.ObjectId, ref: 'Settlement' }],
    settlementRef: { type: String, required: true, trim: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'RetailerBankAccount' },
    bankAccountMasked: { type: String, required: true },
    beneficiaryName: { type: String, required: true },
    bankName: { type: String, required: true },
    ifscCode: { type: String, required: true },
    upiId: String,
    grossPaise: { type: Number, default: 0, min: 0 },
    commissionPaise: { type: Number, default: 0, min: 0 },
    commissionTaxPaise: { type: Number, default: 0, min: 0 },
    taxDeductionPaise: { type: Number, default: 0, min: 0 },
    refundDeductionPaise: { type: Number, default: 0, min: 0 },
    amountPaise: { type: Number, required: true, min: 1 },
    payoutMethod: {
      type: String,
      enum: ['bank_transfer', 'imps', 'neft', 'rtgs', 'upi'],
      default: 'bank_transfer',
    },
    providerMode: {
      type: String,
      enum: ['gateway_payout', 'manual_settlement'],
      default: 'manual_settlement',
    },
    providerReference: String,
    utrNumber: { type: String, index: true },
    status: {
      type: String,
      enum: RETAILER_PAYOUT_STATUSES,
      default: 'pending',
      index: true,
    },
    holdReason: String,
    failureReason: String,
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: String,
    processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    processedByName: String,
    processedAt: Date,
    paidAt: Date,
    retryCount: { type: Number, default: 0 },
    notes: String,
    history: [
      {
        status: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

retailerPayoutSchema.index(
  { settlementId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      settlementId: { $type: 'objectId' },
      status: { $in: ['pending', 'processing', 'paid', 'on_hold'] },
    },
  }
);
retailerPayoutSchema.index({ shopId: 1, createdAt: -1 });

export const RetailerPayout = mongoose.model<IRetailerPayout>('RetailerPayout', retailerPayoutSchema);

export interface IRetailerSettlementSettings extends Document {
  shopId: Types.ObjectId;
  payoutFrequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'manual';
  preferredPayoutMethod: 'bank_transfer' | 'imps' | 'neft' | 'rtgs' | 'upi';
  autoSettlementEnabled: boolean;
  minimumPayoutThresholdPaise: number;
  autoHoldOnBankChange: boolean;
  requireBankVerificationBeforePayout: boolean;
  includePosInGrossSales: boolean;
  gstFilingFrequency: 'monthly' | 'quarterly';
  gstin?: string;
  pan?: string;
  invoiceTaxDisplayMode: 'exclusive' | 'inclusive';
  statementEmailNotifications: boolean;
  notifyOnPayoutCreated: boolean;
  notifyOnPayoutPaid: boolean;
  notifyOnPayoutFailed: boolean;
  notifyOnPayoutHold: boolean;
  notifyOnRefundProcessed: boolean;
  notifyOnBankVerified: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerSettlementSettingsSchema = new Schema<IRetailerSettlementSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    payoutFrequency: {
      type: String,
      enum: ['daily', 'weekly', 'biweekly', 'monthly', 'manual'],
      default: 'weekly',
    },
    preferredPayoutMethod: {
      type: String,
      enum: ['bank_transfer', 'imps', 'neft', 'rtgs', 'upi'],
      default: 'bank_transfer',
    },
    autoSettlementEnabled: { type: Boolean, default: true },
    minimumPayoutThresholdPaise: { type: Number, default: 10000, min: 100 },
    autoHoldOnBankChange: { type: Boolean, default: true },
    requireBankVerificationBeforePayout: { type: Boolean, default: true },
    includePosInGrossSales: { type: Boolean, default: true },
    gstFilingFrequency: { type: String, enum: ['monthly', 'quarterly'], default: 'monthly' },
    gstin: String,
    pan: String,
    invoiceTaxDisplayMode: { type: String, enum: ['exclusive', 'inclusive'], default: 'inclusive' },
    statementEmailNotifications: { type: Boolean, default: true },
    notifyOnPayoutCreated: { type: Boolean, default: true },
    notifyOnPayoutPaid: { type: Boolean, default: true },
    notifyOnPayoutFailed: { type: Boolean, default: true },
    notifyOnPayoutHold: { type: Boolean, default: true },
    notifyOnRefundProcessed: { type: Boolean, default: true },
    notifyOnBankVerified: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerSettlementSettings = mongoose.model<IRetailerSettlementSettings>(
  'RetailerSettlementSettings',
  retailerSettlementSettingsSchema
);

export interface IRetailerFinancialStatement extends Document {
  statementRef: string;
  shopId: Types.ObjectId;
  statementType:
    | 'sales'
    | 'commission'
    | 'tax_gst'
    | 'payout'
    | 'refund'
    | 'reconciliation'
    | 'monthly_summary'
    | 'annual_financial'
    | 'full_ledger';
  format: 'pdf' | 'xlsx' | 'csv';
  datePreset: string;
  periodStart: Date;
  periodEnd: Date;
  rowCount: number;
  totalGrossPaise: number;
  totalCommissionPaise: number;
  totalTaxPaise: number;
  totalRefundPaise: number;
  totalNetEarningsPaise: number;
  totalPayoutPaise: number;
  generatedBy: Types.ObjectId;
  generatedByName?: string;
  notes?: string;
}

const retailerFinancialStatementSchema = new Schema<IRetailerFinancialStatement>(
  {
    statementRef: { type: String, required: true, unique: true, trim: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    statementType: {
      type: String,
      enum: [
        'sales',
        'commission',
        'tax_gst',
        'payout',
        'refund',
        'reconciliation',
        'monthly_summary',
        'annual_financial',
        'full_ledger',
      ],
      required: true,
    },
    format: { type: String, enum: ['pdf', 'xlsx', 'csv'], required: true },
    datePreset: { type: String, default: 'this_month' },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    rowCount: { type: Number, default: 0 },
    totalGrossPaise: { type: Number, default: 0 },
    totalCommissionPaise: { type: Number, default: 0 },
    totalTaxPaise: { type: Number, default: 0 },
    totalRefundPaise: { type: Number, default: 0 },
    totalNetEarningsPaise: { type: Number, default: 0 },
    totalPayoutPaise: { type: Number, default: 0 },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    generatedByName: String,
    notes: String,
  },
  { timestamps: true }
);
retailerFinancialStatementSchema.index({ shopId: 1, createdAt: -1 });

export const RetailerFinancialStatement = mongoose.model<IRetailerFinancialStatement>(
  'RetailerFinancialStatement',
  retailerFinancialStatementSchema
);

// MODULE 14: RETAILER DELIVERY MANAGEMENT MODELS
export interface IRetailerDeliveryAssignment extends Document {
  assignmentRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  deliveryId?: Types.ObjectId;
  shopId: Types.ObjectId;
  deliveryPartnerId: Types.ObjectId;
  previousPartnerId?: Types.ObjectId;
  assignmentMethod: 'manual' | 'suggested' | 'auto';
  status: 'assigned' | 'accepted' | 'rejected' | 'reassigned' | 'cancelled' | 'completed';
  rejectionReason?: string;
  reassignmentReason?: string;
  notes?: string;
  assignedBy: Types.ObjectId;
  assignedByName?: string;
  assignedAt: Date;
  respondedAt?: Date;
  completedAt?: Date;
  history: Array<{
    action: string;
    partnerId?: Types.ObjectId;
    previousPartnerId?: Types.ObjectId;
    reason?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
}

const retailerDeliveryAssignmentSchema = new Schema<IRetailerDeliveryAssignment>(
  {
    assignmentRef: { type: String, required: true, unique: true, trim: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, required: true, trim: true },
    deliveryId: { type: Schema.Types.ObjectId, ref: 'Delivery', index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner', required: true, index: true },
    previousPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
    assignmentMethod: { type: String, enum: ['manual', 'suggested', 'auto'], default: 'manual' },
    status: {
      type: String,
      enum: ['assigned', 'accepted', 'rejected', 'reassigned', 'cancelled', 'completed'],
      default: 'assigned',
      index: true,
    },
    rejectionReason: String,
    reassignmentReason: String,
    notes: String,
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assignedByName: String,
    assignedAt: { type: Date, default: Date.now },
    respondedAt: Date,
    completedAt: Date,
    history: [
      {
        action: { type: String, required: true },
        partnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
        previousPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
        reason: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
// Guarantees at most one active assignment per order at a time
retailerDeliveryAssignmentSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['assigned', 'accepted'] } },
  }
);
retailerDeliveryAssignmentSchema.index({ shopId: 1, createdAt: -1 });

export const RetailerDeliveryAssignment = mongoose.model<IRetailerDeliveryAssignment>(
  'RetailerDeliveryAssignment',
  retailerDeliveryAssignmentSchema
);

export interface IRetailerDeliveryChargeRule extends Document {
  ruleRef: string;
  shopId: Types.ObjectId;
  chargeName: string;
  chargeType:
    | 'fixed'
    | 'distance_based'
    | 'order_value_based'
    | 'free_above'
    | 'pincode_based'
    | 'area_based'
    | 'pickup_charge';
  pincode?: string;
  areaName?: string;
  minOrderPaise: number;
  maxOrderPaise?: number;
  minDistanceKm?: number;
  maxDistanceKm?: number;
  baseChargePaise: number;
  perKmChargePaise: number;
  minChargePaise: number;
  maxChargePaise?: number;
  freeDeliveryThresholdPaise?: number;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  priority: number;
  isActive: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerDeliveryChargeRuleSchema = new Schema<IRetailerDeliveryChargeRule>(
  {
    ruleRef: { type: String, required: true, unique: true, trim: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    chargeName: { type: String, required: true, trim: true },
    chargeType: {
      type: String,
      enum: [
        'fixed',
        'distance_based',
        'order_value_based',
        'free_above',
        'pincode_based',
        'area_based',
        'pickup_charge',
      ],
      required: true,
    },
    pincode: { type: String, trim: true },
    areaName: { type: String, trim: true },
    minOrderPaise: { type: Number, default: 0, min: 0 },
    maxOrderPaise: { type: Number, min: 0 },
    minDistanceKm: { type: Number, default: 0, min: 0 },
    maxDistanceKm: { type: Number, min: 0 },
    baseChargePaise: { type: Number, default: 0, min: 0 },
    perKmChargePaise: { type: Number, default: 0, min: 0 },
    minChargePaise: { type: Number, default: 0, min: 0 },
    maxChargePaise: { type: Number, min: 0 },
    freeDeliveryThresholdPaise: { type: Number, min: 0 },
    effectiveFrom: Date,
    effectiveTo: Date,
    priority: { type: Number, default: 10 },
    isActive: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
retailerDeliveryChargeRuleSchema.index({ shopId: 1, isActive: 1, priority: 1 });

export const RetailerDeliveryChargeRule = mongoose.model<IRetailerDeliveryChargeRule>(
  'RetailerDeliveryChargeRule',
  retailerDeliveryChargeRuleSchema
);

export interface IRetailerDeliverySlot extends Document {
  slotRef: string;
  shopId: Types.ObjectId;
  slotName: string;
  slotType: 'delivery' | 'pickup' | 'both';
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  applicableDays: string[]; // ['mon','tue',...]
  applicablePincodes: string[]; // empty => all serviceable pincodes
  maxOrders: number;
  maxCapacity: number;
  minPrepTimeMins: number;
  advanceBookingDays: number;
  cutoffMinsBeforeStart: number;
  isActive: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerDeliverySlotSchema = new Schema<IRetailerDeliverySlot>(
  {
    slotRef: { type: String, required: true, unique: true, trim: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    slotName: { type: String, required: true, trim: true },
    slotType: { type: String, enum: ['delivery', 'pickup', 'both'], default: 'both' },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    applicableDays: { type: [String], default: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
    applicablePincodes: { type: [String], default: [] },
    maxOrders: { type: Number, default: 15, min: 1 },
    maxCapacity: { type: Number, default: 15, min: 1 },
    minPrepTimeMins: { type: Number, default: 20, min: 0 },
    advanceBookingDays: { type: Number, default: 3, min: 1, max: 30 },
    cutoffMinsBeforeStart: { type: Number, default: 30, min: 0 },
    isActive: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
retailerDeliverySlotSchema.index({ shopId: 1, isActive: 1, startTime: 1 });

export const RetailerDeliverySlot = mongoose.model<IRetailerDeliverySlot>(
  'RetailerDeliverySlot',
  retailerDeliverySlotSchema
);

export interface IRetailerDeliveryProof extends Document {
  proofRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  deliveryId?: Types.ObjectId;
  shopId: Types.ObjectId;
  deliveryPartnerId?: Types.ObjectId;
  verificationMethod:
    | 'customer_otp'
    | 'delivery_photo'
    | 'customer_signature'
    | 'authorized_recipient'
    | 'authorized_staff';
  otpHash?: string;
  otpExpiresAt?: Date;
  otpAttempts: number;
  otpMaxAttempts: number;
  otpUsedAt?: Date;
  proofImageUrl?: string;
  signatureDataUrl?: string;
  recipientName?: string;
  deliveryLocation?: { lat: number; lng: number; capturedAt: Date };
  notes?: string;
  verificationStatus: 'pending' | 'verified' | 'failed';
  verifiedBy?: Types.ObjectId;
  verifiedByName?: string;
  verifiedAt?: Date;
  attemptsLog: Array<{
    method: string;
    success: boolean;
    reason?: string;
    actorId?: Types.ObjectId;
    timestamp: Date;
  }>;
}

const retailerDeliveryProofSchema = new Schema<IRetailerDeliveryProof>(
  {
    proofRef: { type: String, required: true, unique: true, trim: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    orderNumber: { type: String, required: true },
    deliveryId: { type: Schema.Types.ObjectId, ref: 'Delivery', index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
    verificationMethod: {
      type: String,
      enum: ['customer_otp', 'delivery_photo', 'customer_signature', 'authorized_recipient', 'authorized_staff'],
      default: 'customer_otp',
    },
    otpHash: String,
    otpExpiresAt: Date,
    otpAttempts: { type: Number, default: 0 },
    otpMaxAttempts: { type: Number, default: 5 },
    otpUsedAt: Date,
    proofImageUrl: String,
    signatureDataUrl: String,
    recipientName: String,
    deliveryLocation: {
      lat: Number,
      lng: Number,
      capturedAt: Date,
    },
    notes: String,
    verificationStatus: { type: String, enum: ['pending', 'verified', 'failed'], default: 'pending', index: true },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedByName: String,
    verifiedAt: Date,
    attemptsLog: [
      {
        method: String,
        success: Boolean,
        reason: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const RetailerDeliveryProof = mongoose.model<IRetailerDeliveryProof>(
  'RetailerDeliveryProof',
  retailerDeliveryProofSchema
);

export interface IRetailerDeliveryReturn extends Document {
  returnRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  deliveryId?: Types.ObjectId;
  shopId: Types.ObjectId;
  deliveryPartnerId?: Types.ObjectId;
  failureReason:
    | 'customer_unavailable'
    | 'incorrect_address'
    | 'customer_refused'
    | 'customer_not_reachable'
    | 'area_inaccessible'
    | 'other';
  failureNotes?: string;
  failureProofUrl?: string;
  resolutionDecision: 'pending' | 'retry' | 'reschedule' | 'cancel' | 'return';
  returnStatus: 'none' | 'return_initiated' | 'return_in_transit' | 'returned_to_store' | 'inventory_review' | 'return_completed';
  rescheduledSlotKey?: string;
  rescheduledDate?: string;
  inventoryReviewPassed?: boolean;
  inventoryReviewedBy?: Types.ObjectId;
  inventoryReviewedAt?: Date;
  linkedRefundId?: Types.ObjectId;
  history: Array<{
    status: string;
    note?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
}

const retailerDeliveryReturnSchema = new Schema<IRetailerDeliveryReturn>(
  {
    returnRef: { type: String, required: true, unique: true, trim: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    deliveryId: { type: Schema.Types.ObjectId, ref: 'Delivery', index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
    failureReason: {
      type: String,
      enum: [
        'customer_unavailable',
        'incorrect_address',
        'customer_refused',
        'customer_not_reachable',
        'area_inaccessible',
        'other',
      ],
      required: true,
    },
    failureNotes: String,
    failureProofUrl: String,
    resolutionDecision: {
      type: String,
      enum: ['pending', 'retry', 'reschedule', 'cancel', 'return'],
      default: 'pending',
    },
    returnStatus: {
      type: String,
      enum: ['none', 'return_initiated', 'return_in_transit', 'returned_to_store', 'inventory_review', 'return_completed'],
      default: 'none',
      index: true,
    },
    rescheduledSlotKey: String,
    rescheduledDate: String,
    inventoryReviewPassed: Boolean,
    inventoryReviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    inventoryReviewedAt: Date,
    linkedRefundId: { type: Schema.Types.ObjectId, ref: 'Refund' },
    history: [
      {
        status: { type: String, required: true },
        note: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
retailerDeliveryReturnSchema.index({ shopId: 1, createdAt: -1 });

export const RetailerDeliveryReturn = mongoose.model<IRetailerDeliveryReturn>(
  'RetailerDeliveryReturn',
  retailerDeliveryReturnSchema
);

export interface IRetailerDeliverySettings extends Document {
  shopId: Types.ObjectId;
  autoAssignEnabled: boolean;
  autoAssignMethod: 'nearest_available' | 'lowest_workload';
  requireAssignmentAcceptance: boolean;
  requireDeliveryOtp: boolean;
  requireProofPhoto: boolean;
  requirePickupVerification: boolean;
  maxConcurrentDeliveriesPerRider: number;
  restrictedPincodes: string[];
  customServiceAreas: Array<{
    name: string;
    city: string;
    pincode: string;
    isActive: boolean;
  }>;
  pickupFeePaise: number;
  allowPickupOrders: boolean;
  slaDeliveryMins: number;
  notifyOnAssignment: boolean;
  notifyOnFailure: boolean;
  notifyOnCompletion: boolean;
  updatedBy?: Types.ObjectId;
}

const retailerDeliverySettingsSchema = new Schema<IRetailerDeliverySettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    autoAssignEnabled: { type: Boolean, default: false },
    autoAssignMethod: { type: String, enum: ['nearest_available', 'lowest_workload'], default: 'lowest_workload' },
    requireAssignmentAcceptance: { type: Boolean, default: true },
    requireDeliveryOtp: { type: Boolean, default: true },
    requireProofPhoto: { type: Boolean, default: false },
    requirePickupVerification: { type: Boolean, default: true },
    maxConcurrentDeliveriesPerRider: { type: Number, default: 2, min: 1, max: 10 },
    restrictedPincodes: { type: [String], default: [] },
    customServiceAreas: [
      {
        name: { type: String, required: true, trim: true },
        city: { type: String, default: '' },
        pincode: { type: String, required: true, trim: true },
        isActive: { type: Boolean, default: true },
      },
    ],
    pickupFeePaise: { type: Number, default: 0, min: 0 },
    allowPickupOrders: { type: Boolean, default: true },
    slaDeliveryMins: { type: Number, default: 45, min: 10, max: 480 },
    notifyOnAssignment: { type: Boolean, default: true },
    notifyOnFailure: { type: Boolean, default: true },
    notifyOnCompletion: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const RetailerDeliverySettings = mongoose.model<IRetailerDeliverySettings>(
  'RetailerDeliverySettings',
  retailerDeliverySettingsSchema
);

export interface IRetailerStaffInvitation extends Document {
  inviteRef: string;
  shopId: Types.ObjectId;
  staffMemberId: Types.ObjectId;
  fullName: string;
  mobile: string;
  email?: string;
  designation?: string;
  department?: string;
  roleId?: Types.ObjectId;
  roleCode: string;
  roleName: string;
  assignedPermissions: string[];
  tokenHash: string;
  deliveryChannel: 'email' | 'sms' | 'in_app';
  providerStatus: 'delivered' | 'unconfigured_provider' | 'failed';
  providerReason?: string;
  expiresAt: Date;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  invitedBy: Types.ObjectId;
  invitedByName: string;
  acceptedAt?: Date;
  acceptedUserId?: Types.ObjectId;
  revokedBy?: Types.ObjectId;
  revokedAt?: Date;
}

const retailerStaffInvitationSchema = new Schema<IRetailerStaffInvitation>(
  {
    inviteRef: { type: String, required: true, unique: true, trim: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    staffMemberId: { type: Schema.Types.ObjectId, ref: 'RetailerStaffMember', required: true, index: true },
    fullName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    designation: { type: String, default: '' },
    department: { type: String, default: '' },
    roleId: { type: Schema.Types.ObjectId, ref: 'RetailerStaffRole' },
    roleCode: { type: String, required: true, trim: true, lowercase: true },
    roleName: { type: String, required: true, trim: true },
    assignedPermissions: { type: [String], default: [] },
    tokenHash: { type: String, required: true, unique: true, select: false },
    deliveryChannel: { type: String, enum: ['email', 'sms', 'in_app'], default: 'sms' },
    providerStatus: {
      type: String,
      enum: ['delivered', 'unconfigured_provider', 'failed'],
      default: 'unconfigured_provider',
    },
    providerReason: { type: String, default: '' },
    expiresAt: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'expired', 'revoked'],
      default: 'pending',
      index: true,
    },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    invitedByName: { type: String, required: true },
    acceptedAt: Date,
    acceptedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    revokedAt: Date,
  },
  { timestamps: true }
);
retailerStaffInvitationSchema.index({ shopId: 1, mobile: 1, status: 1 });

export const RetailerStaffInvitation = mongoose.model<IRetailerStaffInvitation>(
  'RetailerStaffInvitation',
  retailerStaffInvitationSchema
);

export interface IRetailerStaffSettings extends Document {
  shopId: Types.ObjectId;
  defaultInvitationExpiryHours: number;
  requireInvitationActivation: boolean;
  maxActiveSessionsPerStaff: number;
  autoRevokeSessionsOnSuspend: boolean;
  notifyOwnerOnSensitiveAction: boolean;
  notifyStaffOnRoleChange: boolean;
  allowStaffSelfPasswordReset: boolean;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const retailerStaffSettingsSchema = new Schema<IRetailerStaffSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    defaultInvitationExpiryHours: { type: Number, default: 72, min: 1, max: 720 },
    requireInvitationActivation: { type: Boolean, default: true },
    maxActiveSessionsPerStaff: { type: Number, default: 3, min: 1, max: 20 },
    autoRevokeSessionsOnSuspend: { type: Boolean, default: true },
    notifyOwnerOnSensitiveAction: { type: Boolean, default: true },
    notifyStaffOnRoleChange: { type: Boolean, default: true },
    allowStaffSelfPasswordReset: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

export const RetailerStaffSettings = mongoose.model<IRetailerStaffSettings>(
  'RetailerStaffSettings',
  retailerStaffSettingsSchema
);
