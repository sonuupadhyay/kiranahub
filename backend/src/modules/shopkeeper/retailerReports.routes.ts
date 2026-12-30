import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { ReportAuditLog, RetailerReportSettings, ScheduledReport } from '../../models/ReportManagement.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import {
  buildDatasetForReportKey,
  createRetailerCustomTemplate,
  createRetailerScheduledReport,
  deleteRetailerCustomTemplate,
  emitRetailerReportEvent,
  executeRetailerScheduledReport,
  generateRetailerReportExport,
  getB2bPurchasesReport,
  getB2cOrdersReport,
  getCommissionReport,
  getCreditCollectionReport,
  getCreditOutstandingReport,
  getCustomerSalesReport,
  getDailySalesReport,
  getInventoryReport,
  getMonthlySalesReport,
  getOrCreateRetailerReportSettings,
  getPayoutReport,
  getProductSalesReport,
  getProfitAndLossReport,
  getReportsDashboard,
  listRetailerCustomTemplates,
  listRetailerExportHistory,
  listRetailerScheduledReports,
  readRetailerExportFile,
  RetailerReportContext,
  runCustomRetailerReport,
} from '../../services/retailerReportsService.js';
import { RetailerPermission } from '../../models/RetailerErp.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

async function resolveReportCtx(
  req: AuthenticatedRequest,
  requiredPermission: RetailerPermission | RetailerPermission[] = 'reports.view'
): Promise<RetailerReportContext> {
  const access = await resolveRetailerShopAccess(req.user!._id, requiredPermission);
  const canViewSensitive = access.isOwner || access.permissions.includes('customers.sensitive');
  return {
    shopId: access.shop._id,
    shop: access.shop,
    actorId: req.user!._id,
    actorName: req.user!.fullName || 'Retailer',
    actorRole: access.roleCode,
    canViewSensitive,
  };
}

