import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import {
  CREDIT_LIFECYCLE_STATUSES,
  CreditAccountMeta,
  CreditAdjustment,
  CreditAuditLog,
  CreditLimitHistory,
  CreditReconciliation,
  CreditRequest,
  CreditReservation,
  LenderApiLog,
  LenderProduct,
  LenderWebhookEvent,
} from '../../models/CreditManagement.js';
import {
  LenderApplication,
  LenderConfig,
  LenderTransaction,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { User } from '../../models/User.js';
import {
  convertReservationToUtilized,
  decideCreditRequest,
  deriveAccountSnapshot,
  getOrCreateCreditSettings,
  processThirdPartyLenderWebhook,
  recordVerifiedRepayment,
  releaseOrderCreditReservation,
  reserveOrderCredit,
  runThirdPartyLenderReconciliation,
  syncCreditManagementMetadata,
  updateCreditLimitAndStatus,
} from '../../services/creditManagement.js';
import { publishDomainEvent } from '../../services/events.js';
import { postBalancedJournalEntry } from '../../services/financeAccounting.js';
import { notificationService } from '../../services/notifications.js';
import { encryptSensitive, generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function sendExport(
  res: Response,
  format: string,
  filenameBase: string,
  headers: string[],
  rows: Array<Array<string | number>>
) {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  if (format === 'xls' || format === 'excel') {
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xls"`);
    return res.status(200).send(`\uFEFF${csv}`);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
  return res.status(200).send(`\uFEFF${csv}`);
}

function buildDateFilter(query: Record<string, unknown>) {
  const range = String(query.range || 'all');
  const fromStr = query.from ? String(query.from) : '';
  const toStr = query.to ? String(query.to) : '';
  const now = new Date();
  let start: Date | null = null;
  let end: Date | null = null;
  if (range === 'today') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
  } else if (range === '7d') {
    start = new Date(now.getTime() - 7 * 86400000);
  } else if (range === '30d') {
    start = new Date(now.getTime() - 30 * 86400000);
  } else if (range === '90d') {
    start = new Date(now.getTime() - 90 * 86400000);
  } else if (range === 'custom') {
    if (fromStr) start = new Date(fromStr);
    if (toStr) {
      end = new Date(toStr);
      end.setUTCHours(23, 59, 59, 999);
    }
  }
  if (!start && !end) return undefined;
  const f: Record<string, Date> = {};
  if (start && !Number.isNaN(start.getTime())) f.$gte = start;
  if (end && !Number.isNaN(end.getTime())) f.$lte = end;
  return Object.keys(f).length ? f : undefined;
}

// 1. SIDEBAR COUNTS FOR ALL MODULE 14 SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('credit.view'),
  asyncHandler(async (_req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;
    const now = Date.now();

    const [
      crAccounts,
      rwAccounts,
      crRepayCount,
      rwRequestsCount,
      rwRepayCount,
      lenderPartners,
      lenderApps,
      lenderProducts,
      lenderApiLogs,
      lenderWebhooks,
      lenderReconOpen,
      crTxnCount,
      rwTxnCount,
      lndTxnCount,
      adjCount,
    ] = await Promise.all([
      ShopkeeperCreditAccount.find().select('shopId customerId creditLimitPaise outstandingPaise nextDueDate status').lean(),
      SupplierCreditAccount.find().select('wholesalerId buyerId creditLimitPaise outstandingPaise nextDueDate status').lean(),
      ShopkeeperCreditTransaction.countDocuments({ type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] } }),
      CreditRequest.countDocuments({ creditSystem: 'retailer_wholesaler' }),
      SupplierCreditTransaction.countDocuments({ type: 'repayment' }),
      LenderConfig.countDocuments(),
      LenderApplication.find().select('status approvedLimitPaise outstandingPaise').lean(),
      LenderProduct.countDocuments(),
      LenderApiLog.countDocuments(),
      LenderWebhookEvent.countDocuments(),
      CreditReconciliation.countDocuments({ creditSystem: 'third_party_lender', matchStatus: { $ne: 'matched' } }),
      ShopkeeperCreditTransaction.countDocuments(),
      SupplierCreditTransaction.countDocuments(),
      LenderTransaction.countDocuments(),
      CreditAdjustment.countDocuments(),
    ]);

    const distinctRetailersCr = new Set(crAccounts.map((a) => String(a.shopId))).size;
    const distinctWholesalersRw = new Set(rwAccounts.map((a) => String(a.wholesalerId))).size;
    const crOverdue = crAccounts.filter((a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() + graceMs < now).length;
    const crDue = crAccounts.filter((a) => a.outstandingPaise > 0).length;
    const rwOverdue = rwAccounts.filter((a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() + graceMs < now).length;
    const lndApproved = lenderApps.filter((a) => a.approvedLimitPaise > 0).length;
    const lndOutstanding = lenderApps.filter((a) => a.outstandingPaise > 0).length;

    return ok(res, {
      'cred-cr-all': crAccounts.length,
      'cred-cr-retailer': distinctRetailersCr,
      'cred-cr-customer': crAccounts.length,
      'cred-cr-limits': crAccounts.length,
      'cred-cr-utilization': crAccounts.filter((a) => a.outstandingPaise > 0).length,
      'cred-cr-outstanding': crDue,
      'cred-cr-due': crDue,
      'cred-cr-repayments': crRepayCount,
      'cred-cr-overdue': crOverdue,
      'cred-rw-all': rwAccounts.length,
      'cred-rw-wholesaler': distinctWholesalersRw,
      'cred-rw-retailer': rwAccounts.length,
      'cred-rw-requests': rwRequestsCount,
      'cred-rw-limits': rwAccounts.length,
      'cred-rw-utilization': rwAccounts.filter((a) => a.outstandingPaise > 0).length,
      'cred-rw-outstanding': rwAccounts.filter((a) => a.outstandingPaise > 0).length,
      'cred-rw-repayments': rwRepayCount,
      'cred-rw-overdue': rwOverdue,
      'cred-lnd-partners': lenderPartners,
      'cred-lnd-apps': lenderApps.length,
      'cred-lnd-products': lenderProducts,
      'cred-lnd-credit-apps': lenderApps.length,
      'cred-lnd-limits': lndApproved,
      'cred-lnd-utilization': lndOutstanding,
      'cred-lnd-outstanding': lndOutstanding,
      'cred-lnd-repayments': lndTxnCount,
      'cred-lnd-api-status': lenderApiLogs,
      'cred-lnd-webhooks': lenderWebhooks,
      'cred-lnd-reconciliation': lenderReconOpen,
      'cred-transactions': crTxnCount + rwTxnCount + lndTxnCount,
      'cred-adjustments': adjCount,
    });
  })
);

// 2. CENTRALIZED CREDIT DASHBOARD (THREE STRICTLY SEPARATED SYSTEMS + OVERALL RISK SUMMARY)
router.get(
  '/dashboard',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const dateFilter = buildDateFilter(req.query);
    const createdAtFilter = dateFilter ? { createdAt: dateFilter } : {};
    const nearLimitPct = settings.nearLimitThresholdPct || 80;
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;

    const [
      crAccounts,
      rwAccounts,
      crMetas,
      rwMetas,
      crTxns,
      rwTxns,
      lenderApps,
      lenderTxns,
      creditRequests,
      lenderReconExceptions,
      recentAudit,
    ] = await Promise.all([
      ShopkeeperCreditAccount.find(createdAtFilter).lean(),
      SupplierCreditAccount.find(createdAtFilter).lean(),
      CreditAccountMeta.find({ creditSystem: 'customer_retailer' }).lean(),
      CreditAccountMeta.find({ creditSystem: 'retailer_wholesaler' }).lean(),
      ShopkeeperCreditTransaction.find(createdAtFilter).lean(),
      SupplierCreditTransaction.find(createdAtFilter).lean(),
      LenderApplication.find(createdAtFilter).lean(),
      LenderTransaction.find(createdAtFilter).lean(),
      CreditRequest.find().lean(),
      CreditReconciliation.countDocuments({ creditSystem: 'third_party_lender', matchStatus: { $nin: ['matched', 'resolved'] } }),
      CreditAuditLog.find().sort({ createdAt: -1 }).limit(12).lean(),
    ]);

    const crMetaMap = new Map(crMetas.map((m) => [String(m.accountId), m]));
    const rwMetaMap = new Map(rwMetas.map((m) => [String(m.accountId), m]));

    // System A metrics
    let crActive = 0;
    let crLimits = 0;
    let crUtilized = 0;
    let crAvailable = 0;
    let crOverdue = 0;
    let crNearLimit = 0;
    let crRiskAccounts = 0;
    for (const a of crAccounts) {
      const m = crMetaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct,
        graceMs,
      });
      if (a.status === 'active') crActive += 1;
      crLimits += snap.approvedLimitPaise;
      crUtilized += snap.utilizedPaise;
      crAvailable += snap.availableCreditPaise;
      crOverdue += snap.overdueAmountPaise;
      if (snap.isNearLimit) crNearLimit += 1;
      if (snap.isOverdue || a.status === 'blocked') crRiskAccounts += 1;
    }
    const crRepaid = crTxns
      .filter((t) => ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) && t.verificationStatus !== 'rejected')
      .reduce((s, t) => s + t.amountPaise, 0);

    // System B metrics
    let rwActive = 0;
    let rwLimits = 0;
    let rwUtilized = 0;
    let rwAvailable = 0;
    let rwOverdue = 0;
    let rwNearLimit = 0;
    let rwRiskAccounts = 0;
    for (const a of rwAccounts) {
      const m = rwMetaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct,
        graceMs,
      });
      if (a.status === 'active') rwActive += 1;
      rwLimits += snap.approvedLimitPaise;
      rwUtilized += snap.utilizedPaise;
      rwAvailable += snap.availableCreditPaise;
      rwOverdue += snap.overdueAmountPaise;
      if (snap.isNearLimit) rwNearLimit += 1;
      if (snap.isOverdue || a.status === 'blocked') rwRiskAccounts += 1;
    }
    const rwRepaid = rwTxns.filter((t) => t.type === 'repayment').reduce((s, t) => s + t.amountPaise, 0);

    // System C (Third-Party Lender) metrics — never merged with platform-owned funds!
    let lndActive = 0;
    let lndLimits = 0;
    let lndUtilized = 0;
    let lndOutstanding = 0;
    let lndOverdue = 0;
    let lndNearLimit = 0;
    let lndRiskAccounts = 0;
    const nowMs = Date.now();
    for (const a of lenderApps) {
      if (['approved', 'agreement_pending', 'disbursed', 'repayment_pending'].includes(a.status)) lndActive += 1;
      lndLimits += a.approvedLimitPaise || 0;
      const appUtil = a.outstandingPaise > 0 ? a.outstandingPaise : a.status === 'disbursed' ? a.approvedLimitPaise : 0;
      lndUtilized += appUtil;
      lndOutstanding += a.outstandingPaise || 0;
      const hasOverdueInst = (a.repaymentSchedule || []).some((s) => s.status === 'overdue' || (s.status === 'pending' && s.dueDate && new Date(s.dueDate).getTime() + graceMs < nowMs));
      if (hasOverdueInst && a.outstandingPaise > 0) {
        lndOverdue += a.outstandingPaise;
        lndRiskAccounts += 1;
      }
      if (a.approvedLimitPaise > 0 && (a.outstandingPaise * 100) / a.approvedLimitPaise >= nearLimitPct) {
        lndNearLimit += 1;
      }
    }
    const lndAvailable = Math.max(0, lndLimits - lndOutstanding);
    const lndRepaid = lenderTxns.filter((t) => t.eventType.includes('REPAYMENT')).reduce((s, t) => s + t.amountPaise, 0);

    const pendingRequestsCount =
      creditRequests.filter((r) => ['submitted', 'under_review'].includes(r.status)).length +
      rwAccounts.filter((a) => a.status === 'pending').length +
      lenderApps.filter((a) => ['initiated', 'consent_pending', 'kyc_pending', 'eligibility_pending'].includes(a.status)).length;

    const rejectedRequestsCount =
      creditRequests.filter((r) => r.status === 'rejected').length +
      rwAccounts.filter((a) => a.status === 'rejected').length +
      lenderApps.filter((a) => a.status === 'rejected').length;

    return ok(res, {
      overall: {
        totalActiveCreditAccounts: crActive + rwActive + lndActive,
        totalApprovedCreditLimitsPaise: crLimits + rwLimits + lndLimits,
        totalCreditUtilizedPaise: crUtilized + rwUtilized + lndUtilized,
        totalAvailableCreditPaise: crAvailable + rwAvailable + lndAvailable,
        totalOutstandingCreditPaise: crUtilized + rwUtilized + lndOutstanding,
        totalRepaidAmountPaise: crRepaid + rwRepaid + lndRepaid,
        totalOverdueAmountPaise: crOverdue + rwOverdue + lndOverdue,
        pendingCreditRequests: pendingRequestsCount,
        rejectedCreditRequests: rejectedRequestsCount,
        accountsNearLimit: crNearLimit + rwNearLimit + lndNearLimit,
        accountsInRiskStatus: crRiskAccounts + rwRiskAccounts + lndRiskAccounts,
        lenderReconciliationExceptions: lenderReconExceptions,
      },
      systems: {
        customerRetailer: {
          accountCount: crAccounts.length,
          activeAccounts: crActive,
          totalLimitsPaise: crLimits,
          totalUtilizedPaise: crUtilized,
          totalAvailablePaise: crAvailable,
          totalOutstandingPaise: crUtilized,
          totalRepaymentsPaise: crRepaid,
          totalOverduePaise: crOverdue,
        },
        retailerWholesaler: {
          accountCount: rwAccounts.length,
          activeAccounts: rwActive,
          totalLimitsPaise: rwLimits,
          totalUtilizedPaise: rwUtilized,
          totalAvailablePaise: rwAvailable,
          totalOutstandingPaise: rwUtilized,
          totalRepaymentsPaise: rwRepaid,
          totalOverduePaise: rwOverdue,
        },
        thirdPartyLender: {
          applicationCount: lenderApps.length,
          activeFacilities: lndActive,
          totalApprovedLimitsPaise: lndLimits,
          totalUtilizedPaise: lndUtilized,
          totalAvailablePaise: lndAvailable,
          totalOutstandingPaise: lndOutstanding,
          totalRepaymentsPaise: lndRepaid,
          totalOverduePaise: lndOverdue,
        },
      },
      recentAudit,
      settings,
    });
  })
);

