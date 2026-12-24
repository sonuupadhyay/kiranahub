import mongoose, { Document, Schema, Types } from 'mongoose';

export type BankVerificationStatus =
  | 'pending'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 'reverification_required';

export interface IWholesalerBankAccount extends Document {
  wholesalerId: Types.ObjectId;
  holderName: string;
  bankName: string;
  accountNumberMasked: string;
  accountNumberEncrypted: string;
  accountNumberHash: string;
  ifscCode: string;
  branchName: string;
  accountType: 'current' | 'savings' | 'od_cc';
  verificationStatus: BankVerificationStatus;
  verificationMethod?: 'penny_drop' | 'micro_deposit' | 'admin_kyc' | 'manual_review';
  verificationNotes?: string;
  verifiedAt?: Date;
  verifiedBy?: Types.ObjectId;
  verifiedByName?: string;
  isPrimary: boolean;
  isActive: boolean;
  createdBy: Types.ObjectId;
  history: Array<{
    action: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}

const wholesalerBankAccountSchema = new Schema<IWholesalerBankAccount>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    holderName: { type: String, required: true, trim: true },
    bankName: { type: String, required: true, trim: true },
    accountNumberMasked: { type: String, required: true, trim: true },
    accountNumberEncrypted: { type: String, required: true, select: false },
    accountNumberHash: { type: String, required: true, select: false, index: true },
    ifscCode: { type: String, required: true, uppercase: true, trim: true },
    branchName: { type: String, default: '', trim: true },
    accountType: { type: String, enum: ['current', 'savings', 'od_cc'], default: 'current' },
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 'reverification_required'],
      default: 'pending',
      index: true,
    },
    verificationMethod: {
      type: String,
      enum: ['penny_drop', 'micro_deposit', 'admin_kyc', 'manual_review'],
    },
    verificationNotes: String,
    verifiedAt: Date,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedByName: String,
    isPrimary: { type: Boolean, default: false, index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    history: [
      {
        action: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

wholesalerBankAccountSchema.index(
  { wholesalerId: 1, accountNumberHash: 1, ifscCode: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);
wholesalerBankAccountSchema.index({ wholesalerId: 1, isPrimary: 1, isActive: 1 });

export const WholesalerBankAccount = mongoose.model<IWholesalerBankAccount>(
  'WholesalerBankAccount',
  wholesalerBankAccountSchema
);

export const WHOLESALE_PAYOUT_STATUSES = [
  'pending_approval',
  'approved',
  'initiated',
  'processing',
  'completed',
  'failed',
  'on_hold',
  'cancelled',
] as const;

export type WholesalePayoutStatus = (typeof WHOLESALE_PAYOUT_STATUSES)[number];

export interface IWholesalePayout extends Document {
  payoutId: string;
  idempotencyKey?: string;
  wholesalerId: Types.ObjectId;
  settlementId: Types.ObjectId;
  settlementRef: string;
  bankAccountId: Types.ObjectId;
  bankAccountMasked: string;
  bankName: string;
  ifscCode: string;
  amountPaise: number;
  payoutMethod: 'imps' | 'neft' | 'rtgs' | 'upi_payout' | 'manual_bank_transfer';
  providerMode: 'gateway_payout' | 'manual_settlement';
  providerReference?: string;
  utrNumber?: string;
  status: WholesalePayoutStatus;
  failureReason?: string;
  holdReason?: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  initiatedBy: Types.ObjectId;
  initiatedByName?: string;
  initiatedAt?: Date;
  completedAt?: Date;
  retryCount: number;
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

const wholesalePayoutSchema = new Schema<IWholesalePayout>(
  {
    payoutId: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', required: true },
    settlementRef: { type: String, required: true, trim: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'WholesalerBankAccount', required: true },
    bankAccountMasked: { type: String, required: true },
    bankName: { type: String, required: true },
    ifscCode: { type: String, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    payoutMethod: {
      type: String,
      enum: ['imps', 'neft', 'rtgs', 'upi_payout', 'manual_bank_transfer'],
      default: 'manual_bank_transfer',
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
      enum: WHOLESALE_PAYOUT_STATUSES,
      default: 'initiated',
      index: true,
    },
    failureReason: String,
    holdReason: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    initiatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    initiatedByName: String,
    initiatedAt: Date,
    completedAt: Date,
    retryCount: { type: Number, default: 0 },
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

// Guarantees only one non-failed/non-cancelled payout can exist per settlement at any time
wholesalePayoutSchema.index(
  { settlementId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['pending_approval', 'approved', 'initiated', 'processing', 'completed', 'on_hold'] },
    },
  }
);
wholesalePayoutSchema.index({ wholesalerId: 1, createdAt: -1 });

export const WholesalePayout = mongoose.model<IWholesalePayout>('WholesalePayout', wholesalePayoutSchema);

export interface IWholesalerFinanceSettings extends Document {
  wholesalerId: Types.ObjectId;
  accountingBasis: 'delivered_orders' | 'accepted_orders' | 'invoiced_orders';
  settlementCycleDays: number;
  autoSettlementEnabled: boolean;
  autoPayoutSchedule: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'manual';
  nextScheduledSettlementDate?: Date;
  minPayoutThresholdPaise: number;
  gstOnCommissionEnabled: boolean;
  commissionGstBps: number;
  taxDeductionEnabled: boolean;
  tdsRateBps: number;
  tcsRateBps: number;
  otherDeductionLabel?: string;
  otherDeductionRateBps: number;
  payoutProviderConfigured: boolean;
  defaultPayoutMethod: 'imps' | 'neft' | 'rtgs' | 'upi_payout' | 'manual_bank_transfer';
  requireMakerCheckerApproval: boolean;
  autoCreditNoteOnCompletedRefund: boolean;
  retentionPolicyYears: number;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const wholesalerFinanceSettingsSchema = new Schema<IWholesalerFinanceSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true, index: true },
    accountingBasis: {
      type: String,
      enum: ['delivered_orders', 'accepted_orders', 'invoiced_orders'],
      default: 'delivered_orders',
    },
    settlementCycleDays: { type: Number, default: 7, min: 1, max: 60 },
    autoSettlementEnabled: { type: Boolean, default: false },
    autoPayoutSchedule: {
      type: String,
      enum: ['daily', 'weekly', 'biweekly', 'monthly', 'manual'],
      default: 'weekly',
    },
    nextScheduledSettlementDate: Date,
    minPayoutThresholdPaise: { type: Number, default: 10000, min: 0 },
    gstOnCommissionEnabled: { type: Boolean, default: true },
    commissionGstBps: { type: Number, default: 1800, min: 0, max: 2800 },
    taxDeductionEnabled: { type: Boolean, default: false },
    tdsRateBps: { type: Number, default: 0, min: 0, max: 2000 },
    tcsRateBps: { type: Number, default: 0, min: 0, max: 1000 },
    otherDeductionLabel: { type: String, default: '' },
    otherDeductionRateBps: { type: Number, default: 0, min: 0, max: 2000 },
    payoutProviderConfigured: { type: Boolean, default: false },
    defaultPayoutMethod: {
      type: String,
      enum: ['imps', 'neft', 'rtgs', 'upi_payout', 'manual_bank_transfer'],
      default: 'manual_bank_transfer',
    },
    requireMakerCheckerApproval: { type: Boolean, default: true },
    autoCreditNoteOnCompletedRefund: { type: Boolean, default: true },
    retentionPolicyYears: { type: Number, default: 8, min: 1, max: 15 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const WholesalerFinanceSettings = mongoose.model<IWholesalerFinanceSettings>(
  'WholesalerFinanceSettings',
  wholesalerFinanceSettingsSchema
);

export interface IWholesalerTaxAdjustment extends Document {
  adjustmentRef: string;
  wholesalerId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  invoiceId?: Types.ObjectId;
  invoiceNumber?: string;
  taxCategory: 'gst_invoice' | 'commission_gst' | 'tds_withheld' | 'tcs_collected' | 'tax_reversal' | 'other_deduction';
  direction: 'deduction' | 'credit_reversal';
  amountPaise: number;
  reason: string;
  approvalStatus: 'pending_review' | 'approved' | 'rejected';
  flaggedForReview: boolean;
  flagReason?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  createdAt?: Date;
}

const wholesalerTaxAdjustmentSchema = new Schema<IWholesalerTaxAdjustment>(
  {
    adjustmentRef: { type: String, required: true, unique: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: String,
    invoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice', index: true },
    invoiceNumber: String,
    taxCategory: {
      type: String,
      enum: ['gst_invoice', 'commission_gst', 'tds_withheld', 'tcs_collected', 'tax_reversal', 'other_deduction'],
      required: true,
    },
    direction: { type: String, enum: ['deduction', 'credit_reversal'], default: 'deduction' },
    amountPaise: { type: Number, required: true, min: 0 },
    reason: { type: String, required: true, trim: true },
    approvalStatus: {
      type: String,
      enum: ['pending_review', 'approved', 'rejected'],
      default: 'pending_review',
      index: true,
    },
    flaggedForReview: { type: Boolean, default: false },
    flagReason: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
  },
  { timestamps: true }
);
wholesalerTaxAdjustmentSchema.index({ wholesalerId: 1, createdAt: -1 });

export const WholesalerTaxAdjustment = mongoose.model<IWholesalerTaxAdjustment>(
  'WholesalerTaxAdjustment',
  wholesalerTaxAdjustmentSchema
);

export interface IWholesalerSettlementOrderLock extends Document {
  orderId: Types.ObjectId;
  settlementId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
}

const wholesalerSettlementOrderLockSchema = new Schema<IWholesalerSettlementOrderLock>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
  },
  { timestamps: true }
);

export const WholesalerSettlementOrderLock = mongoose.model<IWholesalerSettlementOrderLock>(
  'WholesalerSettlementOrderLock',
  wholesalerSettlementOrderLockSchema
);

