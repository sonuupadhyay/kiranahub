import fs from 'fs/promises';
import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { Inventory } from '../../models/Catalog.js';
import { CommissionTransaction } from '../../models/CommissionManagement.js';
import { Payment, Settlement } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import {
  CustomReportTemplate,
  REPORT_CATEGORIES,
  ReportAuditLog,
  ReportExportJob,
  ScheduledReport,
} from '../../models/ReportManagement.js';
import { UserRole } from '../../models/User.js';
import {
  CUSTOM_REPORT_WHITELIST,
  clearReportCache,
  executeAndStoreExportJob,
  generateDynamicReport,
  getOrCreateReportSettings,
  getReportsDashboardData,
  getReportsFilterMetadata,
  parseReportFilters,
  runCustomReportBuilder,
  runScheduledReportNow,
} from '../../services/reportEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

const REPORT_PERMISSION_MAP: Record<string, string> = {
  cust_registrations: 'reports.customer',
  cust_orders: 'reports.customer',
  cust_sales: 'reports.customer',
  cust_credit: 'reports.customer',
  cust_payments: 'reports.customer',
  ret_sales: 'reports.retailer',
  ret_orders: 'reports.retailer',
  ret_commissions: 'reports.retailer',
  ret_payouts: 'reports.retailer',
  ret_inventory: 'reports.retailer',
  ret_credit: 'reports.retailer',
  ws_revenue: 'reports.wholesaler',
  ws_orders: 'reports.wholesaler',
  ws_commissions: 'reports.wholesaler',
  ws_payouts: 'reports.wholesaler',
  ws_inventory: 'reports.wholesaler',
  ws_credit: 'reports.wholesaler',
  fin_gmv: 'reports.financial',
  fin_revenue: 'reports.financial',
  fin_commission: 'reports.financial',
  fin_tax: 'reports.financial',
  fin_refunds: 'reports.financial',
  fin_settlements: 'reports.financial',
  fin_credit_exposure: 'reports.financial',
  fin_outstanding: 'reports.financial',
  sales_analytics: 'reports.analytics',
  order_analytics: 'reports.analytics',
  payment_analytics: 'reports.analytics',
  commission_analytics: 'reports.analytics',
  payout_analytics: 'reports.analytics',
  inventory_analytics: 'reports.analytics',
  credit_analytics: 'reports.analytics',
  geographic_analytics: 'reports.analytics',
};

function isSuperAdminReq(req: AuthenticatedRequest): boolean {
  return req.adminStaffRoleCode === 'super_admin' || (req.adminPermissions || []).includes('*');
}

function assertReportPermission(req: AuthenticatedRequest, reportKey: string) {
  if (isSuperAdminReq(req)) return;
  const required = REPORT_PERMISSION_MAP[reportKey];
  if (!required) return;
  const perms = req.adminPermissions || [];
  if (!perms.includes(required) && !perms.includes('reports.view')) {
    throw new AppError(403, `Missing permission ${required} for report ${reportKey}`, 'FORBIDDEN');
  }
}

function getExportContentType(format: string): string {
  if (format === 'pdf') return 'application/pdf';
  if (format === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'text/csv; charset=utf-8';
}

// 1. SIDEBAR COUNTS FOR ALL 17 REP-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('reports.view'),
  asyncHandler(async (_req, res) => {
    const [
      customerCount,
      retailerCount,
      wholesalerCount,
      orderCount,
      paymentCount,
      commissionCount,
      payoutCount,
      inventoryCount,
      templateCount,
      scheduledCount,
      exportCount,
    ] = await Promise.all([
      UserRole.countDocuments({ role: 'customer' }),
      Shop.countDocuments(),
      Wholesaler.countDocuments(),
      Order.countDocuments(),
      Payment.countDocuments(),
      CommissionTransaction.countDocuments(),
      Settlement.countDocuments(),
      Inventory.countDocuments(),
      CustomReportTemplate.countDocuments(),
      ScheduledReport.countDocuments({ isEnabled: true }),
      ReportExportJob.countDocuments(),
    ]);

    return ok(res, {
      'rep-dashboard': 16,
      'rep-customers': customerCount,
      'rep-retailers': retailerCount,
      'rep-wholesalers': wholesalerCount,
      'rep-financial': 8,
      'rep-sales': orderCount,
      'rep-orders': orderCount,
      'rep-payments': paymentCount,
      'rep-commissions': commissionCount,
      'rep-payouts': payoutCount,
      'rep-inventory': inventoryCount,
      'rep-credit': 3,
      'rep-geographic': retailerCount + wholesalerCount,
      'rep-custom-builder': templateCount,
      'rep-scheduled': scheduledCount,
      'rep-export-history': exportCount,
      'rep-settings': 1,
    });
  })
);

