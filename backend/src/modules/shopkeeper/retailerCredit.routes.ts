import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { ShopkeeperCreditTransaction } from '../../models/Finance.js';
import { RetailerPermission } from '../../models/RetailerErp.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import {
  CreditActorContext,
  decideRetailerCreditRequest,
  disableOrUpdateCreditStatus,
  getAndUpdateCreditRolePermissions,
  getCreditCustomerDetail,
  getCreditLedgerEntries,
  getCreditNotifications,
  getCreditReportsSummary,
  getCustomerStatementForShop,
  getOrCreateCreditSettings,
  getRetailerCreditDashboard,
  grantCustomerCreditByLookup,
  listCreditCustomers,
  listOverdueObligations,
  listRetailerCreditRequests,
  listUpcomingDueObligations,
  postAuthorizedCreditAdjustment,
  recordRetailerManualRepayment,
  reverseCreditLedgerTransaction,
  sendDeduplicatedObligationReminder,
  updateCreditSettings,
  enableOrConfigureCustomerCredit,
} from '../../services/retailerCreditManagementService.js';
import { applyVerifiedCreditRepayment } from '../../services/retailerCreditService.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

async function resolveCreditActor(
  req: AuthenticatedRequest,
  requiredAny: RetailerPermission[]
): Promise<CreditActorContext> {
  const ctx = await resolveRetailerShopAccess(req.user!._id);
  const allowed = ctx.isOwner || requiredAny.some((p) => ctx.permissions.includes(p));
  if (!allowed) {
    throw new AppError(403, `Insufficient credit permissions (${requiredAny.join(' or ')} required)`, 'FORBIDDEN_PERMISSION');
  }
  return {
    actorId: req.user!._id,
    actorName: req.user!.fullName,
    actorRole: ctx.roleCode,
    shopId: ctx.shop._id,
    permissions: ctx.permissions,
    isOwner: ctx.isOwner,
  };
}

