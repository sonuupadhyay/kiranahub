import mongoose, { Document, Schema, Types } from 'mongoose';

export const COMMISSION_LIFECYCLE_STATUSES = [
  'not_eligible',
  'pending',
  'eligible',
  'earned',
  'partially_reversed',
  'reversed',
  'settled',
  'on_hold',
  'disputed',
] as const;

export type CommissionLifecycleStatus = (typeof COMMISSION_LIFECYCLE_STATUSES)[number];

export const COMMISSION_TYPES = [
  'retailer',
  'wholesaler',
  'category',
  'product',
  'city',
  'contract',
] as const;

export type CommissionRuleCategoryType = (typeof COMMISSION_TYPES)[number];

export const COMMISSION_ELIGIBILITY_EVENTS = [
  'order_accepted',
  'order_dispatched',
  'order_delivered',
  'payment_captured',
  'payment_settled',
  'return_window_completed',
] as const;

export type CommissionEligibilityTrigger = (typeof COMMISSION_ELIGIBILITY_EVENTS)[number];

// 1. Standalone Commission Tiers (also embedded inside rules/contracts when configured inline)
export interface ICommissionTier extends Document {
  ruleId: Types.ObjectId;
  ruleCode: string;
  label: string;
  metric: 'transaction_amount' | 'product_quantity' | 'monthly_sales_volume' | 'transaction_count';
  minThreshold: number;
  maxThreshold?: number;
  calculationMethod: 'percentage' | 'fixed';
  rateBps: number;
  fixedPaise: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  isActive: boolean;
}

