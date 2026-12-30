import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BusinessProfile } from '../../models/Business.js';
import {
  CreditAdjustment,
  CreditAuditLog,
  CreditLimitHistory,
  CreditRequest,
  SupplierCreditReminder,
  SupplierCreditRepayment,
  SupplierCreditStatement,
} from '../../models/CreditManagement.js';
import { SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { Notification } from '../../models/Platform.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { recordRetailerActivity } from '../../services/retailerCrmService.js';
import {
  computeCreditDueDate,
  creditSupplierCreditAtomic,
  debitSupplierCreditAtomic,
  getEffectiveCreditCap,
  recordCreditAudit,
  reverseSupplierCreditRepaymentAtomic,
} from '../../services/supplierCreditService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

const REPAYMENT_TXN_TYPES = ['repayment', 'partial_repayment', 'full_repayment'];
const CREDIT_REDUCTION_TYPES = ['credit_adjustment', 'credit_note', 'reversal', 'refund_adjustment'];
const DEBIT_TYPES = ['credit_sale', 'debit_adjustment'];

function summarizeLedgerTransactions(
  txns: Array<{ type: string; amountPaise: number; transactionStatus?: string }>
) {
  const valid = txns.filter((t) => t.transactionStatus !== 'rejected');
  const salesPaise = valid.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + (t.amountPaise || 0), 0);
  const debitAdjPaise = valid.filter((t) => t.type === 'debit_adjustment').reduce((s, t) => s + (t.amountPaise || 0), 0);
  const repaymentsPaise = valid.filter((t) => REPAYMENT_TXN_TYPES.includes(t.type)).reduce((s, t) => s + (t.amountPaise || 0), 0);
  const creditAdjPaise = valid.filter((t) => CREDIT_REDUCTION_TYPES.includes(t.type)).reduce((s, t) => s + (t.amountPaise || 0), 0);
  const reconciledBalancePaise = Math.max(0, salesPaise + debitAdjPaise - repaymentsPaise - creditAdjPaise);
  return {
    salesPaise,
    debitAdjPaise,
    repaymentsPaise,
    creditAdjPaise,
    reconciledBalancePaise,
  };
}

function enrichAccountRow(
  acct: {
    _id: Types.ObjectId;
    buyerId: unknown;
    creditLimitPaise: number;
    outstandingPaise: number;
    maxOutstandingPaise?: number;
    durationDays: number;
    creditPeriodDays?: number;
    dueDateRule?: string;
    eligibilityStatus?: string;
    specialConditions?: string;
    status: string;
    nextDueDate?: Date;
    lastRepaymentAt?: Date;
    lastRepaymentPaise?: number;
    totalCreditIssuedPaise?: number;
    totalRepaidPaise?: number;
    createdAt?: Date;
  },
  relMap: Map<string, { _id: Types.ObjectId; businessName?: string; mobile?: string; gstin?: string; city?: string; status?: string }>,
  wsMaxOutstanding?: number,
  now = new Date()
) {
  const buyerObj = acct.buyerId as { _id?: Types.ObjectId; fullName?: string; mobile?: string; email?: string } | undefined;
  const bId = buyerObj?._id ? String(buyerObj._id) : String(acct.buyerId);
  const rel = relMap.get(bId);
  const cap = getEffectiveCreditCap(acct, wsMaxOutstanding);
  const availableCreditPaise = acct.status === 'active' ? Math.max(0, cap - (acct.outstandingPaise || 0)) : 0;
  const dueTs = acct.nextDueDate ? new Date(acct.nextDueDate).getTime() : null;
  const isOverdue = (acct.outstandingPaise || 0) > 0 && dueTs !== null && dueTs < now.getTime();
  const daysOverdue = isOverdue && dueTs ? Math.max(1, Math.floor((now.getTime() - dueTs) / 86400000)) : 0;
  const daysToDue = !isOverdue && (acct.outstandingPaise || 0) > 0 && dueTs ? Math.max(0, Math.ceil((dueTs - now.getTime()) / 86400000)) : null;
  const utilizationPct = acct.creditLimitPaise > 0 ? Math.round(((acct.outstandingPaise || 0) / acct.creditLimitPaise) * 100) : 0;

  return {
    ...acct,
    buyerId: bId,
    retailerRelId: rel?._id ? String(rel._id) : null,
    retailerName: buyerObj?.fullName || rel?.businessName || 'Retailer',
    businessName: rel?.businessName || buyerObj?.fullName || 'Retailer Business',
    mobile: buyerObj?.mobile || rel?.mobile || '',
    email: buyerObj?.email || '',
    gstin: rel?.gstin || '',
    city: rel?.city || '',
    retailerStatus: rel?.status || 'active',
    effectiveCapPaise: cap,
    availableCreditPaise,
    isOverdue,
    daysOverdue,
    daysToDue,
    utilizationPct,
  };
}

// 1. Live Credit Dashboard (15 DB KPIs + Multi-Filters + CSV/XLSX Export)
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();

    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const buyerFilter = req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId)) ? String(req.query.buyerId) : '';
    const statusFilter = req.query.status ? String(req.query.status).trim() : 'all';
    const dueStatusFilter = req.query.dueStatus ? String(req.query.dueStatus).trim() : 'all';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;

    const txnFilter: Record<string, unknown> = { wholesalerId: w._id };
    if (buyerFilter) txnFilter.buyerId = new Types.ObjectId(buyerFilter);
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      txnFilter.createdAt = { $gte: fromDate, ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}) };
    } else if (toDate && !Number.isNaN(toDate.getTime())) {
      txnFilter.createdAt = { $lte: toDate };
    }

    const [accountsRaw, rels, txns, requests, repaymentsAll] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id, ...(buyerFilter ? { buyerId: new Types.ObjectId(buyerFilter) } : {}) })
        .populate('buyerId', 'fullName mobile email')
        .sort({ updatedAt: -1 })
        .lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile gstin city status').lean(),
      SupplierCreditTransaction.find(txnFilter).sort({ createdAt: -1 }).lean(),
      CreditRequest.find({ creditSystem: 'retailer_wholesaler', wholesalerId: w._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditRepayment.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).limit(200).lean(),
    ]);

    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const wsMax = w.creditSettings?.maxOutstandingPaise;
    let enrichedAccounts = accountsRaw.map((a) => enrichAccountRow(a, relMap, wsMax, now));

    // KPI computations from real database records + verified repayments/adjustments
    const activeAccounts = enrichedAccounts.filter((a) => a.status === 'active');
    const totalCreditIssuedPaise = activeAccounts.reduce((s, a) => s + (a.creditLimitPaise || 0), 0);
    const totalOutstandingPaise = enrichedAccounts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const availableCreditCapacityPaise = activeAccounts.reduce((s, a) => s + a.availableCreditPaise, 0);
    const overdueAmountPaise = enrichedAccounts.filter((a) => a.isOverdue).reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const upcomingRepaymentsPaise = Math.max(0, totalOutstandingPaise - overdueAmountPaise);
    const summaryTotals = summarizeLedgerTransactions(txns);

    const pendingRequestsCount =
      requests.filter((r) => ['submitted', 'pending_review', 'under_review'].includes(r.status)).length +
      accountsRaw.filter((a) => a.status === 'pending' && !requests.some((r) => String(r.accountId) === String(a._id))).length;
    const approvedRequestsCount =
      requests.filter((r) => ['approved', 'partially_approved'].includes(r.status)).length +
      accountsRaw.filter((a) => a.status === 'active' && !requests.some((r) => String(r.accountId) === String(a._id))).length;
    const rejectedRequestsCount =
      requests.filter((r) => r.status === 'rejected').length +
      accountsRaw.filter((a) => a.status === 'rejected' && !requests.some((r) => String(r.accountId) === String(a._id))).length;

    const kpis = {
      totalCreditIssuedPaise,
      totalOutstandingPaise,
      availableCreditCapacityPaise,
      amountCollectedPaise: summaryTotals.repaymentsPaise,
      upcomingRepaymentsPaise,
      overdueAmountPaise,
      totalCreditRetailers: enrichedAccounts.length,
      activeCreditAccounts: activeAccounts.length,
      pendingCreditRequests: pendingRequestsCount,
      approvedCreditRequests: approvedRequestsCount,
      rejectedCreditRequests: rejectedRequestsCount,
      retailersNearCreditLimit: activeAccounts.filter((a) => a.utilizationPct >= 80 && a.utilizationPct <= 100).length,
      retailersExceedingCreditLimit: enrichedAccounts.filter((a) => (a.outstandingPaise || 0) > (a.creditLimitPaise || 0)).length,
      totalCreditSalesPaise: summaryTotals.salesPaise,
      totalRepaymentsReceivedPaise: summaryTotals.repaymentsPaise,
      pendingRepaymentVerificationCount: repaymentsAll.filter((r) => r.verificationStatus === 'pending_verification').length,
    };

    if (statusFilter !== 'all') {
      enrichedAccounts = enrichedAccounts.filter((a) => a.status === statusFilter);
    }
    if (dueStatusFilter === 'overdue') {
      enrichedAccounts = enrichedAccounts.filter((a) => a.isOverdue);
    } else if (dueStatusFilter === 'upcoming') {
      enrichedAccounts = enrichedAccounts.filter((a) => (a.outstandingPaise || 0) > 0 && !a.isOverdue);
    }
    if (search) {
      enrichedAccounts = enrichedAccounts.filter(
        (a) =>
          a.retailerName.toLowerCase().includes(search) ||
          a.businessName.toLowerCase().includes(search) ||
          a.mobile.includes(search)
      );
    }

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = ['Business Name', 'Retailer Name', 'Mobile', 'Status', 'Credit Limit (INR)', 'Outstanding (INR)', 'Available Credit (INR)', 'Utilization %', 'Next Due Date', 'Days Overdue'];
      const rows = enrichedAccounts.map((a) => [
        a.businessName,
        a.retailerName,
        a.mobile,
        a.status,
        (a.creditLimitPaise / 100).toFixed(2),
        (a.outstandingPaise / 100).toFixed(2),
        (a.availableCreditPaise / 100).toFixed(2),
        String(a.utilizationPct),
        a.nextDueDate ? new Date(a.nextDueDate).toISOString().slice(0, 10) : '—',
        String(a.daysOverdue),
      ]);
      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Wholesaler Credit Accounts', summaryRows: [['Total Outstanding (INR)', (totalOutstandingPaise / 100).toFixed(2)]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-credit-accounts.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-credit-accounts.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, {
      kpis,
      accounts: enrichedAccounts,
      settings: w.creditSettings || {},
      supplierCreditEnabled: w.supplierCreditEnabled,
      retailersMeta: rels,
    });
  })
);

