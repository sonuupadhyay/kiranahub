import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IShopkeeperCreditAccount extends Document {
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  creditLimitPaise: number;
  outstandingPaise: number;
  durationDays: 7 | 15 | 30;
  status: 'active' | 'blocked';
  isCustomerVerified: boolean;
  nextDueDate?: Date;
  lastReminderAt?: Date;
}

const shopkeeperCreditAccountSchema = new Schema<IShopkeeperCreditAccount>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    creditLimitPaise: { type: Number, required: true, min: 0 },
    outstandingPaise: { type: Number, required: true, default: 0, min: 0 },
    durationDays: { type: Number, enum: [7, 15, 30], default: 15 },
    status: { type: String, enum: ['active', 'blocked'], default: 'active', index: true },
    isCustomerVerified: { type: Boolean, default: true },
    nextDueDate: Date,
    lastReminderAt: Date,
  },
  { timestamps: true }
);
shopkeeperCreditAccountSchema.index({ shopId: 1, customerId: 1 }, { unique: true });

export const ShopkeeperCreditAccount = mongoose.model<IShopkeeperCreditAccount>(
  'ShopkeeperCreditAccount',
  shopkeeperCreditAccountSchema
);

export interface IShopkeeperCreditTransaction extends Document {
  transactionRef: string;
  accountId: Types.ObjectId;
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  type: 'credit_sale' | 'repayment' | 'reversal';
  amountPaise: number;
  balanceBeforePaise: number;
  balanceAfterPaise: number;
  paymentMethod?: string;
  paymentReference?: string;
  orderId?: Types.ObjectId;
  posBillId?: Types.ObjectId;
  reversedTransactionRef?: string;
  dueDate?: Date;
  notes?: string;
  createdBy: Types.ObjectId;
  isImmutable: boolean;
}

const shopkeeperCreditTxnSchema = new Schema<IShopkeeperCreditTransaction>(
  {
    transactionRef: { type: String, required: true, unique: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'ShopkeeperCreditAccount', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['credit_sale', 'repayment', 'reversal'], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    balanceBeforePaise: { type: Number, required: true },
    balanceAfterPaise: { type: Number, required: true },
    paymentMethod: String,
    paymentReference: String,
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    posBillId: { type: Schema.Types.ObjectId, ref: 'PosBill' },
    reversedTransactionRef: String,
    dueDate: Date,
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isImmutable: { type: Boolean, default: true, immutable: true },
  },
  { timestamps: true }
);

export const ShopkeeperCreditTransaction = mongoose.model<IShopkeeperCreditTransaction>(
  'ShopkeeperCreditTransaction',
  shopkeeperCreditTxnSchema
);

export interface ISupplierCreditAccount extends Document {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  creditLimitPaise: number;
  outstandingPaise: number;
  maxOutstandingPaise?: number;
  durationDays: number;
  creditPeriodDays?: number;
  dueDateRule?: 'net_days' | 'end_of_month' | 'fixed_cycle';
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
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    creditLimitPaise: { type: Number, default: 0, min: 0 },
    outstandingPaise: { type: Number, default: 0, min: 0 },
    maxOutstandingPaise: { type: Number, min: 0 },
    durationDays: { type: Number, default: 30 },
    creditPeriodDays: { type: Number },
    dueDateRule: { type: String, enum: ['net_days', 'end_of_month', 'fixed_cycle'], default: 'net_days' },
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
  'refund_adjustment',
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
  'initiated',
  'consent_pending',
  'kyc_pending',
  'eligibility_pending',
  'approved',
  'rejected',
  'agreement_pending',
  'disbursement_pending',
  'disbursed',
  'repayment_pending',
  'closed',
  'cancelled',
  'failed',
] as const;

export type LenderStatus = (typeof LENDER_STATUSES)[number];

export interface ILenderApplication extends Document {
  applicationNumber: string;
  applicantId: Types.ObjectId;
  lendingType: 'b2c_personal' | 'b2b_business';
  orderId?: Types.ObjectId;
  lenderCode: string;
  requestedAmountPaise: number;
  approvedLimitPaise: number;
  outstandingPaise: number;
  tenureDays: number;
  aprBps: number;
  status: LenderStatus;
  isTestData: boolean;
  consentCapturedAt?: Date;
  consentIp?: string;
  kycStatus: 'not_started' | 'initiated' | 'verified' | 'failed';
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
}

const lenderApplicationSchema = new Schema<ILenderApplication>(
  {
    applicationNumber: { type: String, required: true, unique: true },
    applicantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lendingType: { type: String, enum: ['b2c_personal', 'b2b_business'], required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    lenderCode: { type: String, required: true },
    requestedAmountPaise: { type: Number, required: true },
    approvedLimitPaise: { type: Number, default: 0 },
    outstandingPaise: { type: Number, default: 0 },
    tenureDays: { type: Number, default: 30 },
    aprBps: { type: Number, default: 1800 },
    status: { type: String, enum: LENDER_STATUSES, default: 'initiated', index: true },
    isTestData: { type: Boolean, default: true },
    consentCapturedAt: Date,
    consentIp: String,
    kycStatus: { type: String, enum: ['not_started', 'initiated', 'verified', 'failed'], default: 'not_started' },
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