const commissionTierSchema = new Schema<ICommissionTier>(
  {
    ruleId: { type: Schema.Types.ObjectId, ref: 'CommissionRule', required: true, index: true },
    ruleCode: { type: String, required: true, uppercase: true },
    label: { type: String, required: true },
    metric: {
      type: String,
      enum: ['transaction_amount', 'product_quantity', 'monthly_sales_volume', 'transaction_count'],
      default: 'transaction_amount',
    },
    minThreshold: { type: Number, required: true, min: 0 },
    maxThreshold: { type: Number, min: 0 },
    calculationMethod: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
    rateBps: { type: Number, default: 0, min: 0, max: 10000 },
    fixedPaise: { type: Number, default: 0, min: 0 },
    effectiveFrom: { type: Date, default: Date.now },
    effectiveTo: Date,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const CommissionTier = mongoose.model<ICommissionTier>('CommissionTier', commissionTierSchema);

// 2. Commission Rule Version Snapshots (Immutable History)
export interface ICommissionRuleVersion extends Document {
  ruleId: Types.ObjectId;
  code: string;
  version: number;
  name: string;
  snapshot: Record<string, unknown>;
  changedBy?: Types.ObjectId;
  changedByName?: string;
  changeReason?: string;
}

const commissionRuleVersionSchema = new Schema<ICommissionRuleVersion>(
  {
    ruleId: { type: Schema.Types.ObjectId, ref: 'CommissionRule', required: true, index: true },
    code: { type: String, required: true, uppercase: true, index: true },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    snapshot: { type: Schema.Types.Mixed, required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    changedByName: String,
    changeReason: String,
  },
  { timestamps: true }
);
commissionRuleVersionSchema.index({ code: 1, version: 1 }, { unique: true });

export const CommissionRuleVersion = mongoose.model<ICommissionRuleVersion>(
  'CommissionRuleVersion',
  commissionRuleVersionSchema
);

// 3. Custom Commission Contracts (Negotiated Retailer/Wholesaler Contracts)
export interface ICommissionContract extends Document {
  contractCode: string;
  contractName: string;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  contractType: 'retailer_custom' | 'wholesaler_custom' | 'strategic_partner' | 'volume_commitment';
  calculationMethod: 'percentage' | 'fixed' | 'tier';
  rateBps: number;
  fixedPaise: number;
  fixedApplyScope: 'per_transaction' | 'per_line_item' | 'per_unit';
  tiers: Array<{
    label: string;
    metric: 'transaction_amount' | 'product_quantity' | 'monthly_sales_volume' | 'transaction_count';
    minThreshold: number;
    maxThreshold?: number;
    rateBps: number;
    fixedPaise: number;
  }>;
  productIds: Types.ObjectId[];
  categoryIds: Types.ObjectId[];
  cities: string[];
  transactionType: 'b2c' | 'b2b' | 'both';
  baseType: 'product_subtotal' | 'line_item_value' | 'net_order_value';
  eligibilityTrigger: CommissionEligibilityTrigger;
  effectiveFrom: Date;
  effectiveTo?: Date;
  contractStatus: 'draft' | 'active' | 'paused' | 'expired' | 'terminated';
  contractDocumentUrl?: string;
  approvalStatus: 'pending_approval' | 'approved' | 'rejected';
  priority: number;
  version: number;
  notes?: string;
  createdBy: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectedReason?: string;
}

const commissionContractSchema = new Schema<ICommissionContract>(
  {
    contractCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    contractName: { type: String, required: true, trim: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    contractType: {
      type: String,
      enum: ['retailer_custom', 'wholesaler_custom', 'strategic_partner', 'volume_commitment'],
      default: 'retailer_custom',
    },
    calculationMethod: { type: String, enum: ['percentage', 'fixed', 'tier'], required: true },
    rateBps: { type: Number, default: 0, min: 0, max: 10000 },
    fixedPaise: { type: Number, default: 0, min: 0 },
    fixedApplyScope: {
      type: String,
      enum: ['per_transaction', 'per_line_item', 'per_unit'],
      default: 'per_transaction',
    },
    tiers: {
      type: [
        {
          label: String,
          metric: String,
          minThreshold: Number,
          maxThreshold: Number,
          rateBps: Number,
          fixedPaise: Number,
        },
      ],
      default: [],
    },
    productIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    categoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Category' }], default: [] },
    cities: { type: [String], default: [] },
    transactionType: { type: String, enum: ['b2c', 'b2b', 'both'], default: 'both' },
    baseType: {
      type: String,
      enum: ['product_subtotal', 'line_item_value', 'net_order_value'],
      default: 'product_subtotal',
    },
    eligibilityTrigger: {
      type: String,
      enum: COMMISSION_ELIGIBILITY_EVENTS,
      default: 'order_delivered',
    },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: Date,
    contractStatus: {
      type: String,
      enum: ['draft', 'active', 'paused', 'expired', 'terminated'],
      default: 'draft',
      index: true,
    },
    contractDocumentUrl: String,
    approvalStatus: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected'],
      default: 'pending_approval',
      index: true,
    },
    priority: { type: Number, default: 10 },
    version: { type: Number, default: 1 },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    rejectedReason: String,
  },
  { timestamps: true }
);

export const CommissionContract = mongoose.model<ICommissionContract>(
  'CommissionContract',
  commissionContractSchema
);

// 4. Centralized Event-Driven Commission Transaction Ledger
export interface ICommissionTransaction extends Document {
  commissionRef: string;
  sourceOrderId?: Types.ObjectId;
  sourceOrderNumber: string;
  transactionType: 'b2c' | 'b2b';
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  retailerId?: Types.ObjectId;
  wholesalerId?: Types.ObjectId;
  beneficiary: 'platform' | 'retailer' | 'wholesaler';
  payer: 'retailer' | 'wholesaler';
  productId?: Types.ObjectId;
  categoryId?: Types.ObjectId;
  city?: string;
  commissionType: CommissionRuleCategoryType | 'general';
  ruleId?: Types.ObjectId;
  ruleCode: string;
  ruleVersion: number;
  contractId?: Types.ObjectId;
  contractCode?: string;
  calculationMethod: 'percentage' | 'fixed' | 'tier';
  baseType: 'product_subtotal' | 'line_item_value' | 'net_order_value';
  rateBps: number;
  fixedPaise: number;
  appliedTierLabel?: string;
  eligibleBasePaise: number;
  nonCommissionableExcludedPaise: number;
  calculatedCommissionPaise: number;
  reversedAmountPaise: number;
  adjustmentDeltaPaise: number;
  netCommissionPaise: number;
  status: CommissionLifecycleStatus;
  eligibilityTrigger: CommissionEligibilityTrigger;
  requiresPaymentVerification: boolean;
  eligibilityEventName?: string;
  eligibilityDate?: Date;
  recognitionEventName?: string;
  recognitionDate?: Date;
  settlementId?: Types.ObjectId;
  settledDate?: Date;
  onHoldReason?: string;
  disputeReason?: string;
  formulaSnapshot: string;
  roundingPolicy: 'round' | 'floor' | 'ceil';
  matchingRulesSnapshot: Array<{
    ruleType: string;
    code: string;
    version: number;
    priority: number;
    selected: boolean;
    reason?: string;
  }>;
  history: Array<{
    previousStatus?: string;
    status: string;
    event: string;
    note?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  isHistoricalBackfill?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const commissionTransactionSchema = new Schema<ICommissionTransaction>(
  {
    commissionRef: { type: String, required: true, unique: true },
    sourceOrderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    sourceOrderNumber: { type: String, required: true, index: true },
    transactionType: { type: String, enum: ['b2c', 'b2b'], required: true, index: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    retailerId: { type: Schema.Types.ObjectId, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, index: true },
    beneficiary: { type: String, enum: ['platform', 'retailer', 'wholesaler'], default: 'platform' },
    payer: { type: String, enum: ['retailer', 'wholesaler'], default: 'retailer' },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', index: true },
    city: { type: String, index: true },
    commissionType: {
      type: String,
      enum: ['retailer', 'wholesaler', 'category', 'product', 'city', 'contract', 'general'],
      default: 'general',
      index: true,
    },
    ruleId: { type: Schema.Types.ObjectId, ref: 'CommissionRule' },
    ruleCode: { type: String, required: true },
    ruleVersion: { type: Number, required: true, default: 1 },
    contractId: { type: Schema.Types.ObjectId, ref: 'CommissionContract' },
    contractCode: String,
    calculationMethod: { type: String, enum: ['percentage', 'fixed', 'tier'], default: 'percentage' },
    baseType: {
      type: String,
      enum: ['product_subtotal', 'line_item_value', 'net_order_value'],
      default: 'product_subtotal',
    },
    rateBps: { type: Number, default: 0 },
    fixedPaise: { type: Number, default: 0 },
    appliedTierLabel: String,
    eligibleBasePaise: { type: Number, required: true, default: 0 },
    nonCommissionableExcludedPaise: { type: Number, default: 0 },
    calculatedCommissionPaise: { type: Number, required: true, default: 0 },
    reversedAmountPaise: { type: Number, default: 0, min: 0 },
    adjustmentDeltaPaise: { type: Number, default: 0 },
    netCommissionPaise: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: COMMISSION_LIFECYCLE_STATUSES,
      default: 'pending',
      index: true,
    },
    eligibilityTrigger: {
      type: String,
      enum: COMMISSION_ELIGIBILITY_EVENTS,
      default: 'order_delivered',
    },
    requiresPaymentVerification: { type: Boolean, default: true },
    eligibilityEventName: String,
    eligibilityDate: Date,
    recognitionEventName: String,
    recognitionDate: Date,
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', index: true },
    settledDate: Date,
    onHoldReason: String,
    disputeReason: String,
    formulaSnapshot: { type: String, default: '' },
    roundingPolicy: { type: String, enum: ['round', 'floor', 'ceil'], default: 'round' },
    matchingRulesSnapshot: {
      type: [
        {
          ruleType: String,
          code: String,
          version: Number,
          priority: Number,
          selected: Boolean,
          reason: String,
        },
      ],
      default: [],
    },
    history: {
      type: [
        {
          previousStatus: String,
          status: String,
          event: String,
          note: String,
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    isHistoricalBackfill: { type: Boolean, default: false },
  },
  { timestamps: true }
);
commissionTransactionSchema.index({ sourceOrderNumber: 1, productId: 1, sellerId: 1 }, { sparse: true });
commissionTransactionSchema.index({ sellerType: 1, sellerId: 1, status: 1, createdAt: -1 });

export const CommissionTransaction = mongoose.model<ICommissionTransaction>(
  'CommissionTransaction',
  commissionTransactionSchema
);

// 5. Commission Eligibility Events (Idempotent Event Log)
export interface ICommissionEligibilityEvent extends Document {
  idempotencyKey: string;
  commissionTransactionId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  eventType: string;
  verified: boolean;
  details?: Record<string, unknown>;
  actorId?: Types.ObjectId;
}

const commissionEligibilityEventSchema = new Schema<ICommissionEligibilityEvent>(
  {
    idempotencyKey: { type: String, required: true, unique: true },
    commissionTransactionId: { type: Schema.Types.ObjectId, ref: 'CommissionTransaction', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    eventType: { type: String, required: true },
    verified: { type: Boolean, default: true },
    details: Schema.Types.Mixed,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const CommissionEligibilityEvent = mongoose.model<ICommissionEligibilityEvent>(
  'CommissionEligibilityEvent',
  commissionEligibilityEventSchema
);

// 6. Commission Reversals (Immutable Linked Records)
export interface ICommissionReversal extends Document {
  reversalRef: string;
  idempotencyKey?: string;
  commissionTransactionId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber: string;
  transactionType: 'b2c' | 'b2b';
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  triggerEvent:
    | 'order_cancelled'
    | 'partial_cancellation'
    | 'full_refund'
    | 'partial_refund'
    | 'return_approved'
    | 'failed_payment'
    | 'payment_chargeback'
    | 'calculation_correction'
    | 'authorized_adjustment';
  affectedBasePaise: number;
  reversalAmountPaise: number;
  reason: string;
  approvalStatus: 'pending_approval' | 'approved' | 'rejected';
  initiatedBy?: Types.ObjectId;
  initiatedByName?: string;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
}

const commissionReversalSchema = new Schema<ICommissionReversal>(
  {
    reversalRef: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, sparse: true, unique: true },
    commissionTransactionId: { type: Schema.Types.ObjectId, ref: 'CommissionTransaction', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: { type: String, required: true, index: true },
    transactionType: { type: String, enum: ['b2c', 'b2b'], required: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    triggerEvent: {
      type: String,
      enum: [
        'order_cancelled',
        'partial_cancellation',
        'full_refund',
        'partial_refund',
        'return_approved',
        'failed_payment',
        'payment_chargeback',
        'calculation_correction',
        'authorized_adjustment',
      ],
      required: true,
    },
    affectedBasePaise: { type: Number, default: 0, min: 0 },
    reversalAmountPaise: { type: Number, required: true, min: 1 },
    reason: { type: String, required: true },
    approvalStatus: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected'],
      default: 'approved',
    },
    initiatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    initiatedByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
  },
  { timestamps: true }
);

export const CommissionReversal = mongoose.model<ICommissionReversal>(
  'CommissionReversal',
  commissionReversalSchema
);

// 7. Commission Adjustments (Maker-Checker Immutable Ledger)
export interface ICommissionAdjustment extends Document {
  adjustmentRef: string;
  commissionTransactionId?: Types.ObjectId;
  orderNumber?: string;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  transactionType: 'b2c' | 'b2b';
  adjustmentType: 'credit' | 'debit' | 'correction';
  amountPaise: number;
  reason: string;
  evidenceUrl?: string;
  approvalStatus: 'pending_approval' | 'approved' | 'rejected';
  requestedBy: Types.ObjectId;
  requestedByName?: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  rejectedReason?: string;
}

const commissionAdjustmentSchema = new Schema<ICommissionAdjustment>(
  {
    adjustmentRef: { type: String, required: true, unique: true },
    commissionTransactionId: { type: Schema.Types.ObjectId, ref: 'CommissionTransaction', index: true },
    orderNumber: String,
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    transactionType: { type: String, enum: ['b2c', 'b2b'], default: 'b2c' },
    adjustmentType: { type: String, enum: ['credit', 'debit', 'correction'], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    reason: { type: String, required: true },
    evidenceUrl: String,
    approvalStatus: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected'],
      default: 'pending_approval',
      index: true,
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    rejectedReason: String,
  },
  { timestamps: true }
);

export const CommissionAdjustment = mongoose.model<ICommissionAdjustment>(
  'CommissionAdjustment',
  commissionAdjustmentSchema
);

// 8. Commission Holds
export interface ICommissionHold extends Document {
  holdRef: string;
  commissionTransactionId: Types.ObjectId;
  sellerId: Types.ObjectId;
  reason: string;
  evidenceUrl?: string;
  status: 'active' | 'released';
  placedBy: Types.ObjectId;
  placedByName?: string;
  releasedBy?: Types.ObjectId;
  releasedAt?: Date;
  releaseNote?: string;
}

const commissionHoldSchema = new Schema<ICommissionHold>(
  {
    holdRef: { type: String, required: true, unique: true },
    commissionTransactionId: { type: Schema.Types.ObjectId, ref: 'CommissionTransaction', required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    reason: { type: String, required: true },
    evidenceUrl: String,
    status: { type: String, enum: ['active', 'released'], default: 'active', index: true },
    placedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    placedByName: String,
    releasedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    releasedAt: Date,
    releaseNote: String,
  },
  { timestamps: true }
);

export const CommissionHold = mongoose.model<ICommissionHold>('CommissionHold', commissionHoldSchema);

// 9. Commission Settlement Items (Reconciles Settlement batches with Commission Transactions)
export interface ICommissionSettlementItem extends Document {
  settlementId: Types.ObjectId;
  settlementRef: string;
  commissionTransactionId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber: string;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  transactionType: 'b2c' | 'b2b';
  grossEligibleCommissionPaise: number;
  reversedPaise: number;
  adjustmentPaise: number;
  heldPaise: number;
  netCommissionSettledPaise: number;
  status: 'pending' | 'under_review' | 'approved' | 'processing' | 'settled' | 'failed' | 'on_hold';
}

const commissionSettlementItemSchema = new Schema<ICommissionSettlementItem>(
  {
    settlementId: { type: Schema.Types.ObjectId, ref: 'Settlement', required: true, index: true },
    settlementRef: { type: String, required: true, index: true },
    commissionTransactionId: { type: Schema.Types.ObjectId, ref: 'CommissionTransaction', required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: { type: String, required: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    transactionType: { type: String, enum: ['b2c', 'b2b'], required: true },
    grossEligibleCommissionPaise: { type: Number, required: true },
    reversedPaise: { type: Number, default: 0 },
    adjustmentPaise: { type: Number, default: 0 },
    heldPaise: { type: Number, default: 0 },
    netCommissionSettledPaise: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'under_review', 'approved', 'processing', 'settled', 'failed', 'on_hold'],
      default: 'pending',
    },
  },
  { timestamps: true }
);

export const CommissionSettlementItem = mongoose.model<ICommissionSettlementItem>(
  'CommissionSettlementItem',
  commissionSettlementItemSchema
);

// 10. Commission Audit Log & Idempotency & Global Settings
export interface ICommissionAuditLog extends Document {
  entityType: string;
  entityId: string;
  entityCode?: string;
  action: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName?: string;
  actorRole?: string;
  reason?: string;
  timestamp: Date;
}

const commissionAuditLogSchema = new Schema<ICommissionAuditLog>(
  {
    entityType: { type: String, required: true, index: true },
    entityId: { type: String, required: true, index: true },
    entityCode: String,
    action: { type: String, required: true },
    previousState: Schema.Types.Mixed,
    newState: Schema.Types.Mixed,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    actorRole: String,
    reason: String,
    timestamp: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

export const CommissionAuditLog = mongoose.model<ICommissionAuditLog>(
  'CommissionAuditLog',
  commissionAuditLogSchema
);

export interface ICommissionIdempotencyRecord extends Document {
  key: string;
  scope: string;
  resultRef: string;
}

const commissionIdempotencyRecordSchema = new Schema<ICommissionIdempotencyRecord>(
  {
    key: { type: String, required: true, unique: true },
    scope: { type: String, required: true },
    resultRef: { type: String, required: true },
  },
  { timestamps: true }
);

export const CommissionIdempotencyRecord = mongoose.model<ICommissionIdempotencyRecord>(
  'CommissionIdempotencyRecord',
  commissionIdempotencyRecordSchema
);

export interface ICommissionGlobalSettings extends Document {
  key: string;
  priorityOrder: CommissionRuleCategoryType[];
  defaultB2CEligibilityEvent: CommissionEligibilityTrigger;
  defaultB2BEligibilityEvent: CommissionEligibilityTrigger;
  requirePaymentVerificationForRecognition: boolean;
  returnWindowHoursB2C: number;
  returnWindowHoursB2B: number;
  includeGstInCommissionBase: boolean;
  includeDeliveryInCommissionBase: boolean;
  requireMakerCheckerForContracts: boolean;
  requireMakerCheckerForAdjustments: boolean;
  requireMakerCheckerForSettlements: boolean;
  allowCombinedRules: boolean;
  roundingPolicy: 'round' | 'floor' | 'ceil';
  updatedBy?: Types.ObjectId;
}

const commissionGlobalSettingsSchema = new Schema<ICommissionGlobalSettings>(
  {
    key: { type: String, default: 'default', unique: true },
    priorityOrder: {
      type: [String],
      default: ['contract', 'product', 'retailer', 'wholesaler', 'category', 'city'],
    },
    defaultB2CEligibilityEvent: {
      type: String,
      enum: COMMISSION_ELIGIBILITY_EVENTS,
      default: 'order_delivered',
    },
    defaultB2BEligibilityEvent: {
      type: String,
      enum: COMMISSION_ELIGIBILITY_EVENTS,
      default: 'order_delivered',
    },
    requirePaymentVerificationForRecognition: { type: Boolean, default: true },
    returnWindowHoursB2C: { type: Number, default: 0, min: 0 },
    returnWindowHoursB2B: { type: Number, default: 0, min: 0 },
    includeGstInCommissionBase: { type: Boolean, default: false },
    includeDeliveryInCommissionBase: { type: Boolean, default: false },
    requireMakerCheckerForContracts: { type: Boolean, default: true },
    requireMakerCheckerForAdjustments: { type: Boolean, default: true },
    requireMakerCheckerForSettlements: { type: Boolean, default: false },
    allowCombinedRules: { type: Boolean, default: false },
    roundingPolicy: { type: String, enum: ['round', 'floor', 'ceil'], default: 'round' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const CommissionGlobalSettings = mongoose.model<ICommissionGlobalSettings>(
  'CommissionGlobalSettings',
  commissionGlobalSettingsSchema
);
