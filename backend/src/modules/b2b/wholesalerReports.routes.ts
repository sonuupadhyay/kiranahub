import fs from 'fs/promises';
import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  CustomReportTemplate,
  ReportAuditLog,
  ReportExportJob,
  ScheduledReport,
  WholesalerReportSettings,
} from '../../models/ReportManagement.js';
import {
  computeNextRunDate,
  createAndExecuteWholesalerExport,
  executeWholesalerScheduledReport,
  generateWholesaleReport,
  getOrCreateWholesalerReportSettings,
  getWholesaleReportDrilldown,
  getWholesaleReportsDashboard,
  getWholesaleReportsFilterOptions,
  parseWholesaleReportFilters,
  runCustomWholesalerReport,
  WholesaleReportType,
} from '../../services/wholesaleReportEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { resolveApprovedWholesalerActor, WholesalerActorContext } from './wholesalerAuthHelper.js';

const router = Router();

const SENSITIVE_FINANCE_REPORTS = new Set<WholesaleReportType>([
  'commission',
  'settlements',
  'gst',
  'credit',
  'collections',
  'outstanding',
]);

function getExportContentType(format: string): string {
  if (format === 'pdf') return 'application/pdf';
  if (format === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'text/csv; charset=utf-8';
}

function assertSensitiveReportAccess(actor: WholesalerActorContext, reportType: WholesaleReportType) {
  if (!actor.isOwner && SENSITIVE_FINANCE_REPORTS.has(reportType) && !actor.permissions.includes('manage_finance')) {
    throw new AppError(
      403,
      `Permission "manage_finance" is required to access sensitive ${reportType} financial/GST reports.`,
      'WHOLESALER_PERMISSION_DENIED'
    );
  }
}

async function resolveMasking(actor: WholesalerActorContext): Promise<boolean> {
  if (actor.isOwner || actor.permissions.includes('manage_finance')) return false;
  const settings = await getOrCreateWholesalerReportSettings(actor.wholesaler._id);
  return Boolean(settings.maskRetailerPiiForStaff);
}

async function serveReportOrDirectExport(
  req: AuthenticatedRequest,
  res: Response,
  reportType: WholesaleReportType
) {
  const formatParam = req.query.format ? String(req.query.format).toLowerCase() : req.query.export ? String(req.query.export).toLowerCase() : '';
  const isExport = ['pdf', 'csv', 'xlsx'].includes(formatParam);
  const actor = await resolveApprovedWholesalerActor(req, isExport ? 'export' : 'view');
  assertSensitiveReportAccess(actor, reportType);

  const maskPii = await resolveMasking(actor);
  const settings = await getOrCreateWholesalerReportSettings(actor.wholesaler._id);
  const filtersObj = req.query as Record<string, unknown>;

  if (isExport) {
    const lang = String(req.query.lang || 'en') === 'hi' ? 'hi' : 'en';
    const { buffer, fileName } = await createAndExecuteWholesalerExport({
      wholesalerId: actor.wholesaler._id,
      reportType,
      format: formatParam as 'pdf' | 'csv' | 'xlsx',
      language: lang,
      filters: filtersObj,
      actorId: actor.actorId,
      actorName: actor.actorName,
      maskPii,
    });
    res.setHeader('Content-Type', getExportContentType(formatParam));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.status(200).send(buffer);
  }

  const f = parseWholesaleReportFilters(filtersObj, {
    maskPii,
    defaultLimit: settings.defaultPageSize || 25,
  });
  const data = await generateWholesaleReport(actor.wholesaler._id, reportType, f);

  if (SENSITIVE_FINANCE_REPORTS.has(reportType)) {
    await ReportAuditLog.create({
      wholesalerId: actor.wholesaler._id,
      action: 'VIEW_SENSITIVE_REPORT',
      reportKey: reportType,
      format: 'json',
      filters: filtersObj,
      actorId: actor.actorId,
      actorName: actor.actorName,
      rowCount: data.pagination.total,
      summary: `Viewed ${reportType} report (${data.pagination.total} rows)`,
    });
  }

  return ok(res, data);
}

// 1. Live Reports Dashboard (21 KPIs + 12 Interactive Charts)
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const maskPii = await resolveMasking(actor);
    const f = parseWholesaleReportFilters(req.query as Record<string, unknown>, { maskPii });
    const data = await getWholesaleReportsDashboard(actor.wholesaler._id, f);
    return ok(res, data);
  })
);

// 2. Dynamic Filter Metadata (Retailers, Warehouses, Categories, Brands, Products, Locations)
router.get(
  '/filter-options',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const options = await getWholesaleReportsFilterOptions(actor.wholesaler._id);
    return ok(res, options);
  })
);

