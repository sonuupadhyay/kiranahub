import { Schema, model } from 'mongoose';

export const REPORT_CATEGORIES = [
  'customer',
  'retailer',
  'wholesaler',
  'financial',
  'orders',
  'payments',
  'commissions',
  'payouts',
  'inventory',
  'credit',
  'geographic',
  'sales',
  'retailer_sales',
  'product_sales',
  'purchase_orders',
  'outstanding',
  'collections',
  'commission',
  'settlements',
  'gst',
  'daily_sales',
  'monthly_sales',
  'customer_sales',
  'b2b_purchases',
  'b2c_orders',
  'profit_loss',
  'credit_outstanding',
  'credit_collection',
  'payouts_ledger',
  'custom',
] as const;

const CustomReportTemplateSchema = new Schema(
  {
    templateRef: { type: String, required: true, unique: true, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: false, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: { type: String, enum: REPORT_CATEGORIES, required: true, index: true },
    reportKey: { type: String, default: '' },
    selectedFields: { type: [String], required: true, default: [] },
    metrics: { type: [String], default: [] },
    filters: { type: Schema.Types.Mixed, default: {} },
    groupBy: { type: String, default: 'none' },
    aggregations: { type: [String], default: [] },
    sortBy: { type: String, default: '' },
    sortDir: { type: String, enum: ['asc', 'desc'], default: 'desc' },
    isShared: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, default: 'Admin' },
  },
  { timestamps: true }
);

const ScheduledReportSchema = new Schema(
  {
    scheduleRef: { type: String, required: true, unique: true, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: false, index: true },
    lastScheduledBucketKey: { type: String, default: '' },
    name: { type: String, required: true, trim: true },
    reportKey: { type: String, required: true, trim: true, index: true },
    category: { type: String, enum: REPORT_CATEGORIES, required: true },
    filters: { type: Schema.Types.Mixed, default: {} },
    format: { type: String, enum: ['pdf', 'csv', 'xlsx'], default: 'csv' },
    cadence: { type: String, enum: ['daily', 'weekly', 'monthly', 'financial_year', 'custom'], default: 'weekly' },
    cronExpression: { type: String, default: '0 8 * * 1' },
    deliveryTime: { type: String, default: '08:00' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    recipientUserIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    recipientEmails: { type: [String], default: [] },
    isEnabled: { type: Boolean, default: true, index: true },
    lastRunAt: { type: Date, required: false },
    nextRunAt: { type: Date, required: false, index: true },
    lastDeliveryStatus: {
      type: String,
      enum: ['never_run', 'delivered', 'partially_delivered', 'failed', 'unconfigured_mailer'],
      default: 'never_run',
    },
    lastError: { type: String, default: '' },
    executionHistory: {
      type: [
        {
          runAt: { type: Date, default: Date.now },
          status: String,
          rowCount: Number,
          deliveredCount: Number,
          exportJobId: Schema.Types.ObjectId,
          error: String,
        },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: 'Admin' },
  },
  { timestamps: true }
);

const ReportExportJobSchema = new Schema(
  {
    exportRef: { type: String, required: true, unique: true, trim: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: false, index: true },
    reportKey: { type: String, required: true, index: true },
    reportName: { type: String, required: true },
    category: { type: String, required: true, index: true },
    format: { type: String, enum: ['pdf', 'csv', 'xlsx'], required: true },
    language: { type: String, enum: ['en', 'hi'], default: 'en' },
    filters: { type: Schema.Types.Mixed, default: {} },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestedByName: { type: String, default: 'Admin' },
    requestedAt: { type: Date, default: Date.now, index: true },
    completedAt: { type: Date, required: false },
    status: { type: String, enum: ['processing', 'completed', 'failed', 'expired'], default: 'processing', index: true },
    rowCount: { type: Number, default: 0 },
    fileSizeBytes: { type: Number, default: 0 },
    fileName: { type: String, default: '' },
    filePath: { type: String, select: false, default: '' },
    downloadToken: { type: String, select: false, default: '' },
    failureReason: { type: String, default: '' },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

const ReportAuditLogSchema = new Schema(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: false, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: false, index: true },
    action: { type: String, required: true, index: true },
    reportKey: { type: String, required: true, index: true },
    format: { type: String, default: 'json' },
    filters: { type: Schema.Types.Mixed, default: {} },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    actorName: { type: String, default: 'Admin' },
    rowCount: { type: Number, default: 0 },
    summary: { type: String, default: '' },
  },
  { timestamps: true }
);

const WholesalerReportSettingsSchema = new Schema(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true },
    defaultCurrency: { type: String, default: 'INR' },
    defaultDateRange: { type: String, default: 'last_30_days' },
    defaultPageSize: { type: Number, default: 25, min: 10, max: 100 },
    exportRetentionDays: { type: Number, default: 7, min: 1, max: 90 },
    maxExportRows: { type: Number, default: 10000, min: 100, max: 50000 },
    enableDashboardCache: { type: Boolean, default: true },
    cacheTtlSeconds: { type: Number, default: 20, min: 5, max: 300 },
    autoCleanupExpiredExports: { type: Boolean, default: true },
    maskRetailerPiiForStaff: { type: Boolean, default: false },
    notifyOnScheduledReport: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

const RetailerReportSettingsSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true },
    defaultCurrency: { type: String, default: 'INR' },
    defaultDateRange: { type: String, default: 'last_30_days' },
    defaultPageSize: { type: Number, default: 25, min: 10, max: 100 },
    exportRetentionDays: { type: Number, default: 14, min: 1, max: 90 },
    maxExportRows: { type: Number, default: 10000, min: 100, max: 50000 },
    includePosInSales: { type: Boolean, default: true },
    maskCustomerPii: { type: Boolean, default: false },
    maskCustomerPiiForStaff: { type: Boolean, default: true },
    autoRefreshIntervalSeconds: { type: Number, default: 60, min: 0, max: 600 },
    notifyOnScheduledReport: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

const ReportGlobalSettingsSchema = new Schema(
  {
    key: { type: String, default: 'default', unique: true },
    defaultCurrency: { type: String, default: 'INR' },
    defaultPageSize: { type: Number, default: 25, min: 10, max: 100 },
    exportRetentionDays: { type: Number, default: 7, min: 1, max: 90 },
    maxExportRows: { type: Number, default: 5000, min: 100, max: 50000 },
    enableDashboardCache: { type: Boolean, default: true },
    cacheTtlSeconds: { type: Number, default: 20, min: 5, max: 300 },
    autoCleanupExpiredExports: { type: Boolean, default: true },
    maskSensitivePiiByDefault: { type: Boolean, default: false },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

export const CustomReportTemplate = model('CustomReportTemplate', CustomReportTemplateSchema);
export const ScheduledReport = model('ScheduledReport', ScheduledReportSchema);
export const ReportExportJob = model('ReportExportJob', ReportExportJobSchema);
export const ReportAuditLog = model('ReportAuditLog', ReportAuditLogSchema);
export const ReportGlobalSettings = model('ReportGlobalSettings', ReportGlobalSettingsSchema);
export const WholesalerReportSettings = model('WholesalerReportSettings', WholesalerReportSettingsSchema);
export const RetailerReportSettings = model('RetailerReportSettings', RetailerReportSettingsSchema);
