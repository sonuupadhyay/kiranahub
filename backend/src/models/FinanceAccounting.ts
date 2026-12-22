import { Schema, model, Types } from 'mongoose';

const AccountCategoryEnum = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
const NormalBalanceEnum = ['debit', 'credit'] as const;

const ChartOfAccountSchema = new Schema(
  {
    accountCode: { type: String, required: true, unique: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, required: true, trim: true },
    category: { type: String, enum: AccountCategoryEnum, required: true, index: true },
    subType: { type: String, required: true, trim: true, index: true },
    normalBalance: { type: String, enum: NormalBalanceEnum, required: true },
    balancePaise: { type: Number, default: 0 },
    description: { type: String, default: '' },
    isSystem: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

const JournalEntryLineSchema = new Schema(
  {
    accountCode: { type: String, required: true, trim: true },
    accountName: { type: String, required: true, trim: true },
    debitPaise: { type: Number, default: 0, min: 0 },
    creditPaise: { type: Number, default: 0, min: 0 },
    memo: { type: String, default: '' },
    sellerType: { type: String, enum: ['shop', 'wholesaler', 'platform', 'customer', 'buyer', ''], default: '' },
    sellerId: { type: Schema.Types.ObjectId, required: false },
  },
  { _id: false }
);

const JournalEntrySchema = new Schema(
  {
    entryNumber: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    sourceEvent: { type: String, required: true, trim: true, index: true },
    sourceType: {
      type: String,
      enum: ['payment', 'refund', 'settlement', 'payout', 'cod', 'wallet', 'commission', 'tax', 'receivable', 'payable', 'manual'],
      required: true,
      index: true,
    },
    sourceId: { type: String, default: '', index: true },
    reference: { type: String, default: '', index: true },
    channel: { type: String, enum: ['b2c', 'b2b', 'platform'], default: 'platform', index: true },
    entryDate: { type: Date, default: Date.now, index: true },
    periodKey: { type: String, required: true, index: true },
    description: { type: String, required: true, trim: true },
    currency: { type: String, default: 'INR' },
    totalDebitPaise: { type: Number, required: true, min: 1 },
    totalCreditPaise: { type: Number, required: true, min: 1 },
    lines: { type: [JournalEntryLineSchema], required: true, validate: [(v: unknown[]) => Array.isArray(v) && v.length >= 2, 'At least two journal lines required'] },
    status: { type: String, enum: ['draft', 'posted', 'reversed'], default: 'posted', index: true },
    approvalStatus: { type: String, enum: ['pending_approval', 'approved', 'rejected'], default: 'approved', index: true },
    isReversal: { type: Boolean, default: false, index: true },
    reversedEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: false, index: true },
    reversedByEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: false },
    reversalReason: { type: String, default: '' },
    isImmutable: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    createdByName: { type: String, default: 'System' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    approvedByName: { type: String, default: '' },
    approvedAt: { type: Date, required: false },
    rejectionReason: { type: String, default: '' },
    appliedToBalances: { type: Boolean, default: false },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

JournalEntrySchema.index({ entryDate: -1, status: 1 });
JournalEntrySchema.index({ sourceType: 1, sourceId: 1 });

const TaxRecordSchema = new Schema(
  {
    taxRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    sourceType: { type: String, enum: ['order', 'refund', 'commission', 'manual_adjustment'], required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, required: false, index: true },
    orderNumber: { type: String, default: '', index: true },
    transactionType: { type: String, enum: ['b2c', 'b2b', 'platform'], default: 'b2c', index: true },
    sellerId: { type: Schema.Types.ObjectId, required: false, index: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler', 'platform'], default: 'shop' },
    sellerName: { type: String, default: '' },
    stateFrom: { type: String, default: '' },
    stateTo: { type: String, default: '' },
    isInterState: { type: Boolean, default: false },
    gstRatePercent: { type: Number, default: 5 },
    taxableValuePaise: { type: Number, default: 0 },
    cgstPaise: { type: Number, default: 0 },
    sgstPaise: { type: Number, default: 0 },
    igstPaise: { type: Number, default: 0 },
    totalTaxPaise: { type: Number, default: 0 },
    refundAdjustedTaxPaise: { type: Number, default: 0 },
    netTaxPayablePaise: { type: Number, default: 0 },
    reconciliationStatus: { type: String, enum: ['pending', 'reconciled', 'adjusted'], default: 'pending', index: true },
    periodKey: { type: String, required: true, index: true },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    reconciledAt: { type: Date, required: false },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

const ReceivablePaymentSchema = new Schema(
  {
    amountPaise: { type: Number, required: true, min: 1 },
    method: { type: String, default: 'upi' },
    reference: { type: String, default: '' },
    note: { type: String, default: '' },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const ReceivableRecordSchema = new Schema(
  {
    receivableRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    sourceType: { type: String, enum: ['b2c_khata', 'b2b_supplier_credit', 'b2b_order', 'b2c_order', 'manual'], required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    buyerId: { type: Schema.Types.ObjectId, required: false, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: false, index: true },
    partyName: { type: String, default: '' },
    partyPhone: { type: String, default: '' },
    orderId: { type: Schema.Types.ObjectId, required: false, index: true },
    orderNumber: { type: String, default: '' },
    originalAmountPaise: { type: Number, required: true, min: 0 },
    amountReceivedPaise: { type: Number, default: 0, min: 0 },
    outstandingAmountPaise: { type: Number, required: true, min: 0 },
    dueDate: { type: Date, required: false, index: true },
    status: { type: String, enum: ['open', 'partial', 'paid', 'overdue', 'written_off', 'disputed'], default: 'open', index: true },
    paymentsHistory: { type: [ReceivablePaymentSchema], default: [] },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

const PayableRecordSchema = new Schema(
  {
    payableRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    payeeType: { type: String, enum: ['shop', 'wholesaler', 'other'], required: true, index: true },
    payeeId: { type: Schema.Types.ObjectId, required: true, index: true },
    payeeName: { type: String, default: '' },
    orderId: { type: Schema.Types.ObjectId, required: false, index: true },
    orderNumber: { type: String, default: '' },
    transactionType: { type: String, enum: ['b2c', 'b2b'], default: 'b2c', index: true },
    grossAmountPaise: { type: Number, default: 0 },
    commissionPaise: { type: Number, default: 0 },
    refundAdjustmentPaise: { type: Number, default: 0 },
    taxDeductionPaise: { type: Number, default: 0 },
    otherDeductionPaise: { type: Number, default: 0 },
    netPayablePaise: { type: Number, default: 0 },
    paidAmountPaise: { type: Number, default: 0 },
    dueDate: { type: Date, required: false, index: true },
    status: { type: String, enum: ['pending', 'partially_paid', 'settled', 'on_hold', 'reversed'], default: 'pending', index: true },
    holdReason: { type: String, default: '' },
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', required: false, index: true },
  },
  { timestamps: true }
);

const CodCollectionRecordSchema = new Schema(
  {
    codRef: { type: String, required: true, unique: true, trim: true, index: true },
    orderId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
    orderNumber: { type: String, default: '', index: true },
    channel: { type: String, enum: ['b2c', 'b2b'], default: 'b2c', index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    customerName: { type: String, default: '' },
    sellerId: { type: Schema.Types.ObjectId, required: false },
    sellerName: { type: String, default: '' },
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    deliveryPartnerName: { type: String, default: '' },
    orderAmountPaise: { type: Number, required: true, min: 0 },
    collectedAmountPaise: { type: Number, default: 0, min: 0 },
    collectionStatus: { type: String, enum: ['pending', 'collected', 'short_collected', 'failed'], default: 'pending', index: true },
    collectedAt: { type: Date, required: false },
    remittanceStatus: { type: String, enum: ['pending', 'remitted', 'reconciled'], default: 'pending', index: true },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    reconciledAt: { type: Date, required: false },
    referenceNote: { type: String, default: '' },
  },
  { timestamps: true }
);

const ReconciliationRecordSchema = new Schema(
  {
    reconRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    reconType: { type: String, enum: ['payout', 'payment', 'cod', 'tax', 'ledger'], required: true, index: true },
    targetType: { type: String, required: true, trim: true },
    targetId: { type: String, required: true, index: true },
    internalRef: { type: String, default: '' },
    externalRef: { type: String, default: '' },
    internalAmountPaise: { type: Number, default: 0 },
    externalAmountPaise: { type: Number, default: 0 },
    variancePaise: { type: Number, default: 0 },
    matchStatus: { type: String, enum: ['matched', 'unmatched', 'amount_mismatch', 'duplicate', 'resolved'], default: 'unmatched', index: true },
    resolutionNote: { type: String, default: '' },
    evidenceUrl: { type: String, default: '' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    resolvedAt: { type: Date, required: false },
    periodKey: { type: String, default: '', index: true },
  },
  { timestamps: true }
);

const FinanceAuditLogSchema = new Schema(
  {
    action: { type: String, required: true, trim: true, index: true },
    entityType: { type: String, required: true, trim: true, index: true },
    entityId: { type: String, required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    actorName: { type: String, default: 'System' },
    summary: { type: String, default: '' },
    beforeState: { type: Schema.Types.Mixed, required: false },
    afterState: { type: Schema.Types.Mixed, required: false },
  },
  { timestamps: true }
);

const FinancialIdempotencyRecordSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    operation: { type: String, required: true },
    resultRef: { type: String, default: '' },
    resultId: { type: String, default: '' },
    payloadHash: { type: String, default: '' },
  },
  { timestamps: true }
);

const FinanceGlobalSettingsSchema = new Schema(
  {
    key: { type: String, default: 'default', unique: true },
    fiscalYearStartMonth: { type: Number, default: 4, min: 1, max: 12 },
    defaultCurrency: { type: String, default: 'INR' },
    defaultGstRatePercent: { type: Number, default: 5, min: 0, max: 28 },
    platformOriginState: { type: String, default: 'Madhya Pradesh' },
    requireMakerCheckerForPayouts: { type: Boolean, default: true },
    requireMakerCheckerForJournals: { type: Boolean, default: true },
    autoPostJournalsOnVerifiedEvents: { type: Boolean, default: true },
    settlementCycleDays: { type: Number, default: 7, min: 1, max: 60 },
    roundingPolicy: { type: String, enum: ['nearest_paise', 'floor_paise', 'ceil_paise'], default: 'nearest_paise' },
    accountMapping: {
      gatewayClearingCode: { type: String, default: '1010' },
      bankOperatingCode: { type: String, default: '1020' },
      codClearingCode: { type: String, default: '1030' },
      b2cReceivablesCode: { type: String, default: '1110' },
      b2bReceivablesCode: { type: String, default: '1120' },
      walletLiabilityCode: { type: String, default: '2010' },
      retailerPayableCode: { type: String, default: '2110' },
      wholesalerPayableCode: { type: String, default: '2120' },
      taxPayableCode: { type: String, default: '2210' },
      refundLiabilityCode: { type: String, default: '2310' },
      b2cCommissionRevenueCode: { type: String, default: '4010' },
      b2bCommissionRevenueCode: { type: String, default: '4020' },
      platformFeeRevenueCode: { type: String, default: '4030' },
      gatewayChargeExpenseCode: { type: String, default: '5010' },
      promoSubsidyExpenseCode: { type: String, default: '5020' },
      refundExpenseCode: { type: String, default: '5030' },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

export const ChartOfAccount = model('ChartOfAccount', ChartOfAccountSchema);
export const JournalEntry = model('JournalEntry', JournalEntrySchema);
export const TaxRecord = model('TaxRecord', TaxRecordSchema);
export const ReceivableRecord = model('ReceivableRecord', ReceivableRecordSchema);
export const PayableRecord = model('PayableRecord', PayableRecordSchema);
export const CodCollectionRecord = model('CodCollectionRecord', CodCollectionRecordSchema);
export const ReconciliationRecord = model('ReconciliationRecord', ReconciliationRecordSchema);
export const FinanceAuditLog = model('FinanceAuditLog', FinanceAuditLogSchema);
export const FinancialIdempotencyRecord = model('FinancialIdempotencyRecord', FinancialIdempotencyRecordSchema);
export const FinanceGlobalSettings = model('FinanceGlobalSettings', FinanceGlobalSettingsSchema);

export interface JournalLineInput {
  accountCode: string;
  accountName?: string;
  debitPaise: number;
  creditPaise: number;
  memo?: string;
  sellerType?: 'shop' | 'wholesaler' | 'platform' | 'customer' | 'buyer' | '';
  sellerId?: Types.ObjectId | string;
}