// 3. Dedicated Endpoints for All 11 Report Submenus
router.get('/sales', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'sales')));
router.get('/retailer-sales', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'retailer_sales')));
router.get('/product-sales', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'product_sales')));
router.get('/purchase-orders', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'purchase_orders')));
router.get('/inventory', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'inventory')));
router.get('/credit', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'credit')));
router.get('/outstanding', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'outstanding')));
router.get('/collections', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'collections')));
router.get('/commission', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'commission')));
router.get('/settlements', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'settlements')));
router.get('/gst', authenticate, requireRole('wholesaler'), asyncHandler((req: AuthenticatedRequest, res: Response) => serveReportOrDirectExport(req, res, 'gst')));

// 4. Report Drill-Down Tracer
router.get(
  '/drilldown',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const targetType = String(req.query.targetType || 'order') as
      | 'order'
      | 'retailer'
      | 'product'
      | 'invoice'
      | 'settlement'
      | 'credit';
    const targetId = String(req.query.targetId || '');
    if (!targetId) throw new AppError(400, 'targetId is required', 'MISSING_TARGET_ID');
    if (targetType === 'settlement' || targetType === 'credit' || targetType === 'invoice') {
      assertSensitiveReportAccess(actor, targetType === 'settlement' ? 'settlements' : targetType === 'credit' ? 'credit' : 'gst');
    }
    const detail = await getWholesaleReportDrilldown({
      wholesalerId: actor.wholesaler._id,
      targetType,
      targetId,
    });
    return ok(res, detail);
  })
);

// 5. Custom Report Builder (List, Create, Edit, Duplicate, Run, Delete)
const customReportSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(400).optional().default(''),
  reportType: z.enum([
    'sales',
    'retailer_sales',
    'product_sales',
    'purchase_orders',
    'inventory',
    'credit',
    'outstanding',
    'collections',
    'commission',
    'settlements',
    'gst',
  ]),
  selectedFields: z.array(z.string()).default([]),
  filters: z.record(z.unknown()).default({}),
  groupBy: z.string().optional().default('none'),
  aggregations: z.array(z.string()).optional().default([]),
  sortBy: z.string().optional().default(''),
  sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
});

router.get(
  '/custom',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await CustomReportTemplate.find({ wholesalerId: actor.wholesaler._id })
      .sort({ updatedAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/custom',
  authenticate,
  requireRole('wholesaler'),
  validate(customReportSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    assertSensitiveReportAccess(actor, req.body.reportType);
    const tpl = await CustomReportTemplate.create({
      templateRef: generateRef('WRPT'),
      wholesalerId: actor.wholesaler._id,
      name: req.body.name,
      description: req.body.description,
      category: req.body.reportType,
      reportKey: req.body.reportType,
      selectedFields: req.body.selectedFields,
      aggregations: req.body.aggregations,
      filters: req.body.filters,
      groupBy: req.body.groupBy,
      sortBy: req.body.sortBy,
      sortDir: req.body.sortDir,
      isShared: true,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });
    return ok(res, tpl, 'Custom report configuration saved', 201);
  })
);

router.patch(
  '/custom/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(customReportSchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    if (req.body.reportType) assertSensitiveReportAccess(actor, req.body.reportType);
    const updated = await CustomReportTemplate.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      {
        $set: {
          ...req.body,
          ...(req.body.reportType ? { category: req.body.reportType, reportKey: req.body.reportType } : {}),
        },
      },
      { new: true }
    );
    if (!updated) throw new AppError(404, 'Custom report template not found', 'NOT_FOUND');
    return ok(res, updated, 'Custom report configuration updated');
  })
);

router.post(
  '/custom/:id/duplicate',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const src = await CustomReportTemplate.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!src) throw new AppError(404, 'Custom report template not found', 'NOT_FOUND');
    const copy = await CustomReportTemplate.create({
      templateRef: generateRef('WRPT'),
      wholesalerId: actor.wholesaler._id,
      name: `${src.name} (Copy)`,
      description: src.description,
      category: src.category,
      reportKey: src.reportKey,
      selectedFields: src.selectedFields,
      aggregations: src.aggregations,
      filters: src.filters,
      groupBy: src.groupBy,
      sortBy: src.sortBy,
      sortDir: src.sortDir,
      isShared: true,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });
    return ok(res, copy, 'Custom report duplicated', 201);
  })
);

router.delete(
  '/custom/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    const deleted = await CustomReportTemplate.findOneAndDelete({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
    });
    if (!deleted) throw new AppError(404, 'Custom report template not found', 'NOT_FOUND');
    return ok(res, { _id: req.params.id }, 'Custom report deleted');
  })
);