// 2. Credit Policy & Settings
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const logs = await CreditAuditLog.find({ creditSystem: 'retailer_wholesaler' })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    return ok(res, {
      supplierCreditEnabled: actor.wholesaler.supplierCreditEnabled,
      creditSettings: actor.wholesaler.creditSettings || {},
      auditLogs: logs,
    });
  })
);

router.patch(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      supplierCreditEnabled: z.boolean().optional(),
      defaultCreditLimitPaise: z.number().int().min(0).optional(),
      defaultTenureDays: z.number().int().min(1).max(365).optional(),
      defaultDueDateRule: z.enum(['net_days', 'end_of_month', 'fixed_cycle']).optional(),
      maxOutstandingPaise: z.number().int().min(0).optional(),
      minPurchaseForCreditPaise: z.number().int().min(0).optional(),
      maxCreditPerOrderPaise: z.number().int().min(0).optional(),
      creditEligibilityPolicy: z.enum(['all_approved_retailers', 'gst_verified_only', 'custom_whitelist']).optional(),
      requireApproval: z.boolean().optional(),
      reminderCooldownHours: z.number().int().min(1).max(168).optional(),
      terms: z.string().max(1000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const prevEnabled = w.supplierCreditEnabled;
    if (typeof req.body.supplierCreditEnabled === 'boolean') {
      w.supplierCreditEnabled = req.body.supplierCreditEnabled;
    }
    const cur = w.creditSettings || {};
    w.creditSettings = {
      defaultCreditLimitPaise: req.body.defaultCreditLimitPaise ?? cur.defaultCreditLimitPaise ?? 10000000,
      defaultTenureDays: req.body.defaultTenureDays ?? cur.defaultTenureDays ?? 30,
      defaultDueDateRule: req.body.defaultDueDateRule ?? cur.defaultDueDateRule ?? 'net_days',
      maxOutstandingPaise: req.body.maxOutstandingPaise ?? cur.maxOutstandingPaise ?? 50000000,
      minPurchaseForCreditPaise: req.body.minPurchaseForCreditPaise ?? cur.minPurchaseForCreditPaise ?? 0,
      maxCreditPerOrderPaise: req.body.maxCreditPerOrderPaise ?? cur.maxCreditPerOrderPaise ?? 0,
      creditEligibilityPolicy: req.body.creditEligibilityPolicy ?? cur.creditEligibilityPolicy ?? 'all_approved_retailers',
      requireApproval: req.body.requireApproval ?? cur.requireApproval ?? true,
      reminderCooldownHours: req.body.reminderCooldownHours ?? cur.reminderCooldownHours ?? 24,
      terms: req.body.terms ?? cur.terms ?? 'Standard B2B net credit settlement terms',
    };
    await w.save();

    await recordCreditAudit({
      action: 'CREDIT_POLICY_UPDATED',
      entityType: 'Wholesaler',
      entityId: String(w._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Credit policy updated (enabled=${w.supplierCreditEnabled}, defaultLimit=₹${((w.creditSettings.defaultCreditLimitPaise || 0) / 100).toFixed(0)}, tenure=${w.creditSettings.defaultTenureDays}d)`,
      metadata: { ...req.body },
    });

    if (prevEnabled && !w.supplierCreditEnabled) {
      await publishDomainEvent({
        eventType: 'credit.facility.disabled',
        aggregateType: 'Wholesaler',
        aggregateId: String(w._id),
        targetUserIds: [String(w.ownerId)],
        payload: { wholesalerId: String(w._id), supplierCreditEnabled: false },
      }).catch(() => {});
    }

    return ok(res, { supplierCreditEnabled: w.supplierCreditEnabled, creditSettings: w.creditSettings }, 'Credit policy saved');
  })
);

// 3. Retailer Credit Accounts Directory & Detailed Profile
router.get(
  '/accounts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const status = req.query.status ? String(req.query.status) : 'all';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    const [accounts, rels] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').sort({ updatedAt: -1 }).lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile gstin city status').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    let list = accounts.map((a) => enrichAccountRow(a, relMap, w.creditSettings?.maxOutstandingPaise));

    if (status !== 'all') list = list.filter((a) => a.status === status);
    if (search) {
      list = list.filter(
        (a) => a.retailerName.toLowerCase().includes(search) || a.businessName.toLowerCase().includes(search) || a.mobile.includes(search)
      );
    }
    return ok(res, list);
  })
);

router.get(
  '/accounts/:retailerId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const paramId = String(req.params.retailerId);
    if (!Types.ObjectId.isValid(paramId)) throw new AppError(400, 'Invalid ID', 'INVALID_ID');

    const acct = await SupplierCreditAccount.findOne({
      wholesalerId: w._id,
      $or: [{ _id: paramId }, { buyerId: paramId }],
    })
      .populate('buyerId', 'fullName mobile email status')
      .lean();
    if (!acct) throw new AppError(404, 'Retailer credit account not found', 'NOT_FOUND');

    const buyerObj = acct.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string; status?: string };
    const bId = buyerObj?._id || acct.buyerId;

    const [rel, bp, txns, repayments, adjustments, reminders, limitLogs, orders] = await Promise.all([
      RetailerRelationship.findOne({ wholesalerId: w._id, buyerId: bId }).lean(),
      BusinessProfile.findOne({ userId: bId }).lean(),
      SupplierCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditRepayment.find({ accountId: acct._id }).sort({ createdAt: -1 }).lean(),
      CreditAdjustment.find({ accountId: acct._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditReminder.find({ accountId: acct._id }).sort({ sentAt: -1 }).limit(30).lean(),
      CreditLimitHistory.find({ creditSystem: 'retailer_wholesaler', accountId: acct._id }).sort({ createdAt: -1 }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id, buyerId: bId, paymentMode: 'supplier_credit' })
        .select('orderNumber status totalPaise paymentStatus invoiceNumber createdAt')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);

    const relMap = new Map(rel ? [[String(bId), rel]] : []);
    const enriched = enrichAccountRow(acct, relMap, w.creditSettings?.maxOutstandingPaise);
    const ledgerSummary = summarizeLedgerTransactions(txns);

    return ok(res, {
      account: {
        ...enriched,
        address: rel?.address || bp?.businessAddress || '',
        pincode: rel?.pincode || bp?.pincode || '',
        gstin: rel?.gstin || bp?.gstin || '',
      },
      ledgerSummary,
      transactions: txns,
      repayments,
      adjustments,
      reminders,
      limitHistory: limitLogs,
      creditOrders: orders,
    });
  })
);

router.patch(
  '/accounts/:id/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0).optional(),
      durationDays: z.number().int().min(1).max(365).optional(),
      creditPeriodDays: z.number().int().min(1).max(365).optional(),
      maxOutstandingPaise: z.number().int().min(0).optional(),
      dueDateRule: z.enum(['net_days', 'end_of_month', 'fixed_cycle']).optional(),
      eligibilityStatus: z.enum(['eligible', 'restricted', 'under_review', 'suspended']).optional(),
      specialConditions: z.string().max(400).optional(),
      enabled: z.boolean().optional(),
      reason: z.string().trim().max(300).default('Retailer credit settings updated'),
      expiresAt: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.id, wholesalerId: w._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const prevLimit = acct.creditLimitPaise;
    const prevStatus = acct.status;

    if (typeof req.body.creditLimitPaise === 'number') acct.creditLimitPaise = req.body.creditLimitPaise;
    if (typeof req.body.durationDays === 'number') acct.durationDays = req.body.durationDays;
    if (typeof req.body.creditPeriodDays === 'number') acct.creditPeriodDays = req.body.creditPeriodDays;
    if (typeof req.body.maxOutstandingPaise === 'number') acct.maxOutstandingPaise = req.body.maxOutstandingPaise;
    if (req.body.dueDateRule) acct.dueDateRule = req.body.dueDateRule;
    if (req.body.eligibilityStatus) acct.eligibilityStatus = req.body.eligibilityStatus;
    if (typeof req.body.specialConditions === 'string') acct.specialConditions = req.body.specialConditions;
    if (req.body.expiresAt) acct.expiresAt = new Date(req.body.expiresAt);
    if (typeof req.body.enabled === 'boolean') {
      acct.status = req.body.enabled ? 'active' : 'blocked'; // NOTE: outstandingPaise never erased
      if (!req.body.enabled) {
        acct.disabledAt = new Date();
        acct.disabledReason = req.body.reason;
      }
    }
    if (typeof req.body.creditLimitPaise === 'number' && req.body.creditLimitPaise !== prevLimit) {
      acct.limitHistory = acct.limitHistory || [];
      acct.limitHistory.push({
        previousLimitPaise: prevLimit,
        newLimitPaise: req.body.creditLimitPaise,
        effectiveFrom: new Date(),
        expiresAt: acct.expiresAt,
        reason: req.body.reason,
        assignedBy: actor.actorId,
        assignedByName: actor.actorName,
        timestamp: new Date(),
      });
      await CreditLimitHistory.create({
        creditSystem: 'retailer_wholesaler',
        accountId: acct._id,
        previousLimitPaise: prevLimit,
        newLimitPaise: req.body.creditLimitPaise,
        previousStatus: prevStatus,
        newStatus: acct.status,
        reason: req.body.reason,
        changedBy: actor.actorId,
        changedByName: actor.actorName,
      });
    }
    await acct.save();

    await recordCreditAudit({
      action: 'RETAILER_CREDIT_SETTINGS_UPDATED',
      entityType: 'SupplierCreditAccount',
      entityId: String(acct._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `${req.body.reason} (limit=₹${(acct.creditLimitPaise / 100).toFixed(0)}, status=${acct.status})`,
      metadata: { ...req.body, outstandingPreservedPaise: acct.outstandingPaise },
    });

    await Promise.all([
      publishDomainEvent({
        eventType: req.body.enabled === false ? 'credit.facility.disabled' : 'credit.limit.updated',
        aggregateType: 'SupplierCreditAccount',
        aggregateId: String(acct._id),
        targetUserIds: [String(acct.buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), accountId: String(acct._id), creditLimitPaise: acct.creditLimitPaise, status: acct.status },
      }),
      ...(typeof req.body.creditLimitPaise === 'number' && req.body.creditLimitPaise !== prevLimit
        ? [
            publishDomainEvent({
              eventType: 'wholesaler-credit:limit-updated',
              aggregateType: 'SupplierCreditAccount',
              aggregateId: String(acct._id),
              targetUserIds: [String(acct.buyerId), String(w.ownerId)],
              payload: { wholesalerId: String(w._id), accountId: String(acct._id), previousLimitPaise: prevLimit, newLimitPaise: acct.creditLimitPaise },
            }),
          ]
        : []),
      ...(typeof req.body.enabled === 'boolean'
        ? [
            publishDomainEvent({
              eventType: req.body.enabled ? 'wholesaler-credit:account-reactivated' : 'wholesaler-credit:account-suspended',
              aggregateType: 'SupplierCreditAccount',
              aggregateId: String(acct._id),
              targetUserIds: [String(acct.buyerId), String(w.ownerId)],
              payload: { wholesalerId: String(w._id), accountId: String(acct._id), status: acct.status },
            }),
          ]
        : []),
    ]).catch(() => {});

    return ok(res, acct, 'Retailer credit settings updated (existing outstanding preserved)');
  })
);

// 4. Credit Requests Workflow (Submitted -> Pending Review -> Under Review -> Approved / Rejected)
router.get(
  '/requests',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const statusFilter = req.query.status ? String(req.query.status) : 'all';

    const [requests, accounts, rels, orders] = await Promise.all([
      CreditRequest.find({ creditSystem: 'retailer_wholesaler', wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').sort({ createdAt: -1 }).lean(),
      SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile city status').lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id }).select('buyerId totalPaise paymentStatus').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const acctMap = new Map(accounts.map((a) => [String(a.buyerId?._id || a.buyerId), a]));

    const mappedFromCr = requests.map((cr) => {
      const bObj = cr.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = bObj?._id ? String(bObj._id) : String(cr.buyerId || '');
      const rel = relMap.get(bId);
      const acct = acctMap.get(bId);
      const bOrders = orders.filter((o) => String(o.buyerId) === bId);
      return {
        ...cr,
        buyerId: bId,
        retailerName: bObj?.fullName || cr.retailerName || 'Retailer',
        businessName: rel?.businessName || cr.retailerName || bObj?.fullName || 'Retailer Business',
        mobile: bObj?.mobile || rel?.mobile || '',
        existingOutstandingPaise: acct?.outstandingPaise || 0,
        currentAccountStatus: acct?.status || 'pending',
        purchaseCount: bOrders.length,
        totalPurchaseVolumePaise: bOrders.reduce((s, o) => s + (o.totalPaise || 0), 0),
      };
    });

    // Also surface any legacy pending/rejected SupplierCreditAccount lacking a CreditRequest doc
    const syntheticLegacy = accounts
      .filter((a) => !requests.some((r) => String(r.accountId) === String(a._id)))
      .filter((a) => ['pending', 'rejected'].includes(a.status))
      .map((a) => {
        const bObj = a.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
        const bId = bObj?._id ? String(bObj._id) : String(a.buyerId);
        const rel = relMap.get(bId);
        return {
          _id: String(a._id),
          accountId: String(a._id),
          requestNumber: `LEGACY-${String(a._id).slice(-6).toUpperCase()}`,
          buyerId: bId,
          retailerName: bObj?.fullName || 'Retailer',
          businessName: rel?.businessName || bObj?.fullName || 'Retailer Business',
          mobile: bObj?.mobile || rel?.mobile || '',
          requestedLimitPaise: a.creditLimitPaise,
          approvedLimitPaise: a.status === 'active' ? a.creditLimitPaise : 0,
          requestedTenureDays: a.durationDays,
          businessReason: 'Supplier credit application',
          status: a.status === 'pending' ? 'pending_review' : 'rejected',
          existingOutstandingPaise: a.outstandingPaise,
          currentAccountStatus: a.status,
          purchaseCount: orders.filter((o) => String(o.buyerId) === bId).length,
          totalPurchaseVolumePaise: orders.filter((o) => String(o.buyerId) === bId).reduce((s, o) => s + (o.totalPaise || 0), 0),
          createdAt: (a as { createdAt?: Date }).createdAt,
        };
      });

    let combined = [...mappedFromCr, ...syntheticLegacy];
    if (statusFilter === 'pending') {
      combined = combined.filter((r) => ['submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(r.status));
    } else if (statusFilter === 'approved') {
      combined = combined.filter((r) => ['approved', 'partially_approved'].includes(r.status));
    } else if (statusFilter === 'rejected') {
      combined = combined.filter((r) => r.status === 'rejected');
    }
    return ok(res, combined);
  })
);

router.post(
  '/requests/:id/review',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ status: z.enum(['pending_review', 'under_review']), note: z.string().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const cr = await CreditRequest.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!cr) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
    cr.status = req.body.status;
    if (req.body.note) cr.requestedDocsNote = req.body.note;
    cr.approvalHistory.push({ status: req.body.status, actorId: actor.actorId, actorName: actor.actorName, note: req.body.note || 'Under review', timestamp: new Date() });
    await cr.save();
    await publishDomainEvent({
      eventType: 'credit.request.updated',
      aggregateType: 'CreditRequest',
      aggregateId: String(cr._id),
      targetUserIds: [String(cr.buyerId || ''), String(actor.wholesaler.ownerId)],
      payload: { requestId: String(cr._id), status: cr.status },
    }).catch(() => {});
    return ok(res, cr, 'Credit request marked under review');
  })
);

router.post(
  '/requests/:id/request-info',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ note: z.string().trim().min(4).max(500) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const cr = await CreditRequest.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!cr) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
    cr.status = 'additional_info_required';
    cr.requestedDocsNote = req.body.note;
    cr.approvalHistory.push({
      status: 'additional_info_required',
      actorId: actor.actorId,
      actorName: actor.actorName,
      note: req.body.note,
      timestamp: new Date(),
    });
    await cr.save();

    await Promise.all([
      notificationService.dispatch({
        userId: String(cr.buyerId),
        event: 'SUPPLIER_CREDIT_INFO_REQUESTED',
        title: `Additional Information Required (${cr.requestNumber})`,
        message: `${actor.wholesaler.companyName} requested: ${req.body.note}`,
        metadata: { requestId: String(cr._id), requestNumber: cr.requestNumber },
      }),
      publishDomainEvent({
        eventType: 'wholesaler-credit:additional-info-requested',
        aggregateType: 'CreditRequest',
        aggregateId: String(cr._id),
        targetUserIds: [String(cr.buyerId || ''), String(actor.wholesaler.ownerId)],
        payload: { requestId: String(cr._id), requestNumber: cr.requestNumber, note: req.body.note },
      }),
    ]).catch(() => {});

    return ok(res, cr, 'Additional information request sent to retailer');
  })
);

router.post(
  '/requests/:id/approve',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      approvedLimitPaise: z.number().int().positive(),
      creditPeriodDays: z.number().int().min(1).max(365).default(30),
      dueDateRule: z.enum(['net_days', 'end_of_month', 'fixed_cycle']).default('net_days'),
      specialConditions: z.string().max(400).optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const id = String(req.params.id);
    const cr = await CreditRequest.findOne({ _id: id, wholesalerId: w._id });
    const acct = cr
      ? await SupplierCreditAccount.findOne({
          wholesalerId: w._id,
          ...(cr.accountId ? { _id: cr.accountId } : { buyerId: cr.buyerId }),
        })
      : await SupplierCreditAccount.findOne({ _id: id, wholesalerId: w._id });

    if (!cr && !acct) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');

    const buyerId = (cr?.buyerId || acct?.buyerId)!;
    const prevLimit = acct?.creditLimitPaise || 0;
    const targetAcct =
      acct ||
      new SupplierCreditAccount({
        wholesalerId: w._id,
        buyerId,
      });

    if (!targetAcct.accountNumber) targetAcct.accountNumber = generateRef('WCA');
    targetAcct.creditLimitPaise = req.body.approvedLimitPaise;
    targetAcct.durationDays = req.body.creditPeriodDays;
    targetAcct.creditPeriodDays = req.body.creditPeriodDays;
    targetAcct.dueDateRule = req.body.dueDateRule;
    targetAcct.eligibilityStatus = 'eligible';
    if (req.body.specialConditions) targetAcct.specialConditions = req.body.specialConditions;
    targetAcct.status = 'active';
    targetAcct.approvedBy = actor.actorId;
    targetAcct.approvedAt = new Date();
    targetAcct.termsAccepted = true;
    targetAcct.termsAcceptedAt = targetAcct.termsAcceptedAt || new Date();
    targetAcct.limitHistory = targetAcct.limitHistory || [];
    targetAcct.limitHistory.push({
      previousLimitPaise: prevLimit,
      newLimitPaise: req.body.approvedLimitPaise,
      effectiveFrom: new Date(),
      reason: req.body.notes || 'Approved retailer credit request',
      assignedBy: actor.actorId,
      assignedByName: actor.actorName,
      timestamp: new Date(),
    });
    await targetAcct.save();

    if (cr) {
      cr.accountId = targetAcct._id;
      cr.approvedLimitPaise = req.body.approvedLimitPaise;
      cr.dueDateRule = req.body.dueDateRule;
      cr.specialConditions = req.body.specialConditions || '';
      cr.status = req.body.approvedLimitPaise < cr.requestedLimitPaise ? 'partially_approved' : 'approved';
      cr.wholesalerDecisionStatus = 'approved';
      cr.wholesalerDecidedBy = actor.actorId;
      cr.wholesalerDecidedAt = new Date();
      cr.decidedBy = actor.actorId;
      cr.decidedByName = actor.actorName;
      cr.decidedAt = new Date();
      cr.decisionReason = req.body.notes || 'Approved by wholesaler';
      cr.approvalHistory.push({
        status: cr.status,
        approvedLimitPaise: req.body.approvedLimitPaise,
        actorId: actor.actorId,
        actorName: actor.actorName,
        note: req.body.notes || 'Credit approved',
        timestamp: new Date(),
      });
      await cr.save();
    }

    await CreditLimitHistory.create({
      creditSystem: 'retailer_wholesaler',
      accountId: targetAcct._id,
      requestId: cr?._id,
      previousLimitPaise: prevLimit,
      newLimitPaise: req.body.approvedLimitPaise,
      newStatus: 'active',
      reason: req.body.notes || 'Credit request approved',
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    await recordCreditAudit({
      action: 'CREDIT_REQUEST_APPROVED',
      entityType: 'CreditRequest',
      entityId: String(cr?._id || targetAcct._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Approved ₹${(req.body.approvedLimitPaise / 100).toFixed(2)} limit (${req.body.creditPeriodDays}d)`,
    });

    await notificationService.dispatch({
      userId: String(buyerId),
      event: 'SUPPLIER_CREDIT_APPROVED',
      title: `Credit Request Approved by ${w.companyName}`,
      message: `Approved credit limit: ₹${(req.body.approvedLimitPaise / 100).toFixed(2)} for ${req.body.creditPeriodDays} days.`,
      metadata: { accountId: String(targetAcct._id) },
    }).catch(() => {});

    await Promise.all([
      publishDomainEvent({
        eventType: 'credit.request.approved',
        aggregateType: 'SupplierCreditAccount',
        aggregateId: String(targetAcct._id),
        targetUserIds: [String(buyerId), String(w.ownerId)],
        targetRoles: ['super_admin', 'finance_manager'],
        payload: { wholesalerId: String(w._id), accountId: String(targetAcct._id), approvedLimitPaise: req.body.approvedLimitPaise },
      }),
      publishDomainEvent({
        eventType: cr?.status === 'partially_approved' ? 'wholesaler-credit:partially-approved' : 'wholesaler-credit:approved',
        aggregateType: 'CreditRequest',
        aggregateId: String(cr?._id || targetAcct._id),
        targetUserIds: [String(buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), accountId: String(targetAcct._id), approvedLimitPaise: req.body.approvedLimitPaise, status: cr?.status || 'approved' },
      }),
      publishDomainEvent({
        eventType: 'wholesaler-credit:account-activated',
        aggregateType: 'SupplierCreditAccount',
        aggregateId: String(targetAcct._id),
        targetUserIds: [String(buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), accountId: String(targetAcct._id), accountNumber: targetAcct.accountNumber },
      }),
    ]).catch(() => {});

    return ok(res, { request: cr, account: targetAcct }, 'Credit request approved & facility activated');
  })
);