// 2. FILTER METADATA (Cities, Pincodes, Categories, Retailers, Wholesalers, Users)
router.get(
  '/filters-meta',
  requirePermission('reports.view'),
  asyncHandler(async (_req, res) => {
    const meta = await getReportsFilterMetadata();
    return ok(res, meta);
  })
);

// 3. REPORTS DASHBOARD (16 Real-Time KPIs & 12 Chart Datasets)
router.get(
  '/dashboard',
  requirePermission('reports.dashboard'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const filters = parseReportFilters(req.query as Record<string, unknown>);
    const forceRefresh = req.query.forceRefresh === '1' || req.query.forceRefresh === 'true';
    const data = await getReportsDashboardData(filters, forceRefresh);
    return ok(res, data);
  })
);

// 4. RUN ANY STANDARD REPORT DYNAMICALLY (Customer, Retailer, Wholesaler, Financial, Analytics)
router.get(
  '/run/:reportKey',
  requirePermission('reports.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportKey = String(req.params.reportKey || '');
    assertReportPermission(req, reportKey);

    const filters = parseReportFilters(req.query as Record<string, unknown>);
    const settings = await getOrCreateReportSettings();
    const maskPii = req.query.maskPii === '1' || (req.query.maskPii !== '0' && Boolean(settings.maskSensitivePiiByDefault));

    const result = await generateDynamicReport(reportKey, filters, {
      paginate: req.query.paginate !== '0',
      maskPii,
    });

    await ReportAuditLog.create({
      action: 'REPORT_VIEWED',
      reportKey,
      format: 'json',
      filters,
      actorId: req.user?._id,
      actorName: req.user?.fullName || 'Admin',
      rowCount: result.total,
      summary: `Viewed ${reportKey} (${result.total} records)`,
    });

    return ok(res, result);
  })
);

// 5. CUSTOM REPORT BUILDER — WHITELISTED SCHEMA & SAVED TEMPLATES
router.get(
  '/custom-builder/schema',
  requirePermission('reports.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const perms = req.adminPermissions || [];
    const superAdmin = isSuperAdminReq(req);

    const categories = Object.entries(CUSTOM_REPORT_WHITELIST)
      .filter(([, cfg]) => superAdmin || perms.includes(cfg.permission) || perms.includes('reports.view'))
      .map(([key, cfg]) => ({
        category: key,
        reportKey: cfg.reportKey,
        permission: cfg.permission,
        fields: cfg.fields,
      }));

    const templates = await CustomReportTemplate.find({
      $or: [{ isShared: true }, { createdBy: req.user?._id }],
    })
      .sort({ updatedAt: -1 })
      .lean();

    return ok(res, { categories, templates });
  })
);

const customPreviewSchema = z.object({
  category: z.enum(REPORT_CATEGORIES),
  selectedFields: z.array(z.string().min(1)).min(1),
  groupBy: z.string().optional(),
  sortBy: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  filters: z.record(z.unknown()).optional(),
});

router.post(
  '/custom-builder/preview',
  requirePermission('reports.custom_builder'),
  validate(customPreviewSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const filters = parseReportFilters((req.body.filters as Record<string, unknown>) || {});
    const data = await runCustomReportBuilder(
      {
        category: req.body.category,
        selectedFields: req.body.selectedFields,
        groupBy: req.body.groupBy,
        sortBy: req.body.sortBy,
        sortDir: req.body.sortDir,
        filters,
      },
      req.adminPermissions || [],
      isSuperAdminReq(req)
    );

    await ReportAuditLog.create({
      action: 'CUSTOM_REPORT_PREVIEWED',
      reportKey: `custom:${req.body.category}`,
      format: 'json',
      filters,
      actorId: req.user?._id,
      actorName: req.user?.fullName || 'Admin',
      rowCount: data.total,
      summary: `Previewed custom ${req.body.category} report (${req.body.selectedFields.join(', ')})`,
    });

    return ok(res, data);
  })
);

