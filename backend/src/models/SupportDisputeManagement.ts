import mongoose, { Document, Schema, Types } from 'mongoose';

export const SUPPORT_DEPARTMENTS = [
  'Customer Support',
  'Retailer Support',
  'Wholesaler Support',
  'Finance Support',
  'Payment Support',
  'Credit Support',
  'Technical Support',
  'Dispute Resolution',
] as const;

export const DISPUTE_KINDS = ['payment', 'credit', 'order', 'refund'] as const;
export type SupportDisputeKind = (typeof DISPUTE_KINDS)[number];

export const DISPUTE_STATUS_VALUES = [
  'new',
  'under_investigation',
  'evidence_requested',
  'escalated',
  'resolution_proposed',
  'resolved',
  'rejected',
  'closed',
] as const;

export const DISPUTE_RESOLUTION_OUTCOMES = [
  'resolved_customer_favour',
  'resolved_retailer_favour',
  'resolved_wholesaler_favour',
  'payment_verified',
  'refund_approved',
  'refund_rejected',
  'credit_record_corrected',
  'order_issue_resolved',
  'no_error_found',
  'referred_external_provider',
  'other',
] as const;

// 1. Separate Public Reply & Private Internal Note collection (indexed per ticket/dispute)
export interface ITicketMessage extends Document {
  messageRef: string;
  ticketId?: Types.ObjectId;
  disputeId?: Types.ObjectId;
  senderId: Types.ObjectId;
  senderName: string;
  senderRole: string;
  isInternal: boolean;
  body: string;
  attachmentIds: Types.ObjectId[];
  deliveryStatus: 'recorded' | 'dispatched' | 'failed' | 'internal_only';
  createdAt: Date;
}