router.post(
  '/requests/:id/reject',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ reason: z.string().trim().min(3).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const id = String(req.params.id);
    const cr = await CreditRequest.findOne({ _id: id, wholesalerId: w._id });
    const acct = cr
      ? await SupplierCreditAccount.findOne({ wholesalerId: w._id, ...(cr.accountId ? { _id: cr.accountId } : { buyerId: cr.buyerId }) })
      : await SupplierCreditAccount.findOne({ _id: id, wholesalerId: w._id });

    if (!cr && !acct) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');

    const buyerId = (cr?.buyerId || acct?.buyerId)!;
    if (cr) {
      cr.status = 'rejected';
      cr.wholesalerDecisionStatus = 'rejected';
      cr.wholesalerDecidedBy = actor.actorId;
      cr.wholesalerDecidedAt = new Date();
      cr.decidedBy = actor.actorId;
      cr.decidedByName = actor.actorName;
      cr.decidedAt = new Date();
      cr.decisionReason = req.body.reason;
      cr.approvalHistory.push({ status: 'rejected', actorId: actor.actorId, actorName: actor.actorName, note: req.body.reason, timestamp: new Date() });
      await cr.save();
    }
    if (acct && acct.status === 'pending') {
      acct.status = 'rejected';
      await acct.save();
    }

    await recordCreditAudit({
      action: 'CREDIT_REQUEST_REJECTED',
      entityType: 'CreditRequest',
      entityId: String(cr?._id || acct?._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Rejected credit request: ${req.body.reason}`,
    });

    await notificationService.dispatch({
      userId: String(buyerId),
      event: 'SUPPLIER_CREDIT_REJECTED',
      title: `Credit Request Declined by ${w.companyName}`,
      message: `Reason: ${req.body.reason}`,
      metadata: { requestId: String(cr?._id || acct?._id) },
    }).catch(() => {});

    await Promise.all([
      publishDomainEvent({
        eventType: 'credit.request.rejected',
        aggregateType: 'CreditRequest',
        aggregateId: String(cr?._id || acct?._id),
        targetUserIds: [String(buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), reason: req.body.reason },
      }),
      publishDomainEvent({
        eventType: 'wholesaler-credit:rejected',
        aggregateType: 'CreditRequest',
        aggregateId: String(cr?._id || acct?._id),
        targetUserIds: [String(buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), reason: req.body.reason },
      }),
    ]).catch(() => {});

    return ok(res, { request: cr, account: acct }, 'Credit request rejected with reason');
  })
);

// 5. Immutable Per-Retailer Credit Ledger
router.get(
  '/ledger/:retailerId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const rid = String(req.params.retailerId);

    const txnQuery: Record<string, unknown> = { wholesalerId: w._id };
    if (rid !== 'all') {
      if (!Types.ObjectId.isValid(rid)) throw new AppError(400, 'Invalid retailer/account ID', 'INVALID_ID');
      txnQuery.$or = [{ buyerId: new Types.ObjectId(rid) }, { accountId: new Types.ObjectId(rid) }];
    }
    if (req.query.type && req.query.type !== 'all') txnQuery.type = String(req.query.type);
    if (req.query.from || req.query.to) {
      txnQuery.createdAt = {
        ...(req.query.from ? { $gte: new Date(String(req.query.from)) } : {}),
        ...(req.query.to ? { $lte: new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) } : {}),
      };
    }

    const txns = await SupplierCreditTransaction.find(txnQuery)
      .populate('buyerId', 'fullName mobile')
      .populate('orderId', 'orderNumber invoiceNumber')
      .sort({ createdAt: -1 })
      .lean();

    const summary = summarizeLedgerTransactions(txns);

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = ['Date', 'Txn ID', 'Retailer', 'Type', 'Side', 'Debit (INR)', 'Credit (INR)', 'Before (INR)', 'After (INR)', 'Method', 'Reference', 'Order/Inv', 'Status', 'Remarks'];
      const rows = txns.map((t) => {
        const isDebit = DEBIT_TYPES.includes(t.type) || t.entrySide === 'debit';
        const bObj = t.buyerId as unknown as { fullName?: string; mobile?: string } | undefined;
        const oObj = t.orderId as unknown as { orderNumber?: string; invoiceNumber?: string } | undefined;
        return [
          new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
          t.transactionRef,
          bObj?.fullName || 'Retailer',
          t.type,
          isDebit ? 'DEBIT' : 'CREDIT',
          isDebit ? (t.amountPaise / 100).toFixed(2) : '0.00',
          !isDebit ? (t.amountPaise / 100).toFixed(2) : '0.00',
          (t.balanceBeforePaise / 100).toFixed(2),
          (t.balanceAfterPaise / 100).toFixed(2),
          t.paymentMethod || '-',
          t.paymentReference || '-',
          oObj?.orderNumber || t.invoiceNumber || '-',
          t.transactionStatus || 'posted',
          t.notes || '',
        ];
      });
      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Supplier Credit Ledger', summaryRows: [['Reconciled Balance (INR)', (summary.reconciledBalancePaise / 100).toFixed(2)]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="credit-ledger.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="credit-ledger.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, { transactions: txns, summary });
  })
);

// 6. Credit Sales Linked to B2B Orders & Invoices
router.get(
  '/sales',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [txns, rels] = await Promise.all([
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, type: 'credit_sale' })
        .populate('buyerId', 'fullName mobile')
        .populate('orderId', 'orderNumber invoiceNumber status totalPaise createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const rows = txns.map((t) => {
      const bObj = t.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = bObj?._id ? String(bObj._id) : String(t.buyerId);
      return {
        ...t,
        businessName: relMap.get(bId)?.businessName || bObj?.fullName || 'Retailer',
        retailerName: bObj?.fullName || 'Retailer',
        mobile: bObj?.mobile || '',
      };
    });
    return ok(res, rows);
  })
);

// 7. Repayments, Partial Repayments & Pending-Verification Workflow
router.get(
  '/repayments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const kind = req.query.kind ? String(req.query.kind) : 'all';
    const vStatus = req.query.verificationStatus ? String(req.query.verificationStatus) : 'all';

    const query: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (kind === 'partial' || kind === 'full') query.repaymentKind = kind;
    if (vStatus !== 'all') query.verificationStatus = vStatus;

    const [repayments, rels] = await Promise.all([
      SupplierCreditRepayment.find(query).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const enriched = repayments.map((r) => {
      const bObj = r.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = bObj?._id ? String(bObj._id) : String(r.buyerId);
      return { ...r, businessName: relMap.get(bId)?.businessName || bObj?.fullName || 'Retailer', retailerName: bObj?.fullName || 'Retailer', mobile: bObj?.mobile || '' };
    });
    return ok(res, enriched);
  })
);

router.post(
  '/repayments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      accountId: z.string(),
      amountPaidPaise: z.number().int().positive(),
      paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'online', 'other']).default('upi'),
      paymentReference: z.string().trim().min(3).max(80),
      paymentProofUrl: z.string().trim().optional(),
      orderId: z.string().optional(),
      invoiceNumber: z.string().optional(),
      notes: z.string().trim().max(300).optional(),
      idempotencyKey: z.string().trim().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await SupplierCreditAccount.findOne({ _id: req.body.accountId, wholesalerId: actor.wholesaler._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');

    const idem = req.body.idempotencyKey || `WS_REPAY_${acct._id}_${req.body.paymentReference}`;
    const existingRep = await SupplierCreditRepayment.findOne({ idempotencyKey: idem }).lean();
    if (existingRep) return ok(res, { repayment: existingRep, deduplicated: true }, 'Repayment already recorded');

    const dueBefore = acct.outstandingPaise;
    const resAtom = await creditSupplierCreditAtomic({
      accountId: acct._id,
      amountPaise: req.body.amountPaidPaise,
      type: req.body.amountPaidPaise >= acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference,
      paymentProofUrl: req.body.paymentProofUrl,
      orderId: req.body.orderId && Types.ObjectId.isValid(req.body.orderId) ? new Types.ObjectId(req.body.orderId) : undefined,
      invoiceNumber: req.body.invoiceNumber,
      idempotencyKey: idem,
      notes: req.body.notes || 'Repayment verified and recorded by wholesaler',
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    const repaymentNumber = generateRef('RPY');
    const rep = await SupplierCreditRepayment.create({
      repaymentNumber,
      idempotencyKey: idem,
      wholesalerId: actor.wholesaler._id,
      buyerId: acct.buyerId,
      accountId: acct._id,
      orderId: req.body.orderId && Types.ObjectId.isValid(req.body.orderId) ? new Types.ObjectId(req.body.orderId) : undefined,
      invoiceNumber: req.body.invoiceNumber || '',
      amountDuePaise: dueBefore,
      amountPaidPaise: req.body.amountPaidPaise,
      remainingOutstandingPaise: resAtom.account.outstandingPaise,
      repaymentKind: resAtom.account.outstandingPaise === 0 ? 'full' : 'partial',
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference,
      paymentProofUrl: req.body.paymentProofUrl || '',
      verificationStatus: 'verified',
      notes: req.body.notes || '',
      submittedBy: actor.actorId,
      submittedByName: actor.actorName,
      verifiedBy: actor.actorId,
      verifiedByName: actor.actorName,
      verifiedAt: new Date(),
      ledgerTransactionRef: resAtom.transaction.transactionRef,
    });

    await notificationService.dispatch({
      userId: String(acct.buyerId),
      event: 'SUPPLIER_CREDIT_REPAID',
      title: `Credit Repayment Confirmed (${repaymentNumber})`,
      message: `${actor.wholesaler.companyName} confirmed ₹${(req.body.amountPaidPaise / 100).toFixed(2)}. Remaining balance: ₹${(resAtom.account.outstandingPaise / 100).toFixed(2)}.`,
      metadata: { repaymentNumber, accountId: String(acct._id) },
    }).catch(() => {});

    return ok(res, { repayment: rep, account: resAtom.account, transaction: resAtom.transaction }, 'Verified repayment recorded', 201);
  })
);

router.post(
  '/repayments/:id/verify',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      decision: z.enum(['verify', 'reject']),
      notes: z.string().trim().max(300).optional(),
      rejectionReason: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const rep = await SupplierCreditRepayment.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!rep) throw new AppError(404, 'Repayment record not found', 'NOT_FOUND');
    if (rep.verificationStatus !== 'pending_verification') {
      throw new AppError(400, `Repayment already ${rep.verificationStatus}`, 'ALREADY_PROCESSED');
    }

    if (req.body.decision === 'reject') {
      if (!req.body.rejectionReason || req.body.rejectionReason.length < 3) {
        throw new AppError(400, 'Rejection reason required when declining repayment proof', 'REASON_REQUIRED');
      }
      rep.verificationStatus = 'rejected';
      rep.rejectionReason = req.body.rejectionReason;
      rep.verifiedBy = actor.actorId;
      rep.verifiedByName = actor.actorName;
      rep.verifiedAt = new Date();
      await rep.save();

      await publishDomainEvent({
        eventType: 'credit.repayment.rejected',
        aggregateType: 'SupplierCreditRepayment',
        aggregateId: String(rep._id),
        targetUserIds: [String(rep.buyerId), String(actor.wholesaler.ownerId)],
        payload: { repaymentId: String(rep._id), reason: req.body.rejectionReason },
      }).catch(() => {});

      return ok(res, { repayment: rep }, 'Repayment proof rejected; outstanding unchanged');
    }

    const resAtom = await creditSupplierCreditAtomic({
      accountId: rep.accountId,
      amountPaise: rep.amountPaidPaise,
      type: rep.repaymentKind === 'full' ? 'full_repayment' : 'partial_repayment',
      paymentMethod: rep.paymentMethod,
      paymentReference: rep.paymentReference,
      paymentProofUrl: rep.paymentProofUrl,
      orderId: rep.orderId || undefined,
      invoiceNumber: rep.invoiceNumber,
      idempotencyKey: `REPAY_VERIFY_${rep._id}`,
      notes: req.body.notes || `Verified repayment ${rep.repaymentNumber}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    rep.verificationStatus = 'verified';
    rep.verifiedBy = actor.actorId;
    rep.verifiedByName = actor.actorName;
    rep.verifiedAt = new Date();
    rep.remainingOutstandingPaise = resAtom.account.outstandingPaise;
    rep.repaymentKind = resAtom.account.outstandingPaise === 0 ? 'full' : 'partial';
    rep.ledgerTransactionRef = resAtom.transaction.transactionRef;
    await rep.save();

    await recordCreditAudit({
      action: 'REPAYMENT_VERIFIED',
      entityType: 'SupplierCreditRepayment',
      entityId: String(rep._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Verified ${rep.repaymentNumber} of ₹${(rep.amountPaidPaise / 100).toFixed(2)}`,
    });

    return ok(res, { repayment: rep, account: resAtom.account, transaction: resAtom.transaction }, 'Repayment verified & ledger updated');
  })
);

router.post(
  '/repayments/:txnRef/reverse',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ reason: z.string().trim().min(3).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const orig = await SupplierCreditTransaction.findOne({ transactionRef: String(req.params.txnRef), wholesalerId: actor.wholesaler._id }).lean();
    if (!orig) throw new AppError(404, 'Repayment transaction not found for this wholesaler', 'NOT_FOUND');

    const result = await reverseSupplierCreditRepaymentAtomic({
      repaymentTxnRef: orig.transactionRef,
      reason: req.body.reason,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await recordCreditAudit({
      action: 'REPAYMENT_REVERSED',
      entityType: 'SupplierCreditTransaction',
      entityId: orig.transactionRef,
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Reversed repayment ${orig.transactionRef}: ${req.body.reason}`,
    });
    return ok(res, result, 'Repayment reversed cleanly with offsetting ledger entry');
  })
);

// 8. Outstanding, Overdue (with Reminder Frequency Limit) & Upcoming Due Views
router.get(
  '/outstanding',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const minPaise = Number(req.query.minPaise || 0);
    const maxPaise = req.query.maxPaise ? Number(req.query.maxPaise) : Infinity;

    const [accounts, rels, txns] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id, outstandingPaise: { $gt: 0 } }).populate('buyerId', 'fullName mobile email').sort({ outstandingPaise: -1 }).lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile gstin city status').lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id }).lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const rows = accounts
      .map((a) => {
        const enriched = enrichAccountRow(a, relMap, w.creditSettings?.maxOutstandingPaise);
        const bTxns = txns.filter((t) => String(t.accountId) === String(a._id));
        const ledger = summarizeLedgerTransactions(bTxns);
        return {
          ...enriched,
          totalIssuedLedgerPaise: ledger.salesPaise + ledger.debitAdjPaise,
          totalRepaidLedgerPaise: ledger.repaymentsPaise + ledger.creditAdjPaise,
          reconciledOutstandingPaise: ledger.reconciledBalancePaise,
          daysOutstanding: a.nextDueDate ? Math.max(0, Math.floor((Date.now() - new Date((a as { updatedAt?: Date }).updatedAt || Date.now()).getTime()) / 86400000)) : 0,
        };
      })
      .filter((r) => r.outstandingPaise >= minPaise && r.outstandingPaise <= maxPaise);
    return ok(res, rows);
  })
);

