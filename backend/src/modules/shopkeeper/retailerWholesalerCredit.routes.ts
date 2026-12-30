import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Wholesaler, WholesalerWarehouse } from '../../models/Business.js';
import { Product } from '../../models/Catalog.js';
import {
  CreditAdjustment,
  CreditLimitHistory,
  CreditRequest,
  CreditReservation,
  SupplierCreditDueSchedule,
  SupplierCreditRepayment,
  SupplierCreditStatement,
} from '../../models/CreditManagement.js';
import { SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { Notification } from '../../models/Platform.js';
import { RetailerB2BCreditSettings } from '../../models/RetailerErp.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { DomainEventType, publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { checkWholesalerServiceabilityForPincode, resolveDateWindow } from '../../services/retailerB2bMarketplaceService.js';
import { getEffectiveCreditCap, recordCreditAudit } from '../../services/supplierCreditService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

function csvCell(v: unknown): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

function getEffectiveAccountExposure(acct: { outstandingPaise?: number; reservedPaise?: number }) {
  const outstanding = acct.outstandingPaise || 0;
  const reserved = acct.reservedPaise || 0;
  return { outstanding, reserved, exposure: outstanding + reserved };
}

function getUtilizationThresholdStatus(usedPct: number, warningPct = 70, highPct = 85) {
  if (usedPct >= 100) return 'limit_reached';
  if (usedPct >= highPct) return 'high_utilization';
  if (usedPct >= warningPct) return 'warning';
  return 'healthy';
}

async function getOrCreateRetailerCreditSettings(shopId: Types.ObjectId | string) {
  return RetailerB2BCreditSettings.findOneAndUpdate(
    { shopId },
    { $setOnInsert: { shopId } },
    { upsert: true, new: true }
  );
}

async function emitWholesalerCreditEvent(params: {
  eventType: DomainEventType;
  buyerId: Types.ObjectId | string;
  wholesalerOwnerId?: Types.ObjectId | string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}) {
  const targets = [String(params.buyerId)];
  if (params.wholesalerOwnerId) targets.push(String(params.wholesalerOwnerId));
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: params.aggregateType,
    aggregateId: params.aggregateId,
    targetUserIds: Array.from(new Set(targets)),
    targetRoles: ['super_admin', 'finance_manager'],
    payload: params.payload,
  }).catch(() => {});
}