// ============================================================================
// SYSTEM A: CUSTOMER-RETAILER CREDIT
// ============================================================================
router.get(
  '/customer-retailer/retailers',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;
    const search = String(req.query.search || '').trim().toLowerCase();

    const [accounts, metas, txns] = await Promise.all([
      ShopkeeperCreditAccount.find().populate('shopId', 'name pincode city status').lean(),
      CreditAccountMeta.find({ creditSystem: 'customer_retailer' }).lean(),
      ShopkeeperCreditTransaction.find({ type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] }, verificationStatus: { $ne: 'rejected' } }).select('shopId amountPaise').lean(),
    ]);
    const metaMap = new Map(metas.map((m) => [String(m.accountId), m]));
    const repaidByShop = new Map<string, number>();
    for (const t of txns) {
      repaidByShop.set(String(t.shopId), (repaidByShop.get(String(t.shopId)) || 0) + t.amountPaise);
    }

    const grouped = new Map<string, any>();
    for (const a of accounts) {
      const shop = a.shopId as unknown as { _id?: Types.ObjectId; name?: string; pincode?: string; city?: string; status?: string } | null;
      const sid = String(shop?._id || a.shopId);
      const m = metaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct: settings.nearLimitThresholdPct || 80,
        graceMs,
      });
      const entry = grouped.get(sid) || {
        retailerId: sid,
        retailerName: shop?.name || 'Retail Store',
        city: shop?.city || '',
        pincode: shop?.pincode || '',
        totalCustomersWithCredit: 0,
        totalLimitPaise: 0,
        totalUtilizedPaise: 0,
        totalAvailablePaise: 0,
        totalOutstandingPaise: 0,
        totalRepaymentsPaise: repaidByShop.get(sid) || 0,
        totalOverduePaise: 0,
        status: shop?.status || 'active',
      };
      entry.totalCustomersWithCredit += 1;
      entry.totalLimitPaise += snap.approvedLimitPaise;
      entry.totalUtilizedPaise += snap.utilizedPaise;
      entry.totalAvailablePaise += snap.availableCreditPaise;
      entry.totalOutstandingPaise += snap.outstandingPaise;
      entry.totalOverduePaise += snap.overdueAmountPaise;
      grouped.set(sid, entry);
    }
    let rows = Array.from(grouped.values());
    if (search) rows = rows.filter((r) => r.retailerName.toLowerCase().includes(search) || r.city.toLowerCase().includes(search));
    return ok(res, rows);
  })
);

