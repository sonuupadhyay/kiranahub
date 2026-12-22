import mongoose, { Document, Schema, Types } from 'mongoose';

export const AGREEMENT_TYPES = ['retailer', 'wholesaler', 'lender', 'platform', 'commission'] as const;
export type LegalAgreementType = (typeof AGREEMENT_TYPES)[number];

export const LEGAL_AGREEMENT_STATUSES = [
  'draft',
  'review',
  'approved',
  'issued',
  'pending_acceptance',
  'accepted',
  'active',
  'rejected',
  'expired',
  'terminated',
] as const;
export type LegalAgreementStatus = (typeof LEGAL_AGREEMENT_STATUSES)[number];

export const ALLOWED_AGREEMENT_PLACEHOLDERS = [
  'agreement_id',
  'agreement_version',
  'partner_name',
  'partner_email',
  'partner_mobile',
  'business_name',
  'business_address',
  'effective_date',
  'expiry_date',
  'commission_terms',
] as const;

export interface ILegalAgreement extends Document {
  agreementRef: string;
  agreementType: LegalAgreementType;
  subType?: string;
  title: string;
  titleHi?: string;
  templateId?: Types.ObjectId;
  templateCode?: string;
  templateVersion?: number;
  partnerType: 'shop' | 'wholesaler' | 'lender' | 'business_buyer' | 'user' | 'platform';
  partnerId?: Types.ObjectId;
  partnerName: string;
  lenderCode?: string;
  commissionRuleId?: Types.ObjectId;
  cmsSlug?: string;
  recipientUserId?: Types.ObjectId;
  recipientEmail?: string;
  recipientMobile?: string;
  version: number;
  draftContent: string;
  draftContentHi?: string;
  immutableSnapshot?: string;
  immutableSnapshotHi?: string;
  contentHash?: string;
  signatories: Array<{
    name: string;
    role: string;
    organization?: string;
    email?: string;
  }>;
  commissionTerms?: {
    calculationMethod?: 'percentage' | 'fixed' | 'tier' | 'custom';
    rateBps?: number;
    fixedPaise?: number;
    commissionType?: string;
    linkedRuleCode?: string;
    notes?: string;
  };
  status: LegalAgreementStatus;
  effectiveDate?: Date;
  expiryDate?: Date;
  sentAt?: Date;
  issuedAt?: Date;
  acceptedAt?: Date;
  terminatedAt?: Date;
  terminationReason?: string;
  rejectionReason?: string;
  lastReminderSentAt?: Date;
  reminderCount: number;
  createdBy?: Types.ObjectId;
  createdByName: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const legalAgreementSchema = new Schema<ILegalAgreement>(
  {
    agreementRef: { type: String, required: true, unique: true, trim: true, index: true },
    agreementType: { type: String, enum: AGREEMENT_TYPES, required: true, index: true },
    subType: { type: String, default: 'standard' },
    title: { type: String, required: true, trim: true },
    titleHi: String,
    templateId: { type: Schema.Types.ObjectId, ref: 'AgreementTemplate' },
    templateCode: String,
    templateVersion: Number,
    partnerType: {
      type: String,
      enum: ['shop', 'wholesaler', 'lender', 'business_buyer', 'user', 'platform'],
      required: true,
      index: true,
    },
    partnerId: { type: Schema.Types.ObjectId, index: true },
    partnerName: { type: String, required: true, trim: true },
    lenderCode: { type: String, uppercase: true, trim: true, index: true },
    commissionRuleId: { type: Schema.Types.ObjectId, ref: 'CommissionRule' },
    cmsSlug: String,
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    recipientEmail: String,
    recipientMobile: String,
    version: { type: Number, default: 1, min: 1 },
    draftContent: { type: String, required: true },
    draftContentHi: String,
    immutableSnapshot: String,
    immutableSnapshotHi: String,
    contentHash: { type: String, index: true },
    signatories: {
      type: [{ name: String, role: String, organization: String, email: String }],
      default: [],
    },
    commissionTerms: {
      calculationMethod: { type: String, enum: ['percentage', 'fixed', 'tier', 'custom'] },
      rateBps: Number,
      fixedPaise: Number,
      commissionType: String,
      linkedRuleCode: String,
      notes: String,
    },
    status: {
      type: String,
      enum: LEGAL_AGREEMENT_STATUSES,
      default: 'draft',
      index: true,
    },
    effectiveDate: Date,
    expiryDate: { type: Date, index: true },
    sentAt: Date,
    issuedAt: Date,
    acceptedAt: Date,
    terminatedAt: Date,
    terminationReason: String,
    rejectionReason: String,
    lastReminderSentAt: Date,
    reminderCount: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String, default: 'Admin' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);
legalAgreementSchema.index({ partnerType: 1, partnerId: 1, status: 1 });
legalAgreementSchema.index({ agreementType: 1, status: 1, expiryDate: 1 });

export const LegalAgreement = mongoose.model<ILegalAgreement>('LegalAgreement', legalAgreementSchema);

export interface ILegalAgreementVersion extends Document {
  versionRef: string;
  agreementId: Types.ObjectId;
  agreementRef: string;
  versionNumber: number;
  title: string;
  titleHi?: string;
  resolvedSnapshot: string;
  resolvedSnapshotHi?: string;
  contentHash: string;
  status: LegalAgreementStatus;
  effectiveDate?: Date;
  expiryDate?: Date;
  changeSummary?: string;
  createdBy?: Types.ObjectId;
  createdByName: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  issuedAt?: Date;
  acceptedAt?: Date;
  createdAt: Date;
}

const legalAgreementVersionSchema = new Schema<ILegalAgreementVersion>(
  {
    versionRef: { type: String, required: true, unique: true, index: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'LegalAgreement', required: true, index: true },
    agreementRef: { type: String, required: true, index: true },
    versionNumber: { type: Number, required: true },
    title: { type: String, required: true },
    titleHi: String,
    resolvedSnapshot: { type: String, required: true },
    resolvedSnapshotHi: String,
    contentHash: { type: String, required: true, index: true },
    status: { type: String, enum: LEGAL_AGREEMENT_STATUSES, default: 'draft' },
    effectiveDate: Date,
    expiryDate: Date,
    changeSummary: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String, default: 'Admin' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    issuedAt: Date,
    acceptedAt: Date,
  },
  { timestamps: true }
);
legalAgreementVersionSchema.index({ agreementId: 1, versionNumber: -1 }, { unique: true });

export const LegalAgreementVersion = mongoose.model<ILegalAgreementVersion>(
  'LegalAgreementVersion',
  legalAgreementVersionSchema
);

export interface ILegalAgreementAcceptance extends Document {
  acceptanceRef: string;
  agreementId: Types.ObjectId;
  agreementRef: string;
  agreementVersion: number;
  agreementType: LegalAgreementType;
  partnerName: string;
  contentHash: string;
  recipientUserId: Types.ObjectId;
  recipientName: string;
  recipientEmail?: string;
  recipientMobile?: string;
  acceptanceStatus: 'accepted' | 'declined';
  acceptedAt: Date;
  ipAddress?: string;
  userAgent?: string;
  deviceInfo?: string;
  sessionRef?: string;
  declarationText: string;
  verificationMethod: 'checkbox_authenticated_session' | 'external_esign';
  signatureProvider?: string;
  verificationResult?: string;
  declineReason?: string;
  createdAt: Date;
}

const legalAgreementAcceptanceSchema = new Schema<ILegalAgreementAcceptance>(
  {
    acceptanceRef: { type: String, required: true, unique: true, index: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'LegalAgreement', required: true, index: true },
    agreementRef: { type: String, required: true, index: true },
    agreementVersion: { type: Number, required: true },
    agreementType: { type: String, enum: AGREEMENT_TYPES, required: true, index: true },
    partnerName: { type: String, required: true },
    contentHash: { type: String, required: true },
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientName: { type: String, required: true },
    recipientEmail: String,
    recipientMobile: String,
    acceptanceStatus: { type: String, enum: ['accepted', 'declined'], required: true, index: true },
    acceptedAt: { type: Date, required: true, default: Date.now },
    ipAddress: String,
    userAgent: String,
    deviceInfo: String,
    sessionRef: String,
    declarationText: { type: String, required: true },
    verificationMethod: {
      type: String,
      enum: ['checkbox_authenticated_session', 'external_esign'],
      default: 'checkbox_authenticated_session',
    },
    signatureProvider: String,
    verificationResult: String,
    declineReason: String,
  },
  { timestamps: true }
);
legalAgreementAcceptanceSchema.index(
  { agreementId: 1, agreementVersion: 1, recipientUserId: 1 },
  { unique: true }
);

export const LegalAgreementAcceptance = mongoose.model<ILegalAgreementAcceptance>(
  'LegalAgreementAcceptance',
  legalAgreementAcceptanceSchema
);

export interface ILegalAgreementAuditLog extends Document {
  auditRef: string;
  agreementId?: Types.ObjectId;
  agreementRef?: string;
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

const legalAgreementAuditLogSchema = new Schema<ILegalAgreementAuditLog>(
  {
    auditRef: { type: String, required: true, unique: true, index: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'LegalAgreement', index: true },
    agreementRef: { type: String, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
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
legalAgreementAuditLogSchema.index({ createdAt: -1 });

export const LegalAgreementAuditLog = mongoose.model<ILegalAgreementAuditLog>(
  'LegalAgreementAuditLog',
  legalAgreementAuditLogSchema
);

export interface ILegalAgreementRenewal extends Document {
  renewalRef: string;
  agreementId: Types.ObjectId;
  agreementRef: string;
  previousVersion: number;
  newVersion: number;
  previousExpiryDate?: Date;
  proposedExpiryDate?: Date;
  initiatedBy?: Types.ObjectId;
  initiatedByName: string;
  reason: string;
  status: 'initiated' | 'accepted' | 'cancelled';
}

const legalAgreementRenewalSchema = new Schema<ILegalAgreementRenewal>(
  {
    renewalRef: { type: String, required: true, unique: true, index: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'LegalAgreement', required: true, index: true },
    agreementRef: { type: String, required: true },
    previousVersion: { type: Number, required: true },
    newVersion: { type: Number, required: true },
    previousExpiryDate: Date,
    proposedExpiryDate: Date,
    initiatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    initiatedByName: { type: String, default: 'Admin' },
    reason: { type: String, required: true },
    status: { type: String, enum: ['initiated', 'accepted', 'cancelled'], default: 'initiated' },
  },
  { timestamps: true }
);

export const LegalAgreementRenewal = mongoose.model<ILegalAgreementRenewal>(
  'LegalAgreementRenewal',
  legalAgreementRenewalSchema
);

export interface ILegalGlobalSettings extends Document {
  key: string;
  requireApprovalBeforeIssue: boolean;
  preventSelfApproval: boolean;
  expiryReminderDays: number[];
  reminderCooldownHours: number;
  autoMarkExpiredOnSchedule: boolean;
  autoDeactivatePartnerOnExpiry: boolean;
  defaultDeclarationText: string;
  defaultDeclarationTextHi: string;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const legalGlobalSettingsSchema = new Schema<ILegalGlobalSettings>(
  {
    key: { type: String, default: 'default', unique: true },
    requireApprovalBeforeIssue: { type: Boolean, default: true },
    preventSelfApproval: { type: Boolean, default: true },
    expiryReminderDays: { type: [Number], default: [30, 15, 7] },
    reminderCooldownHours: { type: Number, default: 24, min: 1, max: 168 },
    autoMarkExpiredOnSchedule: { type: Boolean, default: true },
    autoDeactivatePartnerOnExpiry: { type: Boolean, default: false },
    defaultDeclarationText: {
      type: String,
      default:
        'I confirm that I have reviewed this exact agreement version and record my authorized digital acceptance on behalf of my account/entity.',
    },
    defaultDeclarationTextHi: {
      type: String,
      default:
        'मैं पुष्टि करता हूँ कि मैंने इस अनुबंध संस्करण की पूरी समीक्षा की है और अपने खाते/संस्था की ओर से अपनी अधिकृत डिजिटल स्वीकृति दर्ज करता हूँ।',
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const LegalGlobalSettings = mongoose.model<ILegalGlobalSettings>(
  'LegalGlobalSettings',
  legalGlobalSettingsSchema
);