export function createRetailerCreditRouter() {
  const router = Router();
  router.use(requireRole('retail_shopkeeper', 'super_admin', 'admin'));

  // 1. Settings
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'settings.manage']);
      const settings = await getOrCreateCreditSettings(actor.shopId);
      return ok(res, settings);
    })
  );

  router.patch(
    '/settings',
    validate(
      z.object({
        enabled: z.boolean().optional(),
        allowNewTransactions: z.boolean().optional(),
        allowRepaymentWhenPaused: z.boolean().optional(),
        defaultCreditLimitPaise: z.number().int().min(10000).max(50000000).optional(),
        maximumCustomerOutstandingPaise: z.number().int().min(10000).max(50000000).optional(),
        maximumPortfolioOutstandingPaise: z.number().int().min(0).optional(),
        exposureWarningThresholdPct: z.number().min(10).max(100).optional(),
        defaultTenureDays: z.number().int().min(1).max(365).optional(),
        dueDateRule: z.enum(['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
        fixedCalendarDay: z.number().int().min(1).max(28).optional(),
        gracePeriodDays: z.number().int().min(0).max(60).optional(),
        approvalPolicy: z.enum(['auto_within_rules', 'retailer_approval_always']).optional(),
        requireApprovalForLimitIncrease: z.boolean().optional(),
        requireApprovalForExceptionalTxn: z.boolean().optional(),
        requireTermsAcceptance: z.boolean().optional(),
        creditPolicyText: z.string().max(800).optional(),
        allowPartialRepayment: z.boolean().optional(),
        allowCashRepayment: z.boolean().optional(),
        blockWhenOverdue: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'settings.manage']);
      const settings = await updateCreditSettings(actor, req.body);
      return ok(res, settings, 'Credit settings updated');
    })
  );

  // 2. Dashboard
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'credit.repayment.record']);
      const data = await getRetailerCreditDashboard(actor, {
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 3. Credit Requests, Customers & Limit Management
  router.get(
    '/requests',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'credit.approve']);
      const items = await listRetailerCreditRequests(
        actor,
        typeof req.query.status === 'string' ? req.query.status : 'all'
      );
      return ok(res, items);
    })
  );

  router.post(
    '/requests/:requestId/decide',
    validate(
      z.object({
        decision: z.enum(['approve', 'reject', 'request_info']),
        approvedLimitPaise: z.number().int().min(1000).max(50000000).optional(),
        durationDays: z.number().int().min(1).max(365).optional(),
        repaymentTerms: z.string().max(400).optional(),
        conditions: z.string().max(400).optional(),
        rejectionReason: z.string().max(400).optional(),
        notes: z.string().max(400).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.approve', 'khata.manage']);
      const result = await decideRetailerCreditRequest({
        actor,
        requestId: String(req.params.requestId),
        ...req.body,
      });
      return ok(res, result, `Credit request ${req.body.decision} processed`);
    })
  );

  router.post(
    '/grant',
    validate(
      z.object({
        customerId: z.string().optional(),
        customerMobile: z.string().regex(/^[6-9]\d{9}$/).optional(),
        customerEmail: z.string().email().optional(),
        creditLimitPaise: z.number().int().min(1000).max(50000000),
        durationDays: z.number().int().min(1).max(365).optional(),
        dueDateRule: z.enum(['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
        fixedCalendarDay: z.number().int().min(1).max(28).optional(),
        gracePeriodDays: z.number().int().min(0).max(60).optional(),
        maxOutstandingPaise: z.number().int().min(1000).optional(),
        approvalPolicy: z.enum(['auto_within_rules', 'retailer_approval_always']).optional(),
        requireTermsAcceptance: z.boolean().optional(),
        repaymentTerms: z.string().max(400).optional(),
        conditions: z.string().max(400).optional(),
        reason: z.string().max(400).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.approve', 'credit.limit.manage', 'khata.manage']);
      const acct = await grantCustomerCreditByLookup({
        actor,
        ...req.body,
      });
      return ok(res, acct, 'Customer credit facility granted', 201);
    })
  );

  router.get(
    '/customers',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'customers.view']);
      const data = await listCreditCustomers(actor, {
        filter: typeof req.query.filter === 'string' ? req.query.filter : 'all',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/customers/:customerId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'customers.view']);
      const detail = await getCreditCustomerDetail(actor, String(req.params.customerId));
      return ok(res, detail);
    })
  );

  router.get(
    '/customers/:customerId/statement',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const statement = await getCustomerStatementForShop(actor, String(req.params.customerId), {
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        typeFilter: typeof req.query.typeFilter === 'string' ? req.query.typeFilter : undefined,
      });
      return ok(res, statement);
    })
  );

  router.post(
    '/customers/:customerId/enable',
    validate(
      z.object({
        creditLimitPaise: z.number().int().min(1000).max(50000000),
        durationDays: z.number().int().min(1).max(365).optional(),
        dueDateRule: z.enum(['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
        fixedCalendarDay: z.number().int().min(1).max(28).optional(),
        gracePeriodDays: z.number().int().min(0).max(60).optional(),
        maxOutstandingPaise: z.number().int().min(1000).optional(),
        approvalPolicy: z.enum(['auto_within_rules', 'retailer_approval_always']).optional(),
        requireTermsAcceptance: z.boolean().optional(),
        repaymentTerms: z.string().max(400).optional(),
        conditions: z.string().max(400).optional(),
        reason: z.string().max(400).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.approve', 'credit.limit.manage', 'khata.manage']);
      const acct = await enableOrConfigureCustomerCredit({
        actor,
        customerId: String(req.params.customerId),
        ...req.body,
      });
      return ok(res, acct, 'Customer credit enabled', 201);
    })
  );

  router.post(
    '/customers/:customerId/disable',
    validate(z.object({ reason: z.string().max(400).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.limit.manage', 'khata.manage']);
      const acct = await disableOrUpdateCreditStatus({
        actor,
        customerId: String(req.params.customerId),
        action: 'disable',
        reason: req.body.reason,
      });
      return ok(res, acct, 'Customer new credit disabled (repayments remain permitted)');
    })
  );

  router.patch(
    '/customers/:customerId/limit',
    validate(
      z.object({
        creditLimitPaise: z.number().int().min(1000).max(50000000),
        durationDays: z.number().int().min(1).max(365).optional(),
        dueDateRule: z.enum(['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
        fixedCalendarDay: z.number().int().min(1).max(28).optional(),
        gracePeriodDays: z.number().int().min(0).max(60).optional(),
        maxOutstandingPaise: z.number().int().min(1000).optional(),
        requireTermsAcceptance: z.boolean().optional(),
        reason: z.string().max(400).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.limit.manage', 'khata.manage']);
      const acct = await enableOrConfigureCustomerCredit({
        actor,
        customerId: String(req.params.customerId),
        ...req.body,
      });
      return ok(res, acct, 'Customer credit limit updated');
    })
  );

  router.patch(
    '/customers/:customerId/status',
    validate(
      z.object({
        status: z.enum(['active', 'suspended']),
        reason: z.string().max(400).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.limit.manage', 'khata.manage']);
      const acct = await disableOrUpdateCreditStatus({
        actor,
        customerId: String(req.params.customerId),
        action: req.body.status === 'suspended' ? 'suspend' : 'reactivate',
        reason: req.body.reason,
      });
      return ok(res, acct, `Customer credit account ${req.body.status}`);
    })
  );

  // 4. Transactions & Adjustments
  router.get(
    '/transactions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const data = await getCreditLedgerEntries(actor, {
        customerId: typeof req.query.customerId === 'string' ? req.query.customerId : undefined,
        type: typeof req.query.type === 'string' ? req.query.type : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/transactions/:transactionId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const txn = await ShopkeeperCreditTransaction.findOne({
        $or: [
          ...(String(req.params.transactionId).match(/^[0-9a-fA-F]{24}$/) ? [{ _id: req.params.transactionId }] : []),
          { transactionRef: String(req.params.transactionId) },
        ],
        shopId: actor.shopId,
      })
        .populate('customerId', 'fullName mobile')
        .lean();
      if (!txn) throw new AppError(404, 'Credit transaction not found', 'NOT_FOUND');
      return ok(res, txn);
    })
  );

  router.post(
    '/transactions/:transactionId/reverse',
    validate(z.object({ reason: z.string().min(4).max(400) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.reverse']);
      const result = await reverseCreditLedgerTransaction({
        actor,
        transactionRefOrId: String(req.params.transactionId),
        reason: req.body.reason,
      });
      return ok(res, result, 'Credit transaction reversed with immutable entry');
    })
  );

  router.post(
    '/adjustments',
    validate(
      z.object({
        customerId: z.string().min(1),
        adjustmentType: z.enum(['CREDIT_ADJUSTMENT', 'DEBIT_ADJUSTMENT']),
        amountPaise: z.number().int().positive(),
        reason: z.string().min(4).max(400),
        idempotencyKey: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.adjust']);
      const result = await postAuthorizedCreditAdjustment({
        actor,
        ...req.body,
      });
      return ok(res, result, 'Credit adjustment posted', 201);
    })
  );

  // 5. Repayments
  router.post(
    '/repayments',
    validate(
      z.object({
        customerId: z.string().min(1),
        amountPaise: z.number().int().positive(),
        paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'gateway', 'card', 'netbanking']).default('cash'),
        paymentReference: z.string().min(3).max(80).optional(),
        notes: z.string().max(400).optional(),
        idempotencyKey: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.repayment.record', 'khata.manage']);
      const result = await recordRetailerManualRepayment({
        actor,
        customerId: req.body.customerId,
        amountPaise: req.body.amountPaise,
        paymentMethod: req.body.paymentMethod,
        paymentReference: req.body.paymentReference || generateRef('REP'),
        notes: req.body.notes,
        idempotencyKey: req.body.idempotencyKey,
      });
      return ok(res, result, 'Repayment recorded & ledger updated', 201);
    })
  );

  router.get(
    '/repayments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'credit.repayment.record']);
      const filter: Record<string, unknown> = {
        shopId: actor.shopId,
        type: { $in: ['repayment', 'partial_repayment', 'full_repayment', 'REPAYMENT', 'REPAYMENT_REVERSAL'] },
      };
      if (typeof req.query.customerId === 'string' && req.query.customerId.match(/^[0-9a-fA-F]{24}$/)) {
        filter.customerId = req.query.customerId;
      }
      if (typeof req.query.verificationStatus === 'string' && req.query.verificationStatus !== 'all') {
        filter.verificationStatus = req.query.verificationStatus;
      }
      if (typeof req.query.paymentMethod === 'string' && req.query.paymentMethod !== 'all') {
        filter.paymentMethod = req.query.paymentMethod;
      }
      const items = await ShopkeeperCreditTransaction.find(filter)
        .populate('customerId', 'fullName mobile')
        .populate('createdBy', 'fullName')
        .sort({ createdAt: -1 })
        .limit(120)
        .lean();
      return ok(res, items);
    })
  );

  router.get(
    '/repayments/:repaymentId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'credit.repayment.record']);
      const txn = await ShopkeeperCreditTransaction.findOne({
        $or: [
          ...(String(req.params.repaymentId).match(/^[0-9a-fA-F]{24}$/) ? [{ _id: req.params.repaymentId }] : []),
          { transactionRef: String(req.params.repaymentId) },
        ],
        shopId: actor.shopId,
      })
        .populate('customerId', 'fullName mobile')
        .populate('createdBy', 'fullName')
        .lean();
      if (!txn) throw new AppError(404, 'Repayment record not found', 'NOT_FOUND');
      return ok(res, txn);
    })
  );

  router.post(
    '/repayments/:repaymentId/verify',
    validate(z.object({ action: z.enum(['confirm', 'reject']).default('confirm'), notes: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.repayment.record', 'khata.manage']);
      const pendingTxn = await ShopkeeperCreditTransaction.findOne({
        $or: [
          ...(String(req.params.repaymentId).match(/^[0-9a-fA-F]{24}$/) ? [{ _id: req.params.repaymentId }] : []),
          { transactionRef: String(req.params.repaymentId) },
        ],
        shopId: actor.shopId,
      });
      if (!pendingTxn) throw new AppError(404, 'Pending repayment not found', 'NOT_FOUND');
      if (pendingTxn.verificationStatus !== 'pending_verification') {
        throw new AppError(409, `Repayment already ${pendingTxn.verificationStatus}`, 'ALREADY_PROCESSED');
      }
      if (req.body.action === 'reject') {
        pendingTxn.verificationStatus = 'rejected';
        pendingTxn.verifiedBy = actor.actorId;
        pendingTxn.verifiedAt = new Date();
        pendingTxn.notes = req.body.notes || 'Repayment rejected after verification';
        await pendingTxn.save();
        return ok(res, pendingTxn, 'Repayment rejected');
      }
      pendingTxn.verificationStatus = 'verified';
      pendingTxn.verifiedBy = actor.actorId;
      pendingTxn.verifiedAt = new Date();
      await pendingTxn.save();
      const result = await applyVerifiedCreditRepayment({
        accountId: pendingTxn.accountId,
        amountPaise: pendingTxn.amountPaise,
        paymentMethod: pendingTxn.paymentMethod || 'cash',
        paymentReference: `${pendingTxn.transactionRef}-VER`,
        actorId: actor.actorId,
        actorRole: 'retail_shopkeeper',
        notes: req.body.notes || `Verified repayment (${pendingTxn.transactionRef})`,
        idempotencyKey: `ver_${pendingTxn.transactionRef}`,
      });
      return ok(res, result, 'Repayment verified & posted');
    })
  );

  router.post(
    '/repayments/:repaymentId/reverse',
    validate(z.object({ reason: z.string().min(4).max(400) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['credit.reverse']);
      const result = await reverseCreditLedgerTransaction({
        actor,
        transactionRefOrId: String(req.params.repaymentId),
        reason: req.body.reason,
      });
      return ok(res, result, 'Repayment reversed cleanly');
    })
  );

  // 6. Outstanding, Upcoming Due, Overdue, Ledger, Reports, Notifications, Permissions
  router.get(
    '/outstanding',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const data = await listCreditCustomers(actor, {
        filter: typeof req.query.filter === 'string' ? req.query.filter : 'outstanding',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'outstanding',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/upcoming-due',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const items = await listUpcomingDueObligations(actor, {
        filter: typeof req.query.filter === 'string' ? req.query.filter : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, items);
    })
  );

  router.post(
    '/upcoming-due/:obligationId/remind',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'credit.repayment.record']);
      const ob = await sendDeduplicatedObligationReminder(actor, String(req.params.obligationId));
      return ok(res, ob, 'Payment reminder dispatched');
    })
  );

  router.get(
    '/overdue',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const items = await listOverdueObligations(
        actor,
        typeof req.query.bucket === 'string' ? req.query.bucket : undefined
      );
      return ok(res, items);
    })
  );

  router.get(
    '/ledger',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const data = await getCreditLedgerEntries(actor, {
        customerId: typeof req.query.customerId === 'string' ? req.query.customerId : undefined,
        type: typeof req.query.type === 'string' ? req.query.type : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 30,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view', 'reports.view']);
      const data = await getCreditReportsSummary(actor, {
        datePreset: typeof req.query.datePreset === 'string' ? req.query.datePreset : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  router.get(
    '/notifications',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'finance.view']);
      const data = await getCreditNotifications(actor);
      return ok(res, data);
    })
  );

  router.get(
    '/permissions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['khata.manage', 'staff.manage', 'settings.manage']);
      const roles = await getAndUpdateCreditRolePermissions(actor);
      return ok(res, roles);
    })
  );

  router.patch(
    '/permissions',
    validate(
      z.object({
        roles: z.array(z.object({ roleCode: z.string().min(1), permissions: z.array(z.string()) })),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = await resolveCreditActor(req, ['staff.manage', 'settings.manage', 'khata.manage']);
      const roles = await getAndUpdateCreditRolePermissions(actor, req.body.roles);
      return ok(res, roles, 'Credit role permissions updated');
    })
  );

  return router;
}

export default createRetailerCreditRouter;