router.post(
  '/custom/run',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      templateId: z.string().optional(),
      reportType: z
        .enum([
          'sales',
          'retailer_sales',
          'product_sales',
          'purchase_orders',
          'inventory',
          'credit',
          'outstanding',
          'collections',
          'commission',
          'settlements',
          'gst',
        ])
        .optional(),
      selectedFields: z.array(z.string()).default([]),
      filters: z.record(z.unknown()).default({}),
      groupBy: z.string().optional().default('none'),
      sortBy: z.string().optional(),
      sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const maskPii = await resolveMasking(actor);
    let rType = req.body.reportType as WholesaleReportType | undefined;
    let fields = req.body.selectedFields as string[];
    let filters = req.body.filters as Record<string, unknown>;
    let groupBy = req.body.groupBy as string;
    let sortBy = req.body.sortBy as string | undefined;
    let sortDir = req.body.sortDir as 'asc' | 'desc';

    if (req.body.templateId) {
      const tpl = await CustomReportTemplate.findOne({
        _id: req.body.templateId,
        wholesalerId: actor.wholesaler._id,
      }).lean();
      if (!tpl) throw new AppError(404, 'Saved custom report not found', 'NOT_FOUND');
      rType = (tpl.reportKey || tpl.category) as WholesaleReportType;
      if (fields.length === 0) fields = tpl.selectedFields || [];
      filters = { ...(tpl.filters as Record<string, unknown>), ...filters };
      if (!groupBy || groupBy === 'none') groupBy = tpl.groupBy || 'none';
      if (!sortBy) sortBy = tpl.sortBy || undefined;
    }
    if (!rType) throw new AppError(400, 'reportType is required', 'MISSING_REPORT_TYPE');
    assertSensitiveReportAccess(actor, rType);

    const out = await runCustomWholesalerReport({
      wholesalerId: actor.wholesaler._id,
      reportType: rType,
      selectedFields: fields,
      filters,
      groupBy,
      sortBy,
      sortDir,
      maskPii,
    });
    return ok(res, out);
  })
);

// 6. Scheduled Reports (List, Create, Pause/Resume/Edit, Run Now, Delete)
router.get(
  '/schedule',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await ScheduledReport.find({ wholesalerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/schedule',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(120),
      reportKey: z.enum([
        'sales',
        'retailer_sales',
        'product_sales',
        'purchase_orders',
        'inventory',
        'credit',
        'outstanding',
        'collections',
        'commission',
        'settlements',
        'gst',
      ]),
      filters: z.record(z.unknown()).default({}),
      format: z.enum(['pdf', 'csv', 'xlsx']).default('pdf'),
      cadence: z.enum(['daily', 'weekly', 'monthly', 'financial_year']).default('weekly'),
      deliveryTime: z.string().default('08:00'),
      timezone: z.string().default('Asia/Kolkata'),
      recipientUserIds: z.array(z.string()).default([]),
      recipientEmails: z.array(z.string().email()).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    assertSensitiveReportAccess(actor, req.body.reportKey);
    const validUserIds = (req.body.recipientUserIds as string[])
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    const sched = await ScheduledReport.create({
      scheduleRef: generateRef('WSCH'),
      wholesalerId: actor.wholesaler._id,
      name: req.body.name,
      reportKey: req.body.reportKey,
      category: req.body.reportKey,
      filters: req.body.filters,
      format: req.body.format,
      cadence: req.body.cadence,
      deliveryTime: req.body.deliveryTime,
      timezone: req.body.timezone,
      recipientUserIds: validUserIds.length > 0 ? validUserIds : [actor.actorId],
      recipientEmails: req.body.recipientEmails,
      isEnabled: true,
      nextRunAt: computeNextRunDate(req.body.cadence, req.body.deliveryTime),
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });
    return ok(res, sched, 'Scheduled report created', 201);
  })
);

router.patch(
  '/schedule/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      isEnabled: z.boolean().optional(),
      cadence: z.enum(['daily', 'weekly', 'monthly', 'financial_year']).optional(),
      format: z.enum(['pdf', 'csv', 'xlsx']).optional(),
      deliveryTime: z.string().optional(),
      recipientEmails: z.array(z.string().email()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const sched = await ScheduledReport.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!sched) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');
    if (req.body.isEnabled !== undefined) sched.isEnabled = req.body.isEnabled;
    if (req.body.cadence) sched.cadence = req.body.cadence;
    if (req.body.format) sched.format = req.body.format;
    if (req.body.deliveryTime) sched.deliveryTime = req.body.deliveryTime;
    if (req.body.recipientEmails) sched.recipientEmails = req.body.recipientEmails;
    if (sched.isEnabled) sched.nextRunAt = computeNextRunDate(sched.cadence, sched.deliveryTime);
    await sched.save();
    return ok(res, sched, 'Scheduled report updated');
  })
);

router.post(
  '/schedule/:id/run',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const sched = await ScheduledReport.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!sched) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');
    assertSensitiveReportAccess(actor, sched.reportKey as WholesaleReportType);
    const result = await executeWholesalerScheduledReport(String(sched._id), actor.actorId, actor.actorName);
    return ok(res, result, 'Scheduled report executed successfully');
  })
);

