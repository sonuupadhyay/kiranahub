import mongoose, { Document, Schema, Types } from 'mongoose';

export const WHOLESALER_STAFF_PERMISSIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'export',
  'manage_inventory',
  'manage_orders',
  'manage_finance',
] as const;

export type WholesalerStaffPermission = (typeof WHOLESALER_STAFF_PERMISSIONS)[number];

export interface IRetailerRelationship extends Document {
  retailerCode?: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  shopId?: Types.ObjectId;
  businessProfileId?: Types.ObjectId;
  businessName: string;
  ownerName: string;
  mobile: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  gstin?: string;
  status: 'pending' | 'approved' | 'rejected' | 'active' | 'inactive' | 'blocked';
  onboardingStage?: 'requested' | 'pending_review' | 'info_requested' | 'approved' | 'rejected';
  priceListName?: string;
  notes?: string;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectedBy?: Types.ObjectId;
  rejectedAt?: Date;
  rejectionReason?: string;
  infoRequestedAt?: Date;
  infoRequestMessage?: string;
  activatedBy?: Types.ObjectId;
  activatedAt?: Date;
  inactivatedBy?: Types.ObjectId;
  inactivatedAt?: Date;
  inactivityReason?: string;
  blockedBy?: Types.ObjectId;
  blockedByName?: string;
  blockedAt?: Date;
  blockingReason?: string;
  approvalHistory?: Array<{
    action: string;
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    reason?: string;
    timestamp: Date;
  }>;
  statusHistory?: Array<{
    previousStatus?: string;
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    reason?: string;
    timestamp: Date;
  }>;
}