export function createRetailerWholesalerCreditRouter() {
  const router = Router();

  // 1. Dashboard (18 KPIs + Wholesaler-wise Table + 9 Real-Data Charts + 6 Date Filters)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const { from, to, preset } = resolveDateWindow(
        req.query.preset ? String(req.query.preset) : undefined,
        req.query.startDate ? String(req.query.startDate) : undefined,
        req.query.endDate ? String(req.query.endDate) : undefined
      );
      const settings = await getOrCreateRetailerCreditSettings(shop._id);
      const now = new Date();
      const istOffsetMs = 5.5 * 3600000;
      const istNow = new Date(now.getTime() + istOffsetMs);
      const todayStart = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs);
      const monthStart = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1) - istOffsetMs);
      const upcomingCutoff = new Date(now.getTime() + (settings.upcomingDueWindowDays || 7) * 86400000);

      const [
        allWholesalers,
        accounts,
        requests,
        txns,
        windowTxns,
        repayments,
        dueSchedules,
        warehouses,
      ] = await Promise.all([
        Wholesaler.find({ approvalStatus: 'approved', accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] } })
          .select('companyName city state pincode supplierCreditEnabled creditSettings')
          .lean(),
        SupplierCreditAccount.find({ buyerId: shop.ownerId })
          .populate('wholesalerId', 'companyName city state pincode supplierCreditEnabled creditSettings')
          .sort({ updatedAt: -1 })
          .lean(),
        CreditRequest.find({ creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId }).sort({ createdAt: -1 }).lean(),
        SupplierCreditTransaction.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).lean(),
        SupplierCreditTransaction.find({ buyerId: shop.ownerId, createdAt: { $gte: from, $lte: to } }).sort({ createdAt: 1 }).lean(),
        SupplierCreditRepayment.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).lean(),
        SupplierCreditDueSchedule.find({ buyerId: shop.ownerId, remainingAmountPaise: { $gt: 0 } }).sort({ dueDate: 1 }).lean(),
        WholesalerWarehouse.find({ isActive: true, isPrimary: true }).select('wholesalerId name city').lean(),
      ]);

      const whMap = new Map(warehouses.map((w) => [String(w.wholesalerId), w]));

      const accountRows = accounts.map((a) => {
        const wsObj = a.wholesalerId as unknown as {
          _id?: Types.ObjectId;
          companyName?: string;
          city?: string;
          pincode?: string;
          creditSettings?: { maxOutstandingPaise?: number };
        };
        const wsId = String(wsObj?._id || a.wholesalerId);
        const cap = getEffectiveCreditCap(a, wsObj?.creditSettings?.maxOutstandingPaise);
        const { outstanding, reserved, exposure } = getEffectiveAccountExposure(a);
        const available = a.status === 'active' ? Math.max(0, cap - exposure) : 0;
        const usedPct = cap > 0 ? Math.min(100, Math.round((exposure / cap) * 1000) / 10) : 0;

        const acctSchedules = dueSchedules.filter((s) => String(s.accountId) === String(a._id));
        const overduePaise = acctSchedules
          .filter((s) => new Date(s.dueDate).getTime() < now.getTime())
          .reduce((sum, s) => sum + s.remainingAmountPaise, 0);
        const upcomingDuePaise = acctSchedules
          .filter((s) => {
            const dt = new Date(s.dueDate).getTime();
            return dt >= now.getTime() && dt <= upcomingCutoff.getTime();
          })
          .reduce((sum, s) => sum + s.remainingAmountPaise, 0);

        const acctOverdueFallback =
          overduePaise === 0 && outstanding > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() < now.getTime()
            ? outstanding
            : overduePaise;
        const acctUpcomingFallback =
          upcomingDuePaise === 0 && outstanding > 0 && a.nextDueDate &&
          new Date(a.nextDueDate).getTime() >= now.getTime() &&
          new Date(a.nextDueDate).getTime() <= upcomingCutoff.getTime()
            ? outstanding
            : upcomingDuePaise;

        const lastTxn = txns.find((t) => String(t.accountId) === String(a._id));
        const primaryWh = whMap.get(wsId);

        return {
          _id: String(a._id),
          accountNumber: a.accountNumber || `WCA-${String(a._id).slice(-6).toUpperCase()}`,
          wholesalerId: wsId,
          wholesalerName: wsObj?.companyName || 'Wholesaler',
          warehouseName: primaryWh?.name || wsObj?.city || 'Main Depot',
          creditLimitPaise: a.creditLimitPaise,
          effectiveCapPaise: cap,
          outstandingPaise: outstanding,
          reservedPaise: reserved,
          usedCreditPaise: exposure,
          availableCreditPaise: available,
          upcomingDuePaise: acctUpcomingFallback,
          overduePaise: acctOverdueFallback,
          nextDueDate: a.nextDueDate || acctSchedules[0]?.dueDate || null,
          status: a.status,
          utilizationPct: usedPct,
          alertLevel: getUtilizationThresholdStatus(usedPct, settings.warningThresholdPct, settings.highUtilizationThresholdPct),
          lastTransactionAt: (lastTxn as { createdAt?: Date } | undefined)?.createdAt || a.lastRepaymentAt || null,
        };
      });

      const activeAccounts = accountRows.filter((a) => a.status === 'active');
      const totalApprovedCreditLimitPaise = activeAccounts.reduce((s, a) => s + a.creditLimitPaise, 0);
      const totalUsedCreditPaise = accountRows.reduce((s, a) => s + a.usedCreditPaise, 0);
      const totalAvailableCreditPaise = activeAccounts.reduce((s, a) => s + a.availableCreditPaise, 0);
      const totalOutstandingAmountPaise = accountRows.reduce((s, a) => s + a.outstandingPaise, 0);
      const upcomingDueAmountPaise = accountRows.reduce((s, a) => s + a.upcomingDuePaise, 0);
      const totalOverdueAmountPaise = accountRows.reduce((s, a) => s + a.overduePaise, 0);

      const todayCreditPurchasesPaise = txns
        .filter((t) => t.type === 'credit_sale' && new Date((t as { createdAt?: Date }).createdAt || 0) >= todayStart)
        .reduce((s, t) => s + t.amountPaise, 0);
      const monthlyCreditPurchasesPaise = txns
        .filter((t) => t.type === 'credit_sale' && new Date((t as { createdAt?: Date }).createdAt || 0) >= monthStart)
        .reduce((s, t) => s + t.amountPaise, 0);
      const todayRepaymentsPaise = repayments
        .filter((r) => r.verificationStatus === 'verified' && new Date((r as { createdAt?: Date }).createdAt || 0) >= todayStart)
        .reduce((s, r) => s + r.amountPaidPaise, 0);
      const monthlyRepaymentsPaise = repayments
        .filter((r) => r.verificationStatus === 'verified' && new Date((r as { createdAt?: Date }).createdAt || 0) >= monthStart)
        .reduce((s, r) => s + r.amountPaidPaise, 0);

      // 9 Real-Data Charts
      const monthMap = new Map<string, { month: string; purchasesPaise: number; repaymentsPaise: number; outstandingClosePaise: number }>();
      for (const t of windowTxns) {
        const dt = new Date((t as { createdAt?: Date }).createdAt || now);
        const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const cur = monthMap.get(k) || { month: k, purchasesPaise: 0, repaymentsPaise: 0, outstandingClosePaise: 0 };
        if (t.type === 'credit_sale') cur.purchasesPaise += t.amountPaise;
        if (['repayment', 'partial_repayment', 'full_repayment'].includes(t.type)) cur.repaymentsPaise += t.amountPaise;
        cur.outstandingClosePaise = t.balanceAfterPaise;
        monthMap.set(k, cur);
      }
      const monthlyRows = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month));

      const statusDistMap = new Map<string, number>();
      for (const a of accountRows) statusDistMap.set(a.status, (statusDistMap.get(a.status) || 0) + 1);

      return ok(res, {
        window: { preset, from, to },
        kpis: {
          totalWholesalers: allWholesalers.length,
          wholesalersOfferingCredit: allWholesalers.filter((w) => w.supplierCreditEnabled).length,
          totalCreditRequests: requests.length,
          pendingCreditRequests: requests.filter((r) => ['submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(r.status)).length,
          approvedCreditAccounts: activeAccounts.length,
          rejectedCreditRequests: requests.filter((r) => r.status === 'rejected').length,
          totalApprovedCreditLimitPaise,
          totalUsedCreditPaise,
          totalAvailableCreditPaise,
          totalOutstandingAmountPaise,
          upcomingDueAmountPaise,
          totalOverdueAmountPaise,
          todayCreditPurchasesPaise,
          monthlyCreditPurchasesPaise,
          todayRepaymentsPaise,
          monthlyRepaymentsPaise,
          accountsNearCreditLimit: activeAccounts.filter((a) => a.utilizationPct >= settings.highUtilizationThresholdPct).length,
          suspendedCreditAccounts: accountRows.filter((a) => a.status === 'blocked').length,
        },
        accounts: accountRows,
        charts: {
          wholesalerUtilization: accountRows.map((a) => ({ label: a.wholesalerName, usedPaise: a.usedCreditPaise, limitPaise: a.creditLimitPaise, utilizationPct: a.utilizationPct })),
          monthlyCreditPurchases: monthlyRows.map((m) => ({ month: m.month, amountPaise: m.purchasesPaise })),
          monthlyRepayments: monthlyRows.map((m) => ({ month: m.month, amountPaise: m.repaymentsPaise })),
          outstandingTrends: monthlyRows.map((m) => ({ month: m.month, outstandingPaise: m.outstandingClosePaise })),
          overdueTrends: accountRows.filter((a) => a.overduePaise > 0).map((a) => ({ wholesalerName: a.wholesalerName, overduePaise: a.overduePaise })),
          creditLimitDistribution: activeAccounts.map((a) => ({ wholesalerName: a.wholesalerName, limitPaise: a.creditLimitPaise })),
          paymentPerformance: accountRows.map((a) => {
            const wsPaid = repayments.filter((r) => String(r.accountId) === a._id && r.verificationStatus === 'verified').reduce((s, r) => s + r.amountPaidPaise, 0);
            return { wholesalerName: a.wholesalerName, repaidPaise: wsPaid, outstandingPaise: a.outstandingPaise };
          }),
          topWholesalersByUsage: [...accountRows].sort((a, b) => b.usedCreditPaise - a.usedCreditPaise).slice(0, 8).map((a) => ({ wholesalerName: a.wholesalerName, usedPaise: a.usedCreditPaise })),
          accountStatusDistribution: Array.from(statusDistMap.entries()).map(([status, count]) => ({ status, count })),
        },
      });
    })
  );

  // 2. Discover Credit-Enabled Wholesalers (Integrated with Module 10 Marketplace)
  router.get(
    '/wholesalers',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const q = req.query.q ? String(req.query.q).trim() : '';
      const creditAvailableOnly = req.query.creditAvailable !== 'false';
      const onlyServiceable = req.query.onlyServiceable === 'true';
      const tenureFilter = req.query.tenureDays ? Number(req.query.tenureDays) : undefined;
      const filterState = req.query.filterState ? String(req.query.filterState) : 'all';

      const wsFilter: Record<string, unknown> = {
        approvalStatus: 'approved',
        accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
        discoveryVisible: { $ne: false },
      };
      if (creditAvailableOnly) wsFilter.supplierCreditEnabled = true;
      if (req.query.city) wsFilter.city = new RegExp(String(req.query.city).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (req.query.district) wsFilter.district = new RegExp(String(req.query.district).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (req.query.state) wsFilter.state = new RegExp(String(req.query.state).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (req.query.category) {
        const catRx = new RegExp(String(req.query.category).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        wsFilter.$or = [{ category: catRx }, { wholesaleCategories: catRx }];
      }
      if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const prodWsIds = await Product.distinct('sellerId', { sellerType: 'wholesaler', isActive: true, $or: [{ name: rx }, { sku: rx }, { brand: rx }] });
        const whWsIds = await WholesalerWarehouse.distinct('wholesalerId', { isActive: true, $or: [{ name: rx }, { city: rx }, { pincode: rx }] });
        wsFilter.$and = [
          {
            $or: [
              { companyName: rx },
              { businessName: rx },
              { category: rx },
              { city: rx },
              { district: rx },
              { state: rx },
              { pincode: rx },
              { _id: { $in: [...prodWsIds, ...whWsIds] } },
            ],
          },
        ];
      }

      const wholesalers = await Wholesaler.find(wsFilter)
        .select('-bankDetails.accountNumberEncrypted -documents -approvalHistory -statusHistory')
        .lean();
      const wsIds = wholesalers.map((w) => w._id);
      const [warehouses, accounts, requests] = await Promise.all([
        WholesalerWarehouse.find({ wholesalerId: { $in: wsIds }, isActive: true }).lean(),
        SupplierCreditAccount.find({ buyerId: shop.ownerId, wholesalerId: { $in: wsIds } }).lean(),
        CreditRequest.find({ creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId, wholesalerId: { $in: wsIds } }).sort({ createdAt: -1 }).lean(),
      ]);

      let rows = wholesalers.map((w) => {
        const wsWhs = warehouses.filter((wh) => String(wh.wholesalerId) === String(w._id));
        const svc = checkWholesalerServiceabilityForPincode(w, wsWhs, shop.pincode);
        const acct = accounts.find((a) => String(a.wholesalerId) === String(w._id)) || null;
        const latestReq = requests.find((r) => String(r.wholesalerId) === String(w._id)) || null;
        const cs = w.creditSettings || {};
        return {
          _id: String(w._id),
          companyName: w.companyName,
          businessName: w.businessName || w.companyName,
          category: w.category,
          city: w.city,
          district: w.district,
          state: w.state,
          pincode: w.pincode,
          serviceablePincodes: w.serviceablePincodes || [],
          servesTargetPincode: svc.serviceable,
          minOrderPaise: svc.minOrderPaise,
          warehouses: wsWhs,
          supplierCreditEnabled: Boolean(w.supplierCreditEnabled),
          defaultTenureDays: cs.defaultTenureDays || 30,
          defaultDueDateRule: cs.defaultDueDateRule || 'net_days',
          minCreditRequestPaise: cs.minCreditRequestPaise || 500000,
          maxCreditLimitPaise: cs.maxCreditLimitPaise || cs.maxOutstandingPaise || 50000000,
          creditEligibilityPolicy: cs.creditEligibilityPolicy || 'all_approved_retailers',
          requireApproval: cs.requireApproval !== false,
          terms: cs.terms || 'Standard B2B net credit settlement terms',
          existingAccount: acct,
          latestRequest: latestReq,
          hasPendingRequest: Boolean(latestReq && ['submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(latestReq.status)),
          hasApprovedAccount: Boolean(acct && acct.status === 'active'),
        };
      });

      if (onlyServiceable) rows = rows.filter((r) => r.servesTargetPincode);
      if (tenureFilter) rows = rows.filter((r) => r.defaultTenureDays >= tenureFilter);
      if (filterState === 'pending_request') rows = rows.filter((r) => r.hasPendingRequest);
      if (filterState === 'existing_account') rows = rows.filter((r) => Boolean(r.existingAccount));
      if (filterState === 'approved_account') rows = rows.filter((r) => r.hasApprovedAccount);

      return ok(res, { storePincode: shop.pincode, wholesalers: rows });
    })
  );

  // 3. Submit / List / Detail / Withdraw / Respond Additional Info on Credit Requests
  router.get(
    '/requests',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const filter: Record<string, unknown> = { creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId };
      const st = req.query.status ? String(req.query.status) : 'all';
      if (st === 'pending') {
        filter.status = { $in: ['submitted', 'pending_review', 'under_review', 'additional_info_required'] };
      } else if (st !== 'all') {
        filter.status = st;
      }
      const rows = await CreditRequest.find(filter)
        .populate('wholesalerId', 'companyName city pincode supplierCreditEnabled')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, rows);
    })
  );

  router.get(
    '/requests/:requestId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.requestId);
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid request ID', 'INVALID_ID');
      const cr = await CreditRequest.findOne({ _id: id, creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city pincode creditSettings')
        .lean();
      if (!cr) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
      return ok(res, cr);
    })
  );

  router.post(
    '/requests',
    validate(
      z.object({
        wholesalerId: z.string().min(12),
        requestType: z.enum(['new_facility', 'limit_increase', 'limit_reduction', 'tenure_change']).default('new_facility'),
        requestedLimitPaise: z.number().int().positive(),
        requestedTenureDays: z.number().int().min(1).max(365).default(30),
        expectedMonthlyPurchasePaise: z.number().int().min(0).default(0),
        businessReason: z.string().trim().min(5).max(800),
        remarks: z.string().max(500).optional(),
        agreementAccepted: z.boolean(),
        saveAsDraft: z.boolean().default(false),
        supportingDocuments: z.array(z.object({ name: z.string(), url: z.string() })).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      if (!req.body.agreementAccepted && !req.body.saveAsDraft) {
        throw new AppError(400, 'Credit terms and commercial agreement must be accepted before submitting', 'AGREEMENT_REQUIRED');
      }
      if (!Types.ObjectId.isValid(req.body.wholesalerId)) {
        throw new AppError(400, 'Invalid wholesaler ID', 'INVALID_WHOLESALER_ID');
      }

      const wholesaler = await Wholesaler.findById(req.body.wholesalerId).lean();
      if (!wholesaler || wholesaler.approvalStatus !== 'approved' || ['blocked', 'suspended', 'inactive'].includes(wholesaler.accountStatus || '')) {
        throw new AppError(404, 'Wholesaler is inactive or unavailable', 'WHOLESALER_UNAVAILABLE');
      }
      if (!wholesaler.supplierCreditEnabled) {
        throw new AppError(400, `${wholesaler.companyName} does not accept credit applications`, 'SUPPLIER_CREDIT_DISABLED');
      }

      const cs = wholesaler.creditSettings || {};
      if (cs.minCreditRequestPaise && req.body.requestedLimitPaise < cs.minCreditRequestPaise) {
        throw new AppError(
          400,
          `Minimum credit request amount for ${wholesaler.companyName} is ₹${(cs.minCreditRequestPaise / 100).toFixed(2)}`,
          'BELOW_MIN_CREDIT_REQUEST'
        );
      }
      const maxCap = cs.maxCreditLimitPaise || cs.maxOutstandingPaise || 100000000;
      if (req.body.requestedLimitPaise > maxCap) {
        throw new AppError(
          400,
          `Requested limit exceeds ${wholesaler.companyName} maximum limit of ₹${(maxCap / 100).toFixed(2)}`,
          'EXCEEDS_MAX_CREDIT_LIMIT'
        );
      }

      const activeConflict = await CreditRequest.findOne({
        creditSystem: 'retailer_wholesaler',
        wholesalerId: wholesaler._id,
        buyerId: shop.ownerId,
        status: { $in: ['submitted', 'pending_review', 'under_review', 'additional_info_required'] },
      }).lean();
      if (activeConflict) {
        throw new AppError(
          409,
          `An active credit request (${activeConflict.requestNumber}) is already pending with ${wholesaler.companyName}`,
          'DUPLICATE_ACTIVE_CREDIT_REQUEST'
        );
      }

      const existingAcct = await SupplierCreditAccount.findOne({ wholesalerId: wholesaler._id, buyerId: shop.ownerId });
      if (req.body.requestType === 'new_facility' && existingAcct && existingAcct.status === 'active') {
        throw new AppError(409, 'You already have an active credit account with this wholesaler; submit a limit change request instead.', 'ACCOUNT_ALREADY_ACTIVE');
      }

      // IMPORTANT: NEVER activate SupplierCreditAccount on request submission!
      const status = req.body.saveAsDraft ? 'draft' : 'submitted';
      const cr = await CreditRequest.create({
        requestNumber: generateRef('CREQ'),
        creditSystem: 'retailer_wholesaler',
        requestType: req.body.requestType,
        accountId: existingAcct?._id,
        shopId: shop._id,
        wholesalerId: wholesaler._id,
        buyerId: shop.ownerId,
        retailerName: shop.name,
        counterpartyName: wholesaler.companyName,
        currentLimitPaise: existingAcct?.creditLimitPaise || 0,
        requestedLimitPaise: req.body.requestedLimitPaise,
        requestedTenureDays: req.body.requestedTenureDays,
        requestedPeriodDays: req.body.requestedTenureDays,
        expectedMonthlyPurchasePaise: req.body.expectedMonthlyPurchasePaise,
        existingOutstandingSnapshotPaise: existingAcct?.outstandingPaise || 0,
        businessReason: req.body.businessReason,
        remarks: req.body.remarks || '',
        supportingDocuments: req.body.supportingDocuments || [],
        status,
        wholesalerApprovalRequired: true,
        wholesalerDecisionStatus: 'pending',
        requestedBy: req.user!._id,
        requestedByName: req.user!.fullName,
        approvalHistory: [
          {
            status,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            note: req.body.saveAsDraft ? 'Saved credit request draft' : `Submitted B2B credit application for ₹${(req.body.requestedLimitPaise / 100).toFixed(2)}`,
            timestamp: new Date(),
          },
        ],
      });

      if (!req.body.saveAsDraft) {
        await Promise.all([
          notificationService.dispatch({
            userId: String(wholesaler.ownerId),
            event: 'SUPPLIER_CREDIT_REQUESTED',
            title: `New Retailer Credit Request ${cr.requestNumber}`,
            message: `${shop.name} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(2)} credit for ${req.body.requestedTenureDays} days.`,
            metadata: { requestId: String(cr._id), requestNumber: cr.requestNumber },
          }),
          emitWholesalerCreditEvent({
            eventType: 'wholesaler-credit:request-created',
            buyerId: shop.ownerId,
            wholesalerOwnerId: wholesaler.ownerId,
            aggregateType: 'CreditRequest',
            aggregateId: String(cr._id),
            payload: { requestId: String(cr._id), requestNumber: cr.requestNumber, wholesalerId: String(wholesaler._id), requestedLimitPaise: req.body.requestedLimitPaise },
          }),
        ]);
      }

      await recordCreditAudit({
        action: 'RETAILER_CREDIT_REQUEST_CREATED',
        entityType: 'CreditRequest',
        entityId: String(cr._id),
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        summary: `Retailer ${shop.name} created credit request ${cr.requestNumber} (${status}) for ₹${(req.body.requestedLimitPaise / 100).toFixed(2)}`,
      });

      return ok(res, cr, req.body.saveAsDraft ? 'Credit request draft saved' : 'Credit application submitted to wholesaler for approval', 201);
    })
  );

  router.post(
    '/requests/:requestId/additional-info',
    validate(
      z.object({
        message: z.string().trim().min(3).max(800),
        documentName: z.string().max(120).optional(),
        documentUrl: z.string().max(500).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.requestId);
      const cr = await CreditRequest.findOne({ _id: id, creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId });
      if (!cr) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
      if (!['additional_info_required', 'under_review', 'pending_review', 'submitted'].includes(cr.status)) {
        throw new AppError(400, `Cannot submit information for request in ${cr.status} status`, 'INVALID_STATUS');
      }

      cr.additionalInfoResponses.push({
        message: req.body.message,
        documentName: req.body.documentName || '',
        documentUrl: req.body.documentUrl || '',
        respondedBy: req.user!._id,
        respondedByName: req.user!.fullName,
        respondedAt: new Date(),
      });
      if (req.body.documentUrl) {
        cr.supportingDocuments.push({ name: req.body.documentName || 'Supporting Document', url: req.body.documentUrl, uploadedAt: new Date() });
      }
      cr.status = 'under_review';
      cr.approvalHistory.push({
        status: 'under_review',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        note: `Retailer responded: ${req.body.message}`,
        timestamp: new Date(),
      });
      await cr.save();

      const ws = await Wholesaler.findById(cr.wholesalerId).select('ownerId companyName').lean();
      await emitWholesalerCreditEvent({
        eventType: 'wholesaler-credit:request-updated',
        buyerId: shop.ownerId,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'CreditRequest',
        aggregateId: String(cr._id),
        payload: { requestId: String(cr._id), status: cr.status },
      });

      return ok(res, cr, 'Additional information submitted to wholesaler');
    })
  );

  router.post(
    '/requests/:requestId/withdraw',
    validate(z.object({ reason: z.string().min(2).max(400).default('Withdrawn by retailer') })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.requestId);
      const cr = await CreditRequest.findOne({ _id: id, creditSystem: 'retailer_wholesaler', buyerId: shop.ownerId });
      if (!cr) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
      if (!['draft', 'submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(cr.status)) {
        throw new AppError(400, `Cannot withdraw request after final decision (${cr.status})`, 'CANNOT_WITHDRAW');
      }

      cr.status = 'withdrawn';
      cr.decisionReason = req.body.reason;
      cr.approvalHistory.push({
        status: 'withdrawn',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        note: req.body.reason,
        timestamp: new Date(),
      });
      await cr.save();

      const ws = await Wholesaler.findById(cr.wholesalerId).select('ownerId').lean();
      await emitWholesalerCreditEvent({
        eventType: 'wholesaler-credit:request-updated',
        buyerId: shop.ownerId,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'CreditRequest',
        aggregateId: String(cr._id),
        payload: { requestId: String(cr._id), status: 'withdrawn' },
      });

      return ok(res, cr, 'Credit request withdrawn');
    })
  );

  // 4. Credit Accounts & Individual Account Details
  router.get(
    '/accounts',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const settings = await getOrCreateRetailerCreditSettings(shop._id);
      const accounts = await SupplierCreditAccount.find({ buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city state pincode mobile supplierCreditEnabled creditSettings')
        .sort({ updatedAt: -1 })
        .lean();
      const schedules = await SupplierCreditDueSchedule.find({ buyerId: shop.ownerId, remainingAmountPaise: { $gt: 0 } }).lean();
      const now = Date.now();
      const upCutoff = now + (settings.upcomingDueWindowDays || 7) * 86400000;

      return ok(
        res,
        accounts.map((a) => {
          const wsObj = a.wholesalerId as unknown as {
            _id?: Types.ObjectId;
            companyName?: string;
            city?: string;
            creditSettings?: { maxOutstandingPaise?: number };
          };
          const cap = getEffectiveCreditCap(a, wsObj?.creditSettings?.maxOutstandingPaise);
          const { outstanding, reserved, exposure } = getEffectiveAccountExposure(a);
          const available = a.status === 'active' ? Math.max(0, cap - exposure) : 0;
          const usedPct = cap > 0 ? Math.min(100, Math.round((exposure / cap) * 1000) / 10) : 0;
          const acctSchedules = schedules.filter((s) => String(s.accountId) === String(a._id));
          return {
            ...a,
            accountNumber: a.accountNumber || `WCA-${String(a._id).slice(-6).toUpperCase()}`,
            effectiveCapPaise: cap,
            usedCreditPaise: exposure,
            reservedPaise: reserved,
            availableCreditPaise: available,
            utilizationPct: usedPct,
            alertLevel: getUtilizationThresholdStatus(usedPct, settings.warningThresholdPct, settings.highUtilizationThresholdPct),
            overdueAmountPaise: acctSchedules.filter((s) => new Date(s.dueDate).getTime() < now).reduce((x, s) => x + s.remainingAmountPaise, 0),
            upcomingDueAmountPaise: acctSchedules.filter((s) => {
              const dt = new Date(s.dueDate).getTime();
              return dt >= now && dt <= upCutoff;
            }).reduce((x, s) => x + s.remainingAmountPaise, 0),
          };
        })
      );
    })
  );

  router.get(
    '/accounts/:accountId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.accountId);
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid account ID', 'INVALID_ID');

      const acct = await SupplierCreditAccount.findOne({ _id: id, buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city state pincode mobile creditSettings')
        .lean();
      if (!acct) throw new AppError(404, 'Wholesaler credit account not found', 'NOT_FOUND');

      const wsObj = acct.wholesalerId as unknown as { _id?: Types.ObjectId; creditSettings?: { maxOutstandingPaise?: number } };
      const wsId = wsObj?._id || acct.wholesalerId;
      const [limitHist, reservations, txns, repayments, orders, schedules] = await Promise.all([
        CreditLimitHistory.find({ creditSystem: 'retailer_wholesaler', accountId: acct._id }).sort({ createdAt: -1 }).lean(),
        CreditReservation.find({ creditSystem: 'retailer_wholesaler', accountId: acct._id }).sort({ createdAt: -1 }).lean(),
        SupplierCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: -1 }).limit(100).lean(),
        SupplierCreditRepayment.find({ accountId: acct._id }).sort({ createdAt: -1 }).limit(50).lean(),
        Order.find({ orderType: 'b2b', buyerId: shop.ownerId, sellerId: wsId, paymentMode: 'supplier_credit' }).sort({ createdAt: -1 }).limit(50).lean(),
        SupplierCreditDueSchedule.find({ accountId: acct._id }).sort({ dueDate: 1 }).lean(),
      ]);

      const cap = getEffectiveCreditCap(acct, wsObj?.creditSettings?.maxOutstandingPaise);
      const { outstanding, reserved, exposure } = getEffectiveAccountExposure(acct);

      return ok(res, {
        account: {
          ...acct,
          accountNumber: acct.accountNumber || `WCA-${String(acct._id).slice(-6).toUpperCase()}`,
          effectiveCapPaise: cap,
          usedCreditPaise: exposure,
          reservedPaise: reserved,
          availableCreditPaise: acct.status === 'active' ? Math.max(0, cap - exposure) : 0,
        },
        limitHistory: limitHist,
        reservations,
        transactions: txns,
        repayments,
        orders,
        dueSchedules: schedules,
      });
    })
  );

  router.get(
    '/accounts/:accountId/transactions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.accountId);
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid account ID', 'INVALID_ID');
      const acct = await SupplierCreditAccount.findOne({ _id: id, buyerId: shop.ownerId }).lean();
      if (!acct) throw new AppError(404, 'Wholesaler credit account not found', 'NOT_FOUND');

      const txns = await SupplierCreditTransaction.find({ accountId: acct._id })
        .populate('orderId', 'orderNumber invoiceNumber status')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, txns);
    })
  );

  // 5. Credit Purchase Orders & Reservations
  router.get(
    '/purchases',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const orders = await Order.find({ orderType: 'b2b', buyerId: shop.ownerId, paymentMode: 'supplier_credit' })
        .populate('sellerId', 'companyName city')
        .sort({ createdAt: -1 })
        .lean();
      const orderIds = orders.map((o) => o._id);
      const [reservations, schedules, txns] = await Promise.all([
        CreditReservation.find({ creditSystem: 'retailer_wholesaler', orderId: { $in: orderIds } }).lean(),
        SupplierCreditDueSchedule.find({ orderId: { $in: orderIds } }).lean(),
        SupplierCreditTransaction.find({ buyerId: shop.ownerId, orderId: { $in: orderIds } }).lean(),
      ]);
      return ok(
        res,
        orders.map((o) => ({
          ...o,
          reservation: reservations.find((r) => String(r.orderId) === String(o._id)) || null,
          dueSchedule: schedules.find((s) => String(s.orderId) === String(o._id)) || null,
          creditTransactions: txns.filter((t) => String(t.orderId) === String(o._id)),
        }))
      );
    })
  );

  // 6. Outstanding, Upcoming Due & Overdue
  router.get(
    '/outstanding',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const accounts = await SupplierCreditAccount.find({ buyerId: shop.ownerId, outstandingPaise: { $gt: 0 } })
        .populate('wholesalerId', 'companyName city mobile creditSettings')
        .sort({ outstandingPaise: -1 })
        .lean();
      const schedules = await SupplierCreditDueSchedule.find({ buyerId: shop.ownerId, remainingAmountPaise: { $gt: 0 } }).lean();
      return ok(
        res,
        accounts.map((a) => {
          const wsObj = a.wholesalerId as unknown as { creditSettings?: { maxOutstandingPaise?: number } };
          const cap = getEffectiveCreditCap(a, wsObj?.creditSettings?.maxOutstandingPaise);
          return {
            ...a,
            accountNumber: a.accountNumber || `WCA-${String(a._id).slice(-6).toUpperCase()}`,
            effectiveCapPaise: cap,
            schedules: schedules.filter((s) => String(s.accountId) === String(a._id)),
          };
        })
      );
    })
  );

  router.get(
    '/upcoming-due',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const filterWindow = req.query.window ? String(req.query.window) : 'within_30_days';
      const now = new Date();
      let endMs = now.getTime() + 30 * 86400000;
      if (filterWindow === 'due_today') endMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
      else if (filterWindow === 'due_tomorrow') endMs = now.getTime() + 2 * 86400000;
      else if (filterWindow === 'within_7_days') endMs = now.getTime() + 7 * 86400000;
      else if (filterWindow === 'within_15_days') endMs = now.getTime() + 15 * 86400000;

      const schedules = await SupplierCreditDueSchedule.find({
        buyerId: shop.ownerId,
        remainingAmountPaise: { $gt: 0 },
        dueDate: { $gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()), $lte: new Date(endMs) },
      })
        .populate('wholesalerId', 'companyName city mobile')
        .sort({ dueDate: 1 })
        .lean();

      return ok(
        res,
        schedules.map((s) => ({
          ...s,
          daysRemaining: Math.max(0, Math.ceil((new Date(s.dueDate).getTime() - now.getTime()) / 86400000)),
        }))
      );
    })
  );

  router.get(
    '/overdue',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const bucket = req.query.bucket ? String(req.query.bucket) : 'all';
      const now = Date.now();
      const schedules = await SupplierCreditDueSchedule.find({
        buyerId: shop.ownerId,
        remainingAmountPaise: { $gt: 0 },
        dueDate: { $lt: new Date(now) },
      })
        .populate('wholesalerId', 'companyName city mobile')
        .sort({ dueDate: 1 })
        .lean();

      let rows = schedules.map((s) => {
        const daysOverdue = Math.max(1, Math.floor((now - new Date(s.dueDate).getTime()) / 86400000));
        const ageBucket =
          daysOverdue <= 7 ? '1-7' : daysOverdue <= 15 ? '8-15' : daysOverdue <= 30 ? '16-30' : daysOverdue <= 60 ? '31-60' : '60+';
        return { ...s, daysOverdue, ageBucket };
      });
      if (bucket !== 'all') rows = rows.filter((r) => r.ageBucket === bucket);
      return ok(res, rows);
    })
  );

  // 7. Repayments (Retailer submits -> pending_verification -> Wholesaler verifies before balance updates!)
  router.get(
    '/repayments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const filter: Record<string, unknown> = { buyerId: shop.ownerId };
      if (req.query.wholesalerId && Types.ObjectId.isValid(String(req.query.wholesalerId))) {
        filter.wholesalerId = new Types.ObjectId(String(req.query.wholesalerId));
      }
      if (req.query.verificationStatus && req.query.verificationStatus !== 'all') {
        filter.verificationStatus = String(req.query.verificationStatus);
      }
      const rows = await SupplierCreditRepayment.find(filter)
        .populate('wholesalerId', 'companyName city')
        .populate('orderId', 'orderNumber invoiceNumber')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, rows);
    })
  );

  router.get(
    '/repayments/:repaymentId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.repaymentId);
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid repayment ID', 'INVALID_ID');
      const rep = await SupplierCreditRepayment.findOne({ _id: id, buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city mobile')
        .lean();
      if (!rep) throw new AppError(404, 'Repayment record not found', 'NOT_FOUND');
      return ok(res, rep);
    })
  );

  router.post(
    '/repayments',
    validate(
      z.object({
        accountId: z.string().min(12),
        amountPaidPaise: z.number().int().positive(),
        paymentMethod: z.enum(['upi', 'bank_transfer', 'online', 'cheque']).default('upi'),
        paymentReference: z.string().trim().min(3).max(80),
        paymentProofUrl: z.string().trim().optional(),
        orderId: z.string().optional(),
        invoiceNumber: z.string().optional(),
        notes: z.string().max(400).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      if (!Types.ObjectId.isValid(req.body.accountId)) throw new AppError(400, 'Invalid account ID', 'INVALID_ID');

      const acct = await SupplierCreditAccount.findOne({ _id: req.body.accountId, buyerId: shop.ownerId });
      if (!acct) throw new AppError(404, 'Wholesaler credit account not found', 'NOT_FOUND');
      if (acct.outstandingPaise <= 0) {
        throw new AppError(400, 'Account has zero outstanding balance', 'NO_OUTSTANDING_BALANCE');
      }
      if (req.body.amountPaidPaise > acct.outstandingPaise) {
        throw new AppError(
          400,
          `Repayment amount ₹${(req.body.amountPaidPaise / 100).toFixed(2)} exceeds outstanding balance ₹${(acct.outstandingPaise / 100).toFixed(2)}`,
          'OVERPAYMENT'
        );
      }

      const idem = req.body.idempotencyKey || `RET_RPY_${acct._id}_${req.body.paymentReference}`;
      const existing = await SupplierCreditRepayment.findOne({ idempotencyKey: idem }).lean();
      if (existing) {
        return ok(res, { repayment: existing, deduplicated: true }, 'Repayment submission already recorded');
      }

      const rep = await SupplierCreditRepayment.create({
        repaymentNumber: generateRef('RPY'),
        idempotencyKey: idem,
        wholesalerId: acct.wholesalerId,
        buyerId: shop.ownerId,
        accountId: acct._id,
        orderId: req.body.orderId && Types.ObjectId.isValid(req.body.orderId) ? new Types.ObjectId(req.body.orderId) : undefined,
        invoiceNumber: req.body.invoiceNumber || '',
        amountDuePaise: acct.outstandingPaise,
        amountPaidPaise: req.body.amountPaidPaise,
        remainingOutstandingPaise: acct.outstandingPaise, // unchanged until wholesaler verification!
        repaymentKind: req.body.amountPaidPaise >= acct.outstandingPaise ? 'full' : 'partial',
        paymentMethod: req.body.paymentMethod,
        paymentReference: req.body.paymentReference,
        paymentProofUrl: req.body.paymentProofUrl || '',
        verificationStatus: 'pending_verification',
        notes: req.body.notes || '',
        submittedBy: req.user!._id,
        submittedByName: req.user!.fullName,
      });

      const ws = await Wholesaler.findById(acct.wholesalerId).select('ownerId companyName').lean();
      await Promise.all([
        notificationService.dispatch({
          userId: String(ws?.ownerId || acct.wholesalerId),
          event: 'SUPPLIER_CREDIT_REPAYMENT_SUBMITTED',
          title: `Credit Repayment Submitted (${rep.repaymentNumber})`,
          message: `${shop.name} submitted ₹${(req.body.amountPaidPaise / 100).toFixed(2)} (${req.body.paymentMethod}, ref: ${req.body.paymentReference}) for verification.`,
          metadata: { repaymentId: String(rep._id), repaymentNumber: rep.repaymentNumber },
        }),
        emitWholesalerCreditEvent({
          eventType: 'wholesaler-credit:repayment-created',
          buyerId: shop.ownerId,
          wholesalerOwnerId: ws?.ownerId,
          aggregateType: 'SupplierCreditRepayment',
          aggregateId: String(rep._id),
          payload: { repaymentId: String(rep._id), repaymentNumber: rep.repaymentNumber, amountPaidPaise: req.body.amountPaidPaise, accountId: String(acct._id) },
        }),
      ]);

      return ok(res, { repayment: rep }, `Repayment ${rep.repaymentNumber} submitted and awaiting wholesaler verification`, 201);
    })
  );

  // 8. Immutable Ledger (Filterable + Reconciled Totals)
  router.get(
    '/ledger',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const filter: Record<string, unknown> = { buyerId: shop.ownerId };
      if (req.query.wholesalerId && Types.ObjectId.isValid(String(req.query.wholesalerId))) {
        filter.wholesalerId = new Types.ObjectId(String(req.query.wholesalerId));
      }
      if (req.query.accountId && Types.ObjectId.isValid(String(req.query.accountId))) {
        filter.accountId = new Types.ObjectId(String(req.query.accountId));
      }
      if (req.query.type && req.query.type !== 'all') filter.type = String(req.query.type);
      if (req.query.from || req.query.to) {
        filter.createdAt = {
          ...(req.query.from ? { $gte: new Date(String(req.query.from)) } : {}),
          ...(req.query.to ? { $lte: new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) } : {}),
        };
      }

      const txns = await SupplierCreditTransaction.find(filter)
        .populate('wholesalerId', 'companyName city')
        .populate('orderId', 'orderNumber invoiceNumber')
        .sort({ createdAt: -1 })
        .limit(300)
        .lean();

      const debitTypes = new Set(['credit_sale', 'debit_adjustment', 'repayment_reversal']);
      const creditTypes = new Set(['repayment', 'partial_repayment', 'full_repayment', 'credit_adjustment', 'credit_note', 'reversal', 'refund_adjustment']);
      let totalDebitsPaise = 0;
      let totalCreditsPaise = 0;
      for (const t of txns) {
        if (debitTypes.has(t.type)) totalDebitsPaise += t.amountPaise;
        else if (creditTypes.has(t.type)) totalCreditsPaise += t.amountPaise;
      }

      return ok(res, {
        transactions: txns,
        summary: {
          totalDebitsPaise,
          totalCreditsPaise,
          reconciledNetPaise: totalDebitsPaise - totalCreditsPaise,
          entryCount: txns.length,
        },
      });
    })
  );

  // 9. Wholesaler-Wise Statement Generation (JSON / PDF / CSV)
  router.get(
    '/accounts/:accountId/statement',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const id = String(req.params.accountId);
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid account ID', 'INVALID_ID');

      const acct = await SupplierCreditAccount.findOne({ _id: id, buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName address city state pincode gstin ownerId')
        .lean();
      if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

      const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 30 * 86400000);
      const to = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : new Date();

      const allTxns = await SupplierCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: 1 }).lean();
      const debitTypes = new Set(['credit_sale', 'debit_adjustment', 'repayment_reversal']);
      const creditTypes = new Set(['repayment', 'partial_repayment', 'full_repayment', 'credit_adjustment', 'credit_note', 'reversal', 'refund_adjustment']);

      let openingBalancePaise = 0;
      for (const t of allTxns) {
        if (new Date((t as { createdAt?: Date }).createdAt || 0) < from) {
          if (debitTypes.has(t.type)) openingBalancePaise += t.amountPaise;
          else if (creditTypes.has(t.type)) openingBalancePaise -= t.amountPaise;
        }
      }

      const periodTxns = allTxns.filter((t) => {
        const dt = new Date((t as { createdAt?: Date }).createdAt || 0);
        return dt >= from && dt <= to;
      });

      let creditSalesPaise = 0;
      let repaymentsPaise = 0;
      let adjustmentsPaise = 0;
      for (const t of periodTxns) {
        if (t.type === 'credit_sale') creditSalesPaise += t.amountPaise;
        else if (['repayment', 'partial_repayment', 'full_repayment'].includes(t.type)) repaymentsPaise += t.amountPaise;
        else if (debitTypes.has(t.type)) adjustmentsPaise += t.amountPaise;
        else if (creditTypes.has(t.type)) adjustmentsPaise -= t.amountPaise;
      }
      const closingBalancePaise = openingBalancePaise + creditSalesPaise - repaymentsPaise + adjustmentsPaise;
      const wsObj = acct.wholesalerId as unknown as { _id?: Types.ObjectId; companyName?: string; ownerId?: Types.ObjectId; gstin?: string; address?: string };

      const stmt = await SupplierCreditStatement.create({
        statementRef: generateRef('STMT'),
        wholesalerId: wsObj?._id || acct.wholesalerId,
        buyerId: shop.ownerId,
        accountId: acct._id,
        periodFrom: from,
        periodTo: to,
        openingBalancePaise,
        creditSalesPaise,
        repaymentsPaise,
        adjustmentsPaise,
        closingBalancePaise,
        overduePaise: acct.nextDueDate && new Date(acct.nextDueDate).getTime() < Date.now() ? acct.outstandingPaise : 0,
        transactionCount: periodTxns.length,
        generatedBy: req.user!._id,
      });

      await emitWholesalerCreditEvent({
        eventType: 'wholesaler-credit:statement-generated',
        buyerId: shop.ownerId,
        wholesalerOwnerId: wsObj?.ownerId,
        aggregateType: 'SupplierCreditStatement',
        aggregateId: String(stmt._id),
        payload: { statementRef: stmt.statementRef, accountId: String(acct._id), closingBalancePaise },
      });

      const exp = req.query.export ? String(req.query.export) : '';
      if (exp === 'pdf') {
        const headers = ['Date', 'Txn Ref', 'Type', 'Debit (INR)', 'Credit (INR)', 'Balance (INR)'];
        const rows = periodTxns.map((t) => [
          new Date((t as { createdAt?: Date }).createdAt || 0).toISOString().slice(0, 10),
          t.transactionRef,
          t.type,
          debitTypes.has(t.type) ? (t.amountPaise / 100).toFixed(2) : '0.00',
          creditTypes.has(t.type) ? (t.amountPaise / 100).toFixed(2) : '0.00',
          (t.balanceAfterPaise / 100).toFixed(2),
        ]);
        const buf = await buildPdfBuffer({
          title: `Wholesaler Credit Statement — ${wsObj?.companyName || 'Wholesaler'}`,
          category: 'Wholesaler B2B Credit Statement',
          dateRangeLabel: `${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`,
          appliedFiltersLabel: `Retailer: ${shop.name} | Statement ${stmt.statementRef}`,
          generatedAt: new Date().toISOString(),
          summaryItems: [
            ['Opening Balance (INR)', (openingBalancePaise / 100).toFixed(2)],
            ['Closing Balance (INR)', (closingBalancePaise / 100).toFixed(2)],
          ],
          headers,
          rows,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${stmt.statementRef}.pdf"`);
        return res.status(200).send(buf);
      }

      return ok(res, {
        statement: stmt,
        retailer: { name: shop.name, gstin: shop.gstin, city: shop.city, pincode: shop.pincode },
        wholesaler: wsObj,
        openingBalancePaise,
        creditSalesPaise,
        repaymentsPaise,
        adjustmentsPaise,
        closingBalancePaise,
        transactions: periodTxns,
      });
    })
  );

  // 10. Credit Reports & Analytics (JSON / CSV / XLSX / PDF)
  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const { from, to, preset } = resolveDateWindow(
        req.query.preset ? String(req.query.preset) : undefined,
        req.query.startDate ? String(req.query.startDate) : undefined,
        req.query.endDate ? String(req.query.endDate) : undefined
      );
      const settings = await getOrCreateRetailerCreditSettings(shop._id);
      const now = Date.now();

      const [accounts, txns, repayments, schedules] = await Promise.all([
        SupplierCreditAccount.find({ buyerId: shop.ownerId }).populate('wholesalerId', 'companyName city').lean(),
        SupplierCreditTransaction.find({ buyerId: shop.ownerId, createdAt: { $gte: from, $lte: to } }).sort({ createdAt: 1 }).lean(),
        SupplierCreditRepayment.find({ buyerId: shop.ownerId, createdAt: { $gte: from, $lte: to } }).lean(),
        SupplierCreditDueSchedule.find({ buyerId: shop.ownerId, remainingAmountPaise: { $gt: 0 } }).lean(),
      ]);

      const totalCreditPurchasesPaise = txns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
      const totalRepaidPaise = repayments.filter((r) => r.verificationStatus === 'verified').reduce((s, r) => s + r.amountPaidPaise, 0);
      const recoveryRatePct = totalCreditPurchasesPaise > 0 ? Math.min(100, Math.round((totalRepaidPaise / totalCreditPurchasesPaise) * 1000) / 10) : 100;

      const rows = accounts.map((a) => {
        const wsObj = a.wholesalerId as unknown as { companyName?: string };
        const { outstanding, reserved, exposure } = getEffectiveAccountExposure(a);
        const utilPct = a.creditLimitPaise > 0 ? Math.round((exposure / a.creditLimitPaise) * 1000) / 10 : 0;
        const overdueAmt = schedules
          .filter((s) => String(s.accountId) === String(a._id) && new Date(s.dueDate).getTime() < now)
          .reduce((s, x) => s + x.remainingAmountPaise, 0);
        return {
          accountId: String(a._id),
          accountNumber: a.accountNumber || `WCA-${String(a._id).slice(-6).toUpperCase()}`,
          wholesalerName: wsObj?.companyName || 'Wholesaler',
          status: a.status,
          creditLimitPaise: a.creditLimitPaise,
          reservedPaise: reserved,
          outstandingPaise: outstanding,
          availableCreditPaise: a.status === 'active' ? Math.max(0, a.creditLimitPaise - exposure) : 0,
          utilizationPct: utilPct,
          overduePaise: overdueAmt,
          highUtilization: utilPct >= settings.highUtilizationThresholdPct,
        };
      });

      const exp = req.query.export ? String(req.query.export) : '';
      if (exp === 'csv' || exp === 'xlsx' || exp === 'pdf') {
        const headers = ['Account #', 'Wholesaler', 'Status', 'Limit (INR)', 'Reserved (INR)', 'Outstanding (INR)', 'Available (INR)', 'Util %', 'Overdue (INR)'];
        const tblRows = rows.map((r) => [
          r.accountNumber,
          r.wholesalerName,
          r.status,
          (r.creditLimitPaise / 100).toFixed(2),
          (r.reservedPaise / 100).toFixed(2),
          (r.outstandingPaise / 100).toFixed(2),
          (r.availableCreditPaise / 100).toFixed(2),
          `${r.utilizationPct}%`,
          (r.overduePaise / 100).toFixed(2),
        ]);
        if (exp === 'xlsx') {
          const buf = buildXlsxBuffer({ title: 'Wholesaler Credit Report', summaryRows: [['Recovery Rate %', `${recoveryRatePct}%`]], headers, rows: tblRows });
          res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-credit-report.xlsx"');
          return res.status(200).send(buf);
        }
        if (exp === 'pdf') {
          const buf = await buildPdfBuffer({
            title: 'Wholesaler Credit Report',
            category: 'B2B Supplier Credit Analytics',
            dateRangeLabel: preset,
            appliedFiltersLabel: `Store: ${shop.name}`,
            generatedAt: new Date().toISOString(),
            summaryItems: [
              ['Recovery Rate', `${recoveryRatePct}%`],
              ['Total Credit Purchases (INR)', (totalCreditPurchasesPaise / 100).toFixed(2)],
            ],
            headers,
            rows: tblRows,
          });
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-credit-report.pdf"');
          return res.status(200).send(buf);
        }
        const csv = [headers.map(csvCell).join(','), ...tblRows.map((r) => r.map(csvCell).join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-credit-report.csv"');
        return res.status(200).send(csv);
      }

      return ok(res, {
        window: { preset, from, to },
        summary: {
          totalCreditPurchasesPaise,
          totalRepaidPaise,
          recoveryRatePct,
          highUtilizationCount: rows.filter((r) => r.highUtilization).length,
          suspendedCount: rows.filter((r) => r.status === 'blocked').length,
          fullyRepaidCount: rows.filter((r) => r.status === 'active' && r.outstandingPaise === 0).length,
        },
        accounts: rows,
      });
    })
  );

  // 11. Notifications & Settings
  router.get(
    '/notifications',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const items = await Notification.find({
        userId: shop.ownerId,
        event: { $regex: /SUPPLIER_CREDIT|CREDIT/i },
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      return ok(res, items);
    })
  );

  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const doc = await getOrCreateRetailerCreditSettings(shop._id);
      return ok(res, doc);
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        warningThresholdPct: z.number().int().min(30).max(95).optional(),
        highUtilizationThresholdPct: z.number().int().min(50).max(99).optional(),
        upcomingDueWindowDays: z.number().int().min(1).max(30).optional(),
        defaultRepaymentMethod: z.enum(['upi', 'bank_transfer', 'online']).optional(),
        notifyOnApproval: z.boolean().optional(),
        notifyOnLimitChange: z.boolean().optional(),
        notifyOnPurchase: z.boolean().optional(),
        notifyOnRepayment: z.boolean().optional(),
        notifyOnDueApproaching: z.boolean().optional(),
        notifyOnOverdue: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const doc = await getOrCreateRetailerCreditSettings(shop._id);
      for (const k of [
        'warningThresholdPct',
        'highUtilizationThresholdPct',
        'upcomingDueWindowDays',
        'defaultRepaymentMethod',
        'notifyOnApproval',
        'notifyOnLimitChange',
        'notifyOnPurchase',
        'notifyOnRepayment',
        'notifyOnDueApproaching',
        'notifyOnOverdue',
      ] as const) {
        if (req.body[k] !== undefined) (doc as unknown as Record<string, unknown>)[k] = req.body[k];
      }
      doc.updatedBy = req.user!._id;
      await doc.save();
      await recordAudit({
        actorId: req.user!._id,
        action: 'RETAILER_B2B_CREDIT_SETTINGS_UPDATED',
        resourceType: 'RetailerB2BCreditSettings',
        resourceId: String(doc._id),
        details: req.body,
        req,
      });
      return ok(res, doc, 'Wholesaler credit preferences updated');
    })
  );

  return router;
}
