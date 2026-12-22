import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICMSContentVersion extends Document {
  versionRef: string;
  pageId: Types.ObjectId;
  slug: string;
  versionNumber: number;
  title: string;
  titleHi?: string;
  content: string;
  contentHi?: string;
  sanitizedHtml?: string;
  sanitizedHtmlHi?: string;
  structuredData?: Record<string, unknown>;
  seo?: Record<string, unknown>;
  status: string;
  effectiveDate?: Date;
  changeSummary?: string;
  createdBy?: Types.ObjectId;
  createdByName: string;
  publishedBy?: Types.ObjectId;
  publishedByName?: string;
  publishedAt?: Date;
  createdAt: Date;
}

const cmsContentVersionSchema = new Schema<ICMSContentVersion>(
  {
    versionRef: { type: String, required: true, unique: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'CMSPage', required: true, index: true },
    slug: { type: String, required: true, lowercase: true, index: true },
    versionNumber: { type: Number, required: true },
    title: { type: String, required: true },
    titleHi: String,
    content: { type: String, required: true },
    contentHi: String,
    sanitizedHtml: String,
    sanitizedHtmlHi: String,
    structuredData: { type: Schema.Types.Mixed, default: {} },
    seo: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, default: 'draft' },
    effectiveDate: Date,
    changeSummary: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String, default: 'Admin' },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedByName: String,
    publishedAt: Date,
  },
  { timestamps: true }
);
cmsContentVersionSchema.index({ pageId: 1, versionNumber: -1 });
cmsContentVersionSchema.index({ slug: 1, versionNumber: -1 });

export const CMSContentVersion = mongoose.model<ICMSContentVersion>('CMSContentVersion', cmsContentVersionSchema);

export interface ICMSMedia extends Document {
  mediaRef: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  url: string;
  publicId?: string;
  storageType: 'cloudinary' | 'local';
  localKey?: string;
  altText?: string;
  altTextHi?: string;
  folder?: string;
  uploadedBy?: Types.ObjectId;
  uploadedByName: string;
  createdAt: Date;
}

const cmsMediaSchema = new Schema<ICMSMedia>(
  {
    mediaRef: { type: String, required: true, unique: true, index: true },
    fileName: { type: String, required: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true, index: true },
    sizeBytes: { type: Number, required: true },
    width: Number,
    height: Number,
    url: { type: String, required: true },
    publicId: String,
    storageType: { type: String, enum: ['cloudinary', 'local'], default: 'local' },
    localKey: String,
    altText: { type: String, default: '' },
    altTextHi: { type: String, default: '' },
    folder: { type: String, default: 'cms', index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedByName: { type: String, default: 'Admin' },
  },
  { timestamps: true }
);
cmsMediaSchema.index({ createdAt: -1 });

export const CMSMedia = mongoose.model<ICMSMedia>('CMSMedia', cmsMediaSchema);

export interface ICMSApproval extends Document {
  approvalRef: string;
  pageId: Types.ObjectId;
  slug: string;
  versionNumber: number;
  submittedBy: Types.ObjectId;
  submittedByName: string;
  submittedAt: Date;
  status: 'pending_review' | 'approved' | 'rejected' | 'superseded';
  reviewedBy?: Types.ObjectId;
  reviewedByName?: string;
  reviewedAt?: Date;
  rejectionReason?: string;
  notes?: string;
}

const cmsApprovalSchema = new Schema<ICMSApproval>(
  {
    approvalRef: { type: String, required: true, unique: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'CMSPage', required: true, index: true },
    slug: { type: String, required: true, lowercase: true, index: true },
    versionNumber: { type: Number, required: true },
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    submittedByName: { type: String, required: true },
    submittedAt: { type: Date, default: Date.now },
    status: {
      type: String,
      enum: ['pending_review', 'approved', 'rejected', 'superseded'],
      default: 'pending_review',
      index: true,
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: String,
    reviewedAt: Date,
    rejectionReason: String,
    notes: String,
  },
  { timestamps: true }
);

export const CMSApproval = mongoose.model<ICMSApproval>('CMSApproval', cmsApprovalSchema);

export interface ICMSScheduledPublication extends Document {
  jobRef: string;
  pageId: Types.ObjectId;
  slug: string;
  pageTitle: string;
  scheduledAt: Date;
  status: 'scheduled' | 'executed' | 'failed' | 'cancelled';
  targetVersion?: number;
  createdBy?: Types.ObjectId;
  createdByName: string;
  executedAt?: Date;
  failureReason?: string;
}

const cmsScheduledPublicationSchema = new Schema<ICMSScheduledPublication>(
  {
    jobRef: { type: String, required: true, unique: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'CMSPage', required: true, index: true },
    slug: { type: String, required: true, lowercase: true, index: true },
    pageTitle: { type: String, required: true },
    scheduledAt: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['scheduled', 'executed', 'failed', 'cancelled'],
      default: 'scheduled',
      index: true,
    },
    targetVersion: Number,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String, default: 'Admin' },
    executedAt: Date,
    failureReason: String,
  },
  { timestamps: true }
);
cmsScheduledPublicationSchema.index({ status: 1, scheduledAt: 1 });

export const CMSScheduledPublication = mongoose.model<ICMSScheduledPublication>(
  'CMSScheduledPublication',
  cmsScheduledPublicationSchema
);

export interface ICMSAuditLog extends Document {
  auditRef: string;
  pageId?: Types.ObjectId;
  slug?: string;
  action: string;
  actorId?: Types.ObjectId;
  actorName: string;
  actorRole?: string;
  summary: string;
  beforeSnapshot?: Record<string, unknown>;
  afterSnapshot?: Record<string, unknown>;
  ipAddress?: string;
  createdAt: Date;
}

const cmsAuditLogSchema = new Schema<ICMSAuditLog>(
  {
    auditRef: { type: String, required: true, unique: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'CMSPage', index: true },
    slug: { type: String, index: true },
    action: { type: String, required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    actorName: { type: String, default: 'Admin' },
    actorRole: String,
    summary: { type: String, required: true },
    beforeSnapshot: Schema.Types.Mixed,
    afterSnapshot: Schema.Types.Mixed,
    ipAddress: String,
  },
  { timestamps: true }
);
cmsAuditLogSchema.index({ createdAt: -1 });

export const CMSAuditLog = mongoose.model<ICMSAuditLog>('CMSAuditLog', cmsAuditLogSchema);

export interface ICMSGlobalSettings extends Document {
  key: string;
  requireApprovalBeforePublish: boolean;
  preventSelfApproval: boolean;
  invalidateApprovalOnEdit: boolean;
  enableScheduledWorker: boolean;
  autoDraftIntervalSeconds: number;
  maxMediaUploadMb: number;
  reviewReminderDays: number;
  defaultTimezone: string;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const cmsGlobalSettingsSchema = new Schema<ICMSGlobalSettings>(
  {
    key: { type: String, default: 'default', unique: true },
    requireApprovalBeforePublish: { type: Boolean, default: false },
    preventSelfApproval: { type: Boolean, default: true },
    invalidateApprovalOnEdit: { type: Boolean, default: true },
    enableScheduledWorker: { type: Boolean, default: true },
    autoDraftIntervalSeconds: { type: Number, default: 20, min: 5, max: 300 },
    maxMediaUploadMb: { type: Number, default: 5, min: 1, max: 20 },
    reviewReminderDays: { type: Number, default: 180, min: 30, max: 730 },
    defaultTimezone: { type: String, default: 'Asia/Kolkata' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const CMSGlobalSettings = mongoose.model<ICMSGlobalSettings>('CMSGlobalSettings', cmsGlobalSettingsSchema);