const retailerRelationshipSchema = new Schema<IRetailerRelationship>(
  {
    retailerCode: { type: String, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop' },
    businessProfileId: { type: Schema.Types.ObjectId, ref: 'BusinessProfile' },
    businessName: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    address: String,
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    pincode: { type: String, index: true },
    gstin: { type: String, uppercase: true, trim: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'active', 'inactive', 'blocked'],
      default: 'pending',
      index: true,
    },
    onboardingStage: {
      type: String,
      enum: ['requested', 'pending_review', 'info_requested', 'approved', 'rejected'],
      default: 'requested',
      index: true,
    },
    priceListName: { type: String, default: 'Standard Wholesale' },
    notes: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: Date,
    rejectionReason: String,
    infoRequestedAt: Date,
    infoRequestMessage: String,
    activatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    activatedAt: Date,
    inactivatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    inactivatedAt: Date,
    inactivityReason: String,
    blockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    blockedByName: String,
    blockedAt: Date,
    blockingReason: String,
    approvalHistory: [
      {
        action: String,
        status: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        reason: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    statusHistory: [
      {
        previousStatus: String,
        status: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        reason: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
retailerRelationshipSchema.pre('validate', function (next) {
  if (!this.retailerCode) {
    this.retailerCode = `RET-${Date.now().toString(36).toUpperCase().slice(-5)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  }
  next();
});
retailerRelationshipSchema.index({ wholesalerId: 1, buyerId: 1 }, { unique: true });
retailerRelationshipSchema.index({ wholesalerId: 1, status: 1, createdAt: -1 });
retailerRelationshipSchema.index({ wholesalerId: 1, city: 1, pincode: 1 });

export const RetailerRelationship = mongoose.model<IRetailerRelationship>(
  'RetailerRelationship',
  retailerRelationshipSchema
);

export interface IRetailerActivity extends Document {
  wholesalerId: Types.ObjectId;
  retailerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  eventType: string;
  title: string;
  description?: string;
  sourceType: string;
  sourceRef: string;
  metadata?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName?: string;
  actorRole?: string;
}

const retailerActivitySchema = new Schema<IRetailerActivity>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    retailerId: { type: Schema.Types.ObjectId, ref: 'RetailerRelationship', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    eventType: { type: String, required: true, index: true },
    title: { type: String, required: true },
    description: String,
    sourceType: { type: String, required: true },
    sourceRef: { type: String, required: true, index: true },
    metadata: { type: Schema.Types.Mixed },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    actorRole: String,
  },
  { timestamps: true }
);
retailerActivitySchema.index({ wholesalerId: 1, createdAt: -1 });
retailerActivitySchema.index({ wholesalerId: 1, buyerId: 1, createdAt: -1 });

export const RetailerActivity = mongoose.model<IRetailerActivity>(
  'RetailerActivity',
  retailerActivitySchema
);

export interface IWholesalerRetailerSettings extends Document {
  wholesalerId: Types.ObjectId;
  requireRetailerApproval: boolean;
  autoActivateOnApprove: boolean;
  requireCreditApproval: boolean;
  defaultCreditDays: number;
  restrictOrderingWhenInactive: boolean;
  maskRetailerGstinForStaff: boolean;
  updatedBy?: Types.ObjectId;
}

const wholesalerRetailerSettingsSchema = new Schema<IWholesalerRetailerSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true },
    requireRetailerApproval: { type: Boolean, default: false },
    autoActivateOnApprove: { type: Boolean, default: true },
    requireCreditApproval: { type: Boolean, default: false },
    defaultCreditDays: { type: Number, default: 30, min: 1, max: 180 },
    restrictOrderingWhenInactive: { type: Boolean, default: true },
    maskRetailerGstinForStaff: { type: Boolean, default: false },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerRetailerSettings = mongoose.model<IWholesalerRetailerSettings>(
  'WholesalerRetailerSettings',
  wholesalerRetailerSettingsSchema
);

export type WholesaleDocType =
  | 'tax_invoice'
  | 'proforma_invoice'
  | 'delivery_challan'
  | 'credit_note'
  | 'debit_note';

export interface IWholesaleInvoice extends Document {
  invoiceNumber: string;
  invoiceSeries: string;
  documentType: WholesaleDocType;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  poNumber?: string;
  sellerTaxInfo: {
    companyName: string;
    gstin?: string;
    panNumber?: string;
    address: string;
    state: string;
    pincode: string;
  };
  buyerTaxInfo: {
    name: string;
    gstin?: string;
    mobile: string;
    email?: string;
    address: string;
    state: string;
    pincode: string;
  };
  items: {
    productId?: Types.ObjectId;
    name: string;
    sku?: string;
    hsnCode?: string;
    unit?: string;
    quantity: number;
    unitPricePaise: number;
    taxablePaise: number;
    gstBps: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    cessPaise?: number;
    lineTotalPaise: number;
  }[];
  subtotalPaise: number;
  discountPaise?: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise?: number;
  taxPaise: number;
  deliveryPaise: number;
  otherChargesPaise?: number;
  roundingAdjustmentPaise?: number;
  totalPaise: number;
  amountPaidPaise?: number;
  outstandingPaise?: number;
  creditAppliedPaise?: number;
  paymentStatus?: 'unpaid' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';
  paymentTerms?: string;
  dueDate?: Date;
  validityDate?: Date;
  supplyType?: 'intra_state' | 'inter_state';
  placeOfSupply?: string;
  reverseCharge?: boolean;
  taxClassification?: 'taxable' | 'exempt' | 'nil_rated' | 'mixed';
  shippingAddress?: string;
  originalInvoiceId?: Types.ObjectId;
  originalInvoiceNumber?: string;
  convertedFromProformaId?: Types.ObjectId;
  convertedToTaxInvoiceId?: Types.ObjectId;
  dispatchId?: string;
  reason?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  cancellationReason?: string;
  templateCode?: string;
  sendHistory?: Array<{
    channel: string;
    recipient: string;
    status: string;
    sentAt: Date;
    failureReason?: string;
  }>;
  supportingDocuments?: Array<{ name: string; url: string }>;
  notes?: string;
  status: 'draft' | 'issued' | 'sent' | 'cancelled';
  sentAt?: Date;
  sentToEmail?: string;
  createdBy: Types.ObjectId;
}

const wholesaleInvoiceSchema = new Schema<IWholesaleInvoice>(
  {
    invoiceNumber: { type: String, required: true, unique: true, trim: true },
    invoiceSeries: { type: String, required: true, default: 'RH-INV' },
    documentType: {
      type: String,
      enum: ['tax_invoice', 'proforma_invoice', 'delivery_challan', 'credit_note', 'debit_note'],
      default: 'tax_invoice',
      index: true,
    },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: String,
    poNumber: String,
    sellerTaxInfo: {
      companyName: String,
      gstin: String,
      panNumber: String,
      address: String,
      state: String,
      pincode: String,
    },
    buyerTaxInfo: {
      name: String,
      gstin: String,
      mobile: String,
      email: String,
      address: String,
      state: String,
      pincode: String,
    },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product' },
        name: String,
        sku: String,
        hsnCode: String,
        unit: String,
        quantity: Number,
        unitPricePaise: Number,
        taxablePaise: Number,
        gstBps: Number,
        cgstPaise: Number,
        sgstPaise: Number,
        igstPaise: Number,
        cessPaise: { type: Number, default: 0 },
        lineTotalPaise: Number,
      },
    ],
    subtotalPaise: { type: Number, required: true },
    discountPaise: { type: Number, default: 0 },
    cgstPaise: { type: Number, default: 0 },
    sgstPaise: { type: Number, default: 0 },
    igstPaise: { type: Number, default: 0 },
    cessPaise: { type: Number, default: 0 },
    taxPaise: { type: Number, default: 0 },
    deliveryPaise: { type: Number, default: 0 },
    otherChargesPaise: { type: Number, default: 0 },
    roundingAdjustmentPaise: { type: Number, default: 0 },
    totalPaise: { type: Number, required: true },
    amountPaidPaise: { type: Number, default: 0 },
    outstandingPaise: { type: Number, default: 0 },
    creditAppliedPaise: { type: Number, default: 0 },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'partially_paid', 'paid', 'overdue', 'cancelled'],
      default: 'unpaid',
      index: true,
    },
    paymentTerms: String,
    dueDate: { type: Date, index: true },
    validityDate: Date,
    supplyType: { type: String, enum: ['intra_state', 'inter_state'], default: 'intra_state' },
    placeOfSupply: String,
    reverseCharge: { type: Boolean, default: false },
    taxClassification: { type: String, enum: ['taxable', 'exempt', 'nil_rated', 'mixed'], default: 'taxable' },
    shippingAddress: String,
    originalInvoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice', index: true },
    originalInvoiceNumber: String,
    convertedFromProformaId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice' },
    convertedToTaxInvoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice' },
    dispatchId: { type: String, index: true },
    reason: String,
    approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    cancelledAt: Date,
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancellationReason: String,
    templateCode: String,
    sendHistory: {
      type: [
        {
          channel: String,
          recipient: String,
          status: String,
          sentAt: { type: Date, default: Date.now },
          failureReason: String,
        },
      ],
      default: [],
    },
    supportingDocuments: {
      type: [{ name: String, url: String }],
      default: [],
    },
    notes: String,
    status: { type: String, enum: ['draft', 'issued', 'sent', 'cancelled'], default: 'issued', index: true },
    sentAt: Date,
    sentToEmail: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
wholesaleInvoiceSchema.index({ wholesalerId: 1, createdAt: -1 });

export const WholesaleInvoice = mongoose.model<IWholesaleInvoice>(
  'WholesaleInvoice',
  wholesaleInvoiceSchema
);

export interface IWholesalerRole extends Document {
  wholesalerId: Types.ObjectId;
  roleCode: string;
  name: string;
  description?: string;
  permissions: WholesalerStaffPermission[];
  restrictToAssignedWarehouses: boolean;
  isSystemPreset: boolean;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const wholesalerRoleSchema = new Schema<IWholesalerRole>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    roleCode: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    permissions: { type: [String], default: ['view'] },
    restrictToAssignedWarehouses: { type: Boolean, default: false },
    isSystemPreset: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
wholesalerRoleSchema.index({ wholesalerId: 1, roleCode: 1 }, { unique: true });

export const WholesalerRole = mongoose.model<IWholesalerRole>('WholesalerRole', wholesalerRoleSchema);

export interface IWholesalerStaffMember extends Document {
  staffCode?: string;
  wholesalerId: Types.ObjectId;
  userId: Types.ObjectId;
  fullName: string;
  mobile: string;
  email?: string;
  roleId?: Types.ObjectId;
  roleName: string;
  permissions: string[];
  assignedWarehouseIds?: Types.ObjectId[];
  restrictToAssignedWarehouses?: boolean;
  isActive: boolean;
  lastLoginAt?: Date;
  notes?: string;
  statusHistory?: Array<{
    action: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    reason?: string;
    timestamp: Date;
  }>;
  addedBy: Types.ObjectId;
}

const wholesalerStaffMemberSchema = new Schema<IWholesalerStaffMember>(
  {
    staffCode: { type: String, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    fullName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    roleId: { type: Schema.Types.ObjectId, ref: 'WholesalerRole', index: true },
    roleName: { type: String, required: true, default: 'Operations Executive' },
    permissions: { type: [String], default: ['view'] },
    assignedWarehouseIds: { type: [{ type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' }], default: [] },
    restrictToAssignedWarehouses: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true, index: true },
    lastLoginAt: Date,
    notes: String,
    statusHistory: [
      {
        action: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        reason: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
wholesalerStaffMemberSchema.index({ wholesalerId: 1, userId: 1 }, { unique: true });

export const WholesalerStaffMember = mongoose.model<IWholesalerStaffMember>(
  'WholesalerStaffMember',
  wholesalerStaffMemberSchema
);

export interface IWholesalerImportJob extends Document {
  jobRef: string;
  wholesalerId: Types.ObjectId;
  operation: 'import_products' | 'bulk_update';
  totalRows: number;
  successCount: number;
  errorCount: number;
  rowErrors: Array<{ row: number; sku?: string; error: string }>;
  createdBy: Types.ObjectId;
  createdByName?: string;
}

const wholesalerImportJobSchema = new Schema<IWholesalerImportJob>(
  {
    jobRef: { type: String, required: true, unique: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    operation: { type: String, enum: ['import_products', 'bulk_update'], required: true },
    totalRows: { type: Number, default: 0 },
    successCount: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    rowErrors: [{ row: Number, sku: String, error: String }],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
  },
  { timestamps: true }
);

export const WholesalerImportJob = mongoose.model<IWholesalerImportJob>(
  'WholesalerImportJob',
  wholesalerImportJobSchema
);

export interface IWholesalerTrustedDevice {
  deviceId: string;
  deviceName: string;
  browser: string;
  os: string;
  ipAddress?: string;
  userAgent?: string;
  registeredAt: Date;
  lastUsedAt: Date;
  revokedAt?: Date;
  isActive: boolean;
}

export interface IWholesalerSecurityProfile extends Document {
  userId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  twoFactorEnabled: boolean;
  twoFactorChannel: 'otp_sms' | 'email' | 'authenticator';
  twoFactorEnabledAt?: Date;
  authenticatorSecretEncrypted?: string;
  recoveryCodes: Array<{
    codeHash: string;
    hint: string;
    usedAt?: Date;
    createdAt: Date;
  }>;
  passwordLastChangedAt?: Date;
  recentPasswordHashes: string[];
  trustedDevices: IWholesalerTrustedDevice[];
  protectionPolicy: {
    maxLoginAttempts: number;
    lockoutMinutes: number;
    sessionExpiryHours: number;
    idleTimeoutMinutes: number;
    newDeviceVerification: boolean;
    suspiciousLoginDetection: boolean;
    loginAlertsEnabled: boolean;
    securityAlertsEnabled: boolean;
  };
  auditHistory: Array<{
    action: string;
    summary: string;
    actorId: Types.ObjectId;
    ipAddress?: string;
    createdAt: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const wholesalerSecurityProfileSchema = new Schema<IWholesalerSecurityProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    twoFactorEnabled: { type: Boolean, default: false, index: true },
    twoFactorChannel: { type: String, enum: ['otp_sms', 'email', 'authenticator'], default: 'otp_sms' },
    twoFactorEnabledAt: Date,
    authenticatorSecretEncrypted: { type: String, select: false },
    recoveryCodes: [
      {
        codeHash: { type: String, required: true },
        hint: { type: String, required: true },
        usedAt: Date,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    passwordLastChangedAt: Date,
    recentPasswordHashes: { type: [String], default: [], select: false },
    trustedDevices: [
      {
        deviceId: { type: String, required: true },
        deviceName: { type: String, required: true },
        browser: { type: String, default: 'Browser' },
        os: { type: String, default: 'Unknown OS' },
        ipAddress: String,
        userAgent: String,
        registeredAt: { type: Date, default: Date.now },
        lastUsedAt: { type: Date, default: Date.now },
        revokedAt: Date,
        isActive: { type: Boolean, default: true },
      },
    ],
    protectionPolicy: {
      maxLoginAttempts: { type: Number, default: 5, min: 3, max: 5 },
      lockoutMinutes: { type: Number, default: 15, min: 15, max: 120 },
      sessionExpiryHours: { type: Number, default: 168, min: 1, max: 720 },
      idleTimeoutMinutes: { type: Number, default: 60, min: 5, max: 240 },
      newDeviceVerification: { type: Boolean, default: true },
      suspiciousLoginDetection: { type: Boolean, default: true },
      loginAlertsEnabled: { type: Boolean, default: true },
      securityAlertsEnabled: { type: Boolean, default: true },
    },
    auditHistory: [
      {
        action: { type: String, required: true },
        summary: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        ipAddress: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const WholesalerSecurityProfile = mongoose.model<IWholesalerSecurityProfile>(
  'WholesalerSecurityProfile',
  wholesalerSecurityProfileSchema
);

export interface IWholesalerProductSettings extends Document {
  wholesalerId: Types.ObjectId;
  skuPrefix: string;
  autoGenerateSku: boolean;
  defaultLowStockThreshold: number;
  nearExpiryAlertDays: number;
  blockExpiredStockSale: boolean;
  requireReapprovalOnMajorEdit: boolean;
  maxImagesPerProduct: number;
  maxImageSizeMb: number;
  defaultDispatchHours: number;
  updatedBy?: Types.ObjectId;
}

const wholesalerProductSettingsSchema = new Schema<IWholesalerProductSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true, index: true },
    skuPrefix: { type: String, default: 'WS', uppercase: true, trim: true, maxlength: 12 },
    autoGenerateSku: { type: Boolean, default: true },
    defaultLowStockThreshold: { type: Number, default: 20, min: 1, max: 10000 },
    nearExpiryAlertDays: { type: Number, default: 30, min: 1, max: 365 },
    blockExpiredStockSale: { type: Boolean, default: true },
    requireReapprovalOnMajorEdit: { type: Boolean, default: true },
    maxImagesPerProduct: { type: Number, default: 8, min: 1, max: 20 },
    maxImageSizeMb: { type: Number, default: 5, min: 1, max: 10 },
    defaultDispatchHours: { type: Number, default: 24, min: 1, max: 168 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerProductSettings = mongoose.model<IWholesalerProductSettings>(
  'WholesalerProductSettings',
  wholesalerProductSettingsSchema
);

export interface IWholesalerRetailerPrice extends Document {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  unitPricePaise: number;
  slabs: { minQty: number; maxQty?: number; pricePaise: number }[];
  minOrderQty: number;
  maxOrderQty?: number | null;
  effectiveFrom: Date;
  effectiveTo?: Date;
  status: 'scheduled' | 'active' | 'inactive' | 'expired';
  isActive: boolean;
  notes?: string;
  updatedBy?: Types.ObjectId;
}

const wholesalerRetailerPriceSchema = new Schema<IWholesalerRetailerPrice>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, trim: true, default: '' },
    unitPricePaise: { type: Number, required: true, min: 1 },
    slabs: [
      {
        minQty: { type: Number, required: true, min: 1 },
        maxQty: Number,
        pricePaise: { type: Number, required: true, min: 1 },
      },
    ],
    minOrderQty: { type: Number, default: 1, min: 1 },
    maxOrderQty: { type: Number, default: null },
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: Date,
    status: { type: String, enum: ['scheduled', 'active', 'inactive', 'expired'], default: 'active', index: true },
    isActive: { type: Boolean, default: true, index: true },
    notes: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
wholesalerRetailerPriceSchema.index({ wholesalerId: 1, buyerId: 1, productId: 1, variantId: 1 }, { unique: true });

export const WholesalerRetailerPrice = mongoose.model<IWholesalerRetailerPrice>(
  'WholesalerRetailerPrice',
  wholesalerRetailerPriceSchema
);

export interface IWholesalerPricingSettings extends Document {
  wholesalerId: Types.ObjectId;
  enforceSlabContinuity: boolean;
  allowPromotionStacking: boolean;
  allowBulkDiscountWithSlab: boolean;
  contractRequiresLegalApproval: boolean;
  autoActivateScheduled: boolean;
  timezone: string;
  minMarginFloorPct: number;
  precedenceOrder: string[];
  updatedBy?: Types.ObjectId;
}

const wholesalerPricingSettingsSchema = new Schema<IWholesalerPricingSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true, index: true },
    enforceSlabContinuity: { type: Boolean, default: false },
    allowPromotionStacking: { type: Boolean, default: false },
    allowBulkDiscountWithSlab: { type: Boolean, default: true },
    contractRequiresLegalApproval: { type: Boolean, default: false },
    autoActivateScheduled: { type: Boolean, default: true },
    timezone: { type: String, default: 'Asia/Kolkata' },
    minMarginFloorPct: { type: Number, default: 0, min: 0, max: 80 },
    precedenceOrder: {
      type: [String],
      default: ['contract', 'retailer_specific', 'promotion', 'quantity_slab', 'default_wholesale'],
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerPricingSettings = mongoose.model<IWholesalerPricingSettings>(
  'WholesalerPricingSettings',
  wholesalerPricingSettingsSchema
);

export interface IWholesalerNotificationPreference extends Document {
  wholesalerId: Types.ObjectId;
  userId: Types.ObjectId;
  channels: { inApp: boolean; email: boolean; sms: boolean; whatsapp: boolean };
  frequencyLimitPerHour: number;
  events: {
    orders: { created: boolean; accepted: boolean; rejected: boolean; cancelled: boolean; processing: boolean; dispatched: boolean; delivered: boolean };
    retailers: { requestReceived: boolean; approved: boolean; rejected: boolean; statusChanged: boolean };
    credit: { requested: boolean; approved: boolean; rejected: boolean; repaymentReceived: boolean; upcomingReminder: boolean; overdue: boolean };
    finance: { paymentReceived: boolean; settlementUpdated: boolean; payoutUpdated: boolean; refundUpdated: boolean };
    inventory: { lowStock: boolean; outOfStock: boolean; expiring: boolean; transferUpdated: boolean };
    system: { staffActivity: boolean; documentVerification: boolean; securityAlerts: boolean; supportUpdates: boolean; systemNotices: boolean };
  };
  updatedBy?: Types.ObjectId;
}

const wholesalerNotificationPrefSchema = new Schema<IWholesalerNotificationPreference>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    channels: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: true },
      whatsapp: { type: Boolean, default: false },
    },
    frequencyLimitPerHour: { type: Number, default: 60, min: 1, max: 1000 },
    events: {
      orders: {
        created: { type: Boolean, default: true },
        accepted: { type: Boolean, default: true },
        rejected: { type: Boolean, default: true },
        cancelled: { type: Boolean, default: true },
        processing: { type: Boolean, default: true },
        dispatched: { type: Boolean, default: true },
        delivered: { type: Boolean, default: true },
      },
      retailers: {
        requestReceived: { type: Boolean, default: true },
        approved: { type: Boolean, default: true },
        rejected: { type: Boolean, default: true },
        statusChanged: { type: Boolean, default: true },
      },
      credit: {
        requested: { type: Boolean, default: true },
        approved: { type: Boolean, default: true },
        rejected: { type: Boolean, default: true },
        repaymentReceived: { type: Boolean, default: true },
        upcomingReminder: { type: Boolean, default: true },
        overdue: { type: Boolean, default: true },
      },
      finance: {
        paymentReceived: { type: Boolean, default: true },
        settlementUpdated: { type: Boolean, default: true },
        payoutUpdated: { type: Boolean, default: true },
        refundUpdated: { type: Boolean, default: true },
      },
      inventory: {
        lowStock: { type: Boolean, default: true },
        outOfStock: { type: Boolean, default: true },
        expiring: { type: Boolean, default: true },
        transferUpdated: { type: Boolean, default: true },
      },
      system: {
        staffActivity: { type: Boolean, default: true },
        documentVerification: { type: Boolean, default: true },
        securityAlerts: { type: Boolean, default: true },
        supportUpdates: { type: Boolean, default: true },
        systemNotices: { type: Boolean, default: true },
      },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
wholesalerNotificationPrefSchema.index({ wholesalerId: 1, userId: 1 }, { unique: true });

export const WholesalerNotificationPreference = mongoose.model<IWholesalerNotificationPreference>(
  'WholesalerNotificationPreference',
  wholesalerNotificationPrefSchema
);

export interface IWholesalerAccountPreference extends Document {
  userId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  language: 'en' | 'hi';
  timezone: string;
  dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY';
  currencyDisplay: 'INR' | 'INR_LAKHS';
  defaultDashboardRange: 'today' | '7d' | '30d' | 'this_month';
  compactTables: boolean;
  showDashboardCharts3D: boolean;
}

const wholesalerAccountPrefSchema = new Schema<IWholesalerAccountPreference>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    language: { type: String, enum: ['en', 'hi'], default: 'en' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    dateFormat: { type: String, enum: ['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'], default: 'DD/MM/YYYY' },
    currencyDisplay: { type: String, enum: ['INR', 'INR_LAKHS'], default: 'INR' },
    defaultDashboardRange: { type: String, enum: ['today', '7d', '30d', 'this_month'], default: 'this_month' },
    compactTables: { type: Boolean, default: false },
    showDashboardCharts3D: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const WholesalerAccountPreference = mongoose.model<IWholesalerAccountPreference>(
  'WholesalerAccountPreference',
  wholesalerAccountPrefSchema
);

export interface IWholesalerSettingsAuditLog extends Document {
  wholesalerId: Types.ObjectId;
  section: string;
  action: string;
  summary: string;
  changes?: Record<string, unknown>;
  actorId: Types.ObjectId;
  actorName: string;
  ipAddress?: string;
}

const wholesalerSettingsAuditSchema = new Schema<IWholesalerSettingsAuditLog>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    section: { type: String, required: true, index: true },
    action: { type: String, required: true },
    summary: { type: String, required: true },
    changes: Schema.Types.Mixed,
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorName: { type: String, required: true },
    ipAddress: String,
  },
  { timestamps: true }
);
wholesalerSettingsAuditSchema.index({ wholesalerId: 1, createdAt: -1 });

export const WholesalerSettingsAuditLog = mongoose.model<IWholesalerSettingsAuditLog>(
  'WholesalerSettingsAuditLog',
  wholesalerSettingsAuditSchema
);