router.get(
  '/overdue',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();
    const [accounts, rels, reminders, sales] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id, outstandingPaise: { $gt: 0 }, nextDueDate: { $lt: now } })
        .populate('buyerId', 'fullName mobile')
        .sort({ nextDueDate: 1 })
        .lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile').lean(),
      SupplierCreditReminder.find({ wholesalerId: w._id }).sort({ sentAt: -1 }).limit(100).lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id, type: 'credit_sale' }).populate('orderId', 'orderNumber invoiceNumber').sort({ createdAt: -1 }).lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const rows = accounts.map((a) => {
      const enr = enrichAccountRow(a, relMap, w.creditSettings?.maxOutstandingPaise, now);
      const lastSale = sales.find((s) => String(s.accountId) === String(a._id));
      const ordObj = lastSale?.orderId as unknown as { orderNumber?: string; invoiceNumber?: string } | undefined;
      return {
        ...enr,
        lastOrderNumber: ordObj?.orderNumber || '—',
        lastInvoiceNumber: ordObj?.invoiceNumber || lastSale?.invoiceNumber || '—',
        recentReminders: reminders.filter((r) => String(r.accountId) === String(a._id)).slice(0, 5),
      };
    });
    return ok(res, rows);
  })
);

router.post(
  '/overdue/:accountId/remind',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      channel: z.enum(['in_app', 'email', 'whatsapp', 'phone']).default('in_app'),
      message: z.string().trim().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: w._id });
    if (!acct || acct.outstandingPaise <= 0) {
      throw new AppError(400, 'No active outstanding balance on this account to remind', 'NO_OUTSTANDING');
    }

    const cooldownHours = w.creditSettings?.reminderCooldownHours ?? 24;
    if (acct.lastReminderAt && Date.now() - new Date(acct.lastReminderAt).getTime() < cooldownHours * 3600000) {
      throw new AppError(
        429,
        `Reminder already sent within the last ${cooldownHours} hour(s). Frequency limit active to avoid spam.`,
        'REMINDER_COOLDOWN_ACTIVE'
      );
    }

    const msg =
      req.body.message ||
      `Payment reminder from ${w.companyName}: ₹${(acct.outstandingPaise / 100).toFixed(2)} outstanding${acct.nextDueDate ? ` (due ${new Date(acct.nextDueDate).toLocaleDateString('en-IN')})` : ''}.`;

    const rem = await SupplierCreditReminder.create({
      wholesalerId: w._id,
      buyerId: acct.buyerId,
      accountId: acct._id,
      dueAmountPaise: acct.outstandingPaise,
      dueDate: acct.nextDueDate,
      reminderType: acct.nextDueDate && new Date(acct.nextDueDate) < new Date() ? 'overdue' : 'upcoming',
      channel: req.body.channel,
      message: msg,
      sentBy: actor.actorId,
    });
    acct.lastReminderAt = new Date();
    acct.reminderCount = (acct.reminderCount || 0) + 1;
    await acct.save();

    await notificationService.dispatch({
      userId: String(acct.buyerId),
      event: 'SUPPLIER_CREDIT_REMINDER',
      title: `Payment Reminder — ${w.companyName}`,
      message: msg,
      metadata: { accountId: String(acct._id) },
    }).catch(() => {});

    await publishDomainEvent({
      eventType: 'credit.overdue.detected',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.buyerId), String(w.ownerId)],
      payload: { accountId: String(acct._id), outstandingPaise: acct.outstandingPaise },
    }).catch(() => {});

    return ok(res, rem, 'Payment reminder dispatched');
  })
);