const saveTemplateSchema = customPreviewSchema.extend({
  name: z.string().min(2).max(120),
  description: z.string().max(400).optional(),
  isShared: z.boolean().optional(),
});

router.post(
  '/custom-builder/templates',
  requirePermission('reports.custom_builder'),
  validate(saveTemplateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const spec = CUSTOM_REPORT_WHITELIST[req.body.category];
    if (!spec) throw new AppError(400, 'Invalid custom report category', 'INVALID_CATEGORY');
    const safeFields = (req.body.selectedFields as string[]).filter((f) => spec.fields.includes(f));
    if (safeFields.length === 0) throw new AppError(400, 'Select at least one valid field', 'NO_FIELDS_SELECTED');

    const tpl = await CustomReportTemplate.create({
      templateRef: generateRef('RPT-TPL'),
      name: req.body.name.trim(),
      description: req.body.description?.trim() || '',
      category: req.body.category,
      selectedFields: safeFields,
      filters: req.body.filters || {},
      groupBy: req.body.groupBy || 'none',
      sortBy: req.body.sortBy || '',
      sortDir: req.body.sortDir || 'desc',
      isShared: req.body.isShared !== false,
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Admin',
    });

    await recordAudit({
      actorId: req.user?._id,
      actorRole: req.auth?.activeRole,
      action: 'CREATE_CUSTOM_REPORT_TEMPLATE',
      resourceType: 'CustomReportTemplate',
      resourceId: String(tpl._id),
      req,
      details: { templateRef: tpl.templateRef, category: tpl.category },
    });

    return ok(res, { template: tpl }, 'Template saved', 201);
  })
);

router.delete(
  '/custom-builder/templates/:id',
  requirePermission('reports.custom_builder'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tplId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(tplId)) throw new AppError(400, 'Invalid template id', 'INVALID_ID');
    const tpl = await CustomReportTemplate.findById(tplId);
    if (!tpl) throw new AppError(404, 'Template not found', 'NOT_FOUND');
    if (!isSuperAdminReq(req) && String(tpl.createdBy) !== String(req.user?._id)) {
      throw new AppError(403, 'Only template creator or Super Admin can delete this template', 'FORBIDDEN');
    }
    await tpl.deleteOne();
    return ok(res, { deleted: true });
  })
);

// 6. REPORT EXPORTS (PDF / CSV / XLSX) & EXPORT HISTORY
const exportRequestSchema = z.object({
  reportKey: z.string().min(2),
  format: z.enum(['pdf', 'csv', 'xlsx']),
  language: z.enum(['en', 'hi']).optional(),
  filters: z.record(z.unknown()).optional(),
});

router.post(
  '/export',
  requirePermission('reports.export'),
  validate(exportRequestSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportKey = String(req.body.reportKey);
    assertReportPermission(req, reportKey);

    const filters = parseReportFilters((req.body.filters as Record<string, unknown>) || {});
    const { job, buffer, fileName } = await executeAndStoreExportJob({
      reportKey,
      format: req.body.format,
      language: req.body.language || 'en',
      filters,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    if (req.query.download === '1' || req.query.download === 'true') {
      res.setHeader('Content-Type', getExportContentType(req.body.format));
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return res.status(200).send(buffer);
    }

    return ok(res, { job }, 'Export generated', 201);
  })
);

router.get(
  '/export-history',
  requirePermission('reports.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.format && req.query.format !== 'all') q.format = req.query.format;
    if (req.query.status && req.query.status !== 'all') q.status = req.query.status;
    if (req.query.reportKey) q.reportKey = req.query.reportKey;
    if (!isSuperAdminReq(req) && !(req.adminPermissions || []).includes('reports.financial')) {
      q.category = { $ne: 'financial' };
    }

    const [items, total] = await Promise.all([
      ReportExportJob.find(q).sort({ requestedAt: -1 }).skip(skip).limit(limit).lean(),
      ReportExportJob.countDocuments(q),
    ]);

    const now = Date.now();
    const mapped = items.map((it) => ({
      ...it,
      isExpired: new Date(it.expiresAt).getTime() <= now || it.status === 'expired',
    }));

    return ok(res, { items: mapped, total, page, limit });
  })
);