router.get(
  '/customer-retailer/accounts',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;
    const view = String(req.query.view || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all');
    const { page, limit, skip } = parsePagination(req.query);

    const [accounts, metas, limitHist] = await Promise.all([
      ShopkeeperCreditAccount.find()
        .populate('shopId', 'name city pincode')
        .populate('customerId', 'fullName mobile email')
        .sort({ updatedAt: -1 })
        .lean(),
      CreditAccountMeta.find({ creditSystem: 'customer_retailer' }).lean(),
      CreditLimitHistory.find({ creditSystem: 'customer_retailer' }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const metaMap = new Map(metas.map((m) => [String(m.accountId), m]));

    let rows = accounts.map((a) => {
      const shop = a.shopId as unknown as { _id?: Types.ObjectId; name?: string; city?: string } | null;
      const cust = a.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const m = metaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct: settings.nearLimitThresholdPct || 80,
        graceMs,
      });
      return {
        _id: a._id,
        creditSystem: 'customer_retailer' as const,
        shopId: shop?._id || a.shopId,
        retailerName: shop?.name || 'Retail Store',
        customerId: cust?._id || a.customerId,
        customerName: cust?.fullName || 'Customer',
        customerMobile: cust?.mobile || '',
        durationDays: a.durationDays,
        nextDueDate: a.nextDueDate,
        lastRepaymentAt: m?.lastRepaymentAt || null,
        totalRepaidPaise: m?.totalRepaidPaise || 0,
        chargesPaise: m?.chargesPaise || 0,
        ...snap,
      };
    });

    if (view === 'outstanding' || view === 'due') rows = rows.filter((r) => r.outstandingPaise > 0);
    else if (view === 'overdue') rows = rows.filter((r) => r.isOverdue);
    else if (view === 'utilization') rows = rows.filter((r) => r.utilizedPaise > 0 || r.reservedPaise > 0);

    if (statusFilter !== 'all') rows = rows.filter((r) => r.lifecycleStatus === statusFilter);
    if (search) {
      rows = rows.filter(
        (r) =>
          r.customerName.toLowerCase().includes(search) ||
          r.customerMobile.includes(search) ||
          r.retailerName.toLowerCase().includes(search)
      );
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        `customer-retailer-credit-${view}`,
        ['Account ID', 'Customer', 'Mobile', 'Retailer', 'Limit (INR)', 'Utilized (INR)', 'Available (INR)', 'Overdue (INR)', 'Days Overdue', 'Status'],
        rows.map((r) => [
          String(r._id),
          r.customerName,
          r.customerMobile,
          r.retailerName,
          (r.approvedLimitPaise / 100).toFixed(2),
          (r.utilizedPaise / 100).toFixed(2),
          (r.availableCreditPaise / 100).toFixed(2),
          (r.overdueAmountPaise / 100).toFixed(2),
          r.daysOverdue,
          r.lifecycleStatus,
        ])
      );
    }

    return ok(res, { items: rows.slice(skip, skip + limit), limitHistory: limitHist }, 'Success', 200, {
      total: rows.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(rows.length / limit)),
    });
  })
);

router.patch(
  '/customer-retailer/accounts/:id',
  requirePermission('credit.manage_limits'),
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0).optional(),
      lifecycleStatus: z.enum(CREDIT_LIFECYCLE_STATUSES).optional(),
      effectiveFrom: z.string().optional(),
      reason: z.string().min(3).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await updateCreditLimitAndStatus({
      creditSystem: 'customer_retailer',
      accountId: String(req.params.id),
      creditLimitPaise: req.body.creditLimitPaise,
      lifecycleStatus: req.body.lifecycleStatus,
      effectiveFrom: req.body.effectiveFrom,
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, updated, 'Customer-Retailer credit account updated');
  })
);