router.post(
  '/overdue/:accountId/follow-up',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ followUpNote: z.string().trim().min(3).max(400), disableNewCredit: z.boolean().default(false) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: actor.wholesaler._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const log = await SupplierCreditReminder.create({
      wholesalerId: actor.wholesaler._id,
      buyerId: acct.buyerId,
      accountId: acct._id,
      dueAmountPaise: acct.outstandingPaise,
      dueDate: acct.nextDueDate,
      reminderType: 'follow_up',
      channel: 'phone',
      message: `Follow-up recorded by ${actor.actorName}`,
      followUpNote: req.body.followUpNote,
      sentBy: actor.actorId,
    });

    if (req.body.disableNewCredit && acct.status !== 'blocked') {
      acct.status = 'blocked';
      acct.disabledAt = new Date();
      acct.disabledReason = `Overdue follow-up hold: ${req.body.followUpNote}`;
      await acct.save();
    }

    await recordCreditAudit({
      action: 'OVERDUE_FOLLOWUP_RECORDED',
      entityType: 'SupplierCreditAccount',
      entityId: String(acct._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: req.body.followUpNote,
    });
    return ok(res, { followUp: log, account: acct }, 'Overdue follow-up saved');
  })
);

router.get(
  '/upcoming',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();
    const [accounts, rels] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id, outstandingPaise: { $gt: 0 } }).populate('buyerId', 'fullName mobile').sort({ nextDueDate: 1 }).lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const enriched = accounts.map((a) => enrichAccountRow(a, relMap, w.creditSettings?.maxOutstandingPaise, now));
    return ok(res, {
      upcoming: enriched.filter((a) => !a.isOverdue),
      overdue: enriched.filter((a) => a.isOverdue),
    });
  })
);