router.get(
  '/export-history/:id/download',
  requirePermission('reports.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const jobId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(jobId)) throw new AppError(400, 'Invalid export job id', 'INVALID_ID');
    const job = await ReportExportJob.findById(jobId).select('+filePath');
    if (!job) throw new AppError(404, 'Export job not found', 'NOT_FOUND');

    assertReportPermission(req, job.reportKey);

    if (job.status !== 'completed') {
      throw new AppError(400, `Export status is ${job.status}, cannot download`, 'EXPORT_NOT_READY');
    }
    if (new Date(job.expiresAt).getTime() <= Date.now()) {
      job.status = 'expired';
      await job.save();
      throw new AppError(410, 'Export file has expired according to retention policy', 'EXPORT_EXPIRED');
    }
    if (!job.filePath) {
      throw new AppError(404, 'Export file path unavailable', 'FILE_NOT_FOUND');
    }

    try {
      await fs.access(job.filePath);
    } catch {
      throw new AppError(404, 'Export file is no longer present on storage', 'FILE_MISSING');
    }

    const buffer = await fs.readFile(job.filePath);
    await ReportAuditLog.create({
      action: 'EXPORT_DOWNLOADED',
      reportKey: job.reportKey,
      format: job.format,
      actorId: req.user?._id,
      actorName: req.user?.fullName || 'Admin',
      rowCount: job.rowCount,
      summary: `Downloaded ${job.exportRef} (${job.fileName})`,
    });

    res.setHeader('Content-Type', getExportContentType(job.format));
    res.setHeader('Content-Disposition', `attachment; filename="${job.fileName}"`);
    return res.status(200).send(buffer);
  })
);

router.post(
  '/export-history/:id/retry',
  requirePermission('reports.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const oldId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(oldId)) throw new AppError(400, 'Invalid export job id', 'INVALID_ID');
    const oldJob = await ReportExportJob.findById(oldId);
    if (!oldJob) throw new AppError(404, 'Export job not found', 'NOT_FOUND');
    assertReportPermission(req, oldJob.reportKey);

    const filters = parseReportFilters((oldJob.filters as Record<string, unknown>) || {});
    const { job } = await executeAndStoreExportJob({
      reportKey: oldJob.reportKey,
      format: oldJob.format as 'pdf' | 'csv' | 'xlsx',
      language: (oldJob.language as 'en' | 'hi') || 'en',
      filters,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    return ok(res, { job }, 'Export retried', 201);
  })
);

// 7. SCHEDULED REPORTS CRUD & RUN NOW
router.get(
  '/scheduled',
  requirePermission('reports.view'),
  asyncHandler(async (_req, res) => {
    const items = await ScheduledReport.find().sort({ updatedAt: -1 }).lean();
    return ok(res, { items });
  })
);

const scheduleSchema = z.object({
  name: z.string().min(2).max(120),
  reportKey: z.string().min(2),
  category: z.enum(REPORT_CATEGORIES),
  filters: z.record(z.unknown()).optional(),
  format: z.enum(['pdf', 'csv', 'xlsx']).default('csv'),
  cadence: z.enum(['daily', 'weekly', 'monthly', 'custom']).default('weekly'),
  cronExpression: z.string().optional(),
  recipientUserIds: z.array(z.string()).optional(),
  recipientEmails: z.array(z.string().email()).optional(),
  isEnabled: z.boolean().optional(),
});

function computeNextRunAt(cadence: string): Date {
  const d = new Date();
  if (cadence === 'daily') d.setUTCDate(d.getUTCDate() + 1);
  else if (cadence === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCDate(d.getUTCDate() + 7);
  return d;
}

router.post(
  '/scheduled',
  requirePermission('reports.schedule'),
  validate(scheduleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    assertReportPermission(req, req.body.reportKey);
    const filters = parseReportFilters((req.body.filters as Record<string, unknown>) || {});
    const validUserIds = (req.body.recipientUserIds || [])
      .filter((id: string) => Types.ObjectId.isValid(id))
      .map((id: string) => new Types.ObjectId(id));

    const item = await ScheduledReport.create({
      scheduleRef: generateRef('RPT-SCH'),
      name: req.body.name.trim(),
      reportKey: req.body.reportKey,
      category: req.body.category,
      filters,
      format: req.body.format,
      cadence: req.body.cadence,
      cronExpression:
        req.body.cronExpression ||
        (req.body.cadence === 'daily' ? '0 8 * * *' : req.body.cadence === 'monthly' ? '0 8 1 * *' : '0 8 * * 1'),
      recipientUserIds: validUserIds,
      recipientEmails: req.body.recipientEmails || [],
      isEnabled: req.body.isEnabled !== false,
      nextRunAt: computeNextRunAt(req.body.cadence),
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Admin',
    });

    await recordAudit({
      actorId: req.user?._id,
      actorRole: req.auth?.activeRole,
      action: 'CREATE_SCHEDULED_REPORT',
      resourceType: 'ScheduledReport',
      resourceId: String(item._id),
      req,
      details: { scheduleRef: item.scheduleRef, reportKey: item.reportKey },
    });

    return ok(res, { item }, 'Scheduled report created', 201);
  })
);

router.patch(
  '/scheduled/:id',
  requirePermission('reports.schedule'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const schedId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(schedId)) throw new AppError(400, 'Invalid schedule id', 'INVALID_ID');
    const sched = await ScheduledReport.findById(schedId);
    if (!sched) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');

    if (typeof req.body.isEnabled === 'boolean') sched.isEnabled = req.body.isEnabled;
    if (typeof req.body.name === 'string' && req.body.name.trim()) sched.name = req.body.name.trim();
    if (req.body.format && ['pdf', 'csv', 'xlsx'].includes(req.body.format)) sched.format = req.body.format;
    if (req.body.cadence && ['daily', 'weekly', 'monthly', 'custom'].includes(req.body.cadence)) {
      sched.cadence = req.body.cadence;
      sched.nextRunAt = computeNextRunAt(req.body.cadence);
    }
    await sched.save();
    return ok(res, { item: sched });
  })
);

