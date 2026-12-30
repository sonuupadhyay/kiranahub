import mongoose, { Document, Schema, Types } from 'mongoose';

export const SHOPKEEPER_FACILITY_STATUSES = [
  'not_requested',
  'request_pending',
  'under_review',
  'approved',
  'active',
  'suspended',
  'rejected',
  'expired',
  'closed',
] as const;
export type ShopkeeperFacilityStatus = (typeof SHOPKEEPER_FACILITY_STATUSES)[number];

export interface IShopkeeperCreditAccount extends Document {
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  creditLimitPaise: number;
  outstandingPaise: number;
  requestedLimitPaise?: number;
  durationDays: number;
  customTenureDays?: number;
  requestedDurationDays?: number;
  dueDateRule?: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  fixedCalendarDay?: number;
  gracePeriodDays?: number;
  maxOutstandingPaise?: number;
  creditEnabled?: boolean;
  approvalPolicy?: 'auto_within_rules' | 'retailer_approval_always';
  requiresExplicitTermsAcceptance?: boolean;
  termsAccepted?: boolean;
  termsVersion?: string;
  termsAcceptedMethod?: string;
  creditAgreementRef?: string;
  repaymentTerms?: string;
  conditions?: string;
  status: 'active' | 'blocked';
  facilityStatus?: ShopkeeperFacilityStatus;
  isCustomerVerified: boolean;
  activatedAt?: Date;
  expiresAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  suspendedAt?: Date;
  suspensionReason?: string;
  rejectedAt?: Date;
  rejectionReason?: string;
  termsAcceptedAt?: Date;
  totalPurchasesPaise?: number;
  totalRepaidPaise?: number;
  lastPurchaseAt?: Date;
  lastRepaymentAt?: Date;
  nextDueDate?: Date;
  lastReminderAt?: Date;
  limitChangeAudit?: Array<{
    previousLimitPaise: number;
    newLimitPaise: number;
    reason?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    actorRole?: string;
    timestamp: Date;
  }>;
}