// 9. Auditable Credit Adjustments
router.get(
  '/adjustments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const list = await CreditAdjustment.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean();
    return ok(res, list);
  })
);

router.post(
  '/adjustments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      accountId: z.string(),
      adjustmentType: z.enum([
        'discount_adjustment',
        'credit_note',
        'refund_adjustment',
        'repayment_correction',
        'settlement_adjustment',
        'debit_adjustment',
        'debit_charge',
        'credit_waiver',
      ]),
      amountPaise: z.number().int().positive(),
      originalTransactionRef: z.string().optional(),
      reason: z.string().trim().min(4).max(400),
      approveImmediately: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId || req.body.accountId, wholesalerId: w._id }).populate('buyerId', 'fullName');
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const buyerObj = acct.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string };
    const bId = buyerObj?._id || acct.buyerId;
    const adjRef = generateRef('ADJ');
    const isDebit = ['debit_adjustment', 'debit_charge'].includes(req.body.adjustmentType);

    const adj = await CreditAdjustment.create({
      adjustmentRef: adjRef,
      idempotencyKey: `ADJ_${adjRef}`,
      creditSystem: 'retailer_wholesaler',
      accountId: acct._id,
      wholesalerId: w._id,
      buyerId: bId,
      originalTransactionRef: req.body.originalTransactionRef || '',
      partyLabel: buyerObj?.fullName || String(bId),
      adjustmentType: req.body.adjustmentType,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      approvalStatus: req.body.approveImmediately ? 'approved' : 'pending_approval',
      appliedToAccount: false,
      requestedBy: actor.actorId,
      requestedByName: actor.actorName,
      ...(req.body.approveImmediately ? { approvedBy: actor.actorId, approvedByName: actor.actorName, approvedAt: new Date() } : {}),
    });

    if (req.body.approveImmediately) {
      if (isDebit) {
        const resDr = await debitSupplierCreditAtomic({
          wholesalerId: w._id,
          buyerId: bId,
          amountPaise: req.body.amountPaise,
          type: 'debit_adjustment',
          idempotencyKey: `ADJ_POST_${adj._id}`,
          notes: `${req.body.adjustmentType}: ${req.body.reason}`,
          actorId: actor.actorId,
          actorName: actor.actorName,
        });
        adj.ledgerTransactionRef = resDr.transaction.transactionRef;
      } else {
        const txnType = req.body.adjustmentType === 'credit_note' ? 'credit_note' : req.body.adjustmentType === 'refund_adjustment' ? 'refund_adjustment' : 'credit_adjustment';
        const resCr = await creditSupplierCreditAtomic({
          accountId: acct._id,
          amountPaise: req.body.amountPaise,
          type: txnType,
          reversedTransactionRef: req.body.originalTransactionRef,
          idempotencyKey: `ADJ_POST_${adj._id}`,
          notes: `${req.body.adjustmentType}: ${req.body.reason}`,
          actorId: actor.actorId,
          actorName: actor.actorName,
        });
        adj.ledgerTransactionRef = resCr.transaction.transactionRef;
      }
      adj.appliedToAccount = true;
      await adj.save();
    }

    await recordCreditAudit({
      action: 'CREDIT_ADJUSTMENT_CREATED',
      entityType: 'CreditAdjustment',
      entityId: String(adj._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `${req.body.adjustmentType} ₹${(req.body.amountPaise / 100).toFixed(2)} (${adj.approvalStatus})`,
    });

    await publishDomainEvent({
      eventType: req.body.approveImmediately ? 'credit.adjustment.approved' : 'credit.adjustment.created',
      aggregateType: 'CreditAdjustment',
      aggregateId: String(adj._id),
      targetUserIds: [String(bId), String(w.ownerId)],
      payload: { adjustmentRef: adjRef, approvalStatus: adj.approvalStatus, amountPaise: req.body.amountPaise },
    }).catch(() => {});

    return ok(res, adj, req.body.approveImmediately ? 'Adjustment approved & posted to ledger' : 'Adjustment submitted for approval', 201);
  })
);