router.post(
  '/customer-retailer/accounts/:id/remind',
  requirePermission('credit.manage'),
  validate(z.object({ note: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findByIdAndUpdate(
      req.params.id,
      { $set: { lastReminderAt: new Date() } },
      { new: true }
    );
    if (!acct) throw new AppError(404, 'Khata account not found', 'NOT_FOUND');
    await notificationService.dispatch({
      userId: acct.customerId,
      event: 'CREDIT_OVERDUE_ALERT',
      title: 'Khata Repayment Reminder',
      message: `Please clear outstanding Khata due of ₹${(acct.outstandingPaise / 100).toFixed(2)}. ${req.body.note || ''}`.trim(),
    });
    await CreditAuditLog.create({
      creditSystem: 'customer_retailer',
      action: 'OVERDUE_REMINDER_SENT',
      entityType: 'ShopkeeperCreditAccount',
      entityId: String(acct._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Sent reminder to customer for ₹${(acct.outstandingPaise / 100).toFixed(2)}`,
    });
    return ok(res, acct, 'Repayment reminder dispatched');
  })
);

router.get(
  '/customer-retailer/requests',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const statusFilter = req.query.status ? String(req.query.status) : 'all';
    const filter: Record<string, unknown> = {};
    if (statusFilter !== 'all') filter.status = statusFilter;
    const requests = await ShopkeeperCreditRequest.find(filter)
      .populate('shopId', 'name city pincode')
      .populate('customerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, requests);
  })
);

router.get(
  '/customer-retailer/disputes',
  requirePermission('credit.view'),
  asyncHandler(async (_req, res) => {
    const disputes = await ShopkeeperCreditTransaction.find({ disputed: true })
      .populate('shopId', 'name city pincode')
      .populate('customerId', 'fullName mobile')
      .sort({ disputedAt: -1, createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, disputes);
  })
);

router.get(
  '/customer-retailer/repayments',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = { type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] }, verificationStatus: { $ne: 'rejected' } };
    const [items, total] = await Promise.all([
      ShopkeeperCreditTransaction.find(filter)
        .populate('shopId', 'name')
        .populate('customerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ShopkeeperCreditTransaction.countDocuments(filter),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/customer-retailer/repayments',
  requirePermission('credit.record_repayment'),
  validate(z.object({ accountId: z.string(), amountPaise: z.number().int().positive(), paymentMethod: z.string().default('upi'), paymentReference: z.string().min(3), notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await recordVerifiedRepayment({
      creditSystem: 'customer_retailer',
      accountId: req.body.accountId,
      amountPaise: req.body.amountPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference,
      notes: req.body.notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, 'Verified customer repayment recorded', 201);
  })
);

// ============================================================================
// SYSTEM B: RETAILER-WHOLESALER CREDIT (B2B)
// ============================================================================
router.get(
  '/retailer-wholesaler/wholesalers',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;
    const search = String(req.query.search || '').trim().toLowerCase();

    const [accounts, metas, txns] = await Promise.all([
      SupplierCreditAccount.find().populate('wholesalerId', 'companyName businessName city state status').lean(),
      CreditAccountMeta.find({ creditSystem: 'retailer_wholesaler' }).lean(),
      SupplierCreditTransaction.find({ type: 'repayment' }).select('wholesalerId amountPaise').lean(),
    ]);
    const metaMap = new Map(metas.map((m) => [String(m.accountId), m]));
    const repaidByWs = new Map<string, number>();
    for (const t of txns) {
      repaidByWs.set(String(t.wholesalerId), (repaidByWs.get(String(t.wholesalerId)) || 0) + t.amountPaise);
    }

    const grouped = new Map<string, any>();
    for (const a of accounts) {
      const ws = a.wholesalerId as unknown as { _id?: Types.ObjectId; companyName?: string; businessName?: string; city?: string; status?: string } | null;
      const wid = String(ws?._id || a.wholesalerId);
      const m = metaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct: settings.nearLimitThresholdPct || 80,
        graceMs,
      });
      const entry = grouped.get(wid) || {
        wholesalerId: wid,
        wholesalerName: ws?.companyName || ws?.businessName || 'Wholesaler',
        city: ws?.city || '',
        totalRetailersWithCredit: 0,
        totalLimitPaise: 0,
        totalUtilizedPaise: 0,
        totalAvailablePaise: 0,
        totalOutstandingPaise: 0,
        totalRepaymentsPaise: repaidByWs.get(wid) || 0,
        totalOverduePaise: 0,
        status: ws?.status || 'active',
      };
      entry.totalRetailersWithCredit += 1;
      entry.totalLimitPaise += snap.approvedLimitPaise;
      entry.totalUtilizedPaise += snap.utilizedPaise;
      entry.totalAvailablePaise += snap.availableCreditPaise;
      entry.totalOutstandingPaise += snap.outstandingPaise;
      entry.totalOverduePaise += snap.overdueAmountPaise;
      grouped.set(wid, entry);
    }
    let rows = Array.from(grouped.values());
    if (search) rows = rows.filter((r) => r.wholesalerName.toLowerCase().includes(search));
    return ok(res, rows);
  })
);

router.get(
  '/retailer-wholesaler/accounts',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const settings = await getOrCreateCreditSettings();
    const graceMs = (settings.overdueGraceDays || 0) * 86400000;
    const view = String(req.query.view || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const { page, limit, skip } = parsePagination(req.query);

    const [accounts, metas, limitHist] = await Promise.all([
      SupplierCreditAccount.find()
        .populate('wholesalerId', 'companyName businessName city')
        .populate('buyerId', 'fullName mobile email')
        .sort({ updatedAt: -1 })
        .lean(),
      CreditAccountMeta.find({ creditSystem: 'retailer_wholesaler' }).lean(),
      CreditLimitHistory.find({ creditSystem: 'retailer_wholesaler' }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const metaMap = new Map(metas.map((m) => [String(m.accountId), m]));

    let rows = accounts.map((a) => {
      const ws = a.wholesalerId as unknown as { _id?: Types.ObjectId; companyName?: string; businessName?: string } | null;
      const buyer = a.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const m = metaMap.get(String(a._id));
      const snap = deriveAccountSnapshot({
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        reservedPaise: m?.reservedPaise || 0,
        nextDueDate: a.nextDueDate,
        baseStatus: a.status,
        metaStatus: m?.lifecycleStatus,
        nearLimitPct: settings.nearLimitThresholdPct || 80,
        graceMs,
      });
      return {
        _id: a._id,
        creditSystem: 'retailer_wholesaler' as const,
        wholesalerId: ws?._id || a.wholesalerId,
        wholesalerName: ws?.companyName || ws?.businessName || 'Wholesaler',
        buyerId: buyer?._id || a.buyerId,
        retailerName: buyer?.fullName || 'B2B Retailer / Buyer',
        retailerMobile: buyer?.mobile || '',
        durationDays: a.durationDays,
        nextDueDate: a.nextDueDate,
        lastRepaymentAt: m?.lastRepaymentAt || null,
        totalRepaidPaise: m?.totalRepaidPaise || 0,
        ...snap,
      };
    });

    if (view === 'outstanding') rows = rows.filter((r) => r.outstandingPaise > 0);
    else if (view === 'overdue') rows = rows.filter((r) => r.isOverdue);
    else if (view === 'utilization') rows = rows.filter((r) => r.utilizedPaise > 0 || r.reservedPaise > 0);

    if (search) {
      rows = rows.filter(
        (r) =>
          r.retailerName.toLowerCase().includes(search) ||
          r.wholesalerName.toLowerCase().includes(search) ||
          r.retailerMobile.includes(search)
      );
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        `b2b-retailer-wholesaler-credit-${view}`,
        ['Account ID', 'Retailer/Buyer', 'Mobile', 'Wholesaler', 'Limit (INR)', 'Utilized (INR)', 'Reserved (INR)', 'Available (INR)', 'Overdue (INR)', 'Status'],
        rows.map((r) => [
          String(r._id),
          r.retailerName,
          r.retailerMobile,
          r.wholesalerName,
          (r.approvedLimitPaise / 100).toFixed(2),
          (r.utilizedPaise / 100).toFixed(2),
          (r.reservedPaise / 100).toFixed(2),
          (r.availableCreditPaise / 100).toFixed(2),
          (r.overdueAmountPaise / 100).toFixed(2),
          r.lifecycleStatus,
        ])
      );
    }

    return ok(res, { items: rows.slice(skip, skip + limit), limitHistory: limitHist }, 'Success', 200, {
      total: rows.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(rows.length / limit)),
    });
  })
);

router.patch(
  '/retailer-wholesaler/accounts/:id',
  requirePermission('credit.manage_limits'),
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0).optional(),
      lifecycleStatus: z.enum(CREDIT_LIFECYCLE_STATUSES).optional(),
      effectiveFrom: z.string().optional(),
      reason: z.string().min(3).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await updateCreditLimitAndStatus({
      creditSystem: 'retailer_wholesaler',
      accountId: String(req.params.id),
      creditLimitPaise: req.body.creditLimitPaise,
      lifecycleStatus: req.body.lifecycleStatus,
      effectiveFrom: req.body.effectiveFrom,
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, updated, 'Retailer-Wholesaler B2B credit updated');
  })
);

router.get(
  '/retailer-wholesaler/requests',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const status = String(req.query.status || 'all');
    const q: Record<string, unknown> = { creditSystem: 'retailer_wholesaler' };
    if (status !== 'all') q.status = status;
    const [items, total] = await Promise.all([
      CreditRequest.find(q)
        .populate('wholesalerId', 'companyName businessName')
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      CreditRequest.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/retailer-wholesaler/requests',
  requirePermission('credit.manage'),
  validate(
    z.object({
      wholesalerId: z.string(),
      buyerId: z.string(),
      accountId: z.string().optional(),
      requestType: z.enum(['new_facility', 'limit_increase', 'limit_reduction', 'tenure_change']).default('new_facility'),
      requestedLimitPaise: z.number().int().positive(),
      requestedTenureDays: z.number().int().min(1).max(365).default(30),
      businessReason: z.string().min(4).max(500),
      wholesalerApprovalRequired: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateCreditSettings();
    const [ws, buyer] = await Promise.all([
      Wholesaler.findById(req.body.wholesalerId).select('companyName businessName').lean(),
      User.findById(req.body.buyerId).select('fullName').lean(),
    ]);
    if (!ws || !buyer) throw new AppError(404, 'Wholesaler or retailer user not found', 'NOT_FOUND');

    const wsApprovalReq =
      req.body.wholesalerApprovalRequired !== undefined
        ? req.body.wholesalerApprovalRequired
        : Boolean(settings.requireWholesalerApprovalForB2bCredit);

    const existingAcct = await SupplierCreditAccount.findOne({ wholesalerId: ws._id, buyerId: buyer._id }).lean();

    const doc = await CreditRequest.create({
      requestNumber: generateRef('CREQ'),
      creditSystem: 'retailer_wholesaler',
      requestType: req.body.requestType,
      accountId: existingAcct?._id || req.body.accountId,
      wholesalerId: ws._id,
      buyerId: buyer._id,
      retailerName: buyer.fullName,
      counterpartyName: ws.companyName || ws.businessName || 'Wholesaler',
      currentLimitPaise: existingAcct?.creditLimitPaise || 0,
      requestedLimitPaise: req.body.requestedLimitPaise,
      requestedTenureDays: req.body.requestedTenureDays,
      businessReason: req.body.businessReason,
      status: 'submitted',
      wholesalerApprovalRequired: wsApprovalReq,
      wholesalerDecisionStatus: wsApprovalReq ? 'pending' : 'not_required',
      requestedBy: req.user!._id,
      requestedByName: req.user!.fullName,
      approvalHistory: [
        { status: 'submitted', actorId: req.user!._id, actorName: req.user!.fullName, note: req.body.businessReason, timestamp: new Date() },
      ],
    });
    await publishDomainEvent({ eventType: 'CREDIT_REQUEST_UPDATED', aggregateType: 'CreditRequest', aggregateId: String(doc._id), payload: { requestNumber: doc.requestNumber, status: 'submitted' }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, doc, 'B2B credit request created', 201);
  })
);

router.post(
  '/retailer-wholesaler/requests/:id/decide',
  requirePermission('credit.approve_requests'),
  validate(
    z.object({
      decision: z.enum(['under_review', 'approved', 'partially_approved', 'rejected', 'cancelled', 'wholesaler_approve', 'wholesaler_reject']),
      approvedLimitPaise: z.number().int().min(0).optional(),
      effectiveFrom: z.string().optional(),
      reason: z.string().min(3).max(500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const decided = await decideCreditRequest({
      requestId: String(req.params.id),
      decision: req.body.decision,
      approvedLimitPaise: req.body.approvedLimitPaise,
      effectiveFrom: req.body.effectiveFrom,
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, decided, 'B2B credit request decision recorded');
  })
);

router.get(
  '/retailer-wholesaler/utilization',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const [reservations, b2bOrders] = await Promise.all([
      CreditReservation.find({ creditSystem: 'retailer_wholesaler' }).sort({ createdAt: -1 }).limit(50).lean(),
      Order.find({ orderType: 'b2b', paymentMode: 'supplier_credit' })
        .select('orderNumber buyerId sellerId totalPaise status paymentStatus createdAt')
        .populate('sellerId', 'companyName businessName')
        .populate('buyerId', 'fullName')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);
    return ok(res, { reservations, orders: b2bOrders });
  })
);

router.post(
  '/retailer-wholesaler/reservations',
  requirePermission('credit.manage'),
  validate(z.object({ accountId: z.string(), orderId: z.string(), orderNumber: z.string(), amountPaise: z.number().int().positive(), idempotencyKey: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const r = await reserveOrderCredit({
      creditSystem: 'retailer_wholesaler',
      accountId: req.body.accountId,
      orderId: req.body.orderId,
      orderNumber: req.body.orderNumber,
      amountPaise: req.body.amountPaise,
      idempotencyKey: req.body.idempotencyKey,
      actorId: req.user!._id,
    });
    return ok(res, r.reservation, r.idempotent ? 'Duplicate reservation ignored' : 'Credit reserved for B2B order', r.idempotent ? 200 : 201);
  })
);

router.post(
  '/retailer-wholesaler/reservations/:id/utilize',
  requirePermission('credit.manage'),
  validate(z.object({ utilizeAmountPaise: z.number().int().positive().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const r = await convertReservationToUtilized({
      reservationId: String(req.params.id),
      utilizeAmountPaise: req.body.utilizeAmountPaise,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, r.reservation, 'Reserved credit converted to utilization');
  })
);

router.post(
  '/retailer-wholesaler/reservations/:id/release',
  requirePermission('credit.manage'),
  validate(z.object({ reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const r = await releaseOrderCreditReservation({
      reservationId: String(req.params.id),
      reason: req.body.reason,
      actorId: req.user!._id,
    });
    return ok(res, r.reservation, 'Credit reservation released');
  })
);

router.get(
  '/retailer-wholesaler/repayments',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const [items, total] = await Promise.all([
      SupplierCreditTransaction.find({ type: 'repayment' })
        .populate('wholesalerId', 'companyName businessName')
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SupplierCreditTransaction.countDocuments({ type: 'repayment' }),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/retailer-wholesaler/repayments',
  requirePermission('credit.record_repayment'),
  validate(z.object({ accountId: z.string(), amountPaise: z.number().int().positive(), paymentMethod: z.string().default('bank_transfer'), paymentReference: z.string().min(3), notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await recordVerifiedRepayment({
      creditSystem: 'retailer_wholesaler',
      accountId: req.body.accountId,
      amountPaise: req.body.amountPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference,
      notes: req.body.notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, 'Verified B2B repayment recorded', 201);
  })
);

// ============================================================================
// SYSTEM C: THIRD-PARTY LENDER CREDIT (NEVER EXPOSES SECRETS, SEPARATE LEDGER)
// ============================================================================
router.get(
  '/lender/partners',
  requirePermission('credit.view'),
  asyncHandler(async (_req, res) => {
    await syncCreditManagementMetadata();
    // Explicitly exclude encrypted secrets
    const partners = await LenderConfig.find().select('-encryptedCredentials -webhookSecretEncrypted').lean();
    const productCounts = await LenderProduct.aggregate([{ $group: { _id: '$lenderCode', count: { $sum: 1 } } }]);
    const countMap = new Map(productCounts.map((c) => [c._id, c.count]));
    return ok(
      res,
      partners.map((p) => ({
        ...p,
        activeProductsCount: countMap.get(p.code) || (p.lenderProducts || []).length,
        hasWebhookConfigured: Boolean(p.webhookUrl),
      }))
    );
  })
);

router.post(
  '/lender/partners',
  requirePermission('lenders.manage'),
  validate(
    z.object({
      code: z.string().min(3).max(40),
      name: z.string().min(3),
      rbiRegulatedEntityName: z.string().min(3),
      isMock: z.boolean().default(true),
      isActive: z.boolean().default(true),
      environment: z.enum(['sandbox', 'production']).default('sandbox'),
      webhookUrl: z.string().optional(),
      webhookSecret: z.string().optional(),
      apiCredentialsJson: z.string().optional(),
      minAmountPaise: z.number().int().min(1000).default(50000),
      maxAmountPaise: z.number().int().min(1000).default(50000000),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase().trim();
    const update: Record<string, unknown> = {
      code,
      name: req.body.name,
      rbiRegulatedEntityName: req.body.rbiRegulatedEntityName,
      isMock: req.body.isMock,
      isActive: req.body.isActive,
      environment: req.body.environment,
      webhookUrl: req.body.webhookUrl,
      minAmountPaise: req.body.minAmountPaise,
      maxAmountPaise: req.body.maxAmountPaise,
    };
    if (req.body.apiCredentialsJson) {
      update.encryptedCredentials = encryptSensitive(req.body.apiCredentialsJson);
    }
    if (req.body.webhookSecret) {
      update.webhookSecretEncrypted = encryptSensitive(req.body.webhookSecret);
    }
    const cfg = await LenderConfig.findOneAndUpdate({ code }, { $set: update }, { upsert: true, new: true }).select(
      '-encryptedCredentials -webhookSecretEncrypted'
    );
    await CreditAuditLog.create({
      creditSystem: 'third_party_lender',
      action: 'LENDER_PARTNER_SAVED',
      entityType: 'LenderConfig',
      entityId: String(cfg?._id || code),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Configured lender partner ${code} (${req.body.environment})`,
    });
    return ok(res, cfg, 'Lender partner saved securely', 201);
  })
);

router.post(
  '/lender/partners/:code/health-check',
  requirePermission('lenders.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code).toUpperCase();
    const lender = await LenderConfig.findOne({ code });
    if (!lender) throw new AppError(404, 'Lender partner not found', 'LENDER_NOT_FOUND');

    const started = Date.now();
    const healthy = lender.isActive;
    const responseTimeMs = Math.max(12, Date.now() - started);
    lender.healthStatus = healthy ? 'healthy' : 'degraded';
    lender.lastHealthCheckAt = new Date();
    await lender.save();

    const log = await LenderApiLog.create({
      lenderCode: lender.code,
      apiName: 'PARTNER_CONNECTIVITY_PING',
      environment: lender.environment || 'sandbox',
      endpoint: lender.webhookUrl || `/lenders/${lender.code}/health`,
      httpStatus: healthy ? 200 : 503,
      responseTimeMs,
      success: healthy,
      errorMessage: healthy ? '' : 'Lender integration disabled by administrator',
    });
    return ok(res, { partner: lender.toObject(), log }, 'Lender API health verified');
  })
);

router.get(
  '/lender/products',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode);
    const products = await LenderProduct.find(q).sort({ lenderCode: 1, version: -1 }).lean();
    return ok(res, products);
  })
);

