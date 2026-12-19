import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  getKpiDrilldownData,
  KPI_PERMISSION_MAP,
  KPI_SLUGS,
  KpiSlug,
  rowsToCsvString,
} from '../../services/kpiDrilldown.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

const kpiQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  period: z.enum(['7d', '30d', '90d', 'all', 'custom']).optional(),
  city: z.string().max(80).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional().or(z.literal('')),
  portal: z.enum(['all', 'b2c', 'b2b']).optional(),
  status: z.string().max(40).optional(),
  paymentStatus: z.string().max(40).optional(),
  sellerType: z.enum(['shop', 'wholesaler', 'all']).optional(),
  sellerId: z.string().max(40).optional(),
  categoryId: z.string().max(40).optional(),
  brand: z.string().max(80).optional(),
  creditType: z.enum(['all', 'retail_khata', 'supplier_credit', 'lender_credit']).optional(),
  overdueOnly: z.enum(['true', 'false']).optional(),
  search: z.string().max(120).optional(),
  sortBy: z.string().max(40).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
  revealSensitive: z.enum(['true', 'false']).optional(),
  format: z.enum(['csv', 'excel']).optional(),
});

function assertKpiPermission(req: AuthenticatedRequest, kpiKey: string): KpiSlug {
  if (!(KPI_SLUGS as readonly string[]).includes(kpiKey)) {
    throw new AppError(404, `Unknown KPI drill-down route: ${kpiKey}`, 'INVALID_KPI_SLUG');
  }
  const slug = kpiKey as KpiSlug;
  const requiredPerm = KPI_PERMISSION_MAP[slug];
  const isSuper = req.user?.roles.includes('super_admin');
  const perms = req.adminPermissions || [];

  // Allow reports/analytics viewers or settlement/payment viewers to inspect financial KPIs appropriately
  const hasFinancialRead =
    ['total-revenue', 'gmv', 'platform-commission'].includes(slug) &&
    (perms.includes('payments.view') || perms.includes('commissions.manage') || perms.includes('reports.view'));

  if (!isSuper && !perms.includes(requiredPerm) && !hasFinancialRead) {
    throw new AppError(403, `Forbidden: requires permission ${requiredPerm}`, 'FORBIDDEN_PERMISSION');
  }
  return slug;
}

function canRevealSensitive(req: AuthenticatedRequest): boolean {
  const isSuper = req.user?.roles.includes('super_admin');
  const perms = req.adminPermissions || [];
  return Boolean(isSuper || perms.includes('sellers.verify') || perms.includes('settlements.manage'));
}

router.get(
  '/:kpiKey',
  validate(kpiQuerySchema, 'query'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = assertKpiPermission(req, String(req.params.kpiKey));
    const q = req.query as Record<string, string | undefined>;
    const revealAllowed = q.revealSensitive === 'true' && canRevealSensitive(req);

    const data = await getKpiDrilldownData(slug, {
      startDate: q.startDate,
      endDate: q.endDate,
      period: q.period,
      city: q.city,
      pincode: q.pincode || undefined,
      portal: (q.portal as 'all' | 'b2c' | 'b2b') || 'all',
      status: q.status,
      paymentStatus: q.paymentStatus,
      sellerType: q.sellerType === 'all' ? undefined : q.sellerType,
      sellerId: q.sellerId,
      categoryId: q.categoryId,
      brand: q.brand,
      creditType: (q.creditType as 'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit') || 'all',
      overdueOnly: q.overdueOnly === 'true',
      search: q.search,
      sortBy: q.sortBy,
      sortDir: (q.sortDir as 'asc' | 'desc') || 'desc',
      page: q.page ? Number(q.page) : 1,
      limit: q.limit ? Number(q.limit) : 20,
      revealSensitive: revealAllowed,
    });

    return ok(res, data, `KPI drill-down fetched for ${slug}`);
  })
);

router.get(
  '/:kpiKey/export',
  validate(kpiQuerySchema, 'query'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = assertKpiPermission(req, String(req.params.kpiKey));
    const q = req.query as Record<string, string | undefined>;
    const format = q.format === 'excel' ? 'excel' : 'csv';

    const data = await getKpiDrilldownData(slug, {
      startDate: q.startDate,
      endDate: q.endDate,
      period: q.period,
      city: q.city,
      pincode: q.pincode || undefined,
      portal: (q.portal as 'all' | 'b2c' | 'b2b') || 'all',
      status: q.status,
      paymentStatus: q.paymentStatus,
      sellerType: q.sellerType === 'all' ? undefined : q.sellerType,
      sellerId: q.sellerId,
      categoryId: q.categoryId,
      brand: q.brand,
      creditType: (q.creditType as 'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit') || 'all',
      overdueOnly: q.overdueOnly === 'true',
      search: q.search,
      sortBy: q.sortBy,
      sortDir: (q.sortDir as 'asc' | 'desc') || 'desc',
      page: 1,
      limit: 500,
      revealSensitive: false, // Never leak unmasked PAN/bank numbers in CSV/Excel export
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'KPI_EXPORTED',
      resourceType: 'KpiDrilldown',
      resourceId: slug,
      details: { format, rows: data.rows.length },
      req,
    });

    const csv = rowsToCsvString(data.rows as Array<Record<string, unknown>>);
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (format === 'excel') {
      res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="rashanhub-${slug}-${dateStamp}.xls"`);
      return res.status(200).send(csv);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-${slug}-${dateStamp}.csv"`);
    return res.status(200).send(csv);
  })
);

export default router;
