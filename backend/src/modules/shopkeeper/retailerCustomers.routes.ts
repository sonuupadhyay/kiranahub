import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { RetailerCustomerSettings, RetailerPermission } from '../../models/RetailerErp.js';
import {
  addCustomerInternalNote,
  CustomerActorContext,
  decideCustomerCreditAction,
  deleteCustomerInternalNote,
  getOrCreateCustomerSettings,
  getRetailerCustomerActivity,
  getRetailerCustomerCreditDetail,
  getRetailerCustomerDashboard,
  getRetailerCustomerProfile,
  getRetailerCustomerPurchases,
  getRetailerCustomerReports,
  getRetailerCustomerSalesAnalytics,
  listRetailerCustomerPayments,
  listRetailerCustomers,
  updateCustomerInternalNote,
  updateCustomerTags,
} from '../../services/retailerCustomerService.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

async function resolveCustomerActor(
  req: AuthenticatedRequest,
  requiredAny: RetailerPermission[]
): Promise<CustomerActorContext> {
  const ctx = await resolveRetailerShopAccess(req.user!._id);
  const allowed = ctx.isOwner || requiredAny.some((p) => ctx.permissions.includes(p));
  if (!allowed) {
    throw new AppError(
      403,
      `Insufficient role permissions (${requiredAny.join(' or ')} required)`,
      'FORBIDDEN_PERMISSION'
    );
  }
  return {
    actorId: req.user!._id,
    actorName: req.user!.fullName,
    actorRole: ctx.roleCode,
    shopId: ctx.shop._id,
    canViewSensitive:
      ctx.isOwner ||
      ctx.permissions.includes('customers.sensitive') ||
      ['shop_owner', 'store_manager'].includes(ctx.roleCode),
    canManage:
      ctx.isOwner ||
      ctx.permissions.includes('customers.manage') ||
      ['shop_owner', 'store_manager', 'sales_manager'].includes(ctx.roleCode),
    canManageCredit:
      ctx.isOwner ||
      ctx.permissions.includes('khata.manage') ||
      ['shop_owner', 'store_manager'].includes(ctx.roleCode),
  };
}