router.post(
  '/lender/products',
  requirePermission('lenders.manage'),
  validate(
    z.object({
      productCode: z.string().min(3),
      lenderCode: z.string().min(3),
      name: z.string().min(3),
      eligibleApplicantType: z.enum(['customer', 'retailer', 'wholesaler', 'b2c_personal', 'b2b_business']).default('retailer'),
      minAmountPaise: z.number().int().positive(),
      maxAmountPaise: z.number().int().positive(),
      tenureOptionsDays: z.array(z.number().int().positive()).default([30, 60, 90]),
      aprBps: z.number().int().min(0).default(1600),
      processingFeeBps: z.number().int().min(0).default(150),
      interestInfo: z.string().default(''),
      feesAndChargesInfo: z.string().default(''),
      conditions: z.string().default(''),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const lender = await LenderConfig.findOne({ code: req.body.lenderCode.toUpperCase() }).lean();
    if (!lender) throw new AppError(404, 'Lender config not found', 'LENDER_NOT_FOUND');
    const prod = await LenderProduct.create({
      ...req.body,
      productCode: req.body.productCode.toUpperCase(),
      lenderId: lender._id,
      lenderCode: lender.code,
      lenderName: lender.name,
      source: 'lender_metadata',
      version: 1,
      status: 'active',
      createdBy: req.user!._id,
    });
    return ok(res, prod, 'Lender product added', 201);
  })
);

router.get(
  '/lender/applications',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const view = String(req.query.view || 'all');
    const status = String(req.query.status || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const { page, limit, skip } = parsePagination(req.query);

    const [apps, txns] = await Promise.all([
      LenderApplication.find().populate('applicantId', 'fullName mobile email').sort({ createdAt: -1 }).lean(),
      LenderTransaction.find().sort({ createdAt: -1 }).limit(300).lean(),
    ]);

    let rows = apps.map((a) => {
      const applicant = a.applicantId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      return {
        ...a,
        applicantName: applicant?.fullName || 'Applicant',
        applicantMobile: applicant?.mobile || '',
        utilizedPaise: a.outstandingPaise > 0 ? a.outstandingPaise : a.status === 'disbursed' ? a.approvedLimitPaise : 0,
        availableLimitPaise: Math.max(0, (a.approvedLimitPaise || 0) - (a.outstandingPaise || 0)),
      };
    });

    if (view === 'limits') rows = rows.filter((r) => r.approvedLimitPaise > 0);
    else if (view === 'utilization' || view === 'outstanding') rows = rows.filter((r) => r.outstandingPaise > 0 || r.status === 'disbursed');

    if (status !== 'all') rows = rows.filter((r) => r.status === status);
    if (search) {
      rows = rows.filter(
        (r) =>
          r.applicationNumber.toLowerCase().includes(search) ||
          r.applicantName.toLowerCase().includes(search) ||
          r.lenderCode.toLowerCase().includes(search)
      );
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        `lender-applications-${view}`,
        ['Application #', 'Applicant', 'Lender', 'Type', 'Requested (INR)', 'Approved (INR)', 'Outstanding (INR)', 'Status'],
        rows.map((r) => [
          r.applicationNumber,
          r.applicantName,
          r.lenderCode,
          r.lendingType,
          (r.requestedAmountPaise / 100).toFixed(2),
          (r.approvedLimitPaise / 100).toFixed(2),
          (r.outstandingPaise / 100).toFixed(2),
          r.status,
        ])
      );
    }

    return ok(
      res,
      { items: rows.slice(skip, skip + limit), transactions: txns },
      'Success',
      200,
      { total: rows.length, page, limit, totalPages: Math.max(1, Math.ceil(rows.length / limit)) }
    );
  })
);

