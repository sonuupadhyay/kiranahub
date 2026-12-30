import { Schema, model, Types } from 'mongoose';

export const CREDIT_SYSTEM_TYPES = ['customer_retailer', 'retailer_wholesaler', 'third_party_lender'] as const;
export type CreditSystemType = (typeof CREDIT_SYSTEM_TYPES)[number];

export const CREDIT_LIFECYCLE_STATUSES = [
  'draft',
  'pending_approval',
  'active',
  'partially_utilized',
  'fully_utilized',
  'repayment_due',
  'overdue',
  'on_hold',
  'suspended',
  'closed',
  'rejected',
] as const;
export type CreditLifecycleStatus = (typeof CREDIT_LIFECYCLE_STATUSES)[number];

// Lifecycle, reservation & metadata overlay linked 1:1 to ShopkeeperCreditAccount or SupplierCreditAccount
// Keeps existing operational credit schemas backwards-compatible while enabling full 11-status & reservation controls
const CreditAccountMetaSchema = new Schema(
  {
    creditSystem: { type: String, enum: ['customer_retailer', 'retailer_wholesaler'], required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true, index: true },
    lifecycleStatus: { type: String, enum: CREDIT_LIFECYCLE_STATUSES, default: 'active', index: true },
    reservedPaise: { type: Number, default: 0, min: 0 },
    chargesPaise: { type: Number, default: 0, min: 0 },
    effectiveFrom: { type: Date, default: Date.now },
    holdReason: { type: String, default: '' },
    suspendedReason: { type: String, default: '' },
    closedReason: { type: String, default: '' },
    disputeNotes: { type: String, default: '' },
    lastRepaymentAt: { type: Date, required: false },
    lastRepaymentPaise: { type: Number, default: 0 },
    totalRepaidPaise: { type: Number, default: 0, min: 0 },
    totalUtilizedPaise: { type: Number, default: 0, min: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);
CreditAccountMetaSchema.index({ creditSystem: 1, accountId: 1 }, { unique: true });

// Credit Requests (New facility requests & Limit change requests for System A and System B)
const CreditRequestSchema = new Schema(
  {
    requestNumber: { type: String, required: true, unique: true, trim: true, index: true },
    creditSystem: { type: String, enum: ['customer_retailer', 'retailer_wholesaler'], required: true, index: true },
    requestType: { type: String, enum: ['new_facility', 'limit_increase', 'limit_reduction', 'tenure_change'], default: 'new_facility' },
    accountId: { type: Schema.Types.ObjectId, required: false, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: false, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    retailerName: { type: String, default: '' },
    counterpartyName: { type: String, default: '' },
    currentLimitPaise: { type: Number, default: 0, min: 0 },
    requestedLimitPaise: { type: Number, required: true, min: 0 },
    approvedLimitPaise: { type: Number, default: 0, min: 0 },
    requestedTenureDays: { type: Number, default: 30, min: 1, max: 365 },
    requestedPeriodDays: { type: Number, default: 30, min: 1, max: 365 },
    expectedMonthlyPurchasePaise: { type: Number, default: 0, min: 0 },
    existingOutstandingSnapshotPaise: { type: Number, default: 0, min: 0 },
    remarks: { type: String, default: '' },
    dueDateRule: { type: String, enum: ['net_days', 'end_of_month', 'fixed_cycle'], default: 'net_days' },
    specialConditions: { type: String, default: '' },
    requestedDocsNote: { type: String, default: '' },
    additionalInfoResponses: {
      type: [
        {
          message: String,
          documentName: String,
          documentUrl: String,
          respondedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          respondedByName: String,
          respondedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    businessReason: { type: String, required: true, trim: true },
    supportingDocuments: {
      type: [{ name: String, url: String, uploadedAt: { type: Date, default: Date.now } }],
      default: [],
    },
    status: {
      type: String,
      enum: ['draft', 'submitted', 'pending_review', 'under_review', 'additional_info_required', 'approved', 'partially_approved', 'rejected', 'withdrawn', 'expired', 'cancelled'],
      default: 'submitted',
      index: true,
    },
    wholesalerApprovalRequired: { type: Boolean, default: false },
    wholesalerDecisionStatus: {
      type: String,
      enum: ['not_required', 'pending', 'approved', 'rejected'],
      default: 'not_required',
    },
    wholesalerDecidedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    wholesalerDecidedAt: { type: Date, required: false },
    decisionReason: { type: String, default: '' },
    effectiveFrom: { type: Date, required: false },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    requestedByName: { type: String, default: '' },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, required: false },
    approvalHistory: {
      type: [
        {
          status: String,
          approvedLimitPaise: Number,
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: String,
          note: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

// Credit Limit History (Immutable audit trail of all limit changes across A & B)
const CreditLimitHistorySchema = new Schema(
  {
    creditSystem: { type: String, enum: ['customer_retailer', 'retailer_wholesaler'], required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true, index: true },
    requestId: { type: Schema.Types.ObjectId, ref: 'CreditRequest', required: false },
    previousLimitPaise: { type: Number, required: true, min: 0 },
    newLimitPaise: { type: Number, required: true, min: 0 },
    previousStatus: { type: String, default: '' },
    newStatus: { type: String, default: '' },
    effectiveFrom: { type: Date, default: Date.now },
    reason: { type: String, required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    changedByName: { type: String, default: 'Admin' },
  },
  { timestamps: true }
);

// Credit Reservations for B2C / B2B Order Lifecycles (Reserve -> Utilize -> Release on Cancel/Partial)
const CreditReservationSchema = new Schema(
  {
    reservationRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    creditSystem: { type: String, enum: ['customer_retailer', 'retailer_wholesaler'], required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, default: '', index: true },
    reservedAmountPaise: { type: Number, required: true, min: 0 },
    utilizedAmountPaise: { type: Number, default: 0, min: 0 },
    releasedAmountPaise: { type: Number, default: 0, min: 0 },
    availableBeforePaise: { type: Number, default: 0, min: 0 },
    availableAfterPaise: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date, required: false },
    status: {
      type: String,
      enum: ['reserved', 'partially_utilized', 'utilized', 'released', 'cancelled'],
      default: 'reserved',
      index: true,
    },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

// Credit Adjustments (with maker-checker approval and Module 13 finance integration)
const CreditAdjustmentSchema = new Schema(
  {
    adjustmentRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    creditSystem: { type: String, enum: CREDIT_SYSTEM_TYPES, required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    originalTransactionRef: { type: String, default: '' },
    partyLabel: { type: String, default: '' },
    adjustmentType: {
      type: String,
      enum: [
        'debit_charge',
        'debit_adjustment',
        'credit_waiver',
        'dispute_hold',
        'write_off',
        'repayment_correction',
        'discount_adjustment',
        'credit_note',
        'refund_adjustment',
        'settlement_adjustment',
      ],
      required: true,
    },
    amountPaise: { type: Number, required: true, min: 1 },
    reason: { type: String, required: true, trim: true },
    supportingDocuments: {
      type: [{ name: String, url: String, uploadedAt: { type: Date, default: Date.now } }],
      default: [],
    },
    approvalStatus: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected'],
      default: 'pending_approval',
      index: true,
    },
    appliedToAccount: { type: Boolean, default: false },
    ledgerTransactionRef: { type: String, default: '' },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: false },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    requestedByName: { type: String, default: '' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    approvedByName: { type: String, default: '' },
    approvedAt: { type: Date, required: false },
    rejectionReason: { type: String, default: '' },
  },
  { timestamps: true }
);

// Third-Party Lender Products (Versioned, linked to LenderConfig.code)
const LenderProductSchema = new Schema(
  {
    productCode: { type: String, required: true, unique: true, trim: true, uppercase: true, index: true },
    lenderId: { type: Schema.Types.ObjectId, ref: 'LenderConfig', required: false, index: true },
    lenderCode: { type: String, required: true, trim: true, uppercase: true, index: true },
    lenderName: { type: String, default: '' },
    lenderLogoUrl: { type: String, default: '' },
    name: { type: String, required: true, trim: true },
    productType: {
      type: String,
      enum: ['bnpl', 'consumer_credit', 'credit_line', 'instalment_financing', 'other'],
      default: 'credit_line',
    },
    eligibleApplicantType: {
      type: String,
      enum: ['customer', 'retailer', 'wholesaler', 'b2c_personal', 'b2b_business'],
      default: 'retailer',
      index: true,
    },
    minAmountPaise: { type: Number, required: true, min: 1 },
    maxAmountPaise: { type: Number, required: true, min: 1 },
    tenureOptionsDays: { type: [Number], default: [15, 30, 60, 90] },
    repaymentFrequency: {
      type: String,
      enum: ['one_time', 'weekly', 'biweekly', 'monthly', 'custom'],
      default: 'monthly',
    },
    aprBps: { type: Number, default: 0, min: 0 },
    processingFeeBps: { type: Number, default: 0, min: 0 },
    processingFeePaise: { type: Number, default: 0, min: 0 },
    otherChargesPaise: { type: Number, default: 0, min: 0 },
    taxOnChargesBps: { type: Number, default: 1800, min: 0 },
    interestInfo: { type: String, default: '' },
    feesAndChargesInfo: { type: String, default: '' },
    eligibilityCriteria: { type: String, default: '' },
    supportedPincodes: { type: [String], default: [] },
    kycRequirements: { type: [String], default: ['PAN / Identity Verification', 'Address Verification'] },
    kycFlowType: {
      type: String,
      enum: ['redirect', 'embedded', 'provider_api', 'document_upload', 'video_kyc'],
      default: 'provider_api',
    },
    termsUrl: { type: String, default: '' },
    lateChargeInfo: { type: String, default: '' },
    prepaymentConditions: { type: String, default: '' },
    foreclosureConditions: { type: String, default: '' },
    cancellationConditions: { type: String, default: '' },
    refundHandlingRules: { type: String, default: '' },
    grievanceContact: { type: String, default: '' },
    conditions: { type: String, default: '' },
    lastSyncedAt: { type: Date, required: false },
    source: { type: String, enum: ['api_sync', 'lender_metadata'], default: 'lender_metadata' },
    version: { type: Number, default: 1 },
    status: { type: String, enum: ['active', 'inactive', 'archived'], default: 'active', index: true },
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: { type: Date, required: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  { timestamps: true }
);

// Third-Party Lender Webhook Events (Signature Verification, Idempotency & Retries)
const LenderWebhookEventSchema = new Schema(
  {
    webhookEventId: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, trim: true, index: true },
    eventType: { type: String, required: true, trim: true, index: true },
    externalReference: { type: String, default: '', index: true },
    applicationNumber: { type: String, default: '', index: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    signatureValid: { type: Boolean, required: true, index: true },
    processingStatus: {
      type: String,
      enum: ['received', 'processed', 'duplicate', 'rejected', 'failed'],
      default: 'received',
      index: true,
    },
    retryCount: { type: Number, default: 0 },
    errorDetails: { type: String, default: '' },
    processedAt: { type: Date, required: false },
  },
  { timestamps: true }
);

// Third-Party Lender API Health & Integration Logs (Never stores secrets/keys/tokens)
const LenderApiLogSchema = new Schema(
  {
    lenderCode: { type: String, required: true, trim: true, index: true },
    apiName: { type: String, required: true, trim: true },
    environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox' },
    endpoint: { type: String, required: true },
    httpStatus: { type: Number, default: 200 },
    responseTimeMs: { type: Number, default: 0 },
    success: { type: Boolean, required: true, index: true },
    errorMessage: { type: String, default: '' },
    checkedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

// Credit Reconciliation (Independent for A, B, and especially C: Third-Party Lender Reconciliation)
const CreditReconciliationSchema = new Schema(
  {
    reconRef: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    creditSystem: { type: String, enum: CREDIT_SYSTEM_TYPES, required: true, index: true },
    lenderCode: { type: String, default: '', index: true },
    targetType: { type: String, default: 'LenderApplication' },
    targetId: { type: String, required: true, index: true },
    internalRef: { type: String, default: '' },
    externalRef: { type: String, default: '' },
    internalAmountPaise: { type: Number, default: 0 },
    externalAmountPaise: { type: Number, default: 0 },
    variancePaise: { type: Number, default: 0 },
    internalStatus: { type: String, default: '' },
    externalStatus: { type: String, default: '' },
    matchStatus: {
      type: String,
      enum: ['matched', 'unmatched', 'amount_mismatch', 'status_mismatch', 'missing_lender_response', 'duplicate', 'failed_sync', 'resolved'],
      default: 'unmatched',
      index: true,
    },
    resolutionNote: { type: String, default: '' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    resolvedAt: { type: Date, required: false },
  },
  { timestamps: true }
);

const CreditAuditLogSchema = new Schema(
  {
    creditSystem: { type: String, enum: [...CREDIT_SYSTEM_TYPES, 'platform'], default: 'platform', index: true },
    action: { type: String, required: true, trim: true, index: true },
    entityType: { type: String, required: true, trim: true },
    entityId: { type: String, required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    actorName: { type: String, default: 'System' },
    summary: { type: String, default: '' },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

const CreditGlobalSettingsSchema = new Schema(
  {
    key: { type: String, default: 'default', unique: true },
    nearLimitThresholdPct: { type: Number, default: 80, min: 50, max: 99 },
    overdueGraceDays: { type: Number, default: 0, min: 0, max: 30 },
    autoReserveOnB2cCreditOrder: { type: Boolean, default: true },
    autoReserveOnB2bCreditOrder: { type: Boolean, default: true },
    requireWholesalerApprovalForB2bCredit: { type: Boolean, default: true },
    requireMakerCheckerForAdjustments: { type: Boolean, default: true },
    allowSharedCustomerCreditAcrossRetailers: { type: Boolean, default: false },
    autoAlertOnOverdue: { type: Boolean, default: true },
    lenderSyncTimeoutMs: { type: Number, default: 5000, min: 500, max: 30000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

// Module 9: Supplier Credit Repayments (Submit -> Pending Verification -> Verified / Rejected)
const SupplierCreditRepaymentSchema = new Schema(
  {
    repaymentNumber: { type: String, required: true, unique: true, trim: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SupplierCreditAccount', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: false, index: true },
    invoiceNumber: { type: String, default: '', index: true },
    amountDuePaise: { type: Number, required: true, min: 0 },
    amountPaidPaise: { type: Number, required: true, min: 1 },
    remainingOutstandingPaise: { type: Number, default: 0, min: 0 },
    repaymentKind: { type: String, enum: ['partial', 'full'], required: true, index: true },
    paymentMethod: {
      type: String,
      enum: ['cash', 'upi', 'bank_transfer', 'cheque', 'online', 'other'],
      default: 'upi',
    },
    paymentReference: { type: String, default: '', trim: true, index: true },
    paymentProofUrl: { type: String, default: '' },
    verificationStatus: {
      type: String,
      enum: ['pending_verification', 'verified', 'rejected'],
      default: 'pending_verification',
      index: true,
    },
    notes: { type: String, default: '' },
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    submittedByName: { type: String, default: '' },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    verifiedByName: { type: String, default: '' },
    verifiedAt: { type: Date, required: false },
    rejectionReason: { type: String, default: '' },
    ledgerTransactionRef: { type: String, default: '' },
  },
  { timestamps: true }
);
SupplierCreditRepaymentSchema.index({ wholesalerId: 1, verificationStatus: 1, createdAt: -1 });

// Module 9: Overdue & Upcoming Payment Reminders / Follow-up Log
const SupplierCreditReminderSchema = new Schema(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SupplierCreditAccount', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: false },
    invoiceNumber: { type: String, default: '' },
    dueAmountPaise: { type: Number, default: 0 },
    dueDate: { type: Date, required: false },
    reminderType: { type: String, enum: ['overdue', 'upcoming', 'follow_up'], default: 'overdue' },
    channel: { type: String, enum: ['in_app', 'email', 'whatsapp', 'phone'], default: 'in_app' },
    message: { type: String, required: true },
    followUpNote: { type: String, default: '' },
    sentBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sentAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

// Module 9: Generated Credit Statement History
const SupplierCreditStatementSchema = new Schema(
  {
    statementRef: { type: String, required: true, unique: true, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SupplierCreditAccount', required: true, index: true },
    periodFrom: { type: Date, required: true },
    periodTo: { type: Date, required: true },
    openingBalancePaise: { type: Number, required: true },
    creditSalesPaise: { type: Number, required: true },
    repaymentsPaise: { type: Number, required: true },
    adjustmentsPaise: { type: Number, required: true },
    closingBalancePaise: { type: Number, required: true },
    overduePaise: { type: Number, required: true },
    transactionCount: { type: Number, default: 0 },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const SupplierCreditDueScheduleSchema = new Schema(
  {
    scheduleNumber: { type: String, required: true, unique: true, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SupplierCreditAccount', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice', required: false, index: true },
    invoiceNumber: { type: String, default: '' },
    dueAmountPaise: { type: Number, required: true, min: 1 },
    paidAmountPaise: { type: Number, default: 0, min: 0 },
    remainingAmountPaise: { type: Number, required: true, min: 0 },
    dueDate: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['upcoming', 'due_today', 'partially_paid', 'paid', 'overdue'],
      default: 'upcoming',
      index: true,
    },
    lastReminderAt: { type: Date, required: false },
  },
  { timestamps: true }
);
SupplierCreditDueScheduleSchema.index({ accountId: 1, orderId: 1 }, { unique: true });

export const CreditAccountMeta = model('CreditAccountMeta', CreditAccountMetaSchema);
export const CreditRequest = model('CreditRequest', CreditRequestSchema);
export const CreditLimitHistory = model('CreditLimitHistory', CreditLimitHistorySchema);
export const CreditReservation = model('CreditReservation', CreditReservationSchema);
export const CreditAdjustment = model('CreditAdjustment', CreditAdjustmentSchema);
export const LenderProduct = model('LenderProduct', LenderProductSchema);
export const LenderWebhookEvent = model('LenderWebhookEvent', LenderWebhookEventSchema);
export const LenderApiLog = model('LenderApiLog', LenderApiLogSchema);
export const CreditReconciliation = model('CreditReconciliation', CreditReconciliationSchema);
export const CreditAuditLog = model('CreditAuditLog', CreditAuditLogSchema);
export const CreditGlobalSettings = model('CreditGlobalSettings', CreditGlobalSettingsSchema);
export const SupplierCreditRepayment = model('SupplierCreditRepayment', SupplierCreditRepaymentSchema);
export const SupplierCreditReminder = model('SupplierCreditReminder', SupplierCreditReminderSchema);
export const SupplierCreditStatement = model('SupplierCreditStatement', SupplierCreditStatementSchema);
export const SupplierCreditDueSchedule = model('SupplierCreditDueSchedule', SupplierCreditDueScheduleSchema);