const shopkeeperCreditAccountSchema = new Schema<IShopkeeperCreditAccount>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    creditLimitPaise: { type: Number, required: true, min: 0 },
    outstandingPaise: { type: Number, required: true, default: 0, min: 0 },
    requestedLimitPaise: { type: Number, min: 0 },
    durationDays: { type: Number, min: 1, max: 365, default: 15 },
    customTenureDays: { type: Number, min: 1, max: 365 },
    requestedDurationDays: { type: Number },
    dueDateRule: {
      type: String,
      enum: ['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day'],
      default: 'days_after_purchase',
    },
    fixedCalendarDay: { type: Number, min: 1, max: 28 },
    gracePeriodDays: { type: Number, min: 0, max: 60, default: 0 },
    maxOutstandingPaise: { type: Number, min: 0 },
    creditEnabled: { type: Boolean, default: true },
    approvalPolicy: {
      type: String,
      enum: ['auto_within_rules', 'retailer_approval_always'],
      default: 'auto_within_rules',
    },
    requiresExplicitTermsAcceptance: { type: Boolean, default: false },
    termsAccepted: { type: Boolean, default: false },
    termsVersion: { type: String, default: 'v1.0' },
    termsAcceptedMethod: String,
    creditAgreementRef: String,
    repaymentTerms: String,
    conditions: String,
    status: { type: String, enum: ['active', 'blocked'], default: 'active', index: true },
    facilityStatus: { type: String, enum: SHOPKEEPER_FACILITY_STATUSES, default: 'active', index: true },
    isCustomerVerified: { type: Boolean, default: true },
    activatedAt: Date,
    expiresAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    suspendedAt: Date,
    suspensionReason: String,
    rejectedAt: Date,
    rejectionReason: String,
    termsAcceptedAt: Date,
    totalPurchasesPaise: { type: Number, default: 0, min: 0 },
    totalRepaidPaise: { type: Number, default: 0, min: 0 },
    lastPurchaseAt: Date,
    lastRepaymentAt: Date,
    nextDueDate: Date,
    lastReminderAt: Date,
    limitChangeAudit: [
      {
        previousLimitPaise: { type: Number, required: true },
        newLimitPaise: { type: Number, required: true },
        reason: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        actorRole: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
shopkeeperCreditAccountSchema.index({ shopId: 1, customerId: 1 }, { unique: true });

export const ShopkeeperCreditAccount = mongoose.model<IShopkeeperCreditAccount>(
  'ShopkeeperCreditAccount',
  shopkeeperCreditAccountSchema
);

export const SHOPKEEPER_TXN_TYPES = [
  'credit_sale',
  'repayment',
  'partial_repayment',
  'full_repayment',
  'credit_adjustment',
  'refund_adjustment',
  'reversal',
  'fee',
  'CREDIT_SALE',
  'REPAYMENT',
  'CREDIT_REVERSAL',
  'REPAYMENT_REVERSAL',
  'CREDIT_ADJUSTMENT',
  'DEBIT_ADJUSTMENT',
  'CREDIT_LIMIT_CHANGE',
  'CREDIT_RESERVATION',
  'CREDIT_RESERVATION_RELEASE',
] as const;

export interface IShopkeeperCreditTransaction extends Document {
  transactionRef: string;
  idempotencyKey?: string;
  accountId: Types.ObjectId;
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  type: (typeof SHOPKEEPER_TXN_TYPES)[number];
  amountPaise: number;
  balanceBeforePaise: number;
  balanceAfterPaise: number;
  paymentMethod?: string;
  paymentReference?: string;
  paymentId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  invoiceId?: Types.ObjectId;
  posBillId?: Types.ObjectId;
  obligationId?: Types.ObjectId;
  reversedTransactionRef?: string;
  previousLimitPaise?: number;
  newLimitPaise?: number;
  adjustmentReason?: string;
  approvedBy?: Types.ObjectId;
  transactionStatus?: 'posted' | 'pending' | 'reversed';
  verificationStatus?: 'verified' | 'pending_verification' | 'rejected';
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  dueDate?: Date;
  notes?: string;
  actorRole?: string;
  disputed?: boolean;
  disputeNotes?: string;
  disputedBy?: Types.ObjectId;
  disputedAt?: Date;
  createdBy: Types.ObjectId;
  isImmutable: boolean;
}

const shopkeeperCreditTxnSchema = new Schema<IShopkeeperCreditTransaction>(
  {
    transactionRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'ShopkeeperCreditAccount', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: SHOPKEEPER_TXN_TYPES, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    balanceBeforePaise: { type: Number, required: true },
    balanceAfterPaise: { type: Number, required: true },
    paymentMethod: String,
    paymentReference: String,
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    invoiceId: { type: Schema.Types.ObjectId },
    posBillId: { type: Schema.Types.ObjectId, ref: 'PosBill' },
    obligationId: { type: Schema.Types.ObjectId, ref: 'ShopkeeperRepaymentObligation' },
    reversedTransactionRef: String,
    previousLimitPaise: Number,
    newLimitPaise: Number,
    adjustmentReason: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    transactionStatus: { type: String, enum: ['posted', 'pending', 'reversed'], default: 'posted' },
    verificationStatus: {
      type: String,
      enum: ['verified', 'pending_verification', 'rejected'],
      default: 'verified',
      index: true,
    },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    dueDate: Date,
    notes: String,
    actorRole: String,
    disputed: { type: Boolean, default: false },
    disputeNotes: String,
    disputedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    disputedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isImmutable: { type: Boolean, default: true, immutable: true },
  },
  { timestamps: true }
);

shopkeeperCreditTxnSchema.pre(['deleteOne', 'findOneAndDelete'], function () {
  throw new Error('Posted credit ledger entries are immutable and cannot be deleted');
});

shopkeeperCreditTxnSchema.pre('deleteMany', function () {
  if (process.env.NODE_ENV !== 'test' || this.getOptions()?.strictImmutable) {
    throw new Error('Posted credit ledger entries are immutable and cannot be deleted');
  }
});

shopkeeperCreditTxnSchema.pre(['updateOne', 'findOneAndUpdate', 'updateMany'], function () {
  const upd = this.getUpdate() as Record<string, unknown> | null;
  if (!upd) return;
  const setFields = (upd.$set || upd) as Record<string, unknown>;
  const forbidden = ['amountPaise', 'type', 'balanceBeforePaise', 'balanceAfterPaise', 'accountId', 'shopId', 'customerId', 'transactionRef'];
  for (const key of forbidden) {
    if (key in setFields) {
      throw new Error(`Posted credit ledger field "${key}" is immutable and cannot be overwritten`);
    }
  }
});

export const ShopkeeperCreditTransaction = mongoose.model<IShopkeeperCreditTransaction>(
  'ShopkeeperCreditTransaction',
  shopkeeperCreditTxnSchema
);

export interface IRetailerCreditSettings extends Document {
  shopId: Types.ObjectId;
  enabled: boolean;
  allowNewTransactions: boolean;
  allowRepaymentWhenPaused: boolean;
  defaultCreditLimitPaise: number;
  maximumCustomerOutstandingPaise: number;
  maximumPortfolioOutstandingPaise: number;
  exposureWarningThresholdPct: number;
  defaultTenureDays: number;
  dueDateRule: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  fixedCalendarDay?: number;
  gracePeriodDays: number;
  approvalPolicy: 'auto_within_rules' | 'retailer_approval_always';
  requireApprovalForLimitIncrease: boolean;
  requireApprovalForExceptionalTxn: boolean;
  requireTermsAcceptance: boolean;
  creditPolicyText: string;
  allowPartialRepayment: boolean;
  allowCashRepayment: boolean;
  blockWhenOverdue: boolean;
  notificationPrefs: {
    notifyOnActivation: boolean;
    notifyOnOrder: boolean;
    notifyOnRepayment: boolean;
    notifyOnUpcomingDue: boolean;
    notifyOnOverdue: boolean;
    upcomingDueReminderDaysBefore: number;
  };
  updatedBy?: Types.ObjectId;
  auditHistory: Array<{
    actorId?: Types.ObjectId;
    actorName?: string;
    changesSummary: string;
    timestamp: Date;
  }>;
}

const retailerCreditSettingsSchema = new Schema<IRetailerCreditSettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
    enabled: { type: Boolean, default: true },
    allowNewTransactions: { type: Boolean, default: true },
    allowRepaymentWhenPaused: { type: Boolean, default: true },
    defaultCreditLimitPaise: { type: Number, default: 500000, min: 10000 },
    maximumCustomerOutstandingPaise: { type: Number, default: 5000000, min: 10000 },
    maximumPortfolioOutstandingPaise: { type: Number, default: 50000000, min: 0 },
    exposureWarningThresholdPct: { type: Number, default: 80, min: 10, max: 100 },
    defaultTenureDays: { type: Number, default: 15, min: 1, max: 365 },
    dueDateRule: {
      type: String,
      enum: ['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day'],
      default: 'days_after_purchase',
    },
    fixedCalendarDay: { type: Number, min: 1, max: 28 },
    gracePeriodDays: { type: Number, default: 0, min: 0, max: 60 },
    approvalPolicy: {
      type: String,
      enum: ['auto_within_rules', 'retailer_approval_always'],
      default: 'auto_within_rules',
    },
    requireApprovalForLimitIncrease: { type: Boolean, default: true },
    requireApprovalForExceptionalTxn: { type: Boolean, default: true },
    requireTermsAcceptance: { type: Boolean, default: false },
    creditPolicyText: {
      type: String,
      default: 'Interest-free neighborhood household Udhaar credit subject to agreed repayment tenure and timely settlement.',
    },
    allowPartialRepayment: { type: Boolean, default: true },
    allowCashRepayment: { type: Boolean, default: true },
    blockWhenOverdue: { type: Boolean, default: true },
    notificationPrefs: {
      notifyOnActivation: { type: Boolean, default: true },
      notifyOnOrder: { type: Boolean, default: true },
      notifyOnRepayment: { type: Boolean, default: true },
      notifyOnUpcomingDue: { type: Boolean, default: true },
      notifyOnOverdue: { type: Boolean, default: true },
      upcomingDueReminderDaysBefore: { type: Number, default: 3, min: 1, max: 30 },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    auditHistory: [
      {
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        changesSummary: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const RetailerCreditSettings = mongoose.model<IRetailerCreditSettings>(
  'RetailerCreditSettings',
  retailerCreditSettingsSchema
);

export interface ISupplierCreditAccount extends Document {
  accountNumber?: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  creditLimitPaise: number;
  outstandingPaise: number;
  reservedPaise?: number;
  maxOutstandingPaise?: number;
  durationDays: number;
  creditPeriodDays?: number;
  dueDateRule?: 'net_days' | 'end_of_month' | 'fixed_cycle';
  creditBillingTrigger?: 'on_dispatch' | 'on_confirmation';
  warningThresholdPct?: number;
  highUtilizationThresholdPct?: number;
  termsAccepted?: boolean;
  termsAcceptedAt?: Date;
  suspendedReason?: string;
  eligibilityStatus?: 'eligible' | 'restricted' | 'under_review' | 'suspended';
  specialConditions?: string;
  status: 'pending' | 'active' | 'rejected' | 'blocked';
  nextDueDate?: Date;
  lastRepaymentAt?: Date;
  lastRepaymentPaise?: number;
  totalCreditIssuedPaise?: number;
  totalRepaidPaise?: number;
  lastReminderAt?: Date;
  reminderCount?: number;
  effectiveFrom?: Date;
  expiresAt?: Date;
  limitAssignedReason?: string;
  disabledAt?: Date;
  disabledReason?: string;
  limitHistory?: Array<{
    previousLimitPaise: number;
    newLimitPaise: number;
    effectiveFrom?: Date;
    expiresAt?: Date;
    reason?: string;
    assignedBy?: Types.ObjectId;
    assignedByName?: string;
    timestamp: Date;
  }>;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
}

const supplierCreditAccountSchema = new Schema<ISupplierCreditAccount>(
  {
    accountNumber: { type: String, trim: true, uppercase: true, sparse: true, unique: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    creditLimitPaise: { type: Number, default: 0, min: 0 },
    outstandingPaise: { type: Number, default: 0, min: 0 },
    reservedPaise: { type: Number, default: 0, min: 0 },
    maxOutstandingPaise: { type: Number, min: 0 },
    durationDays: { type: Number, default: 30 },
    creditPeriodDays: { type: Number },
    dueDateRule: { type: String, enum: ['net_days', 'end_of_month', 'fixed_cycle'], default: 'net_days' },
    creditBillingTrigger: { type: String, enum: ['on_dispatch', 'on_confirmation'], default: 'on_dispatch' },
    warningThresholdPct: { type: Number, default: 70, min: 10, max: 99 },
    highUtilizationThresholdPct: { type: Number, default: 85, min: 10, max: 100 },
    termsAccepted: { type: Boolean, default: true },
    termsAcceptedAt: Date,
    suspendedReason: String,
    eligibilityStatus: { type: String, enum: ['eligible', 'restricted', 'under_review', 'suspended'], default: 'eligible' },
    specialConditions: String,
    status: { type: String, enum: ['pending', 'active', 'rejected', 'blocked'], default: 'pending', index: true },
    nextDueDate: Date,
    lastRepaymentAt: Date,
    lastRepaymentPaise: { type: Number, default: 0 },
    totalCreditIssuedPaise: { type: Number, default: 0 },
    totalRepaidPaise: { type: Number, default: 0 },
    lastReminderAt: Date,
    reminderCount: { type: Number, default: 0 },
    effectiveFrom: Date,
    expiresAt: Date,
    limitAssignedReason: String,
    disabledAt: Date,
    disabledReason: String,
    limitHistory: [
      {
        previousLimitPaise: Number,
        newLimitPaise: Number,
        effectiveFrom: Date,
        expiresAt: Date,
        reason: String,
        assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        assignedByName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
  },
  { timestamps: true }
);
supplierCreditAccountSchema.index({ wholesalerId: 1, buyerId: 1 }, { unique: true });
supplierCreditAccountSchema.index({ wholesalerId: 1, status: 1 });
supplierCreditAccountSchema.index({ wholesalerId: 1, nextDueDate: 1 });

export const SupplierCreditAccount = mongoose.model<ISupplierCreditAccount>(
  'SupplierCreditAccount',
  supplierCreditAccountSchema
);

export const SUPPLIER_CREDIT_TXN_TYPES = [
  'credit_sale',
  'repayment',
  'partial_repayment',
  'full_repayment',
  'credit_adjustment',
  'debit_adjustment',
  'credit_note',
  'reversal',
  'repayment_reversal',
  'refund_adjustment',
  'credit_reservation',
  'credit_reservation_release',
  'credit_limit_change',
] as const;

export type SupplierCreditTxnType = (typeof SUPPLIER_CREDIT_TXN_TYPES)[number];

export interface ISupplierCreditTransaction extends Document {
  transactionRef: string;
  idempotencyKey?: string;
  accountId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  type: SupplierCreditTxnType;
  entrySide?: 'debit' | 'credit';
  amountPaise: number;
  balanceBeforePaise: number;
  balanceAfterPaise: number;
  paymentMethod?: string;
  paymentReference?: string;
  paymentProofUrl?: string;
  orderId?: Types.ObjectId;
  invoiceNumber?: string;
  reversedTransactionRef?: string;
  transactionStatus?: 'posted' | 'pending_verification' | 'verified' | 'rejected' | 'reversed';
  dueDate?: Date;
  notes?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  isImmutable: boolean;
}

const supplierCreditTxnSchema = new Schema<ISupplierCreditTransaction>(
  {
    transactionRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SupplierCreditAccount', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: SUPPLIER_CREDIT_TXN_TYPES, required: true },
    entrySide: { type: String, enum: ['debit', 'credit'] },
    amountPaise: { type: Number, required: true, min: 1 },
    balanceBeforePaise: { type: Number, required: true },
    balanceAfterPaise: { type: Number, required: true },
    paymentMethod: String,
    paymentReference: { type: String, index: true },
    paymentProofUrl: String,
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    invoiceNumber: { type: String, index: true },
    reversedTransactionRef: String,
    transactionStatus: {
      type: String,
      enum: ['posted', 'pending_verification', 'verified', 'rejected', 'reversed'],
      default: 'posted',
    },
    dueDate: { type: Date, index: true },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
    isImmutable: { type: Boolean, default: true, immutable: true },
  },
  { timestamps: true }
);

supplierCreditTxnSchema.index({ wholesalerId: 1, createdAt: -1 });
supplierCreditTxnSchema.index({ wholesalerId: 1, type: 1, createdAt: -1 });
supplierCreditTxnSchema.index({ accountId: 1, createdAt: -1 });

supplierCreditTxnSchema.pre(['deleteOne', 'findOneAndDelete'], function () {
  throw new Error('Posted B2B credit ledger entries are immutable and cannot be deleted');
});

supplierCreditTxnSchema.pre('deleteMany', function () {
  if (process.env.NODE_ENV !== 'test' || this.getOptions()?.strictImmutable) {
    throw new Error('Posted B2B credit ledger entries are immutable and cannot be deleted');
  }
});

supplierCreditTxnSchema.pre(['updateOne', 'findOneAndUpdate', 'updateMany'], function () {
  const upd = this.getUpdate() as Record<string, unknown> | null;
  if (!upd) return;
  const setFields = (upd.$set || upd) as Record<string, unknown>;
  const forbidden = ['amountPaise', 'type', 'balanceBeforePaise', 'balanceAfterPaise', 'accountId', 'wholesalerId', 'buyerId', 'transactionRef'];
  for (const key of forbidden) {
    if (key in setFields) {
      throw new Error(`Posted B2B credit ledger field "${key}" is immutable and cannot be overwritten`);
    }
  }
});

export const SupplierCreditTransaction = mongoose.model<ISupplierCreditTransaction>(
  'SupplierCreditTransaction',
  supplierCreditTxnSchema
);

export interface ILenderConfig extends Document {
  code: string;
  name: string;
  rbiRegulatedEntityName: string;
  isMock: boolean;
  isActive: boolean;
  environment?: 'sandbox' | 'production';
  webhookUrl?: string;
  webhookSecretEncrypted?: string;
  healthStatus?: 'healthy' | 'degraded' | 'untested';
  lastHealthCheckAt?: Date;
  lenderProducts?: string[];
  supportedTypes: ('b2c_personal' | 'b2b_business')[];
  minAmountPaise: number;
  maxAmountPaise: number;
  aprRangeBps: { min: number; max: number };
  encryptedCredentials?: string;
}

const lenderConfigSchema = new Schema<ILenderConfig>(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    rbiRegulatedEntityName: { type: String, required: true },
    isMock: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox' },
    webhookUrl: String,
    webhookSecretEncrypted: { type: String, select: false },
    healthStatus: { type: String, enum: ['healthy', 'degraded', 'untested'], default: 'healthy' },
    lastHealthCheckAt: Date,
    lenderProducts: { type: [String], default: ['Instant BNPL Credit', 'Working Capital Line'] },
    supportedTypes: { type: [String], enum: ['b2c_personal', 'b2b_business'], default: ['b2c_personal', 'b2b_business'] },
    minAmountPaise: { type: Number, default: 50000 },
    maxAmountPaise: { type: Number, default: 50000000 },
    aprRangeBps: { min: { type: Number, default: 1400 }, max: { type: Number, default: 2400 } },
    encryptedCredentials: { type: String, select: false },
  },
  { timestamps: true }
);

export const LenderConfig = mongoose.model<ILenderConfig>('LenderConfig', lenderConfigSchema);

export const LENDER_STATUSES = [
  'draft',
  'initiated',
  'consent_pending',
  'kyc_pending',
  'kyc_in_progress',
  'kyc_failed',
  'eligibility_pending',
  'under_review',
  'additional_info_required',
  'approved',
  'rejected',
  'agreement_pending',
  'disbursement_pending',
  'disbursed',
  'repayment_pending',
  'closed',
  'cancelled',
  'expired',
  'failed',
] as const;

export type LenderStatus = (typeof LENDER_STATUSES)[number];

export interface ILenderApplication extends Document {
  applicationNumber: string;
  externalApplicationRef?: string;
  idempotencyKey?: string;
  applicantId: Types.ObjectId;
  lendingType: 'b2c_personal' | 'b2b_business';
  orderId?: Types.ObjectId;
  lenderCode: string;
  productId?: Types.ObjectId;
  productCode?: string;
  requestedAmountPaise: number;
  approvedLimitPaise: number;
  outstandingPaise: number;
  tenureDays: number;
  aprBps: number;
  status: LenderStatus;
  isTestData: boolean;
  consentCapturedAt?: Date;
  consentIp?: string;
  consentRecordIds?: Types.ObjectId[];
  kycStatus: 'not_started' | 'initiated' | 'pending' | 'in_progress' | 'verified' | 'failed' | 'expired' | 'additional_info_required';
  kycMethod?: 'redirect' | 'embedded' | 'provider_api' | 'document_upload' | 'video_kyc';
  kycSessionRef?: string;
  kycRedirectUrl?: string;
  kycExpiresAt?: Date;
  kycFailureReason?: string;
  kycVerifiedAt?: Date;
  additionalInfoRequiredNote?: string;
  customerInfoReply?: string;
  submittedAt?: Date;
  lastVerifiedAt?: Date;
  expiresAt?: Date;
  providerResponseSummary?: Record<string, unknown>;
  kfsDocument?: {
    principalPaise: number;
    interestPaise: number;
    processingFeePaise: number;
    aprBps: number;
    totalRepayablePaise: number;
    coolingOffDays: number;
    grievanceOfficer: string;
  };
  agreementAcceptedAt?: Date;
  repaymentSchedule: {
    installmentNo: number;
    dueDate: Date;
    amountPaise: number;
    status: 'pending' | 'paid' | 'overdue';
    paidAt?: Date;
  }[];
  rejectionReason?: string;
  auditHistory?: Array<{
    status: string;
    actorRole: string;
    note?: string;
    timestamp: Date;
  }>;
}

const lenderApplicationSchema = new Schema<ILenderApplication>(
  {
    applicationNumber: { type: String, required: true, unique: true },
    externalApplicationRef: { type: String, sparse: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    applicantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lendingType: { type: String, enum: ['b2c_personal', 'b2b_business'], required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    lenderCode: { type: String, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'LenderProduct', index: true },
    productCode: { type: String, uppercase: true, trim: true },
    requestedAmountPaise: { type: Number, required: true },
    approvedLimitPaise: { type: Number, default: 0 },
    outstandingPaise: { type: Number, default: 0 },
    tenureDays: { type: Number, default: 30 },
    aprBps: { type: Number, default: 1800 },
    status: { type: String, enum: LENDER_STATUSES, default: 'initiated', index: true },
    isTestData: { type: Boolean, default: true },
    consentCapturedAt: Date,
    consentIp: String,
    consentRecordIds: { type: [Schema.Types.ObjectId], ref: 'LenderConsentRecord', default: [] },
    kycStatus: {
      type: String,
      enum: ['not_started', 'initiated', 'pending', 'in_progress', 'verified', 'failed', 'expired', 'additional_info_required'],
      default: 'not_started',
    },
    kycMethod: { type: String, enum: ['redirect', 'embedded', 'provider_api', 'document_upload', 'video_kyc'] },
    kycSessionRef: { type: String, sparse: true, index: true },
    kycRedirectUrl: String,
    kycExpiresAt: Date,
    kycFailureReason: String,
    kycVerifiedAt: Date,
    additionalInfoRequiredNote: String,
    customerInfoReply: String,
    submittedAt: Date,
    lastVerifiedAt: Date,
    expiresAt: Date,
    providerResponseSummary: Schema.Types.Mixed,
    kfsDocument: {
      principalPaise: Number,
      interestPaise: Number,
      processingFeePaise: Number,
      aprBps: Number,
      totalRepayablePaise: Number,
      coolingOffDays: Number,
      grievanceOfficer: String,
    },
    agreementAcceptedAt: Date,
    repaymentSchedule: [
      {
        installmentNo: Number,
        dueDate: Date,
        amountPaise: Number,
        status: { type: String, enum: ['pending', 'paid', 'overdue'], default: 'pending' },
        paidAt: Date,
      },
    ],
    rejectionReason: String,
    auditHistory: {
      type: [
        {
          status: String,
          actorRole: String,
          note: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

export const LenderApplication = mongoose.model<ILenderApplication>('LenderApplication', lenderApplicationSchema);

export interface ILenderTransaction extends Document {
  transactionRef: string;
  applicationId: Types.ObjectId;
  eventType: string;
  amountPaise: number;
  status: string;
  isTestData: boolean;
  webhookId?: string;
  notes?: string;
}

const lenderTransactionSchema = new Schema<ILenderTransaction>(
  {
    transactionRef: { type: String, required: true, unique: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication', required: true, index: true },
    eventType: { type: String, required: true },
    amountPaise: { type: Number, default: 0 },
    status: { type: String, required: true },
    isTestData: { type: Boolean, default: true },
    webhookId: { type: String, sparse: true, unique: true },
    notes: String,
  },
  { timestamps: true }
);

export const LenderTransaction = mongoose.model<ILenderTransaction>('LenderTransaction', lenderTransactionSchema);

export interface IPayment extends Document {
  paymentRef: string;
  idempotencyKey: string;
  orderId: Types.ObjectId;
  payerId: Types.ObjectId;
  mode: string;
  amountPaise: number;
  status: 'initiated' | 'pending' | 'verified' | 'failed' | 'refunded';
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  webhookVerified: boolean;
  processedWebhookEvents: string[];
  isSandbox: boolean;
}

const paymentSchema = new Schema<IPayment>(
  {
    paymentRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    payerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    mode: { type: String, required: true },
    amountPaise: { type: Number, required: true },
    status: { type: String, enum: ['initiated', 'pending', 'verified', 'failed', 'refunded'], default: 'initiated', index: true },
    gatewayOrderId: String,
    gatewayPaymentId: String,
    webhookVerified: { type: Boolean, default: false },
    processedWebhookEvents: { type: [String], default: [] },
    isSandbox: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Payment = mongoose.model<IPayment>('Payment', paymentSchema);

export const REFUND_STATUSES = [
  'requested',
  'under_review',
  'approved',
  'processing',
  'processed',
  'successful',
  'failed',
  'rejected',
] as const;

export interface IRefund extends Document {
  refundRef: string;
  paymentId: Types.ObjectId;
  orderId: Types.ObjectId;
  requesterId?: Types.ObjectId;
  wholesalerId?: Types.ObjectId;
  returnId?: Types.ObjectId;
  creditNoteId?: Types.ObjectId;
  refundCategory?:
    | 'full_refund'
    | 'partial_refund'
    | 'approved_return_refund'
    | 'cancelled_order_refund'
    | 'duplicate_payment_refund'
    | 'manual_adjustment';
  idempotencyKey?: string;
  paymentMethod?: string;
  originalTransactionRef?: string;
  amountPaise: number;
  reason: string;
  status: (typeof REFUND_STATUSES)[number];
  isManualMode?: boolean;
  gatewayRefundId?: string;
  gatewayStatus?: string;
  gatewayConfirmedAt?: Date;
  processedAt?: Date;
  failureReason?: string;
  rejectionReason?: string;
  processedBy?: Types.ObjectId;
  history?: Array<{
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const refundSchema = new Schema<IRefund>(
  {
    refundRef: { type: String, required: true, unique: true },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    requesterId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    returnId: { type: Schema.Types.ObjectId, ref: 'OrderReturn' },
    creditNoteId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice' },
    refundCategory: {
      type: String,
      enum: [
        'full_refund',
        'partial_refund',
        'approved_return_refund',
        'cancelled_order_refund',
        'duplicate_payment_refund',
        'manual_adjustment',
      ],
      default: 'full_refund',
    },
    idempotencyKey: { type: String, sparse: true, unique: true },
    paymentMethod: String,
    originalTransactionRef: String,
    amountPaise: { type: Number, required: true },
    reason: { type: String, required: true },
    status: { type: String, enum: REFUND_STATUSES, default: 'requested', index: true },
    isManualMode: { type: Boolean, default: false },
    gatewayRefundId: String,
    gatewayStatus: String,
    gatewayConfirmedAt: Date,
    processedAt: Date,
    failureReason: String,
    rejectionReason: String,
    processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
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

export const Refund = mongoose.model<IRefund>('Refund', refundSchema);

export interface ISettlement extends Document {
  settlementRef: string;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  orderIds: Types.ObjectId[];
  grossPaise: number;
  platformFeePaise: number;
  commissionTaxPaise?: number;
  chargesPaise?: number;
  taxDeductionPaise?: number;
  otherDeductionsPaise?: number;
  priorAdjustmentPaise?: number;
  refundDeductionPaise: number;
  netPayablePaise: number;
  status: 'pending' | 'processing' | 'settled' | 'reconciled' | 'failed' | 'reversed' | 'on_hold';
  approvalStatus?:
    | 'pending_calculation'
    | 'calculated'
    | 'pending_approval'
    | 'approved'
    | 'processing'
    | 'on_hold'
    | 'failed'
    | 'completed'
    | 'cancelled';
  idempotencyKey?: string;
  utrNumber?: string;
  settledAt?: Date;
  expectedSettlementDate?: Date;
  bankAccountId?: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  calculationSnapshot?: Record<string, unknown>;
  holdReason?: string;
  holdPlacedBy?: Types.ObjectId;
  holdPlacedAt?: Date;
  releasedAt?: Date;
  failureReason?: string;
  retryCount?: number;
  periodStart?: Date;
  periodEnd?: Date;
  bankAccountMasked?: string;
  payoutNotes?: string;
  history?: Array<{
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const settlementSchema = new Schema<ISettlement>(
  {
    settlementRef: { type: String, required: true, unique: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    orderIds: [{ type: Schema.Types.ObjectId, ref: 'Order' }],
    grossPaise: { type: Number, required: true },
    platformFeePaise: { type: Number, default: 0 },
    commissionTaxPaise: { type: Number, default: 0 },
    chargesPaise: { type: Number, default: 0 },
    taxDeductionPaise: { type: Number, default: 0 },
    otherDeductionsPaise: { type: Number, default: 0 },
    priorAdjustmentPaise: { type: Number, default: 0 },
    refundDeductionPaise: { type: Number, default: 0 },
    netPayablePaise: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'settled', 'reconciled', 'failed', 'reversed', 'on_hold'],
      default: 'pending',
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: [
        'pending_calculation',
        'calculated',
        'pending_approval',
        'approved',
        'processing',
        'on_hold',
        'failed',
        'completed',
        'cancelled',
      ],
      default: 'pending_approval',
      index: true,
    },
    idempotencyKey: { type: String, unique: true, sparse: true },
    utrNumber: String,
    settledAt: Date,
    expectedSettlementDate: Date,
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'WholesalerBankAccount' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    calculationSnapshot: Schema.Types.Mixed,
    holdReason: String,
    holdPlacedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    holdPlacedAt: Date,
    releasedAt: Date,
    failureReason: String,
    retryCount: { type: Number, default: 0 },
    periodStart: Date,
    periodEnd: Date,
    bankAccountMasked: String,
    payoutNotes: String,
    history: [
      {
        status: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

settlementSchema.index({ sellerType: 1, sellerId: 1, status: 1 });

export const Settlement = mongoose.model<ISettlement>('Settlement', settlementSchema);

export interface IFinancialLedgerEntry extends Document {
  entryRef: string;
  domain:
    | 'payment'
    | 'refund'
    | 'settlement'
    | 'shopkeeper_credit'
    | 'supplier_credit'
    | 'lender'
    | 'commission'
    | 'tax'
    | 'payout'
    | 'manual_adjustment';
  accountId: string;
  wholesalerId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  invoiceNumber?: string;
  settlementId?: Types.ObjectId;
  payoutId?: Types.ObjectId;
  sourceModule?: string;
  reversedEntryRef?: string;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  debitPaise: number;
  creditPaise: number;
  referenceType: string;
  referenceId: string;
  description: string;
  isTestData: boolean;
  isImmutable: boolean;
}

const financialLedgerEntrySchema = new Schema<IFinancialLedgerEntry>(
  {
    entryRef: { type: String, required: true, unique: true },
    domain: {
      type: String,
      enum: [
        'payment',
        'refund',
        'settlement',
        'shopkeeper_credit',
        'supplier_credit',
        'lender',
        'commission',
        'tax',
        'payout',
        'manual_adjustment',
      ],
      required: true,
      index: true,
    },
    accountId: { type: String, required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    invoiceNumber: String,
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', index: true },
    payoutId: { type: Schema.Types.ObjectId, ref: 'WholesalePayout', index: true },
    sourceModule: String,
    reversedEntryRef: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
    debitPaise: { type: Number, default: 0, min: 0 },
    creditPaise: { type: Number, default: 0, min: 0 },
    referenceType: { type: String, required: true },
    referenceId: { type: String, required: true, index: true },
    description: { type: String, required: true },
    isTestData: { type: Boolean, default: false },
    isImmutable: { type: Boolean, default: true, immutable: true },
  },
  { timestamps: true }
);

export const FinancialLedgerEntry = mongoose.model<IFinancialLedgerEntry>(
  'FinancialLedgerEntry',
  financialLedgerEntrySchema
);

export interface IWalletTransaction extends Document {
  userId: Types.ObjectId;
  type: 'credit' | 'debit' | 'refund' | 'cashback' | 'referral';
  amountPaise: number;
  balanceBeforePaise?: number;
  balanceAfterPaise: number;
  reference: string;
  description: string;
  reason?: string;
  status?: 'completed' | 'pending' | 'reversed';
  isReversal?: boolean;
  reversedTransactionId?: Types.ObjectId;
  createdBy?: Types.ObjectId;
  orderId?: Types.ObjectId;
  createdAt?: Date;
}

const walletTransactionSchema = new Schema<IWalletTransaction>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: ['credit', 'debit', 'refund', 'cashback', 'referral'],
      required: true,
    },
    amountPaise: { type: Number, required: true, min: 1 },
    balanceBeforePaise: { type: Number, default: 0 },
    balanceAfterPaise: { type: Number, required: true, default: 0 },
    reference: { type: String, required: true, unique: true },
    description: { type: String, required: true },
    reason: String,
    status: { type: String, enum: ['completed', 'pending', 'reversed'], default: 'completed', index: true },
    isReversal: { type: Boolean, default: false },
    reversedTransactionId: { type: Schema.Types.ObjectId, ref: 'WalletTransaction' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
  },
  { timestamps: true }
);

export const WalletTransaction = mongoose.model<IWalletTransaction>(
  'WalletTransaction',
  walletTransactionSchema
);

export interface IShopkeeperCreditRequest extends Document {
  requestNumber: string;
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  accountId?: Types.ObjectId;
  requestedLimitPaise: number;
  preferredTenureDays: 7 | 15 | 30;
  reason?: string;
  supportingDocUrls: string[];
  termsAcceptedAt?: Date;
  status: 'pending' | 'under_review' | 'more_info_required' | 'approved' | 'rejected' | 'closed';
  customerInfoReply?: string;
  retailerResponseNotes?: string;
  rejectionReason?: string;
  approvedLimitPaise?: number;
  approvedTenureDays?: 7 | 15 | 30;
  decidedBy?: Types.ObjectId;
  decidedAt?: Date;
  auditHistory: Array<{
    action: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    actorRole?: string;
    notes?: string;
    timestamp: Date;
  }>;
}

const shopkeeperCreditRequestSchema = new Schema<IShopkeeperCreditRequest>(
  {
    requestNumber: { type: String, required: true, unique: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'ShopkeeperCreditAccount' },
    requestedLimitPaise: { type: Number, required: true, min: 10000 },
    preferredTenureDays: { type: Number, enum: [7, 15, 30], default: 15 },
    reason: String,
    supportingDocUrls: { type: [String], default: [] },
    termsAcceptedAt: Date,
    status: {
      type: String,
      enum: ['pending', 'under_review', 'more_info_required', 'approved', 'rejected', 'closed'],
      default: 'pending',
      index: true,
    },
    customerInfoReply: String,
    retailerResponseNotes: String,
    rejectionReason: String,
    approvedLimitPaise: Number,
    approvedTenureDays: Number,
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
    auditHistory: [
      {
        action: { type: String, required: true },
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
shopkeeperCreditRequestSchema.index({ shopId: 1, customerId: 1, status: 1 });

export const ShopkeeperCreditRequest = mongoose.model<IShopkeeperCreditRequest>(
  'ShopkeeperCreditRequest',
  shopkeeperCreditRequestSchema
);

export interface IShopkeeperRepaymentObligation extends Document {
  obligationNumber: string;
  accountId: Types.ObjectId;
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  creditTxnRef: string;
  principalPaise: number;
  paidPaise: number;
  remainingPaise: number;
  dueDate: Date;
  status: 'open' | 'partial' | 'paid' | 'overdue';
  termsSnapshot: {
    durationDays: number;
    dueDateRule: string;
    fixedCalendarDay?: number;
    repaymentTerms?: string;
  };
  paidAt?: Date;
  disputed?: boolean;
  disputeReason?: string;
  lastReminderAt?: Date;
}

const shopkeeperRepaymentObligationSchema = new Schema<IShopkeeperRepaymentObligation>(
  {
    obligationNumber: { type: String, required: true, unique: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'ShopkeeperCreditAccount', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: String,
    creditTxnRef: { type: String, required: true, index: true },
    principalPaise: { type: Number, required: true, min: 1 },
    paidPaise: { type: Number, default: 0, min: 0 },
    remainingPaise: { type: Number, required: true, min: 0 },
    dueDate: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['open', 'partial', 'paid', 'overdue'],
      default: 'open',
      index: true,
    },
    termsSnapshot: {
      durationDays: { type: Number, default: 15 },
      dueDateRule: { type: String, default: 'days_after_purchase' },
      fixedCalendarDay: Number,
      repaymentTerms: String,
    },
    paidAt: Date,
    disputed: { type: Boolean, default: false },
    disputeReason: String,
    lastReminderAt: Date,
  },
  { timestamps: true }
);
shopkeeperRepaymentObligationSchema.index({ accountId: 1, dueDate: 1, status: 1 });

export const ShopkeeperRepaymentObligation = mongoose.model<IShopkeeperRepaymentObligation>(
  'ShopkeeperRepaymentObligation',
  shopkeeperRepaymentObligationSchema
);

// ============================================================================
// MODULE 9: THIRD-PARTY LENDER CREDIT FACILITIES, CONSENTS, UTILIZATION & REPAYMENT
// ============================================================================
export const LENDER_CONSENT_TYPES = [
  'data_sharing',
  'kyc_processing',
  'identity_verification',
  'credit_assessment',
  'communication',
  'lender_terms',
  'credit_bureau',
] as const;

export interface ILenderConsentRecord extends Document {
  consentRef: string;
  customerId: Types.ObjectId;
  providerId?: Types.ObjectId;
  lenderCode: string;
  productId?: Types.ObjectId;
  productCode?: string;
  applicationId?: Types.ObjectId;
  applicationNumber?: string;
  consentType: (typeof LENDER_CONSENT_TYPES)[number];
  consentVersion: string;
  mandatory: boolean;
  consentStatus: 'accepted' | 'declined' | 'withdrawn';
  termsSnapshotUrl?: string;
  evidenceText?: string;
  acceptedAt?: Date;
  withdrawnAt?: Date;
  withdrawalReason?: string;
  ipAddress?: string;
}

const lenderConsentRecordSchema = new Schema<ILenderConsentRecord>(
  {
    consentRef: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerId: { type: Schema.Types.ObjectId, ref: 'LenderConfig' },
    lenderCode: { type: String, required: true, uppercase: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'LenderProduct' },
    productCode: { type: String, uppercase: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication', index: true },
    applicationNumber: { type: String, index: true },
    consentType: { type: String, enum: LENDER_CONSENT_TYPES, required: true },
    consentVersion: { type: String, default: 'v1.0' },
    mandatory: { type: Boolean, default: true },
    consentStatus: { type: String, enum: ['accepted', 'declined', 'withdrawn'], required: true, index: true },
    termsSnapshotUrl: String,
    evidenceText: String,
    acceptedAt: Date,
    withdrawnAt: Date,
    withdrawalReason: String,
    ipAddress: String,
  },
  { timestamps: true }
);

export const LenderConsentRecord = mongoose.model<ILenderConsentRecord>(
  'LenderConsentRecord',
  lenderConsentRecordSchema
);

export interface ILenderFacility extends Document {
  facilityRef: string;
  customerId: Types.ObjectId;
  providerId?: Types.ObjectId;
  lenderCode: string;
  lenderName: string;
  lenderLogoUrl?: string;
  productId?: Types.ObjectId;
  productCode?: string;
  productName: string;
  applicationId: Types.ObjectId;
  applicationNumber: string;
  externalFacilityRef?: string;
  approvedLimitPaise: number;
  usedCreditPaise: number;
  availableCreditPaise: number;
  outstandingPaise: number;
  totalRepaidPaise: number;
  aprBps: number;
  processingFeePaise: number;
  otherChargesPaise: number;
  taxOnChargesPaise: number;
  tenureDays: number;
  repaymentFrequency: string;
  nextDueDate?: Date;
  nextInstalmentPaise: number;
  facilityStatus: 'pending_activation' | 'active' | 'suspended' | 'expired' | 'closed';
  activatedAt?: Date;
  expiresAt?: Date;
  validityConditions?: string;
  grievanceContact?: string;
  termsUrl?: string;
  lastVerifiedSyncAt: Date;
  isTestData: boolean;
}

const lenderFacilitySchema = new Schema<ILenderFacility>(
  {
    facilityRef: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerId: { type: Schema.Types.ObjectId, ref: 'LenderConfig' },
    lenderCode: { type: String, required: true, uppercase: true, index: true },
    lenderName: { type: String, required: true },
    lenderLogoUrl: String,
    productId: { type: Schema.Types.ObjectId, ref: 'LenderProduct' },
    productCode: { type: String, uppercase: true },
    productName: { type: String, default: 'Lender Credit Line' },
    applicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication', required: true, unique: true },
    applicationNumber: { type: String, required: true, index: true },
    externalFacilityRef: { type: String, sparse: true, index: true },
    approvedLimitPaise: { type: Number, required: true, min: 0 },
    usedCreditPaise: { type: Number, default: 0, min: 0 },
    availableCreditPaise: { type: Number, required: true, min: 0 },
    outstandingPaise: { type: Number, default: 0, min: 0 },
    totalRepaidPaise: { type: Number, default: 0, min: 0 },
    aprBps: { type: Number, default: 0 },
    processingFeePaise: { type: Number, default: 0 },
    otherChargesPaise: { type: Number, default: 0 },
    taxOnChargesPaise: { type: Number, default: 0 },
    tenureDays: { type: Number, default: 30 },
    repaymentFrequency: { type: String, default: 'monthly' },
    nextDueDate: Date,
    nextInstalmentPaise: { type: Number, default: 0 },
    facilityStatus: {
      type: String,
      enum: ['pending_activation', 'active', 'suspended', 'expired', 'closed'],
      default: 'active',
      index: true,
    },
    activatedAt: { type: Date, default: Date.now },
    expiresAt: Date,
    validityConditions: String,
    grievanceContact: String,
    termsUrl: String,
    lastVerifiedSyncAt: { type: Date, default: Date.now },
    isTestData: { type: Boolean, default: true },
  },
  { timestamps: true }
);
lenderFacilitySchema.index({ customerId: 1, lenderCode: 1, facilityStatus: 1 });

export const LenderFacility = mongoose.model<ILenderFacility>('LenderFacility', lenderFacilitySchema);

export interface ILenderUtilization extends Document {
  utilizationRef: string;
  idempotencyKey: string;
  customerId: Types.ObjectId;
  facilityId: Types.ObjectId;
  applicationId: Types.ObjectId;
  lenderCode: string;
  orderId?: Types.ObjectId;
  orderNumber: string;
  requestedAmountPaise: number;
  authorizedAmountPaise: number;
  providerTxnRef?: string;
  utilizationStatus: 'initiated' | 'pending' | 'authorized' | 'confirmed' | 'failed' | 'cancelled' | 'reversed' | 'refunded';
  refundAmountPaise: number;
  refundRef?: string;
  refundStatus?: 'none' | 'initiated' | 'pending' | 'completed' | 'failed';
  failureReason?: string;
  authorizedAt?: Date;
  confirmedAt?: Date;
  refundedAt?: Date;
  isTestData: boolean;
}

const lenderUtilizationSchema = new Schema<ILenderUtilization>(
  {
    utilizationRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    facilityId: { type: Schema.Types.ObjectId, ref: 'LenderFacility', required: true, index: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication', required: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: { type: String, required: true, index: true },
    requestedAmountPaise: { type: Number, required: true, min: 1 },
    authorizedAmountPaise: { type: Number, default: 0, min: 0 },
    providerTxnRef: String,
    utilizationStatus: {
      type: String,
      enum: ['initiated', 'pending', 'authorized', 'confirmed', 'failed', 'cancelled', 'reversed', 'refunded'],
      default: 'initiated',
      index: true,
    },
    refundAmountPaise: { type: Number, default: 0, min: 0 },
    refundRef: String,
    refundStatus: { type: String, enum: ['none', 'initiated', 'pending', 'completed', 'failed'], default: 'none' },
    failureReason: String,
    authorizedAt: Date,
    confirmedAt: Date,
    refundedAt: Date,
    isTestData: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const LenderUtilization = mongoose.model<ILenderUtilization>('LenderUtilization', lenderUtilizationSchema);

export interface ILenderRepayment extends Document {
  repaymentRef: string;
  idempotencyKey?: string;
  customerId: Types.ObjectId;
  facilityId: Types.ObjectId;
  applicationId: Types.ObjectId;
  lenderCode: string;
  installmentNo: number;
  principalComponentPaise: number;
  interestComponentPaise: number;
  chargesPaise: number;
  amountDuePaise: number;
  amountPaidPaise: number;
  remainingPaise: number;
  paymentMethod?: string;
  providerPaymentRef?: string;
  gatewayOrderId?: string;
  paymentId?: Types.ObjectId;
  paymentStatus: 'upcoming' | 'due' | 'partially_paid' | 'paid' | 'overdue' | 'pending_verification' | 'failed' | 'cancelled';
  verificationStatus: 'pending' | 'verified' | 'rejected';
  receiptUrl?: string;
  dueDate: Date;
  paidAt?: Date;
}

const lenderRepaymentSchema = new Schema<ILenderRepayment>(
  {
    repaymentRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    facilityId: { type: Schema.Types.ObjectId, ref: 'LenderFacility', required: true, index: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication', required: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, index: true },
    installmentNo: { type: Number, default: 1 },
    principalComponentPaise: { type: Number, default: 0 },
    interestComponentPaise: { type: Number, default: 0 },
    chargesPaise: { type: Number, default: 0 },
    amountDuePaise: { type: Number, required: true, min: 0 },
    amountPaidPaise: { type: Number, default: 0, min: 0 },
    remainingPaise: { type: Number, required: true, min: 0 },
    paymentMethod: String,
    providerPaymentRef: String,
    gatewayOrderId: String,
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    paymentStatus: {
      type: String,
      enum: ['upcoming', 'due', 'partially_paid', 'paid', 'overdue', 'pending_verification', 'failed', 'cancelled'],
      default: 'upcoming',
      index: true,
    },
    verificationStatus: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
    receiptUrl: String,
    dueDate: { type: Date, required: true, index: true },
    paidAt: Date,
  },
  { timestamps: true }
);
lenderRepaymentSchema.index({ facilityId: 1, dueDate: 1, paymentStatus: 1 });

export const LenderRepayment = mongoose.model<ILenderRepayment>('LenderRepayment', lenderRepaymentSchema);