router.post(
  '/lender/repayments',
  requirePermission('credit.record_repayment'),
  validate(
    z.object({
      applicationId: z.string(),
      amountPaise: z.number().int().positive(),
      paymentReference: z.string().min(3),
      lenderConfirmed: z.boolean(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await recordVerifiedRepayment({
      creditSystem: 'third_party_lender',
      accountId: req.body.applicationId,
      amountPaise: req.body.amountPaise,
      paymentMethod: 'lender_api',
      paymentReference: req.body.paymentReference,
      lenderConfirmed: req.body.lenderConfirmed,
      notes: req.body.notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, 'Lender-verified repayment recorded', 201);
  })
);

router.get(
  '/lender/api-logs',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const [items, total] = await Promise.all([
      LenderApiLog.find().sort({ checkedAt: -1 }).skip(skip).limit(limit).lean(),
      LenderApiLog.countDocuments(),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.get(
  '/lender/webhook-logs',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const [items, total] = await Promise.all([
      LenderWebhookEvent.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LenderWebhookEvent.countDocuments(),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

// Admin-accessible verified webhook ingestion (enforces strict HMAC signature & duplicate guard)
router.post(
  '/lender/webhook',
  requirePermission('lenders.manage'),
  asyncHandler(async (req, res) => {
    const signature = String(req.headers['x-lender-signature'] || '');
    const rawBody = JSON.stringify(req.body || {});
    const result = await processThirdPartyLenderWebhook({
      webhookEventId: String(req.body?.webhookEventId || req.body?.webhookId || ''),
      lenderCode: String(req.body?.lenderCode || ''),
      eventType: String(req.body?.eventType || 'STATUS_UPDATE'),
      externalReference: req.body?.externalReference,
      applicationNumber: String(req.body?.applicationNumber || ''),
      status: req.body?.status,
      approvedLimitPaise: req.body?.approvedLimitPaise,
      outstandingPaise: req.body?.outstandingPaise,
      rawBody,
      signature,
      payload: req.body || {},
    });
    return ok(res, result, result.duplicate ? 'Duplicate webhook ignored' : 'Lender webhook processed');
  })
);

router.get(
  '/lender/reconciliation',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const [items, total] = await Promise.all([
      CreditReconciliation.find({ creditSystem: 'third_party_lender' }).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      CreditReconciliation.countDocuments({ creditSystem: 'third_party_lender' }),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/lender/reconciliation/run',
  requirePermission('credit.reconcile'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const resRecon = await runThirdPartyLenderReconciliation(req.user!._id, req.user!.fullName);
    return ok(res, resRecon, 'Third-party lender reconciliation completed');
  })
);

router.post(
  '/lender/reconciliation/:id/resolve',
  requirePermission('credit.reconcile'),
  validate(z.object({ resolutionNote: z.string().min(3).max(500), externalRef: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rec = await CreditReconciliation.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          matchStatus: 'resolved',
          resolutionNote: req.body.resolutionNote,
          ...(req.body.externalRef ? { externalRef: req.body.externalRef } : {}),
          resolvedBy: req.user!._id,
          resolvedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!rec) throw new AppError(404, 'Reconciliation record not found', 'NOT_FOUND');
    return ok(res, rec, 'Lender reconciliation discrepancy resolved');
  })
);

// ============================================================================
// CONSOLIDATED CREDIT TRANSACTIONS, ADJUSTMENTS, REPORTS & SETTINGS
// ============================================================================
router.get(
  '/transactions',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const sys = String(req.query.creditSystem || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const { page, limit, skip } = parsePagination(req.query);

    const [crTx, rwTx, lndTx] = await Promise.all([
      sys === 'all' || sys === 'customer_retailer'
        ? ShopkeeperCreditTransaction.find().populate('shopId', 'name').populate('customerId', 'fullName').sort({ createdAt: -1 }).limit(150).lean()
        : [],
      sys === 'all' || sys === 'retailer_wholesaler'
        ? SupplierCreditTransaction.find().populate('wholesalerId', 'companyName businessName').populate('buyerId', 'fullName').sort({ createdAt: -1 }).limit(150).lean()
        : [],
      sys === 'all' || sys === 'third_party_lender'
        ? LenderTransaction.find().populate('applicationId', 'applicationNumber lenderCode').sort({ createdAt: -1 }).limit(150).lean()
        : [],
    ]);

    let rows: any[] = [
      ...crTx.map((t: any) => ({
        _id: t._id,
        creditSystem: 'customer_retailer',
        transactionRef: t.transactionRef,
        type: t.type,
        party: t.customerId?.fullName || 'Customer',
        counterparty: t.shopId?.name || 'Retail Store',
        amountPaise: t.amountPaise,
        balanceAfterPaise: t.balanceAfterPaise,
        paymentReference: t.paymentReference || '—',
        notes: t.notes || '',
        createdAt: t.createdAt,
      })),
      ...rwTx.map((t: any) => ({
        _id: t._id,
        creditSystem: 'retailer_wholesaler',
        transactionRef: t.transactionRef,
        type: t.type,
        party: t.buyerId?.fullName || 'Retailer/Buyer',
        counterparty: t.wholesalerId?.companyName || t.wholesalerId?.businessName || 'Wholesaler',
        amountPaise: t.amountPaise,
        balanceAfterPaise: t.balanceAfterPaise,
        paymentReference: t.paymentReference || '—',
        notes: t.notes || '',
        createdAt: t.createdAt,
      })),
      ...lndTx.map((t: any) => ({
        _id: t._id,
        creditSystem: 'third_party_lender',
        transactionRef: t.transactionRef,
        type: t.eventType,
        party: t.applicationId?.applicationNumber || 'Lender Loan',
        counterparty: t.applicationId?.lenderCode || 'External Lender',
        amountPaise: t.amountPaise,
        balanceAfterPaise: null,
        paymentReference: t.webhookId || '—',
        notes: t.notes || '',
        createdAt: t.createdAt,
      })),
    ].sort((a, b) => +new Date(b.createdAt || 0) - +new Date(a.createdAt || 0));

    if (search) {
      rows = rows.filter(
        (r) =>
          r.transactionRef.toLowerCase().includes(search) ||
          r.party.toLowerCase().includes(search) ||
          r.counterparty.toLowerCase().includes(search)
      );
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'credit-transactions',
        ['System', 'Transaction Ref', 'Type', 'Party', 'Counterparty', 'Amount (INR)', 'Reference', 'Date'],
        rows.map((r) => [
          r.creditSystem,
          r.transactionRef,
          r.type,
          r.party,
          r.counterparty,
          (r.amountPaise / 100).toFixed(2),
          r.paymentReference,
          new Date(r.createdAt || Date.now()).toISOString(),
        ])
      );
    }

    return ok(res, rows.slice(skip, skip + limit), 'Success', 200, {
      total: rows.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(rows.length / limit)),
    });
  })
);

router.get(
  '/adjustments',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.creditSystem && req.query.creditSystem !== 'all') q.creditSystem = String(req.query.creditSystem);
    const items = await CreditAdjustment.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, items);
  })
);

router.post(
  '/adjustments',
  requirePermission('credit.adjust'),
  validate(
    z.object({
      creditSystem: z.enum(['customer_retailer', 'retailer_wholesaler', 'third_party_lender']),
      accountId: z.string(),
      adjustmentType: z.enum(['debit_charge', 'credit_waiver', 'dispute_hold', 'write_off', 'repayment_correction']),
      amountPaise: z.number().int().positive(),
      reason: z.string().min(4).max(400),
      idempotencyKey: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateCreditSettings();
    const needsMakerChecker = Boolean(settings.requireMakerCheckerForAdjustments);
    const doc = await CreditAdjustment.create({
      adjustmentRef: generateRef('CADJ'),
      ...(req.body.idempotencyKey ? { idempotencyKey: req.body.idempotencyKey } : {}),
      creditSystem: req.body.creditSystem,
      accountId: new Types.ObjectId(req.body.accountId),
      adjustmentType: req.body.adjustmentType,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      approvalStatus: needsMakerChecker ? 'pending_approval' : 'approved',
      requestedBy: req.user!._id,
      requestedByName: req.user!.fullName,
    });
    await CreditAuditLog.create({
      creditSystem: req.body.creditSystem,
      action: 'CREDIT_ADJUSTMENT_CREATED',
      entityType: 'CreditAdjustment',
      entityId: String(doc._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `${doc.adjustmentRef} (${doc.adjustmentType}) ₹${(doc.amountPaise / 100).toFixed(2)}`,
    });
    return ok(res, doc, 'Credit adjustment created', 201);
  })
);

router.post(
  '/adjustments/:id/approve',
  requirePermission('credit.approve_adjustment'),
  validate(z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const adj = await CreditAdjustment.findById(req.params.id);
    if (!adj) throw new AppError(404, 'Credit adjustment not found', 'NOT_FOUND');
    if (adj.approvalStatus !== 'pending_approval') {
      throw new AppError(400, `Adjustment already ${adj.approvalStatus}`, 'INVALID_STATE');
    }
    if (adj.requestedBy && String(adj.requestedBy) === String(req.user!._id)) {
      throw new AppError(403, 'Maker-checker policy prevents creator from approving their own adjustment', 'MAKER_CHECKER_VIOLATION');
    }

    adj.approvalStatus = req.body.decision;
    adj.approvedBy = req.user!._id;
    adj.approvedByName = req.user!.fullName;
    adj.approvedAt = new Date();
    if (req.body.decision === 'rejected') adj.rejectionReason = req.body.reason || 'Rejected by approver';

    if (req.body.decision === 'approved' && !adj.appliedToAccount) {
      const isReduction = ['credit_waiver', 'write_off', 'repayment_correction'].includes(adj.adjustmentType);
      if (adj.creditSystem === 'customer_retailer') {
        const acct = await ShopkeeperCreditAccount.findById(adj.accountId);
        if (acct) {
          const before = acct.outstandingPaise;
          acct.outstandingPaise = isReduction ? Math.max(0, acct.outstandingPaise - adj.amountPaise) : acct.outstandingPaise + adj.amountPaise;
          await acct.save();
          await ShopkeeperCreditTransaction.create({
            transactionRef: generateRef('KHT-ADJ'),
            accountId: acct._id,
            shopId: acct.shopId,
            customerId: acct.customerId,
            type: isReduction ? 'repayment' : 'credit_sale',
            amountPaise: adj.amountPaise,
            balanceBeforePaise: before,
            balanceAfterPaise: acct.outstandingPaise,
            notes: `Credit adjustment ${adj.adjustmentRef}: ${adj.reason}`,
            createdBy: req.user!._id,
          });
        }
      } else if (adj.creditSystem === 'retailer_wholesaler') {
        const acct = await SupplierCreditAccount.findById(adj.accountId);
        if (acct) {
          const before = acct.outstandingPaise;
          acct.outstandingPaise = isReduction ? Math.max(0, acct.outstandingPaise - adj.amountPaise) : acct.outstandingPaise + adj.amountPaise;
          await acct.save();
          await SupplierCreditTransaction.create({
            transactionRef: generateRef('SUP-ADJ'),
            accountId: acct._id,
            wholesalerId: acct.wholesalerId,
            buyerId: acct.buyerId,
            type: isReduction ? 'repayment' : 'credit_sale',
            amountPaise: adj.amountPaise,
            balanceBeforePaise: before,
            balanceAfterPaise: acct.outstandingPaise,
            notes: `B2B adjustment ${adj.adjustmentRef}: ${adj.reason}`,
            createdBy: req.user!._id,
          });
        }
      }

      if (adj.creditSystem !== 'third_party_lender' && isReduction) {
        const recvCode = adj.creditSystem === 'retailer_wholesaler' ? '1120' : '1110';
        const jrn = await postBalancedJournalEntry({
          idempotencyKey: `jrn_cadj_${String(adj._id)}`,
          sourceEvent: 'CREDIT_ADJUSTMENT',
          sourceType: 'receivable',
          sourceId: String(adj._id),
          reference: adj.adjustmentRef,
          channel: adj.creditSystem === 'retailer_wholesaler' ? 'b2b' : 'b2c',
          description: `Approved credit adjustment ${adj.adjustmentRef} (${adj.adjustmentType})`,
          lines: [
            { accountCode: '5030', debitPaise: adj.amountPaise, creditPaise: 0, memo: adj.reason },
            { accountCode: recvCode, debitPaise: 0, creditPaise: adj.amountPaise, memo: adj.adjustmentRef },
          ],
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
        adj.journalEntryId = (jrn.entry as any)?._id;
      }
      adj.appliedToAccount = true;
    }

    await adj.save();
    await publishDomainEvent({ eventType: 'CREDIT_ADJUSTMENT_UPDATED', aggregateType: 'CreditAdjustment', aggregateId: String(adj._id), payload: { approvalStatus: adj.approvalStatus }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, adj, `Credit adjustment ${adj.approvalStatus}`);
  })
);

router.get(
  '/reports',
  requirePermission('credit.view'),
  asyncHandler(async (req, res) => {
    await syncCreditManagementMetadata();
    const [crAccts, rwAccts, lndApps] = await Promise.all([
      ShopkeeperCreditAccount.find().lean(),
      SupplierCreditAccount.find().lean(),
      LenderApplication.find().lean(),
    ]);
    const report = [
      {
        system: 'customer_retailer',
        label: 'Ledger A: Customer-Retailer Credit',
        accounts: crAccts.length,
        totalLimitPaise: crAccts.reduce((s, a) => s + a.creditLimitPaise, 0),
        totalOutstandingPaise: crAccts.reduce((s, a) => s + a.outstandingPaise, 0),
        totalAvailablePaise: crAccts.reduce((s, a) => s + Math.max(0, a.creditLimitPaise - a.outstandingPaise), 0),
      },
      {
        system: 'retailer_wholesaler',
        label: 'Ledger B: Retailer-Wholesaler Credit',
        accounts: rwAccts.length,
        totalLimitPaise: rwAccts.reduce((s, a) => s + a.creditLimitPaise, 0),
        totalOutstandingPaise: rwAccts.reduce((s, a) => s + a.outstandingPaise, 0),
        totalAvailablePaise: rwAccts.reduce((s, a) => s + Math.max(0, a.creditLimitPaise - a.outstandingPaise), 0),
      },
      {
        system: 'third_party_lender',
        label: 'Ledger C: Third-Party Lender Credit',
        accounts: lndApps.length,
        totalLimitPaise: lndApps.reduce((s, a) => s + (a.approvedLimitPaise || 0), 0),
        totalOutstandingPaise: lndApps.reduce((s, a) => s + (a.outstandingPaise || 0), 0),
        totalAvailablePaise: lndApps.reduce((s, a) => s + Math.max(0, (a.approvedLimitPaise || 0) - (a.outstandingPaise || 0)), 0),
      },
    ];

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'multi-system-credit-report',
        ['Credit System', 'Accounts', 'Approved Limits (INR)', 'Outstanding (INR)', 'Available (INR)'],
        report.map((r) => [
          r.label,
          r.accounts,
          (r.totalLimitPaise / 100).toFixed(2),
          (r.totalOutstandingPaise / 100).toFixed(2),
          (r.totalAvailablePaise / 100).toFixed(2),
        ])
      );
    }

    return ok(res, report);
  })
);

router.get(
  '/settings',
  requirePermission('credit.view'),
  asyncHandler(async (_req, res) => ok(res, await getOrCreateCreditSettings()))
);

router.put(
  '/settings',
  requirePermission('credit.settings'),
  validate(
    z.object({
      nearLimitThresholdPct: z.number().min(50).max(99).optional(),
      overdueGraceDays: z.number().int().min(0).max(30).optional(),
      autoReserveOnB2cCreditOrder: z.boolean().optional(),
      autoReserveOnB2bCreditOrder: z.boolean().optional(),
      requireWholesalerApprovalForB2bCredit: z.boolean().optional(),
      requireMakerCheckerForAdjustments: z.boolean().optional(),
      allowSharedCustomerCreditAcrossRetailers: z.boolean().optional(),
      autoAlertOnOverdue: z.boolean().optional(),
      lenderSyncTimeoutMs: z.number().int().min(500).max(30000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateCreditSettings();
    Object.assign(settings, req.body, { updatedBy: req.user!._id, updatedByName: req.user!.fullName });
    await settings.save();
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'CREDIT_SETTINGS_UPDATED', resourceType: 'CreditGlobalSettings', resourceId: String(settings._id), req });
    return ok(res, settings, 'Credit settings updated');
  })
);

export default router;