router.post(
  '/adjustments/:id/decide',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ decision: z.enum(['approve', 'reject']), rejectionReason: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const adj = await CreditAdjustment.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!adj) throw new AppError(404, 'Credit adjustment not found', 'NOT_FOUND');
    if (adj.approvalStatus !== 'pending_approval') {
      throw new AppError(400, `Adjustment already ${adj.approvalStatus}`, 'ALREADY_DECIDED');
    }

    if (req.body.decision === 'reject') {
      adj.approvalStatus = 'rejected';
      adj.rejectionReason = req.body.rejectionReason || 'Declined';
      adj.approvedBy = actor.actorId;
      adj.approvedByName = actor.actorName;
      adj.approvedAt = new Date();
      await adj.save();
      return ok(res, adj, 'Adjustment rejected');
    }

    const isDebit = ['debit_adjustment', 'debit_charge'].includes(adj.adjustmentType);
    if (isDebit) {
      const resDr = await debitSupplierCreditAtomic({
        wholesalerId: actor.wholesaler._id,
        buyerId: adj.buyerId!,
        amountPaise: adj.amountPaise,
        type: 'debit_adjustment',
        idempotencyKey: `ADJ_POST_${adj._id}`,
        notes: `${adj.adjustmentType}: ${adj.reason}`,
        actorId: actor.actorId,
        actorName: actor.actorName,
      });
      adj.ledgerTransactionRef = resDr.transaction.transactionRef;
    } else {
      const txnType = adj.adjustmentType === 'credit_note' ? 'credit_note' : adj.adjustmentType === 'refund_adjustment' ? 'refund_adjustment' : 'credit_adjustment';
      const resCr = await creditSupplierCreditAtomic({
        accountId: adj.accountId,
        amountPaise: adj.amountPaise,
        type: txnType,
        reversedTransactionRef: adj.originalTransactionRef,
        idempotencyKey: `ADJ_POST_${adj._id}`,
        notes: `${adj.adjustmentType}: ${adj.reason}`,
        actorId: actor.actorId,
        actorName: actor.actorName,
      });
      adj.ledgerTransactionRef = resCr.transaction.transactionRef;
    }

    adj.approvalStatus = 'approved';
    adj.appliedToAccount = true;
    adj.approvedBy = actor.actorId;
    adj.approvedByName = actor.actorName;
    adj.approvedAt = new Date();
    await adj.save();

    return ok(res, adj, 'Adjustment approved & posted to credit ledger');
  })
);

// 10. Downloadable Reconciled Credit Statements + Statement History
router.get(
  '/statements',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [history, accounts, rels] = await Promise.all([
      SupplierCreditStatement.find({ wholesalerId: actor.wholesaler._id }).populate('buyerId', 'fullName mobile').sort({ generatedAt: -1 }).limit(100).lean(),
      SupplierCreditAccount.find({ wholesalerId: actor.wholesaler._id }).populate('buyerId', 'fullName mobile').lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    return ok(res, {
      statements: history,
      accounts: accounts.map((a) => enrichAccountRow(a, relMap, actor.wholesaler.creditSettings?.maxOutstandingPaise)),
    });
  })
);