router.post(
  '/scheduled/:id/run',
  requirePermission('reports.schedule'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const schedId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(schedId)) throw new AppError(400, 'Invalid schedule id', 'INVALID_ID');
    const result = await runScheduledReportNow(schedId, req.user!._id, req.user?.fullName || 'Admin');
    return ok(res, result);
  })
);

router.delete(
  '/scheduled/:id',
  requirePermission('reports.schedule'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const schedId = String(req.params.id || '');
    if (!Types.ObjectId.isValid(schedId)) throw new AppError(400, 'Invalid schedule id', 'INVALID_ID');
    const sched = await ScheduledReport.findByIdAndDelete(schedId);
    if (!sched) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');
    return ok(res, { deleted: true });
  })
);

// 8. REPORT SETTINGS & AUDIT LOGS
router.get(
  '/settings',
  requirePermission('reports.view'),
  asyncHandler(async (_req, res) => {
    const settings = await getOrCreateReportSettings();
    return ok(res, { settings });
  })
);

const settingsUpdateSchema = z.object({
  defaultPageSize: z.number().int().min(10).max(100).optional(),
  exportRetentionDays: z.number().int().min(1).max(90).optional(),
  maxExportRows: z.number().int().min(100).max(50000).optional(),
  enableDashboardCache: z.boolean().optional(),
  cacheTtlSeconds: z.number().int().min(5).max(300).optional(),
  autoCleanupExpiredExports: z.boolean().optional(),
  maskSensitivePiiByDefault: z.boolean().optional(),
});

router.put(
  '/settings',
  requirePermission('reports.settings'),
  validate(settingsUpdateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateReportSettings();
    Object.assign(settings, req.body, {
      updatedBy: req.user?._id,
      updatedByName: req.user?.fullName || 'Admin',
    });
    await settings.save();
    clearReportCache();
    await recordAudit({
      actorId: req.user?._id,
      actorRole: req.auth?.activeRole,
      action: 'UPDATE_REPORT_SETTINGS',
      resourceType: 'ReportGlobalSettings',
      resourceId: String(settings._id),
      req,
      details: req.body,
    });
    return ok(res, { settings });
  })
);

router.get(
  '/audit-logs',
  requirePermission('reports.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const [items, total] = await Promise.all([
      ReportAuditLog.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ReportAuditLog.countDocuments(),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

export default router;