export function createRetailerReportsRouter() {
  const router = Router();

  // 1. Reports Dashboard (19 Cards + 11 Charts + 11 Presets)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getReportsDashboard({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 2. Daily Sales Report
  router.get(
    '/daily-sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getDailySalesReport({
        ctx,
        date: typeof req.query.date === 'string' ? req.query.date : undefined,
        paymentMethod: typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
        orderStatus: typeof req.query.orderStatus === 'string' ? req.query.orderStatus : undefined,
        fulfillmentType: typeof req.query.fulfillmentType === 'string' ? req.query.fulfillmentType : undefined,
      });
      return ok(res, data);
    })
  );

  // 3. Monthly Sales Report
  router.get(
    '/monthly-sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getMonthlySalesReport({
        ctx,
        year: req.query.year ? Number(req.query.year) : undefined,
        month: req.query.month ? Number(req.query.month) : undefined,
        paymentMethod: typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
      });
      return ok(res, data);
    })
  );

  // 4. Product Sales Report
  router.get(
    '/product-sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getProductSalesReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        sortBy: (typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined) as
          | 'units_sold'
          | 'revenue'
          | 'profit_margin'
          | 'highest_returned'
          | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      return ok(res, data);
    })
  );

  // 5. Customer Sales Report
  router.get(
    '/customer-sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getCustomerSalesReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        segment: typeof req.query.segment === 'string' ? req.query.segment : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      return ok(res, data);
    })
  );

  // 6. Inventory Report
  router.get(
    '/inventory',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getInventoryReport({
        ctx,
        view: (typeof req.query.view === 'string' ? req.query.view : 'all') as 'all',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      return ok(res, data);
    })
  );

  // 7. B2B Purchases Report
  router.get(
    '/b2b-purchases',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getB2bPurchasesReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      return ok(res, data);
    })
  );

  // 8. B2C Orders Report
  router.get(
    '/b2c-orders',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getB2cOrdersReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        paymentMode: typeof req.query.paymentMode === 'string' ? req.query.paymentMode : undefined,
        paymentStatus: typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
        fulfillmentType: typeof req.query.fulfillmentType === 'string' ? req.query.fulfillmentType : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      return ok(res, data);
    })
  );

  // 9. Credit Outstanding Report
  router.get(
    '/credit-outstanding',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getCreditOutstandingReport({
        ctx,
        ledgerType: (typeof req.query.ledgerType === 'string' ? req.query.ledgerType : 'all') as 'all',
        ageingBucket: typeof req.query.ageingBucket === 'string' ? req.query.ageingBucket : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return ok(res, data);
    })
  );

  // 10. Credit Collection Report
  router.get(
    '/credit-collection',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getCreditCollectionReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        status: (typeof req.query.status === 'string' ? req.query.status : 'all') as 'all',
      });
      return ok(res, data);
    })
  );

  // 11. Commission Report
  router.get(
    '/commission',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getCommissionReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 12. Payout Report
  router.get(
    '/payout',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getPayoutReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        status: (typeof req.query.status === 'string' ? req.query.status : 'all') as 'all',
      });
      return ok(res, data);
    })
  );

  // 13. Profit & Loss Report
  router.get(
    '/profit-loss',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await getProfitAndLossReport({
        ctx,
        preset: typeof req.query.preset === 'string' ? req.query.preset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 14. Custom Reports (Run + Save Templates)
  router.get(
    '/custom/templates',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const templates = await listRetailerCustomTemplates(ctx.shopId);
      return ok(res, { templates });
    })
  );

  router.post(
    '/custom/templates',
    validate(
      z.object({
        name: z.string().min(2).max(120),
        description: z.string().max(400).optional(),
        category: z.string().min(2),
        selectedFields: z.array(z.string()).default([]),
        filters: z.record(z.unknown()).optional(),
        groupBy: z.string().optional(),
        sortBy: z.string().optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const tpl = await createRetailerCustomTemplate({ ctx, ...req.body });
      await recordAudit({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        action: 'create',
        resourceType: 'custom_report_template',
        resourceId: String(tpl._id),
        req,
        details: { shopId: ctx.shopId, name: tpl.name },
      });
      return ok(res, { template: tpl }, 'Custom report template saved', 201);
    })
  );

  router.delete(
    '/custom/templates/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const deleted = await deleteRetailerCustomTemplate(ctx.shopId, String(req.params.id));
      return ok(res, { deletedId: String(deleted._id) }, 'Template deleted');
    })
  );

  router.post(
    '/custom/run',
    validate(
      z.object({
        reportKey: z.string().min(2),
        selectedFields: z.array(z.string()).optional(),
        filters: z.record(z.unknown()).optional(),
        sortBy: z.string().optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
        groupBy: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const result = await runCustomRetailerReport({ ctx, ...req.body });
      await ReportAuditLog.create({
        shopId: ctx.shopId,
        action: 'custom_report_executed',
        reportKey: req.body.reportKey,
        format: 'json',
        filters: req.body.filters || {},
        actorId: ctx.actorId,
        actorName: ctx.actorName,
        rowCount: result.totalRows,
        summary: `Executed custom report on ${req.body.reportKey}`,
      });
      return ok(res, result);
    })
  );

  // 15. Scheduled Reports (CRUD + Execute + Duplicate Prevention)
  router.get(
    '/scheduled',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const schedules = await listRetailerScheduledReports(ctx.shopId);
      return ok(res, { schedules });
    })
  );

  router.post(
    '/scheduled',
    validate(
      z.object({
        name: z.string().min(2).max(120),
        reportKey: z.string().min(2),
        format: z.enum(['csv', 'xlsx', 'pdf']).default('csv'),
        cadence: z.enum(['daily', 'weekly', 'monthly', 'financial_year', 'custom']).default('weekly'),
        deliveryTime: z.string().optional(),
        recipientEmails: z.array(z.string().email()).optional(),
        filters: z.record(z.unknown()).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const schedule = await createRetailerScheduledReport({ ctx, ...req.body });
      return ok(res, { schedule }, 'Scheduled report created', 201);
    })
  );

  router.patch(
    '/scheduled/:id/toggle',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const doc = await ScheduledReport.findOne({ _id: req.params.id, shopId: ctx.shopId });
      if (!doc) throw new AppError(404, 'Scheduled report not found', 'SCHEDULE_NOT_FOUND');
      doc.isEnabled = !doc.isEnabled;
      await doc.save();
      return ok(res, { schedule: doc });
    })
  );

  router.delete(
    '/scheduled/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const deleted = await ScheduledReport.findOneAndDelete({ _id: req.params.id, shopId: ctx.shopId });
      if (!deleted) throw new AppError(404, 'Scheduled report not found', 'SCHEDULE_NOT_FOUND');
      return ok(res, { deletedId: String(deleted._id) }, 'Schedule deleted');
    })
  );

  router.post(
    '/scheduled/:id/run',
    validate(z.object({ force: z.boolean().optional() }).optional()),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const outcome = await executeRetailerScheduledReport({
        ctx,
        scheduleId: String(req.params.id),
        force: Boolean(req.body?.force),
      });
      return ok(res, outcome, outcome.skippedDuplicate ? 'Skipped duplicate window run' : 'Scheduled report executed');
    })
  );

  // 16. Unified Exports (CSV / XLSX / PDF) + Export History Archive + Stream Download
  router.get(
    '/exports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const history = await listRetailerExportHistory(ctx.shopId, limit);
      return ok(res, history);
    })
  );

  router.post(
    '/export',
    validate(
      z.object({
        reportKey: z.string().min(2),
        format: z.enum(['csv', 'xlsx', 'pdf']),
        language: z.enum(['en', 'hi']).optional(),
        filters: z.record(z.unknown()).optional(),
        selectedFields: z.array(z.string()).optional(),
        stream: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req, ['reports.export', 'reports.view', 'finance.export', 'orders.b2c.export', 'inventory.export']);
      const { job, buffer, fileName } = await generateRetailerReportExport({
        ctx,
        reportKey: req.body.reportKey,
        format: req.body.format,
        language: req.body.language,
        filters: req.body.filters,
        selectedFields: req.body.selectedFields,
      });

      await emitRetailerReportEvent(ctx.shopId, 'reports:sales-updated', {
        action: 'export_completed',
        reportKey: req.body.reportKey,
        exportId: String(job._id),
      });

      if (req.body.stream === false) {
        return ok(res, { job }, 'Report exported and saved to history', 201);
      }

      const contentType =
        req.body.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : req.body.format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('X-Export-Id', String(job._id));
      res.setHeader('X-Export-Ref', job.exportRef);
      return res.send(buffer);
    })
  );

  router.get(
    '/exports/:exportId/download',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req, ['reports.export', 'reports.view', 'finance.export', 'orders.b2c.export', 'inventory.export']);
      const { job, buffer } = await readRetailerExportFile(ctx.shopId, String(req.params.exportId));
      const contentType =
        job.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : job.format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${job.fileName}"`);
      return res.send(buffer);
    })
  );

  // Preview table rows quickly for any reportKey
  router.get(
    '/preview/:reportKey',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const data = await buildDatasetForReportKey({
        ctx,
        reportKey: String(req.params.reportKey),
        filters: req.query as Record<string, unknown>,
      });
      return ok(res, data);
    })
  );

  // 17. Report Settings
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req);
      const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
      return ok(res, { settings });
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        defaultCurrency: z.string().min(3).max(6).optional(),
        defaultDateRange: z.string().optional(),
        defaultPageSize: z.number().int().min(10).max(100).optional(),
        exportRetentionDays: z.number().int().min(1).max(90).optional(),
        maxExportRows: z.number().int().min(100).max(50000).optional(),
        includePosInSales: z.boolean().optional(),
        maskCustomerPii: z.boolean().optional(),
        maskCustomerPiiForStaff: z.boolean().optional(),
        autoRefreshIntervalSeconds: z.number().int().min(0).max(600).optional(),
        notifyOnScheduledReport: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveReportCtx(req, 'reports.view');
      const settings = await RetailerReportSettings.findOneAndUpdate(
        { shopId: ctx.shopId },
        {
          $set: {
            ...req.body,
            updatedBy: ctx.actorId,
            updatedByName: ctx.actorName,
          },
        },
        { new: true, upsert: true }
      );
      await recordAudit({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        action: 'update',
        resourceType: 'retailer_report_settings',
        resourceId: String(settings._id),
        req,
        details: req.body,
      });
      return ok(res, { settings }, 'Report settings updated');
    })
  );

  return router;
}