router.get(
  '/statements/:retailerId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const rid = String(req.params.retailerId);
    if (!Types.ObjectId.isValid(rid)) throw new AppError(400, 'Invalid retailer/account ID', 'INVALID_ID');

    const acct = await SupplierCreditAccount.findOne({
      wholesalerId: w._id,
      $or: [{ _id: rid }, { buyerId: rid }],
    })
      .populate('buyerId', 'fullName mobile email')
      .lean();
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const buyerObj = acct.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
    const bId = buyerObj?._id || acct.buyerId;
    const rel = await RetailerRelationship.findOne({ wholesalerId: w._id, buyerId: bId }).lean();

    const fromDate = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 30 * 86400000);
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : new Date();

    const allTxns = await SupplierCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: 1 }).lean();
    const preTxns = allTxns.filter((t) => new Date((t as { createdAt?: Date }).createdAt || 0) < fromDate);
    const periodTxns = allTxns.filter((t) => {
      const dt = new Date((t as { createdAt?: Date }).createdAt || 0);
      return dt >= fromDate && dt <= toDate;
    });

    const preSummary = summarizeLedgerTransactions(preTxns);
    const periodSummary = summarizeLedgerTransactions(periodTxns);
    const openingBalancePaise = preSummary.reconciledBalancePaise;
    const closingBalancePaise = Math.max(
      0,
      openingBalancePaise + periodSummary.salesPaise + periodSummary.debitAdjPaise - periodSummary.repaymentsPaise - periodSummary.creditAdjPaise
    );
    const overduePaise = acct.outstandingPaise > 0 && acct.nextDueDate && new Date(acct.nextDueDate) < new Date() ? acct.outstandingPaise : 0;

    const statementRef = generateRef('CST');
    if (req.query.save === 'true' || req.query.download) {
      await SupplierCreditStatement.create({
        statementRef,
        wholesalerId: w._id,
        buyerId: bId,
        accountId: acct._id,
        periodFrom: fromDate,
        periodTo: toDate,
        openingBalancePaise,
        creditSalesPaise: periodSummary.salesPaise,
        repaymentsPaise: periodSummary.repaymentsPaise,
        adjustmentsPaise: periodSummary.debitAdjPaise - periodSummary.creditAdjPaise,
        closingBalancePaise,
        overduePaise,
        transactionCount: periodTxns.length,
        generatedBy: actor.actorId,
      });

      await publishDomainEvent({
        eventType: 'credit.statement.generated',
        aggregateType: 'SupplierCreditStatement',
        aggregateId: String(acct._id),
        targetUserIds: [String(bId), String(w.ownerId)],
        payload: { statementRef, accountId: String(acct._id), closingBalancePaise },
      }).catch(() => {});
    }

    const dl = req.query.download ? String(req.query.download) : '';
    const headers = ['Date', 'Txn Ref', 'Type', 'Debit (INR)', 'Credit (INR)', 'Balance After (INR)', 'Due Date', 'Reference'];
    const rows = periodTxns.map((t) => {
      const isDebit = DEBIT_TYPES.includes(t.type) || t.entrySide === 'debit';
      return [
        new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
        t.transactionRef,
        t.type,
        isDebit ? (t.amountPaise / 100).toFixed(2) : '0.00',
        !isDebit ? (t.amountPaise / 100).toFixed(2) : '0.00',
        (t.balanceAfterPaise / 100).toFixed(2),
        t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : '—',
        t.paymentReference || t.invoiceNumber || '—',
      ];
    });

    if (dl === 'pdf') {
      const buf = buildPdfBuffer({
        title: `RETAILER CREDIT STATEMENT — ${statementRef}`,
        category: 'SUPPLIER_CREDIT_STATEMENT',
        dateRangeLabel: `${fromDate.toISOString().slice(0, 10)} to ${toDate.toISOString().slice(0, 10)}`,
        appliedFiltersLabel: `Wholesaler=${w.companyName} | Retailer=${rel?.businessName || buyerObj?.fullName || ''}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [
          ['Statement Ref', statementRef],
          ['Retailer', `${rel?.businessName || buyerObj?.fullName} (${buyerObj?.mobile || ''})`],
          ['Opening Balance', `INR ${(openingBalancePaise / 100).toFixed(2)}`],
          ['Credit Sales', `INR ${(periodSummary.salesPaise / 100).toFixed(2)}`],
          ['Repayments', `INR ${(periodSummary.repaymentsPaise / 100).toFixed(2)}`],
          ['Closing Outstanding', `INR ${(closingBalancePaise / 100).toFixed(2)}`],
          ['Overdue Amount', `INR ${(overduePaise / 100).toFixed(2)}`],
        ],
        headers,
        rows,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${statementRef}.pdf"`);
      return res.status(200).send(buf);
    }
    if (dl === 'csv') {
      const csv = [
        ['Statement Ref', statementRef, 'Opening', (openingBalancePaise / 100).toFixed(2), 'Closing', (closingBalancePaise / 100).toFixed(2)].map(csvCell).join(','),
        headers.map(csvCell).join(','),
        ...rows.map((r) => r.map(csvCell).join(',')),
      ].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${statementRef}.csv"`);
      return res.status(200).send(csv);
    }
    if (dl === 'xlsx') {
      const buf = buildXlsxBuffer({
        title: `Credit Statement ${statementRef}`,
        summaryRows: [
          ['Opening Balance (INR)', (openingBalancePaise / 100).toFixed(2)],
          ['Closing Balance (INR)', (closingBalancePaise / 100).toFixed(2)],
        ],
        headers,
        rows,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${statementRef}.xlsx"`);
      return res.status(200).send(buf);
    }

    return ok(res, {
      statementRef,
      wholesaler: { companyName: w.companyName, city: w.city, gstin: w.gstin },
      retailer: { businessName: rel?.businessName || buyerObj?.fullName, name: buyerObj?.fullName, mobile: buyerObj?.mobile, gstin: rel?.gstin },
      accountId: acct._id,
      periodFrom: fromDate,
      periodTo: toDate,
      openingBalancePaise,
      creditSalesPaise: periodSummary.salesPaise,
      repaymentsPaise: periodSummary.repaymentsPaise,
      adjustmentsPaise: periodSummary.debitAdjPaise - periodSummary.creditAdjPaise,
      closingBalancePaise,
      overduePaise,
      reconciledWithAccount: closingBalancePaise === acct.outstandingPaise,
      transactions: periodTxns,
    });
  })
);

// 11. Live Database-Aggregated Reports & Clearly Labeled Estimated Collection Forecast
router.get(
  '/reports',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();

    const [accounts, rels, txns] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName').lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id }).sort({ createdAt: 1 }).lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const enriched = accounts.map((a) => enrichAccountRow(a, relMap, w.creditSettings?.maxOutstandingPaise, now));

    // Overdue Ageing Buckets
    const ageing = { currentNotDuePaise: 0, bucket0To15Paise: 0, bucket16To30Paise: 0, bucket31To60Paise: 0, bucket60PlusPaise: 0 };
    for (const a of enriched) {
      if ((a.outstandingPaise || 0) <= 0) continue;
      if (!a.isOverdue) ageing.currentNotDuePaise += a.outstandingPaise;
      else if (a.daysOverdue <= 15) ageing.bucket0To15Paise += a.outstandingPaise;
      else if (a.daysOverdue <= 30) ageing.bucket16To30Paise += a.outstandingPaise;
      else if (a.daysOverdue <= 60) ageing.bucket31To60Paise += a.outstandingPaise;
      else ageing.bucket60PlusPaise += a.outstandingPaise;
    }

    // Monthly Trends from actual ledger rows
    const monthlyMap = new Map<string, { month: string; creditSalesPaise: number; repaymentsPaise: number }>();
    for (const t of txns) {
      const m = new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 7);
      const cur = monthlyMap.get(m) || { month: m, creditSalesPaise: 0, repaymentsPaise: 0 };
      if (t.type === 'credit_sale') cur.creditSalesPaise += t.amountPaise;
      if (REPAYMENT_TXN_TYPES.includes(t.type)) cur.repaymentsPaise += t.amountPaise;
      monthlyMap.set(m, cur);
    }

    const totalIssuedSales = txns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
    const totalRepaid = txns.filter((t) => REPAYMENT_TXN_TYPES.includes(t.type)).reduce((s, t) => s + t.amountPaise, 0);
    const collectionRatio = totalIssuedSales > 0 ? Math.min(1, totalRepaid / totalIssuedSales) : 0;
    const next30dScheduledPaise = enriched
      .filter((a) => !a.isOverdue && a.daysToDue !== null && a.daysToDue <= 30)
      .reduce((s, a) => s + a.outstandingPaise, 0);

    return ok(res, {
      ageing,
      monthlyTrends: Array.from(monthlyMap.values()),
      retailerPerformance: enriched.map((a) => ({
        accountId: String(a._id),
        businessName: a.businessName,
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        availableCreditPaise: a.availableCreditPaise,
        utilizationPct: a.utilizationPct,
        totalRepaidPaise: a.totalRepaidPaise || 0,
        daysOverdue: a.daysOverdue,
      })),
      estimatedForecast: {
        isEstimate: true,
        methodology: 'Scheduled upcoming dues within 30 days multiplied by verified historical collection efficiency ratio (totalRepayments / totalCreditSales).',
        scheduledUpcoming30dPaise: next30dScheduledPaise,
        historicalCollectionRatioPct: Math.round(collectionRatio * 100),
        estimatedUpcomingCollectionPaise: Math.round(next30dScheduledPaise * collectionRatio),
      },
    });
  })
);

// 12. Credit Notifications
router.get(
  '/notifications',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await Notification.find({
      userId: actor.wholesaler.ownerId,
      event: { $regex: /CREDIT/i },
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, items);
  })
);

export default router;