const ticketMessageSchema = new Schema<ITicketMessage>(
  {
    messageRef: { type: String, required: true, unique: true, index: true },
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', index: true },
    disputeId: { type: Schema.Types.ObjectId, ref: 'SupportDispute', index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    senderName: { type: String, required: true },
    senderRole: { type: String, required: true },
    isInternal: { type: Boolean, default: false, index: true },
    body: { type: String, required: true },
    attachmentIds: [{ type: Schema.Types.ObjectId, ref: 'TicketAttachment' }],
    deliveryStatus: {
      type: String,
      enum: ['recorded', 'dispatched', 'failed', 'internal_only'],
      default: 'recorded',
    },
  },
  { timestamps: true }
);

export const TicketMessage = mongoose.model<ITicketMessage>('TicketMessage', ticketMessageSchema);

// 2. Private Authenticated Attachment Metadata (stored in private_support directory, NEVER public static URL)
export interface ITicketAttachment extends Document {
  attachmentRef: string;
  ticketId?: Types.ObjectId;
  disputeId?: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  uploadedByName: string;
  uploadedByRole: string;
  isInternalOnly: boolean;
  fileKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: Date;
}

const ticketAttachmentSchema = new Schema<ITicketAttachment>(
  {
    attachmentRef: { type: String, required: true, unique: true, index: true },
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', index: true },
    disputeId: { type: Schema.Types.ObjectId, ref: 'SupportDispute', index: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploadedByName: { type: String, required: true },
    uploadedByRole: { type: String, required: true },
    isInternalOnly: { type: Boolean, default: false },
    fileKey: { type: String, required: true, unique: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true },
  },
  { timestamps: true }
);

export const TicketAttachment = mongoose.model<ITicketAttachment>('TicketAttachment', ticketAttachmentSchema);

// 3. Configurable Ticket Categories & Routing Rules
export interface ITicketCategoryConfig extends Document {
  code: string;
  name: string;
  nameHi: string;
  department: string;
  defaultPriority: 'low' | 'medium' | 'high' | 'critical';
  firstResponseTargetMins: number;
  resolutionTargetMins: number;
  allowedUserTypes: string[];
  isActive: boolean;
}

const ticketCategoryConfigSchema = new Schema<ITicketCategoryConfig>(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    nameHi: { type: String, default: '' },
    department: { type: String, default: 'Customer Support' },
    defaultPriority: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
    firstResponseTargetMins: { type: Number, default: 120, min: 5 },
    resolutionTargetMins: { type: Number, default: 1440, min: 15 },
    allowedUserTypes: { type: [String], default: ['customer', 'retailer', 'wholesaler', 'business_buyer'] },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const TicketCategoryConfig = mongoose.model<ITicketCategoryConfig>(
  'TicketCategoryConfig',
  ticketCategoryConfigSchema
);

// 4. Global SLA & Support Governance Settings
export interface ISupportSLASettings extends Document {
  key: string;
  priorityTargets: {
    low: { firstResponseMins: number; resolutionMins: number };
    medium: { firstResponseMins: number; resolutionMins: number };
    high: { firstResponseMins: number; resolutionMins: number };
    critical: { firstResponseMins: number; resolutionMins: number };
  };
  businessHoursStart: string;
  businessHoursEnd: string;
  businessDays: number[];
  autoEscalateOnOverdue: boolean;
  escalationTargetTeam: string;
  reopenWindowDays: number;
  maxAttachmentSizeMb: number;
  requireApprovalForFinancialDisputes: boolean;
  preventSelfApprovalOnDisputes: boolean;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const supportSLASettingsSchema = new Schema<ISupportSLASettings>(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    priorityTargets: {
      low: { firstResponseMins: { type: Number, default: 480 }, resolutionMins: { type: Number, default: 4320 } },
      medium: { firstResponseMins: { type: Number, default: 120 }, resolutionMins: { type: Number, default: 1440 } },
      high: { firstResponseMins: { type: Number, default: 60 }, resolutionMins: { type: Number, default: 480 } },
      critical: { firstResponseMins: { type: Number, default: 15 }, resolutionMins: { type: Number, default: 180 } },
    },
    businessHoursStart: { type: String, default: '09:00' },
    businessHoursEnd: { type: String, default: '21:00' },
    businessDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    autoEscalateOnOverdue: { type: Boolean, default: true },
    escalationTargetTeam: { type: String, default: 'Dispute Resolution' },
    reopenWindowDays: { type: Number, default: 7 },
    maxAttachmentSizeMb: { type: Number, default: 5 },
    requireApprovalForFinancialDisputes: { type: Boolean, default: true },
    preventSelfApprovalOnDisputes: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const SupportSLASettings = mongoose.model<ISupportSLASettings>('SupportSLASettings', supportSLASettingsSchema);

// 5. Escalation History Records
export interface ITicketEscalation extends Document {
  escalationRef: string;
  ticketId?: Types.ObjectId;
  disputeId?: Types.ObjectId;
  level: number;
  fromTeam?: string;
  toTeam: string;
  reason: string;
  autoTriggered: boolean;
  escalatedBy?: Types.ObjectId;
  escalatedByName: string;
  createdAt: Date;
}

const ticketEscalationSchema = new Schema<ITicketEscalation>(
  {
    escalationRef: { type: String, required: true, unique: true, index: true },
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', index: true },
    disputeId: { type: Schema.Types.ObjectId, ref: 'SupportDispute', index: true },
    level: { type: Number, default: 1 },
    fromTeam: String,
    toTeam: { type: String, required: true },
    reason: { type: String, required: true },
    autoTriggered: { type: Boolean, default: false },
    escalatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    escalatedByName: { type: String, required: true },
  },
  { timestamps: true }
);

export const TicketEscalation = mongoose.model<ITicketEscalation>('TicketEscalation', ticketEscalationSchema);

// 6. Enterprise Support Disputes (Payment, Isolated Credit Systems A/B/C, B2C/B2B Order, Refund)
export interface ISupportDispute extends Document {
  disputeRef: string;
  disputeKind: SupportDisputeKind;
  subType: string;
  userType: 'customer' | 'retailer' | 'wholesaler' | 'business_buyer';
  complainantId: Types.ObjectId;
  complainantName: string;
  complainantMobile?: string;
  city?: string;
  pincode?: string;
  linkedTicketId?: Types.ObjectId;
  // Payment & Refund refs
  paymentId?: Types.ObjectId;
  transactionRef?: string;
  paymentMethod?: string;
  refundId?: Types.ObjectId;
  refundNumber?: string;
  // Order refs (B2C or B2B)
  orderId?: Types.ObjectId;
  orderNumber?: string;
  orderType?: 'b2c' | 'b2b';
  orderedQty?: number;
  deliveredQty?: number;
  disputedQty?: number;
  // Isolated Credit refs (NEVER mixed)
  creditSystem?: 'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender';
  creditAccountId?: Types.ObjectId;
  lenderApplicationId?: Types.ObjectId;
  lenderCode?: string;
  creditorName?: string;
  dueDate?: Date;
  // Amounts & authoritative server verification snapshots (paise)
  disputedAmountPaise: number;
  verifiedAmountPaise?: number;
  requestedRefundPaise?: number;
  approvedRefundPaise?: number;
  processedRefundPaise?: number;
  verifiedStatusSnapshot?: string;
  verificationSummary?: string;
  // Investigation & Workflow
  description: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  department: string;
  assignedTo?: Types.ObjectId;
  assignedToName?: string;
  assignedAt?: Date;
  status: (typeof DISPUTE_STATUS_VALUES)[number];
  findings?: string;
  evidenceNotes: Array<{
    note: string;
    attachmentIds: Types.ObjectId[];
    submittedBy: Types.ObjectId;
    submittedByName: string;
    createdAt: Date;
  }>;
  resolution?: {
    outcome: (typeof DISPUTE_RESOLUTION_OUTCOMES)[number];
    summary: string;
    resolutionAmountPaise?: number;
    linkedActionRef?: string;
    proposedBy?: Types.ObjectId;
    proposedByName?: string;
    proposedAt?: Date;
    approvedBy?: Types.ObjectId;
    approvedByName?: string;
    approvedAt?: Date;
    rejectedReason?: string;
    resolvedAt?: Date;
  };
  escalationLevel: number;
  escalatedToTeam?: string;
  createdAt: Date;
  updatedAt: Date;
}

const supportDisputeSchema = new Schema<ISupportDispute>(
  {
    disputeRef: { type: String, required: true, unique: true, index: true },
    disputeKind: { type: String, enum: DISPUTE_KINDS, required: true, index: true },
    subType: { type: String, required: true, trim: true },
    userType: {
      type: String,
      enum: ['customer', 'retailer', 'wholesaler', 'business_buyer'],
      required: true,
      index: true,
    },
    complainantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    complainantName: { type: String, required: true },
    complainantMobile: String,
    city: String,
    pincode: String,
    linkedTicketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket' },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    transactionRef: { type: String, index: true },
    paymentMethod: String,
    refundId: { type: Schema.Types.ObjectId, ref: 'Refund' },
    refundNumber: String,
    orderId: { type: Schema.Types.ObjectId, index: true },
    orderNumber: { type: String, index: true },
    orderType: { type: String, enum: ['b2c', 'b2b'] },
    orderedQty: Number,
    deliveredQty: Number,
    disputedQty: Number,
    creditSystem: {
      type: String,
      enum: ['customer_retailer', 'retailer_wholesaler', 'third_party_lender'],
      index: true,
    },
    creditAccountId: Schema.Types.ObjectId,
    lenderApplicationId: Schema.Types.ObjectId,
    lenderCode: String,
    creditorName: String,
    dueDate: Date,
    disputedAmountPaise: { type: Number, default: 0, min: 0 },
    verifiedAmountPaise: Number,
    requestedRefundPaise: Number,
    approvedRefundPaise: Number,
    processedRefundPaise: Number,
    verifiedStatusSnapshot: String,
    verificationSummary: String,
    description: { type: String, required: true },
    priority: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'high', index: true },
    department: { type: String, default: 'Dispute Resolution', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    assignedToName: String,
    assignedAt: Date,
    status: { type: String, enum: DISPUTE_STATUS_VALUES, default: 'new', index: true },
    findings: String,
    evidenceNotes: [
      {
        note: { type: String, required: true },
        attachmentIds: [{ type: Schema.Types.ObjectId, ref: 'TicketAttachment' }],
        submittedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        submittedByName: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    resolution: {
      outcome: { type: String, enum: DISPUTE_RESOLUTION_OUTCOMES },
      summary: String,
      resolutionAmountPaise: Number,
      linkedActionRef: String,
      proposedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      proposedByName: String,
      proposedAt: Date,
      approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      approvedByName: String,
      approvedAt: Date,
      rejectedReason: String,
      resolvedAt: Date,
    },
    escalationLevel: { type: Number, default: 0 },
    escalatedToTeam: String,
  },
  { timestamps: true }
);

export const SupportDispute = mongoose.model<ISupportDispute>('SupportDispute', supportDisputeSchema);

// 7. Append-only Audit Trail for Support & Disputes
export interface ISupportAuditLog extends Document {
  auditRef: string;
  ticketId?: Types.ObjectId;
  ticketNumber?: string;
  disputeId?: Types.ObjectId;
  disputeRef?: string;
  actorId?: Types.ObjectId;
  actorName: string;
  actorRole?: string;
  action: string;
  previousState?: string;
  newState?: string;
  reason?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const supportAuditLogSchema = new Schema<ISupportAuditLog>(
  {
    auditRef: { type: String, required: true, unique: true, index: true },
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', index: true },
    ticketNumber: { type: String, index: true },
    disputeId: { type: Schema.Types.ObjectId, ref: 'SupportDispute', index: true },
    disputeRef: { type: String, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, default: 'System' },
    actorRole: String,
    action: { type: String, required: true, index: true },
    previousState: String,
    newState: String,
    reason: String,
    ipAddress: String,
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const SupportAuditLog = mongoose.model<ISupportAuditLog>('SupportAuditLog', supportAuditLogSchema);