export function createRetailerCustomersRouter() {
  const router = Router();
  router.use(requireRole('retail_shopkeeper', 'super_admin', 'admin'));

  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage', 'dashboard.view']);
      const data = await getRetailerCustomerDashboard(actor, {
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage', 'khata.manage']);
      const data = await listRetailerCustomers(actor, {
        filter: typeof req.query.filter === 'string' ? req.query.filter : 'all',
        segment: typeof req.query.segment === 'string' ? req.query.segment : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        minSpendPaise: req.query.minSpendPaise ? Number(req.query.minSpendPaise) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/new',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const data = await listRetailerCustomers(actor, {
        filter: 'new',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        sortBy: 'newest',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/regular',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const data = await listRetailerCustomers(actor, {
        filter: 'regular',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'highest_value',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/segments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const segment = typeof req.query.segment === 'string' ? req.query.segment : 'all';
      const data = await listRetailerCustomers(actor, {
        segment,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 30,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/sales-analytics',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'finance.view', 'reports.view']);
      const data = await getRetailerCustomerSalesAnalytics(actor, {
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/credit-eligibility',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'khata.manage', 'customers.manage']);
      const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
      const data = await listRetailerCustomers(actor, {
        filter,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: 'highest_value',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 30,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/credit-outstanding',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'khata.manage', 'finance.view']);
      const filter = typeof req.query.filter === 'string' ? req.query.filter : 'credit_outstanding';
      const data = await listRetailerCustomers(actor, {
        filter,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: 'highest_credit',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 30,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/payment-history',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'finance.view', 'khata.manage']);
      const data = await listRetailerCustomerPayments(actor, {
        customerId: typeof req.query.customerId === 'string' ? req.query.customerId : undefined,
        paymentMethod: typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/activity',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const events = await getRetailerCustomerActivity(actor);
      return ok(res, events);
    })
  );

  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'reports.view']);
      const data = await getRetailerCustomerReports(actor, {
        reportType: typeof req.query.reportType === 'string' ? req.query.reportType : undefined,
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage', 'settings.manage']);
      const settings = await getOrCreateCustomerSettings(actor.shopId);
      return ok(res, settings);
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        newCustomerWindowDays: z.number().int().min(1).max(180).optional(),
        regularMinCompletedOrders: z.number().int().min(2).max(50).optional(),
        regularEvaluationDays: z.number().int().min(7).max(730).optional(),
        regularRecentActivityDays: z.number().int().min(1).max(365).optional(),
        highValueMinSpentPaise: z.number().int().min(10000).optional(),
        inactiveAfterDays: z.number().int().min(7).max(730).optional(),
        creditEligibilityMinOrders: z.number().int().min(0).max(50).optional(),
        creditEligibilityMinSpendPaise: z.number().int().min(0).optional(),
        maskContactForBasicStaff: z.boolean().optional(),
        auditSensitiveReads: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.manage', 'settings.manage']);
      const settings = await RetailerCustomerSettings.findOneAndUpdate(
        { shopId: actor.shopId },
        { $set: { ...req.body, updatedBy: actor.actorId }, $setOnInsert: { shopId: actor.shopId } },
        { upsert: true, new: true }
      );
      return ok(res, settings, 'Customer CRM settings updated');
    })
  );

  // Per-Customer Routes
  router.get(
    '/:customerId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const data = await getRetailerCustomerProfile(actor, String(req.params.customerId));
      return ok(res, data);
    })
  );

  router.get(
    '/:customerId/purchases',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const data = await getRetailerCustomerPurchases(actor, String(req.params.customerId), {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        paymentStatus: typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
        sortDir: typeof req.query.sortDir === 'string' ? req.query.sortDir : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/:customerId/orders',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const data = await getRetailerCustomerPurchases(actor, String(req.params.customerId), {
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/:customerId/payments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'finance.view']);
      const data = await listRetailerCustomerPayments(actor, {
        customerId: String(req.params.customerId),
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/:customerId/credit',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'khata.manage']);
      const data = await getRetailerCustomerCreditDetail(actor, String(req.params.customerId));
      return ok(res, data);
    })
  );

  router.get(
    '/:customerId/activity',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.view', 'customers.manage']);
      const events = await getRetailerCustomerActivity(actor, String(req.params.customerId));
      return ok(res, events);
    })
  );

  router.post(
    '/:customerId/credit-action',
    validate(
      z.object({
        action: z.enum(['approve_request', 'reject_request', 'configure_limit', 'suspend', 'reactivate', 'record_repayment']),
        requestId: z.string().optional(),
        creditLimitPaise: z.number().int().min(10000).optional(),
        durationDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).optional(),
        reason: z.string().max(400).optional(),
        repaymentAmountPaise: z.number().int().positive().optional(),
        paymentMethod: z.string().max(40).optional(),
        paymentReference: z.string().max(80).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['khata.manage']);
      if (!actor.canManageCredit) {
        throw new AppError(403, 'Not authorized to manage customer credit', 'FORBIDDEN_CREDIT');
      }
      const data = await decideCustomerCreditAction(actor, String(req.params.customerId), req.body);
      return ok(res, data, 'Customer credit updated');
    })
  );

  router.post(
    '/:customerId/notes',
    validate(z.object({ content: z.string().min(2).max(1500) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.manage']);
      const notes = await addCustomerInternalNote(actor, String(req.params.customerId), req.body.content);
      return ok(res, notes, 'Internal note added', 201);
    })
  );

  router.patch(
    '/:customerId/notes/:noteId',
    validate(z.object({ content: z.string().min(2).max(1500) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.manage']);
      const notes = await updateCustomerInternalNote(
        actor,
        String(req.params.customerId),
        String(req.params.noteId),
        req.body.content
      );
      return ok(res, notes, 'Internal note updated');
    })
  );

  router.delete(
    '/:customerId/notes/:noteId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.manage']);
      const notes = await deleteCustomerInternalNote(
        actor,
        String(req.params.customerId),
        String(req.params.noteId)
      );
      return ok(res, notes, 'Internal note deleted');
    })
  );

  router.put(
    '/:customerId/tags',
    validate(z.object({ tags: z.array(z.string().max(40)).max(15) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCustomerActor(req, ['customers.manage']);
      const tags = await updateCustomerTags(actor, String(req.params.customerId), req.body.tags);
      return ok(res, tags, 'Customer tags updated');
    })
  );

  return router;
}

export default createRetailerCustomersRouter;