router.delete(
  '/schedule/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    const deleted = await ScheduledReport.findOneAndDelete({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
    });
    if (!deleted) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');
    return ok(res, { _id: req.params.id }, 'Scheduled report cancelled');
  })
);

// 7. Export History, Queued Job Creation & Secure Download
router.get(
  '/exports',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.reportType) filter.reportKey = String(req.query.reportType);
    if (req.query.format) filter.format = String(req.query.format);

    const [items, total] = await Promise.all([
      ReportExportJob.find(filter).sort({ requestedAt: -1 }).skip(skip).limit(limit).lean(),
      ReportExportJob.countDocuments(filter),
    ]);
    return ok(res, { items, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
  })
);

router.post(
  '/export',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      reportType: z.enum([
        'sales',
        'retailer_sales',
        'product_sales',
        'purchase_orders',
        'inventory',
        'credit',
        'outstanding',
        'collections',
        'commission',
        'settlements',
        'gst',
      ]),
      format: z.enum(['pdf', 'csv', 'xlsx']),
      language: z.enum(['en', 'hi']).optional().default('en'),
      filters: z.record(z.unknown()).optional().default({}),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    assertSensitiveReportAccess(actor, req.body.reportType);
    const maskPii = await resolveMasking(actor);

    const { job } = await createAndExecuteWholesalerExport({
      wholesalerId: actor.wholesaler._id,
      reportType: req.body.reportType,
      format: req.body.format,
      language: req.body.language,
      filters: req.body.filters,
      actorId: actor.actorId,
      actorName: actor.actorName,
      maskPii,
    });
    return ok(
      res,
      {
        ...job,
        downloadUrl: `/api/wholesalers/reports/exports/${job._id}/download`,
      },
      'Report export generated',
      201
    );
  })
);

router.get(
  '/exports/:exportId/download',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const job = await ReportExportJob.findOne({
      _id: req.params.exportId,
      wholesalerId: actor.wholesaler._id,
    }).select('+filePath');
    if (!job) throw new AppError(404, 'Export job not found for this wholesaler', 'NOT_FOUND');

    assertSensitiveReportAccess(actor, job.reportKey as WholesaleReportType);

    if (job.status === 'expired' || new Date(job.expiresAt).getTime() <= Date.now()) {
      if (job.status !== 'expired') {
        job.status = 'expired';
        await job.save();
      }
      throw new AppError(410, 'Export download link has expired. Re-generate the report.', 'EXPORT_EXPIRED');
    }
    if (job.status !== 'completed' || !job.filePath) {
      throw new AppError(400, `Export is not ready (status: ${job.status})`, 'EXPORT_NOT_READY');
    }

    const buf = await fs.readFile(job.filePath).catch(() => {
      throw new AppError(404, 'Export file no longer exists on disk', 'FILE_MISSING');
    });

    await ReportAuditLog.create({
      wholesalerId: actor.wholesaler._id,
      action: 'EXPORT_DOWNLOADED',
      reportKey: job.reportKey,
      format: job.format,
      actorId: actor.actorId,
      actorName: actor.actorName,
      rowCount: job.rowCount,
      summary: `Downloaded ${job.fileName}`,
    });

    res.setHeader('Content-Type', getExportContentType(job.format));
    res.setHeader('Content-Disposition', `attachment; filename="${job.fileName}"`);
    return res.status(200).send(buf);
  })
);

// 8. Report Settings & Audit Logs
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [settings, auditLogs] = await Promise.all([
      getOrCreateWholesalerReportSettings(actor.wholesaler._id),
      ReportAuditLog.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);
    return ok(res, { settings, auditLogs });
  })
);

router.patch(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      defaultDateRange: z.string().optional(),
      defaultPageSize: z.number().int().min(10).max(100).optional(),
      exportRetentionDays: z.number().int().min(1).max(90).optional(),
      maxExportRows: z.number().int().min(100).max(50000).optional(),
      enableDashboardCache: z.boolean().optional(),
      cacheTtlSeconds: z.number().int().min(5).max(300).optional(),
      autoCleanupExpiredExports: z.boolean().optional(),
      maskRetailerPiiForStaff: z.boolean().optional(),
      notifyOnScheduledReport: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    if (!actor.isOwner && !actor.permissions.includes('manage_finance')) {
      throw new AppError(403, 'Finance or owner permission required to update report settings', 'WHOLESALER_PERMISSION_DENIED');
    }
    await getOrCreateWholesalerReportSettings(actor.wholesaler._id);
    const updated = await WholesalerReportSettings.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      { $set: { ...req.body, updatedBy: actor.actorId, updatedByName: actor.actorName } },
      { new: true }
    ).lean();
    return ok(res, updated, 'Wholesaler report settings updated');
  })
);

export default router;
