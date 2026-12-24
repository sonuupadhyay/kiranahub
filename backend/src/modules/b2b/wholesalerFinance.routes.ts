import { Router, Response } from 'express';
import { HydratedDocument, Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { paymentGatewayAdapter } from '../../integrations/adapters.js';
import { Wholesaler } from '../../models/Business.js';
import { CommissionRule } from '../../models/Enterprise.js';
import {
  FinancialLedgerEntry,
  IRefund,
  Payment,
  Refund,
  Settlement,
  SupplierCreditAccount,
} from '../../models/Finance.js';
import { FinanceAuditLog } from '../../models/FinanceAccounting.js';
import { Order } from '../../models/Orders.js';
import {
  IWholesalePayout,
  WholesalePayout,
  WholesalerBankAccount,
  WholesalerTaxAdjustment,
  WholesalerFinanceSettings,
} from '../../models/WholesaleFinance.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { reverseOrderCommissionForEvent } from '../../services/commissions.js';
import { reverseB2BOrderPromotions } from '../../services/b2bPromotionEngine.js';
import { publishDomainEvent } from '../../services/events.js';
import { recordPayoutSettlementJournal, recordRefundJournalAndTax } from '../../services/financeAccounting.js';
import { notificationService } from '../../services/notifications.js';
import {
  buildConsolidatedWholesalerLedger,
  computeWholesalerFinanceSnapshot,
  generateSettlementBatchForWholesaler,
  getOrCreateWholesalerFinanceSettings,
  inDateWindow,
  buildFinanceDateWindow,
  syncLegacyBankAccountIfNeeded,
  syncPrimaryBankToWholesalerProfile,
} from '../../services/wholesaleFinanceService.js';
import { allocateInvoiceNumberAtomic, getOrCreateTaxConfig } from '../../services/wholesaleInvoiceTaxService.js';
import { encryptSensitive, generateRef, sha256 } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

function isAdminUser(req: AuthenticatedRequest): boolean {
  return Boolean(
    req.user?.roles?.some((r) => ['super_admin', 'admin', 'finance_manager'].includes(r))
  );
}

function sendTabularExport(params: {
  res: Response;
  format: string;
  filename: string;
  title: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryItems?: Array<[string, string | number]>;
}) {
  const fmt = params.format.toLowerCase();
  if (fmt === 'xlsx' || fmt === 'xls' || fmt === 'excel') {
    const buf = buildXlsxBuffer({
      title: params.title,
      summaryRows: params.summaryItems || [],
      headers: params.headers,
      rows: params.rows,
    });
    params.res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    params.res.setHeader('Content-Disposition', `attachment; filename="${params.filename}.xlsx"`);
    return params.res.status(200).send(buf);
  }
  if (fmt === 'pdf') {
    const buf = buildPdfBuffer({
      title: params.title,
      category: 'WHOLESALER_FINANCE',
      dateRangeLabel: 'Authoritative Database Export',
      appliedFiltersLabel: params.title,
      generatedAt: new Date().toISOString(),
      summaryItems: params.summaryItems || [],
      headers: params.headers,
      rows: params.rows,
    });
    params.res.setHeader('Content-Type', 'application/pdf');
    params.res.setHeader('Content-Disposition', `attachment; filename="${params.filename}.pdf"`);
    return params.res.status(200).send(buf);
  }
  const buf = buildCsvBuffer(params.headers, params.rows);
  params.res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  params.res.setHeader('Content-Disposition', `attachment; filename="${params.filename}.csv"`);
  return params.res.status(200).send(buf);
}

async function resolveWholesalerOwnerIds(wholesalerId: Types.ObjectId): Promise<string[]> {
  const ws = await Wholesaler.findById(wholesalerId).select('ownerId').lean();
  return ws?.ownerId ? [String(ws.ownerId)] : [];
}

// ─── 1. FINANCE DASHBOARD ──────────────────────────────────────────────────────
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncLegacyBankAccountIfNeeded({
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    const snap = await computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      retailerId: req.query.retailerId ? String(req.query.retailerId) : undefined,
      transactionStatus: req.query.transactionStatus ? String(req.query.transactionStatus) : undefined,
      paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
      settlementStatus: req.query.settlementStatus ? String(req.query.settlementStatus) : undefined,
      orderId: req.query.orderId ? String(req.query.orderId) : undefined,
      invoiceNumber: req.query.invoiceNumber ? String(req.query.invoiceNumber) : undefined,
      referenceNumber: req.query.referenceNumber ? String(req.query.referenceNumber) : undefined,
    });

    const [primaryBank, pendingSettlementCount, pendingRefundCount, pendingPayoutCount] = await Promise.all([
      WholesalerBankAccount.findOne({ wholesalerId: actor.wholesaler._id, isPrimary: true, isActive: true }).lean(),
      Settlement.countDocuments({
        sellerType: 'wholesaler',
        sellerId: actor.wholesaler._id,
        status: { $in: ['pending', 'processing', 'on_hold'] },
      }),
      Refund.countDocuments({
        orderId: { $in: snap.revenueRows.map((r) => new Types.ObjectId(r.orderId)) },
        status: { $in: ['requested', 'under_review', 'approved', 'processing'] },
      }),
      WholesalePayout.countDocuments({
        wholesalerId: actor.wholesaler._id,
        status: { $in: ['pending_approval', 'approved', 'initiated', 'processing', 'on_hold'] },
      }),
    ]);

    return ok(res, {
      kpis: snap.kpis,
      netPayableBreakdown: snap.netPayableBreakdown,
      taxSummary: {
        invoiceOutputGstPaise: snap.taxBreakdown.invoiceOutputGstPaise,
        commissionTaxPaise: snap.taxBreakdown.commissionTaxPaise,
        tdsWithheldPaise: snap.taxBreakdown.tdsWithheldPaise,
        tcsCollectedPaise: snap.taxBreakdown.tcsCollectedPaise,
        flaggedReviewCount: snap.taxBreakdown.flaggedReviewCount,
      },
      settings: snap.settings,
      primaryBank: primaryBank || null,
      counts: {
        ordersCount: snap.revenueRows.length,
        pendingSettlementCount,
        pendingRefundCount,
        pendingPayoutCount,
        flaggedTaxCount: snap.taxBreakdown.flaggedReviewCount,
      },
      recentOrders: snap.revenueRows.slice(0, 8),
      dateWindow: snap.win,
    });
  })
);

// ─── 2. GROSS REVENUE MANAGEMENT ───────────────────────────────────────────────
router.get(
  '/revenue',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const snap = await computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      retailerId: req.query.retailerId ? String(req.query.retailerId) : undefined,
      transactionStatus: req.query.transactionStatus ? String(req.query.transactionStatus) : undefined,
      paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
    });

    const sortBy = String(req.query.sortBy || 'orderDate');
    const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;
    const rows = [...snap.revenueRows].sort((a, b) => {
      if (sortBy === 'grossOrderValuePaise') return (a.grossOrderValuePaise - b.grossOrderValuePaise) * sortDir;
      if (sortBy === 'exTaxSalesPaise') return (a.exTaxSalesPaise - b.exTaxSalesPaise) * sortDir;
      if (sortBy === 'netPayablePaise') return (a.netPayablePaise - b.netPayablePaise) * sortDir;
      return (new Date(a.orderDate).getTime() - new Date(b.orderDate).getTime()) * sortDir;
    });

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-gross-revenue',
        title: `Gross Revenue Breakdown — ${actor.wholesaler.companyName}`,
        summaryItems: [
          ['Accounting Basis', snap.settings.accountingBasis],
          ['Total Orders Value (INR)', (snap.kpis.totalOrdersValuePaise / 100).toFixed(2)],
          ['Recognized Gross Revenue Ex-Tax (INR)', (snap.kpis.grossRevenuePaise / 100).toFixed(2)],
          ['Total Cash Collected (INR)', (snap.kpis.totalPaymentsReceivedPaise / 100).toFixed(2)],
        ],
        headers: [
          'Order #',
          'Invoice #',
          'Retailer',
          'Order Date',
          'Gross Order Value (INR)',
          'Taxable / Ex-Tax (INR)',
          'GST (INR)',
          'Discounts (INR)',
          'Delivery (INR)',
          'Refunds (INR)',
          'Order Status',
          'Payment Mode',
          'Payment Status',
        ],
        rows: rows.map((r) => [
          r.orderNumber,
          r.invoiceNumber || '-',
          r.retailerName,
          new Date(r.orderDate).toISOString().slice(0, 10),
          (r.grossOrderValuePaise / 100).toFixed(2),
          (r.exTaxSalesPaise / 100).toFixed(2),
          (r.gstAmountPaise / 100).toFixed(2),
          (r.discountPaise / 100).toFixed(2),
          (r.deliveryChargesPaise / 100).toFixed(2),
          (r.refundsPaise / 100).toFixed(2),
          r.orderStatus,
          r.paymentMode,
          r.paymentStatus,
        ]),
      });
    }

    const { page, limit, skip } = parsePagination(req.query);
    return ok(
      res,
      {
        summary: {
          accountingBasis: snap.settings.accountingBasis,
          totalOrdersValuePaise: snap.kpis.totalOrdersValuePaise,
          grossRevenuePaise: snap.kpis.grossRevenuePaise,
          totalPaymentsReceivedPaise: snap.kpis.totalPaymentsReceivedPaise,
          invoiceOutputGstPaise: snap.kpis.invoiceOutputGstPaise,
          creditSalesExcludedPaise: snap.kpis.creditSalesExcludedPaise,
          unverifiedPaymentsExcludedPaise: snap.kpis.unverifiedPaymentsExcludedPaise,
        },
        rows: rows.slice(skip, skip + limit),
      },
      'Success',
      200,
      { total: rows.length, page, limit, totalPages: Math.max(1, Math.ceil(rows.length / limit)) }
    );
  })
);

// ─── 3. PLATFORM COMMISSION ────────────────────────────────────────────────────
router.get(
  '/commission',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const snap = await computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      orderId: req.query.orderId ? String(req.query.orderId) : undefined,
    });

    const activeRules = await CommissionRule.find({
      channel: { $in: ['b2b', 'both'] },
      status: 'active',
    })
      .select('code version name calculationMethod percentageBps fixedPaise baseType eligibilityTrigger')
      .lean();

    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all');
    const rows = snap.commissionRows.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (
        search &&
        !c.orderNumber.toLowerCase().includes(search) &&
        !c.retailerName.toLowerCase().includes(search) &&
        !c.commissionRef.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    // Retailer-wise commission rollup
    const byRetailerMap = new Map<string, { retailerName: string; orderCount: number; grossPaise: number; commissionPaise: number; taxPaise: number }>();
    for (const c of rows) {
      if (['reversed', 'not_eligible'].includes(c.status)) continue;
      const prev = byRetailerMap.get(c.retailerName) || {
        retailerName: c.retailerName,
        orderCount: 0,
        grossPaise: 0,
        commissionPaise: 0,
        taxPaise: 0,
      };
      prev.orderCount += 1;
      prev.grossPaise += c.grossOrderValuePaise;
      prev.commissionPaise += c.netCommissionPaise;
      prev.taxPaise += c.commissionTaxPaise;
      byRetailerMap.set(c.retailerName, prev);
    }

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-commission-report',
        title: `Platform Commission Report — ${actor.wholesaler.companyName}`,
        headers: [
          'Commission Ref',
          'Order #',
          'Retailer',
          'Gross Order Value (INR)',
          'Rule Code',
          'Rate / Method',
          'Net Commission (INR)',
          'GST on Commission (INR)',
          'Status',
          'Calculated Date',
        ],
        rows: rows.map((c) => [
          c.commissionRef,
          c.orderNumber,
          c.retailerName,
          (c.grossOrderValuePaise / 100).toFixed(2),
          `${c.ruleCode} v${c.ruleVersion}`,
          c.rateBps ? `${(c.rateBps / 100).toFixed(2)}%` : `₹${(c.fixedPaise / 100).toFixed(2)}`,
          (c.netCommissionPaise / 100).toFixed(2),
          (c.commissionTaxPaise / 100).toFixed(2),
          c.status,
          new Date(c.calculatedAt).toISOString().slice(0, 10),
        ]),
      });
    }

    return ok(res, {
      summary: {
        totalCommissionPaise: snap.kpis.platformCommissionPaise,
        commissionTaxPaise: snap.kpis.commissionTaxPaise,
        reversedCommissionPaise: rows.reduce((s, r) => s + r.reversedAmountPaise, 0),
        earnedCommissionPaise: rows
          .filter((r) => ['earned', 'eligible', 'settled', 'partially_reversed'].includes(r.status))
          .reduce((s, r) => s + r.netCommissionPaise, 0),
        pendingCommissionPaise: rows
          .filter((r) => r.status === 'pending')
          .reduce((s, r) => s + r.netCommissionPaise, 0),
      },
      activeRules,
      retailerBreakdown: Array.from(byRetailerMap.values()),
      rows,
    });
  })
);

// ─── 4. APPLICABLE TAXES & ADJUSTMENTS ─────────────────────────────────────────
router.get(
  '/taxes',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [snap, module10TaxConfig] = await Promise.all([
      computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
        range: req.query.range ? String(req.query.range) : undefined,
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
      getOrCreateTaxConfig(actor.wholesaler._id),
    ]);

    return ok(res, {
      ...snap.taxBreakdown,
      taxConfig: {
        supplierGstin: module10TaxConfig.supplierGstin,
        registrationType: module10TaxConfig.registrationType,
        state: module10TaxConfig.state,
        gstOnCommissionEnabled: snap.settings.gstOnCommissionEnabled,
        commissionGstBps: snap.settings.commissionGstBps,
        taxDeductionEnabled: snap.settings.taxDeductionEnabled,
        tdsRateBps: snap.settings.tdsRateBps,
        tcsRateBps: snap.settings.tcsRateBps,
      },
    });
  })
);

router.post(
  '/taxes/adjustments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string().optional(),
      invoiceId: z.string().optional(),
      taxCategory: z.enum(['gst_invoice', 'commission_gst', 'tds_withheld', 'tcs_collected', 'tax_reversal', 'other_deduction']),
      direction: z.enum(['deduction', 'credit_reversal']).default('deduction'),
      amountPaise: z.number().int().min(0),
      reason: z.string().trim().min(4).max(400),
      flaggedForReview: z.boolean().default(false),
      flagReason: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    let orderNumber: string | undefined;
    let invoiceNumber: string | undefined;
    if (req.body.orderId && Types.ObjectId.isValid(req.body.orderId)) {
      const ord = await Order.findOne({ _id: req.body.orderId, sellerId: actor.wholesaler._id }).select('orderNumber').lean();
      if (!ord) throw new AppError(404, 'Order not found for wholesaler tenant', 'NOT_FOUND');
      orderNumber = ord.orderNumber;
    }
    if (req.body.invoiceId && Types.ObjectId.isValid(req.body.invoiceId)) {
      const inv = await WholesaleInvoice.findOne({ _id: req.body.invoiceId, wholesalerId: actor.wholesaler._id }).select('invoiceNumber').lean();
      if (!inv) throw new AppError(404, 'Invoice not found for wholesaler tenant', 'NOT_FOUND');
      invoiceNumber = inv.invoiceNumber;
    }

    const adj = await WholesalerTaxAdjustment.create({
      adjustmentRef: generateRef('TAX-ADJ'),
      wholesalerId: actor.wholesaler._id,
      orderId: req.body.orderId || undefined,
      orderNumber,
      invoiceId: req.body.invoiceId || undefined,
      invoiceNumber,
      taxCategory: req.body.taxCategory,
      direction: req.body.direction,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      approvalStatus: 'pending_review',
      flaggedForReview: req.body.flaggedForReview,
      flagReason: req.body.flagReason,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'finance.tax.calculated',
      aggregateType: 'WholesalerTaxAdjustment',
      aggregateId: String(adj._id),
      payload: { adjustmentRef: adj.adjustmentRef, taxCategory: adj.taxCategory, amountPaise: adj.amountPaise },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: [String(actor.wholesaler.ownerId)],
    });

    return ok(res, adj, 'Tax adjustment logged for authorized approval', 201);
  })
);

router.post(
  '/taxes/adjustments/:id/review',
  authenticate,
  requireRole('super_admin', 'admin'),
  validate(z.object({ approvalStatus: z.enum(['approved', 'rejected']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adj = await WholesalerTaxAdjustment.findById(req.params.id);
    if (!adj) throw new AppError(404, 'Tax adjustment not found', 'NOT_FOUND');
    adj.approvalStatus = req.body.approvalStatus;
    adj.approvedBy = req.user!._id;
    adj.approvedByName = req.user!.fullName;
    adj.approvedAt = new Date();
    adj.flaggedForReview = false;
    await adj.save();

    if (adj.approvalStatus === 'approved' && adj.amountPaise > 0) {
      await FinancialLedgerEntry.create({
        entryRef: generateRef('FLE'),
        domain: 'tax',
        accountId: String(adj.wholesalerId),
        wholesalerId: adj.wholesalerId,
        orderId: adj.orderId,
        invoiceNumber: adj.invoiceNumber,
        sourceModule: 'tax_management',
        createdBy: req.user!._id,
        createdByName: req.user!.fullName,
        debitPaise: adj.direction === 'deduction' ? adj.amountPaise : 0,
        creditPaise: adj.direction === 'credit_reversal' ? adj.amountPaise : 0,
        referenceType: 'WholesalerTaxAdjustment',
        referenceId: adj.adjustmentRef,
        description: `Approved tax ${adj.taxCategory} adjustment (${adj.adjustmentRef}): ${adj.reason}`,
        isTestData: false,
      });
    }

    await publishDomainEvent({
      eventType: 'finance.tax.calculated',
      aggregateType: 'WholesalerTaxAdjustment',
      aggregateId: String(adj._id),
      payload: { adjustmentRef: adj.adjustmentRef, approvalStatus: adj.approvalStatus },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: await resolveWholesalerOwnerIds(adj.wholesalerId),
    });

    return ok(res, adj, `Tax adjustment ${adj.approvalStatus}`);
  })
);

// ─── 5. NET PAYABLE CALCULATION ────────────────────────────────────────────────
router.get(
  '/net-payable',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const snap = await computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const eligibleOrders = snap.revenueRows.filter((r) => r.isEligibleForSettlement);
    return ok(res, {
      breakdown: snap.netPayableBreakdown,
      eligibleOrders,
      excludedSummary: {
        creditSalesExcludedPaise: snap.kpis.creditSalesExcludedPaise,
        unverifiedPaymentsExcludedPaise: snap.kpis.unverifiedPaymentsExcludedPaise,
      },
    });
  })
);

// ─── 6. SETTLEMENTS (PENDING, COMPLETED, CALCULATE, APPROVE, HOLD, DETAIL, PDF) ──
router.get(
  '/settlements',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const scope = String(req.query.scope || 'all').toLowerCase();
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const win = buildFinanceDateWindow({
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const raw = await Settlement.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .lean();

    const filtered = raw.filter((s) => {
      if (!inDateWindow(s.settledAt || s.createdAt, win)) return false;
      if (scope === 'pending' && !['pending', 'processing', 'on_hold'].includes(s.status)) return false;
      if (scope === 'completed' && !['settled', 'reconciled'].includes(s.status)) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter && s.approvalStatus !== statusFilter) return false;
      if (search) {
        const refMatch = (s.settlementRef || '').toLowerCase().includes(search);
        const utrMatch = (s.utrNumber || '').toLowerCase().includes(search);
        const maskMatch = (s.bankAccountMasked || '').toLowerCase().includes(search);
        if (!refMatch && !utrMatch && !maskMatch) return false;
      }
      return true;
    });

    const enriched = filtered.map((s) => ({
      ...s,
      wholesalerName: actor.wholesaler.companyName,
      ordersCount: (s.orderIds || []).length,
    }));

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: `wholesaler-settlements-${scope}`,
        title: `Settlement Statements (${scope}) — ${actor.wholesaler.companyName}`,
        headers: [
          'Settlement ID',
          'Period',
          'Eligible Gross (INR)',
          'Commission (INR)',
          'Taxes & Deductions (INR)',
          'Refund Adj (INR)',
          'Net Payable (INR)',
          'Approval Status',
          'Settlement Status',
          'Bank Account',
          'UTR',
          'Expected / Settled Date',
        ],
        rows: enriched.map((s) => [
          s.settlementRef,
          `${s.periodStart ? new Date(s.periodStart).toISOString().slice(0, 10) : '-'} to ${s.periodEnd ? new Date(s.periodEnd).toISOString().slice(0, 10) : '-'}`,
          ((s.grossPaise || 0) / 100).toFixed(2),
          ((s.platformFeePaise || 0) / 100).toFixed(2),
          ((((s.commissionTaxPaise || 0) + (s.taxDeductionPaise || 0) + (s.otherDeductionsPaise || 0)) || 0) / 100).toFixed(2),
          ((s.refundDeductionPaise || 0) / 100).toFixed(2),
          ((s.netPayablePaise || 0) / 100).toFixed(2),
          s.approvalStatus || 'pending_approval',
          s.status,
          s.bankAccountMasked || '-',
          s.utrNumber || '-',
          s.settledAt
            ? new Date(s.settledAt).toISOString().slice(0, 10)
            : s.expectedSettlementDate
              ? new Date(s.expectedSettlementDate).toISOString().slice(0, 10)
              : '-',
        ]),
      });
    }

    return ok(res, enriched);
  })
);

router.post(
  '/settlements/calculate',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderIds: z.array(z.string()).optional(),
      idempotencyKey: z.string().min(4).optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const result = await generateSettlementBatchForWholesaler({
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
      orderIds: req.body.orderIds,
      idempotencyKey: req.body.idempotencyKey,
      notes: req.body.notes,
    });

    if (!result.deduplicated) {
      await publishDomainEvent({
        eventType: 'finance.settlement.calculated',
        aggregateType: 'Settlement',
        aggregateId: String(result.settlement._id),
        payload: {
          settlementRef: result.settlement.settlementRef,
          netPayablePaise: result.settlement.netPayablePaise,
        },
        targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
        targetUserIds: [String(actor.wholesaler.ownerId)],
      });
    }

    return ok(
      res,
      result.settlement,
      result.deduplicated ? 'Settlement already calculated (idempotent)' : 'Settlement calculated with immutable snapshot',
      result.deduplicated ? 200 : 201
    );
  })
);

router.get(
  '/settlements/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const stl = await Settlement.findOne({
      _id: req.params.id,
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
    }).lean();
    if (!stl) throw new AppError(404, 'Settlement not found for wholesaler tenant', 'NOT_FOUND');

    const [orders, payouts, bankAccount] = await Promise.all([
      Order.find({ _id: { $in: stl.orderIds || [] } })
        .select('orderNumber totalPaise subtotalPaise taxPaise deliveryFeePaise platformFeePaise status paymentStatus paymentMode createdAt')
        .lean(),
      WholesalePayout.find({ settlementId: stl._id }).sort({ createdAt: -1 }).lean(),
      stl.bankAccountId ? WholesalerBankAccount.findById(stl.bankAccountId).lean() : null,
    ]);

    return ok(res, { settlement: stl, orders, payouts, bankAccount });
  })
);

router.get(
  '/settlements/:id/pdf',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const stl = await Settlement.findOne({
      _id: req.params.id,
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
    }).lean();
    if (!stl) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');

    const orders = await Order.find({ _id: { $in: stl.orderIds || [] } })
      .select('orderNumber totalPaise platformFeePaise status createdAt')
      .lean();

    const buf = buildPdfBuffer({
      title: `Settlement Statement — ${stl.settlementRef}`,
      category: 'SETTLEMENT_STATEMENT',
      dateRangeLabel: `${stl.periodStart ? new Date(stl.periodStart).toISOString().slice(0, 10) : '-'} to ${stl.periodEnd ? new Date(stl.periodEnd).toISOString().slice(0, 10) : '-'}`,
      appliedFiltersLabel: `${actor.wholesaler.companyName} | Status=${stl.status}`,
      generatedAt: new Date().toISOString(),
      summaryItems: [
        ['Eligible Gross (INR)', ((stl.grossPaise || 0) / 100).toFixed(2)],
        ['Platform Commission (INR)', ((stl.platformFeePaise || 0) / 100).toFixed(2)],
        ['Taxes & Deductions (INR)', ((((stl.commissionTaxPaise || 0) + (stl.taxDeductionPaise || 0)) || 0) / 100).toFixed(2)],
        ['Refund Adjustments (INR)', ((stl.refundDeductionPaise || 0) / 100).toFixed(2)],
        ['Net Payable (INR)', ((stl.netPayablePaise || 0) / 100).toFixed(2)],
        ['UTR Reference', stl.utrNumber || 'Pending'],
      ],
      headers: ['Order #', 'Order Value (INR)', 'Commission (INR)', 'Status', 'Date'],
      rows: orders.map((o) => [
        o.orderNumber,
        ((o.totalPaise || 0) / 100).toFixed(2),
        ((o.platformFeePaise || 0) / 100).toFixed(2),
        o.status,
        o.createdAt ? new Date(o.createdAt).toISOString().slice(0, 10) : '-',
      ]),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="settlement-${stl.settlementRef}.pdf"`);
    return res.status(200).send(buf);
  })
);

router.post(
  '/settlements/:id/approve',
  authenticate,
  requireRole('wholesaler', 'super_admin', 'admin'),
  validate(z.object({ bankAccountId: z.string().optional(), notes: z.string().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adminBypass = isAdminUser(req);
    const actor = adminBypass ? null : await resolveApprovedWholesalerActor(req, 'manage_finance');
    const query: Record<string, unknown> = { _id: req.params.id, sellerType: 'wholesaler' };
    if (actor) query.sellerId = actor.wholesaler._id;

    const stl = await Settlement.findOne(query);
    if (!stl) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');
    if (stl.netPayablePaise <= 0) {
      throw new AppError(400, 'Cannot approve settlement with zero or negative payable balance', 'INVALID_SETTLEMENT_AMOUNT');
    }
    if (['settled', 'reconciled', 'reversed'].includes(stl.status) || stl.approvalStatus === 'cancelled') {
      throw new AppError(400, `Cannot approve settlement in status ${stl.status}`, 'INVALID_STATE');
    }

    const verifiedBank = req.body.bankAccountId
      ? await WholesalerBankAccount.findOne({
          _id: req.body.bankAccountId,
          wholesalerId: stl.sellerId,
          isActive: true,
        }).lean()
      : await WholesalerBankAccount.findOne({
          wholesalerId: stl.sellerId,
          isPrimary: true,
          isActive: true,
        }).lean();

    if (!verifiedBank || verifiedBank.verificationStatus !== 'verified') {
      throw new AppError(
        400,
        'A verified payout bank account is required before approving a settlement for payout.',
        'VERIFIED_BANK_REQUIRED'
      );
    }

    stl.approvalStatus = 'approved';
    stl.status = 'pending';
    stl.holdReason = '';
    stl.bankAccountId = verifiedBank._id;
    stl.bankAccountMasked = verifiedBank.accountNumberMasked;
    stl.approvedBy = req.user!._id;
    stl.approvedByName = actor ? actor.actorName : req.user!.fullName;
    stl.approvedAt = new Date();
    stl.history = stl.history || [];
    stl.history.push({
      status: 'approved',
      actorId: req.user!._id,
      actorName: actor ? actor.actorName : req.user!.fullName,
      notes: req.body.notes || `Settlement approved with verified bank ${verifiedBank.accountNumberMasked}`,
      timestamp: new Date(),
    });
    await stl.save();

    await publishDomainEvent({
      eventType: 'finance.settlement.approved',
      aggregateType: 'Settlement',
      aggregateId: String(stl._id),
      payload: { settlementRef: stl.settlementRef, approvalStatus: stl.approvalStatus },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: await resolveWholesalerOwnerIds(stl.sellerId),
    });

    return ok(res, stl, 'Settlement approved and verified for payout');
  })
);

router.post(
  '/settlements/:id/hold',
  authenticate,
  requireRole('wholesaler', 'super_admin', 'admin'),
  validate(z.object({ reason: z.string().trim().min(4).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adminBypass = isAdminUser(req);
    const actor = adminBypass ? null : await resolveApprovedWholesalerActor(req, 'manage_finance');
    const query: Record<string, unknown> = { _id: req.params.id, sellerType: 'wholesaler' };
    if (actor) query.sellerId = actor.wholesaler._id;

    const stl = await Settlement.findOne(query);
    if (!stl) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');
    if (['settled', 'reconciled'].includes(stl.status)) {
      throw new AppError(400, 'Completed settlements cannot be put on hold', 'INVALID_STATE');
    }

    stl.status = 'on_hold';
    stl.approvalStatus = 'on_hold';
    stl.holdReason = req.body.reason;
    stl.holdPlacedBy = req.user!._id;
    stl.holdPlacedAt = new Date();
    stl.history = stl.history || [];
    stl.history.push({
      status: 'on_hold',
      actorId: req.user!._id,
      actorName: actor ? actor.actorName : req.user!.fullName,
      notes: req.body.reason,
      timestamp: new Date(),
    });
    await stl.save();

    return ok(res, stl, 'Settlement placed on hold');
  })
);

// ─── 7. REFUND MANAGEMENT ──────────────────────────────────────────────────────
router.get(
  '/refunds',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .select('_id orderNumber buyerId deliveryAddress')
      .lean();
    const orderIds = orders.map((o) => o._id);
    const orderMap = new Map(orders.map((o) => [String(o._id), o]));

    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const win = buildFinanceDateWindow({
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const [refundsRaw, paymentsRaw, creditNotesRaw, rels] = await Promise.all([
      orderIds.length
        ? Refund.find({ $or: [{ wholesalerId: actor.wholesaler._id }, { orderId: { $in: orderIds } }] })
            .sort({ createdAt: -1 })
            .lean()
        : Refund.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean(),
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).lean() : [],
      WholesaleInvoice.find({ wholesalerId: actor.wholesaler._id, documentType: 'credit_note' }).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName').lean(),
    ]);

    const payMap = new Map(paymentsRaw.map((p) => [String(p._id), p]));
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r.businessName]));
    const cnMap = new Map(creditNotesRaw.map((c) => [String(c._id), c.invoiceNumber]));

    const rows = refundsRaw
      .map((r) => {
        const ord = orderMap.get(String(r.orderId));
        const pay = payMap.get(String(r.paymentId));
        return {
          ...r,
          orderNumber: ord?.orderNumber || '-',
          retailerName: ord ? relMap.get(String(ord.buyerId)) || ord.deliveryAddress?.recipientName || 'Retailer' : 'Retailer',
          originalPaymentRef: r.originalTransactionRef || pay?.paymentRef || '-',
          creditNoteNumber: r.creditNoteId ? cnMap.get(String(r.creditNoteId)) : undefined,
        };
      })
      .filter((r) => {
        if (!inDateWindow(r.createdAt, win)) return false;
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (search) {
          return (
            r.refundRef.toLowerCase().includes(search) ||
            r.orderNumber.toLowerCase().includes(search) ||
            r.retailerName.toLowerCase().includes(search) ||
            (r.gatewayRefundId || '').toLowerCase().includes(search)
          );
        }
        return true;
      });

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-refunds',
        title: `Refund Management — ${actor.wholesaler.companyName}`,
        headers: ['Refund ID', 'Order #', 'Retailer', 'Payment Ref', 'Category', 'Amount (INR)', 'Status', 'Gateway Ref', 'Credit Note', 'Date'],
        rows: rows.map((r) => [
          r.refundRef,
          r.orderNumber,
          r.retailerName,
          r.originalPaymentRef,
          r.refundCategory || 'full_refund',
          (r.amountPaise / 100).toFixed(2),
          r.status,
          r.gatewayRefundId || '-',
          r.creditNoteNumber || '-',
          r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '-',
        ]),
      });
    }

    return ok(res, rows);
  })
);

router.post(
  '/refunds',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      amountPaise: z.number().int().positive(),
      refundCategory: z
        .enum([
          'full_refund',
          'partial_refund',
          'approved_return_refund',
          'cancelled_order_refund',
          'duplicate_payment_refund',
          'manual_adjustment',
        ])
        .default('partial_refund'),
      reason: z.string().trim().min(5).max(500),
      idempotencyKey: z.string().min(4).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const idemp = req.body.idempotencyKey || `ws_rfd_${req.body.orderId}_${req.body.amountPaise}_${req.body.refundCategory}`;
    const dupIdemp = await Refund.findOne({ idempotencyKey: idemp }).lean();
    if (dupIdemp) {
      return ok(res, dupIdemp, 'Refund request already recorded (idempotent)');
    }

    const order = await Order.findOne({
      _id: req.body.orderId,
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
    });
    if (!order) throw new AppError(404, 'B2B order not found for wholesaler tenant', 'NOT_FOUND');

    const verifiedPayments = await Payment.find({ orderId: order._id, status: 'verified' }).lean();
    if (verifiedPayments.length === 0) {
      throw new AppError(400, 'No verified payment received for this order; credit/unpaid orders cannot be cash-refunded', 'NO_VERIFIED_PAYMENT');
    }

    const totalVerifiedPaidPaise = verifiedPayments.reduce((s, p) => s + (p.amountPaise || 0), 0);
    const existingRefunds = await Refund.find({
      orderId: order._id,
      status: { $nin: ['rejected', 'failed'] },
    }).lean();

    const activeOpen = existingRefunds.find((r) => ['requested', 'under_review'].includes(r.status));
    if (activeOpen) {
      throw new AppError(409, `Active refund request ${activeOpen.refundRef} is already under review for this order.`, 'DUPLICATE_REFUND_REQUEST');
    }

    const alreadyRefundedPaise = existingRefunds.reduce((s, r) => s + (r.amountPaise || 0), 0);
    const maxRefundablePaise = Math.max(0, totalVerifiedPaidPaise - alreadyRefundedPaise);
    if (req.body.amountPaise > maxRefundablePaise) {
      throw new AppError(
        400,
        `Requested refund exceeds verified refundable amount (max ₹${(maxRefundablePaise / 100).toFixed(2)})`,
        'REFUND_EXCEEDS_PAID'
      );
    }

    const primaryPayment = verifiedPayments[0];
    const refund = await Refund.create({
      refundRef: generateRef('RFD-WS'),
      paymentId: primaryPayment._id,
      orderId: order._id,
      requesterId: order.buyerId,
      wholesalerId: actor.wholesaler._id,
      idempotencyKey: idemp,
      paymentMethod: primaryPayment.mode,
      originalTransactionRef: primaryPayment.paymentRef,
      refundCategory: req.body.refundCategory,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      status: 'requested',
      history: [
        {
          status: 'requested',
          actorId: actor.actorId,
          actorName: actor.actorName,
          notes: `${req.body.refundCategory}: ${req.body.reason}`,
          timestamp: new Date(),
        },
      ],
    });

    await publishDomainEvent({
      eventType: 'finance.refund.requested',
      aggregateType: 'Refund',
      aggregateId: String(refund._id),
      payload: { refundRef: refund.refundRef, orderNumber: order.orderNumber, amountPaise: refund.amountPaise },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager', 'business_buyer'],
      targetUserIds: [String(order.buyerId), String(actor.wholesaler.ownerId)],
    });

    return ok(res, refund, 'Refund request submitted for review', 201);
  })
);

async function finalizeConfirmedRefund(params: {
  refund: HydratedDocument<IRefund>;
  gatewayRefundId: string;
  actorId?: Types.ObjectId;
  actorName: string;
}) {
  const refund = params.refund;
  refund.status = 'processed';
  refund.gatewayRefundId = params.gatewayRefundId;
  refund.gatewayStatus = 'successful';
  refund.gatewayConfirmedAt = new Date();
  refund.processedAt = new Date();
  if (params.actorId) refund.processedBy = params.actorId;
  refund.history = refund.history || [];
  refund.history.push({
    status: 'processed',
    actorId: params.actorId,
    actorName: params.actorName,
    notes: `Verified gateway refund completed (${params.gatewayRefundId})`,
    timestamp: new Date(),
  });

  const ord = await Order.findById(refund.orderId);
  if (ord) {
    const allCompleted = await Refund.find({ orderId: ord._id, status: { $in: ['processed', 'successful'] } }).lean();
    const totalRefunded =
      allCompleted.reduce((s, r) => s + (String(r._id) === String(refund._id) ? 0 : r.amountPaise), 0) +
      refund.amountPaise;

    if (totalRefunded >= ord.totalPaise) {
      ord.status = 'refunded';
      ord.paymentStatus = 'refunded';
      await Payment.updateOne({ _id: refund.paymentId }, { status: 'refunded' });
      await reverseB2BOrderPromotions(ord);
    }
    await ord.save();

    await reverseOrderCommissionForEvent({
      orderId: ord._id,
      triggerEvent: totalRefunded >= ord.totalPaise ? 'full_refund' : 'partial_refund',
      affectedOrderAmountPaise: refund.amountPaise,
      reason: refund.reason || `Refund ${refund.refundRef} completed`,
      idempotencyKey: `rev_ws_rfd_${String(refund._id)}`,
      actorId: params.actorId,
      actorName: params.actorName,
    });

    // Issue linked Credit Note if enabled & an active Tax Invoice exists for this order
    if (refund.wholesalerId) {
      const wsSettings = await getOrCreateWholesalerFinanceSettings(refund.wholesalerId);
      const origInv = await WholesaleInvoice.findOne({
        orderId: ord._id,
        wholesalerId: refund.wholesalerId,
        documentType: 'tax_invoice',
        status: { $ne: 'cancelled' },
      }).lean();

      if (wsSettings.autoCreditNoteOnCompletedRefund && origInv && !refund.creditNoteId) {
        const alloc = await allocateInvoiceNumberAtomic(refund.wholesalerId, 'credit_note');
        const ratio = origInv.totalPaise > 0 ? Math.min(1, refund.amountPaise / origInv.totalPaise) : 1;
        const cnTax = Math.round((origInv.taxPaise || 0) * ratio);
        const cnSub = Math.max(0, refund.amountPaise - cnTax);
        const cn = await WholesaleInvoice.create({
          invoiceNumber: alloc.invoiceNumber,
          invoiceSeries: alloc.invoiceSeries,
          documentType: 'credit_note',
          orderId: ord._id,
          orderNumber: ord.orderNumber,
          wholesalerId: refund.wholesalerId,
          buyerId: ord.buyerId,
          originalInvoiceId: origInv._id,
          sellerTaxInfo: origInv.sellerTaxInfo,
          buyerTaxInfo: origInv.buyerTaxInfo,
          items: origInv.items,
          subtotalPaise: cnSub,
          cgstPaise: Math.round((origInv.cgstPaise || 0) * ratio),
          sgstPaise: Math.round((origInv.sgstPaise || 0) * ratio),
          igstPaise: Math.round((origInv.igstPaise || 0) * ratio),
          taxPaise: cnTax,
          totalPaise: refund.amountPaise,
          outstandingPaise: 0,
          status: 'issued',
          approvalStatus: 'approved',
          reason: `Auto-linked Credit Note for verified refund ${refund.refundRef}`,
          createdBy: params.actorId || ord.sellerId,
        });
        refund.creditNoteId = cn._id;
      }
    }
  }

  await refund.save();

  await recordRefundJournalAndTax({
    refundId: refund._id,
    actorId: params.actorId,
    actorName: params.actorName,
  });

  if (refund.wholesalerId) {
    await publishDomainEvent({
      eventType: 'finance.refund.completed',
      aggregateType: 'Refund',
      aggregateId: String(refund._id),
      payload: {
        refundRef: refund.refundRef,
        gatewayRefundId: refund.gatewayRefundId,
        amountPaise: refund.amountPaise,
      },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager', 'business_buyer'],
      targetUserIds: [
        ...(ord ? [String(ord.buyerId)] : []),
        ...(await resolveWholesalerOwnerIds(refund.wholesalerId)),
      ],
    });
  }
}

router.post(
  '/refunds/:id/transition',
  authenticate,
  requireRole('wholesaler', 'super_admin', 'admin'),
  validate(
    z.object({
      status: z.enum(['under_review', 'approved', 'rejected', 'processing', 'processed', 'failed']),
      note: z.string().max(400).optional(),
      gatewaySimulateOutcome: z.enum(['successful', 'failed']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adminBypass = isAdminUser(req);
    const actor = adminBypass ? null : await resolveApprovedWholesalerActor(req, 'manage_finance');

    const refund = await Refund.findById(req.params.id);
    if (!refund) throw new AppError(404, 'Refund record not found', 'NOT_FOUND');

    if (actor) {
      const ord = await Order.findOne({ _id: refund.orderId, sellerId: actor.wholesaler._id }).select('_id').lean();
      if (!ord && String(refund.wholesalerId) !== String(actor.wholesaler._id)) {
        throw new AppError(403, 'Cross-tenant refund transition denied', 'FORBIDDEN');
      }
      if (!refund.wholesalerId) refund.wholesalerId = actor.wholesaler._id;
    }

    if (['processed', 'successful'].includes(refund.status)) {
      return ok(res, { refund, idempotent: true }, 'Refund already completed');
    }

    const actorName = actor ? actor.actorName : req.user!.fullName;
    const target = req.body.status;

    if (target === 'processing' || target === 'processed') {
      if (!['approved', 'processing'].includes(refund.status) && !adminBypass) {
        throw new AppError(400, 'Refund must be approved before gateway refund execution', 'APPROVAL_REQUIRED');
      }
      const pay = await Payment.findById(refund.paymentId).lean();
      const gw = await paymentGatewayAdapter.processRefund({
        refundRef: refund.refundRef,
        paymentRef: pay?.paymentRef || refund.originalTransactionRef || refund.refundRef,
        gatewayPaymentId: pay?.gatewayPaymentId,
        amountPaise: refund.amountPaise,
        idempotencyKey: refund.idempotencyKey || `gw_rfd_${String(refund._id)}`,
        simulateOutcome: req.body.gatewaySimulateOutcome,
      });

      if (!gw.confirmed) {
        refund.status = 'failed';
        refund.gatewayRefundId = gw.gatewayRefundId;
        refund.gatewayStatus = 'failed';
        refund.failureReason = gw.failureReason || 'Gateway declined refund';
        refund.history = refund.history || [];
        refund.history.push({
          status: 'failed',
          actorId: req.user!._id,
          actorName,
          notes: refund.failureReason,
          timestamp: new Date(),
        });
        await refund.save();
        return ok(res, refund, 'Gateway refund failed');
      }

      if (target === 'processed') {
        await finalizeConfirmedRefund({
          refund,
          gatewayRefundId: gw.gatewayRefundId,
          actorId: req.user!._id,
          actorName,
        });
        return ok(res, refund, 'Refund verified by gateway & reconciled');
      }

      refund.status = 'processing';
      refund.gatewayRefundId = gw.gatewayRefundId;
      refund.gatewayStatus = 'processing';
    } else {
      refund.status = target;
      if (target === 'rejected') refund.rejectionReason = req.body.note || 'Rejected by finance review';
    }

    refund.history = refund.history || [];
    refund.history.push({
      status: target,
      actorId: req.user!._id,
      actorName,
      notes: req.body.note || `Transitioned to ${target}`,
      timestamp: new Date(),
    });
    await refund.save();

    return ok(res, refund, `Refund status updated to ${target}`);
  })
);

router.post(
  '/refunds/webhook',
  validate(
    z.object({
      refundRef: z.string(),
      gatewayRefundId: z.string(),
      status: z.enum(['successful', 'failed']),
      failureReason: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res: Response) => {
    const signature = String(req.headers['x-gateway-signature'] || '');
    if (!paymentGatewayAdapter.verifyWebhookSignature(JSON.stringify(req.body || {}), signature)) {
      throw new AppError(401, 'Invalid refund webhook signature', 'INVALID_WEBHOOK_SIG');
    }

    const refund = await Refund.findOne({ refundRef: req.body.refundRef });
    if (!refund) throw new AppError(404, 'Refund not found', 'NOT_FOUND');
    if (['processed', 'successful'].includes(refund.status)) {
      return ok(res, { deduplicated: true, refund }, 'Refund already reconciled');
    }

    if (req.body.status === 'successful') {
      await finalizeConfirmedRefund({
        refund,
        gatewayRefundId: req.body.gatewayRefundId,
        actorName: 'Payment Gateway Webhook',
      });
    } else {
      refund.status = 'failed';
      refund.gatewayRefundId = req.body.gatewayRefundId;
      refund.gatewayStatus = 'failed';
      refund.failureReason = req.body.failureReason || 'Gateway webhook reported failure';
      refund.history = refund.history || [];
      refund.history.push({
        status: 'failed',
        actorName: 'Payment Gateway Webhook',
        notes: refund.failureReason,
        timestamp: new Date(),
      });
      await refund.save();
    }

    return ok(res, refund, 'Refund webhook processed');
  })
);

// ─── 8. PAYMENT TRANSACTIONS ───────────────────────────────────────────────────
router.get(
  '/transactions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .select('_id orderNumber buyerId deliveryAddress paymentStatus status')
      .lean();
    const orderIds = orders.map((o) => o._id);
    const orderMap = new Map(orders.map((o) => [String(o._id), o]));

    const [paymentsRaw, invoicesRaw, refundsRaw, rels] = await Promise.all([
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [],
      WholesaleInvoice.find({ wholesalerId: actor.wholesaler._id, documentType: 'tax_invoice' }).select('orderId invoiceNumber').lean(),
      orderIds.length ? Refund.find({ orderId: { $in: orderIds } }).lean() : [],
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName').lean(),
    ]);

    const invMap = new Map(invoicesRaw.map((i) => [String(i.orderId), i.invoiceNumber]));
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r.businessName]));
    const refundByPayment = new Map(refundsRaw.map((r) => [String(r.paymentId), r]));

    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const methodFilter = String(req.query.method || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const win = buildFinanceDateWindow({
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const rows = paymentsRaw
      .map((p) => {
        const ord = orderMap.get(String(p.orderId));
        const rfd = refundByPayment.get(String(p._id));
        const displayStatus =
          p.status === 'verified'
            ? rfd && ['processed', 'successful'].includes(rfd.status)
              ? rfd.amountPaise < p.amountPaise
                ? 'partially_refunded'
                : 'refunded'
              : 'successful'
            : p.status === 'pending'
              ? 'processing'
              : p.status;
        return {
          _id: String(p._id),
          transactionId: p.paymentRef,
          orderId: String(p.orderId),
          orderNumber: ord?.orderNumber || '-',
          invoiceNumber: invMap.get(String(p.orderId)) || '-',
          retailerName: ord ? relMap.get(String(ord.buyerId)) || ord.deliveryAddress?.recipientName || 'Retailer' : 'Retailer',
          amountPaise: p.amountPaise,
          paymentMethod: p.mode,
          gateway: p.isSandbox ? 'Razorpay Sandbox' : 'Live Gateway',
          paymentReference: p.gatewayOrderId || p.paymentRef,
          utrNumber: p.gatewayPaymentId || '-',
          transactionDate: (p as { createdAt?: Date }).createdAt || new Date(),
          rawStatus: p.status,
          status: displayStatus,
          verificationStatus: p.webhookVerified ? 'webhook_verified' : p.status === 'verified' ? 'server_verified' : 'unverified',
          refundStatus: rfd?.status || 'none',
        };
      })
      .filter((t) => {
        if (!inDateWindow(t.transactionDate, win)) return false;
        if (statusFilter !== 'all' && t.status !== statusFilter && t.rawStatus !== statusFilter) return false;
        if (methodFilter !== 'all' && t.paymentMethod !== methodFilter) return false;
        if (search) {
          return (
            t.transactionId.toLowerCase().includes(search) ||
            t.orderNumber.toLowerCase().includes(search) ||
            t.invoiceNumber.toLowerCase().includes(search) ||
            t.retailerName.toLowerCase().includes(search) ||
            t.utrNumber.toLowerCase().includes(search)
          );
        }
        return true;
      });

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-payment-transactions',
        title: `Payment Transactions — ${actor.wholesaler.companyName}`,
        headers: ['Transaction ID', 'Order #', 'Invoice #', 'Retailer', 'Amount (INR)', 'Method', 'UTR / Gateway ID', 'Status', 'Verification', 'Date'],
        rows: rows.map((t) => [
          t.transactionId,
          t.orderNumber,
          t.invoiceNumber,
          t.retailerName,
          (t.amountPaise / 100).toFixed(2),
          t.paymentMethod,
          t.utrNumber,
          t.status,
          t.verificationStatus,
          new Date(t.transactionDate).toISOString().slice(0, 10),
        ]),
      });
    }

    return ok(res, rows);
  })
);

// ─── 9. BANK ACCOUNT MANAGEMENT (AES-256-GCM ENCRYPTED & RBAC VERIFIED) ────────
router.get(
  '/bank-accounts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncLegacyBankAccountIfNeeded({
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    const accounts = await WholesalerBankAccount.find({
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    })
      .sort({ isPrimary: -1, createdAt: -1 })
      .lean();
    return ok(res, accounts);
  })
);

router.post(
  '/bank-accounts',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      holderName: z.string().trim().min(2).max(120),
      bankName: z.string().trim().min(2).max(120),
      accountNumber: z.string().trim().regex(/^\d{6,20}$/, 'Account number must be 6-20 digits'),
      confirmAccountNumber: z.string().trim().min(6),
      ifscCode: z.string().trim().toUpperCase().regex(IFSC_REGEX, 'Invalid IFSC code format (e.g., SBIN0001234)'),
      branchName: z.string().trim().max(120).optional(),
      accountType: z.enum(['current', 'savings', 'od_cc']).default('current'),
      isPrimary: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    if (req.body.accountNumber !== req.body.confirmAccountNumber) {
      throw new AppError(400, 'Account number and confirm account number do not match', 'ACCOUNT_MISMATCH');
    }

    const rawAcct = req.body.accountNumber;
    const ifsc = req.body.ifscCode.toUpperCase();
    const masked = `${'X'.repeat(Math.max(4, rawAcct.length - 4))}${rawAcct.slice(-4)}`;
    const acctHash = sha256(`${String(actor.wholesaler._id)}:${ifsc}:${rawAcct}`);

    const existing = await WholesalerBankAccount.findOne({
      wholesalerId: actor.wholesaler._id,
      accountNumberHash: acctHash,
      ifscCode: ifsc,
      isActive: true,
    }).lean();
    if (existing) {
      throw new AppError(409, 'This bank account is already registered under your profile', 'DUPLICATE_BANK_ACCOUNT');
    }

    const currentCount = await WholesalerBankAccount.countDocuments({
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    });
    const makePrimary = req.body.isPrimary || currentCount === 0;
    if (makePrimary) {
      await WholesalerBankAccount.updateMany(
        { wholesalerId: actor.wholesaler._id, isActive: true },
        { $set: { isPrimary: false } }
      );
    }

    const acct = await WholesalerBankAccount.create({
      wholesalerId: actor.wholesaler._id,
      holderName: req.body.holderName,
      bankName: req.body.bankName,
      accountNumberMasked: masked,
      accountNumberEncrypted: encryptSensitive(rawAcct),
      accountNumberHash: acctHash,
      ifscCode: ifsc,
      branchName: req.body.branchName || '',
      accountType: req.body.accountType,
      verificationStatus: 'pending',
      isPrimary: makePrimary,
      isActive: true,
      createdBy: actor.actorId,
      history: [
        {
          action: 'BANK_ACCOUNT_ADDED',
          actorId: actor.actorId,
          actorName: actor.actorName,
          notes: `Added ${req.body.bankName} (${masked}); pending verification`,
          timestamp: new Date(),
        },
      ],
    });

    if (makePrimary) {
      await syncPrimaryBankToWholesalerProfile(actor.wholesaler._id);
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: actor.roleName,
      action: 'WHOLESALER_BANK_ADDED',
      resourceType: 'WholesalerBankAccount',
      resourceId: String(acct._id),
      details: { bankName: acct.bankName, ifscCode: acct.ifscCode, masked: acct.accountNumberMasked },
      req,
    });

    await publishDomainEvent({
      eventType: 'finance.bank_account.updated',
      aggregateType: 'WholesalerBankAccount',
      aggregateId: String(acct._id),
      payload: { bankAccountId: String(acct._id), verificationStatus: acct.verificationStatus },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: [String(actor.wholesaler.ownerId)],
    });

    const safeDoc = acct.toObject();
    delete (safeDoc as { accountNumberEncrypted?: string }).accountNumberEncrypted;
    delete (safeDoc as { accountNumberHash?: string }).accountNumberHash;
    return ok(res, safeDoc, 'Bank account securely encrypted & added (pending verification)', 201);
  })
);

router.patch(
  '/bank-accounts/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      holderName: z.string().trim().min(2).max(120).optional(),
      bankName: z.string().trim().min(2).max(120).optional(),
      accountNumber: z.string().trim().regex(/^\d{6,20}$/).optional(),
      confirmAccountNumber: z.string().trim().optional(),
      ifscCode: z.string().trim().toUpperCase().regex(IFSC_REGEX).optional(),
      branchName: z.string().trim().max(120).optional(),
      accountType: z.enum(['current', 'savings', 'od_cc']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await WholesalerBankAccount.findOne({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    }).select('+accountNumberEncrypted +accountNumberHash');
    if (!acct) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    let criticalChanged = false;
    if (req.body.accountNumber) {
      if (req.body.accountNumber !== req.body.confirmAccountNumber) {
        throw new AppError(400, 'Account number and confirmation must match', 'ACCOUNT_MISMATCH');
      }
      const raw = req.body.accountNumber;
      acct.accountNumberMasked = `${'X'.repeat(Math.max(4, raw.length - 4))}${raw.slice(-4)}`;
      acct.accountNumberEncrypted = encryptSensitive(raw);
      acct.accountNumberHash = sha256(`${String(actor.wholesaler._id)}:${req.body.ifscCode || acct.ifscCode}:${raw}`);
      criticalChanged = true;
    }
    if (req.body.ifscCode && req.body.ifscCode !== acct.ifscCode) {
      acct.ifscCode = req.body.ifscCode;
      criticalChanged = true;
    }
    if (req.body.holderName) {
      if (req.body.holderName !== acct.holderName) criticalChanged = true;
      acct.holderName = req.body.holderName;
    }
    if (req.body.bankName) acct.bankName = req.body.bankName;
    if (req.body.branchName !== undefined) acct.branchName = req.body.branchName;
    if (req.body.accountType) acct.accountType = req.body.accountType;

    if (criticalChanged) {
      acct.verificationStatus = 'reverification_required';
      acct.verifiedAt = undefined;
      acct.verifiedBy = undefined;
      acct.verifiedByName = undefined;
    }

    acct.history.push({
      action: criticalChanged ? 'CRITICAL_DETAILS_UPDATED_REVERIFY' : 'BANK_METADATA_UPDATED',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: criticalChanged
        ? 'Account/IFSC/Holder changed; re-verification mandated before payout'
        : 'Branch or account metadata updated',
      timestamp: new Date(),
    });
    await acct.save();

    if (acct.isPrimary) await syncPrimaryBankToWholesalerProfile(actor.wholesaler._id);

    await publishDomainEvent({
      eventType: 'finance.bank_account.updated',
      aggregateType: 'WholesalerBankAccount',
      aggregateId: String(acct._id),
      payload: { bankAccountId: String(acct._id), verificationStatus: acct.verificationStatus },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: [String(actor.wholesaler.ownerId)],
    });

    const safeDoc = acct.toObject();
    delete (safeDoc as { accountNumberEncrypted?: string }).accountNumberEncrypted;
    delete (safeDoc as { accountNumberHash?: string }).accountNumberHash;
    return ok(res, safeDoc, criticalChanged ? 'Bank details updated; re-verification required before payouts' : 'Bank account updated');
  })
);

router.post(
  '/bank-accounts/:id/set-primary',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await WholesalerBankAccount.findOne({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    });
    if (!acct) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    await WholesalerBankAccount.updateMany(
      { wholesalerId: actor.wholesaler._id, isActive: true },
      { $set: { isPrimary: false } }
    );
    acct.isPrimary = true;
    acct.history.push({
      action: 'SET_PRIMARY_ACCOUNT',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: `Marked ${acct.accountNumberMasked} as primary payout account`,
      timestamp: new Date(),
    });
    await acct.save();
    await syncPrimaryBankToWholesalerProfile(actor.wholesaler._id);

    return ok(res, acct, 'Primary bank account updated');
  })
);

router.delete(
  '/bank-accounts/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await WholesalerBankAccount.findOne({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    });
    if (!acct) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    const activePayout = await WholesalePayout.findOne({
      bankAccountId: acct._id,
      status: { $in: ['pending_approval', 'approved', 'initiated', 'processing', 'on_hold'] },
    }).lean();
    if (activePayout) {
      throw new AppError(409, `Cannot remove bank account with active payout ${activePayout.payoutId}`, 'BANK_IN_USE');
    }

    acct.isActive = false;
    acct.isPrimary = false;
    acct.history.push({
      action: 'BANK_ACCOUNT_REMOVED',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: 'Deactivated by authorized wholesaler user',
      timestamp: new Date(),
    });
    await acct.save();
    return ok(res, { deleted: true }, 'Bank account removed');
  })
);

router.post(
  '/bank-accounts/:id/request-verification',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ notes: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await WholesalerBankAccount.findOne({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
      isActive: true,
    });
    if (!acct) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');
    if (acct.verificationStatus === 'verified') {
      return ok(res, acct, 'Bank account is already verified');
    }

    acct.verificationStatus = 'under_review';
    acct.history.push({
      action: 'VERIFICATION_REQUESTED',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: req.body.notes || 'Submitted for bank & penny-drop verification review',
      timestamp: new Date(),
    });
    await acct.save();
    return ok(res, acct, 'Bank account submitted for verification review');
  })
);

router.post(
  '/bank-accounts/:id/verify',
  authenticate,
  requireRole('super_admin', 'admin'),
  validate(
    z.object({
      status: z.enum(['verified', 'rejected']),
      verificationMethod: z.enum(['penny_drop', 'micro_deposit', 'admin_kyc', 'manual_review']).default('admin_kyc'),
      notes: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const acct = await WholesalerBankAccount.findById(req.params.id);
    if (!acct || !acct.isActive) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    acct.verificationStatus = req.body.status;
    acct.verificationMethod = req.body.verificationMethod;
    acct.verificationNotes = req.body.notes || '';
    if (req.body.status === 'verified') {
      acct.verifiedAt = new Date();
      acct.verifiedBy = req.user!._id;
      acct.verifiedByName = req.user!.fullName;
    } else {
      acct.verifiedAt = undefined;
    }
    acct.history.push({
      action: `BANK_${req.body.status.toUpperCase()}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      notes: req.body.notes || `${req.body.verificationMethod}: ${req.body.status}`,
      timestamp: new Date(),
    });
    await acct.save();
    if (acct.isPrimary) await syncPrimaryBankToWholesalerProfile(acct.wholesalerId);

    const owners = await resolveWholesalerOwnerIds(acct.wholesalerId);
    if (req.body.status === 'verified') {
      await publishDomainEvent({
        eventType: 'finance.bank_account.verified',
        aggregateType: 'WholesalerBankAccount',
        aggregateId: String(acct._id),
        payload: { bankAccountId: String(acct._id), bankAccountMasked: acct.accountNumberMasked },
        targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
        targetUserIds: owners,
      });
    } else {
      await publishDomainEvent({
        eventType: 'finance.bank_account.updated',
        aggregateType: 'WholesalerBankAccount',
        aggregateId: String(acct._id),
        payload: { bankAccountId: String(acct._id), verificationStatus: 'rejected' },
        targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
        targetUserIds: owners,
      });
    }

    return ok(res, acct, `Bank account ${req.body.status}`);
  })
);

// ─── 10. PAYOUT MANAGEMENT & PAYOUT HISTORY ────────────────────────────────────
router.get(
  '/payouts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const scope = String(req.query.scope || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const win = buildFinanceDateWindow({
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const [payoutsRaw, settings] = await Promise.all([
      WholesalePayout.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean(),
      getOrCreateWholesalerFinanceSettings(actor.wholesaler._id),
    ]);

    const rows = payoutsRaw.filter((p) => {
      if (!inDateWindow(p.completedAt || p.createdAt, win)) return false;
      if (scope === 'history' && !['completed', 'failed', 'cancelled'].includes(p.status)) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (search) {
        return (
          p.payoutId.toLowerCase().includes(search) ||
          p.settlementRef.toLowerCase().includes(search) ||
          (p.utrNumber || '').toLowerCase().includes(search) ||
          p.bankAccountMasked.toLowerCase().includes(search)
        );
      }
      return true;
    });

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-payout-history',
        title: `Payout History — ${actor.wholesaler.companyName}`,
        headers: ['Payout ID', 'Settlement ID', 'Bank Account', 'Amount (INR)', 'Method', 'Provider Mode', 'UTR', 'Status', 'Initiated', 'Completed'],
        rows: rows.map((p) => [
          p.payoutId,
          p.settlementRef,
          `${p.bankName} ${p.bankAccountMasked}`,
          (p.amountPaise / 100).toFixed(2),
          p.payoutMethod,
          p.providerMode,
          p.utrNumber || '-',
          p.status,
          p.initiatedAt ? new Date(p.initiatedAt).toISOString().slice(0, 10) : '-',
          p.completedAt ? new Date(p.completedAt).toISOString().slice(0, 10) : '-',
        ]),
      });
    }

    return ok(res, {
      payouts: rows,
      payoutProviderConfigured: settings.payoutProviderConfigured,
      settlementWorkflowNote: settings.payoutProviderConfigured
        ? 'Automated payout provider configured with signed callback reconciliation.'
        : 'Manual settlement workflow active (no automated payout provider configured). Payouts require verified bank transfer UTR confirmation before marking Completed.',
    });
  })
);

router.post(
  '/payouts',
  authenticate,
  requireRole('wholesaler', 'super_admin', 'admin'),
  validate(
    z.object({
      settlementId: z.string(),
      bankAccountId: z.string().optional(),
      payoutMethod: z.enum(['imps', 'neft', 'rtgs', 'upi_payout', 'manual_bank_transfer']).optional(),
      idempotencyKey: z.string().min(4).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adminBypass = isAdminUser(req);
    const actor = adminBypass ? null : await resolveApprovedWholesalerActor(req, 'manage_finance');

    if (req.body.idempotencyKey) {
      const existingIdemp = await WholesalePayout.findOne({ idempotencyKey: req.body.idempotencyKey }).lean();
      if (existingIdemp) {
        if (actor && String(existingIdemp.wholesalerId) !== String(actor.wholesaler._id)) {
          throw new AppError(403, 'Cross-tenant payout access denied', 'FORBIDDEN');
        }
        return ok(res, { payout: existingIdemp, deduplicated: true }, 'Payout already initiated (idempotent)');
      }
    }

    const stlQuery: Record<string, unknown> = { _id: req.body.settlementId, sellerType: 'wholesaler' };
    if (actor) stlQuery.sellerId = actor.wholesaler._id;
    const stl = await Settlement.findOne(stlQuery).lean();
    if (!stl) throw new AppError(404, 'Settlement batch not found', 'NOT_FOUND');

    if (stl.approvalStatus !== 'approved') {
      throw new AppError(400, 'Settlement must be approved before initiating payout', 'SETTLEMENT_NOT_APPROVED');
    }
    if (stl.netPayablePaise <= 0) {
      throw new AppError(400, 'Settlement has zero net payable balance', 'ZERO_PAYABLE');
    }

    const settings = await getOrCreateWholesalerFinanceSettings(stl.sellerId);
    if (stl.netPayablePaise < settings.minPayoutThresholdPaise) {
      throw new AppError(
        400,
        `Settlement net payable is below configured minimum payout threshold (₹${(settings.minPayoutThresholdPaise / 100).toFixed(2)})`,
        'BELOW_MIN_PAYOUT'
      );
    }

    const targetBankId = req.body.bankAccountId || stl.bankAccountId;
    const bank = targetBankId
      ? await WholesalerBankAccount.findOne({ _id: targetBankId, wholesalerId: stl.sellerId, isActive: true }).lean()
      : await WholesalerBankAccount.findOne({ wholesalerId: stl.sellerId, isPrimary: true, isActive: true }).lean();

    if (!bank || bank.verificationStatus !== 'verified') {
      throw new AppError(
        400,
        'Cannot initiate payout to an unverified or missing bank account. Complete bank verification first.',
        'UNVERIFIED_BANK_ACCOUNT'
      );
    }

    // Atomic settlement lock prevents two concurrent payout requests from consuming the same balance
    const lockedSettlement = await Settlement.findOneAndUpdate(
      {
        _id: stl._id,
        sellerId: stl.sellerId,
        approvalStatus: 'approved',
        status: { $in: ['pending', 'failed'] },
      },
      {
        $set: {
          status: 'processing',
          approvalStatus: 'processing',
          bankAccountId: bank._id,
          bankAccountMasked: bank.accountNumberMasked,
        },
      },
      { new: true }
    );
    if (!lockedSettlement) {
      throw new AppError(
        409,
        'Settlement is already processing or completed under another payout request.',
        'CONCURRENT_PAYOUT_BLOCKED'
      );
    }

    const actorName = actor ? actor.actorName : req.user!.fullName;
    const method = req.body.payoutMethod || settings.defaultPayoutMethod || 'manual_bank_transfer';
    const providerMode = settings.payoutProviderConfigured ? 'gateway_payout' : 'manual_settlement';

    let payout;
    try {
      payout = await WholesalePayout.create({
        payoutId: generateRef('WPO'),
        idempotencyKey: req.body.idempotencyKey || `wpo_${String(stl._id)}`,
        wholesalerId: stl.sellerId,
        settlementId: stl._id,
        settlementRef: stl.settlementRef,
        bankAccountId: bank._id,
        bankAccountMasked: bank.accountNumberMasked,
        bankName: bank.bankName,
        ifscCode: bank.ifscCode,
        amountPaise: stl.netPayablePaise,
        payoutMethod: method,
        providerMode,
        status: 'initiated',
        approvedBy: stl.approvedBy,
        approvedByName: stl.approvedByName,
        approvedAt: stl.approvedAt,
        initiatedBy: req.user!._id,
        initiatedByName: actorName,
        initiatedAt: new Date(),
        history: [
          {
            status: 'initiated',
            actorId: req.user!._id,
            actorName,
            notes:
              providerMode === 'manual_settlement'
                ? `Manual settlement payout queued to ${bank.bankName} (${bank.accountNumberMasked}); awaiting verified UTR callback/reconciliation`
                : `Gateway payout initiated via ${method.toUpperCase()} to ${bank.accountNumberMasked}`,
            timestamp: new Date(),
          },
        ],
      });
    } catch (err) {
      await Settlement.updateOne({ _id: stl._id, status: 'processing' }, { $set: { status: 'pending', approvalStatus: 'approved' } });
      throw err;
    }

    await publishDomainEvent({
      eventType: 'finance.payout.initiated',
      aggregateType: 'WholesalePayout',
      aggregateId: String(payout._id),
      payload: {
        payoutId: payout.payoutId,
        settlementRef: payout.settlementRef,
        amountPaise: payout.amountPaise,
        providerMode,
      },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: await resolveWholesalerOwnerIds(stl.sellerId),
    });

    return ok(res, { payout, providerMode }, 'Payout initiated cleanly', 201);
  })
);

async function completeWholesalePayoutVerified(params: {
  payout: HydratedDocument<IWholesalePayout>;
  utrNumber: string;
  actorId?: Types.ObjectId;
  actorName: string;
  providerReference?: string;
}) {
  const po = params.payout;
  if (po.status === 'completed') return po;

  po.status = 'completed';
  po.utrNumber = params.utrNumber;
  if (params.providerReference) po.providerReference = params.providerReference;
  po.completedAt = new Date();
  po.failureReason = '';
  po.history.push({
    status: 'completed',
    actorId: params.actorId,
    actorName: params.actorName,
    notes: `Verified bank UTR confirmed: ${params.utrNumber}`,
    timestamp: new Date(),
  });
  await po.save();

  await Settlement.updateOne(
    { _id: po.settlementId },
    {
      $set: {
        status: 'settled',
        approvalStatus: 'completed',
        utrNumber: params.utrNumber,
        settledAt: po.completedAt,
      },
      $push: {
        history: {
          status: 'settled',
          actorId: params.actorId,
          actorName: params.actorName,
          notes: `Payout ${po.payoutId} completed (UTR: ${params.utrNumber})`,
          timestamp: new Date(),
        },
      },
    }
  );

  await FinancialLedgerEntry.create({
    entryRef: generateRef('FLE'),
    domain: 'payout',
    accountId: String(po.wholesalerId),
    wholesalerId: po.wholesalerId,
    settlementId: po.settlementId,
    payoutId: po._id,
    sourceModule: 'payout_management',
    createdBy: params.actorId,
    createdByName: params.actorName,
    debitPaise: po.amountPaise,
    creditPaise: 0,
    referenceType: 'WholesalePayout',
    referenceId: po.payoutId,
    description: `Settled bank payout ${po.payoutId} (${po.bankAccountMasked}, UTR ${params.utrNumber})`,
    isTestData: false,
  });

  await recordPayoutSettlementJournal({
    settlementId: po.settlementId,
    actorId: params.actorId,
    actorName: params.actorName,
  });

  const owners = await resolveWholesalerOwnerIds(po.wholesalerId);
  await Promise.all([
    publishDomainEvent({
      eventType: 'finance.payout.completed',
      aggregateType: 'WholesalePayout',
      aggregateId: String(po._id),
      payload: { payoutId: po.payoutId, utrNumber: po.utrNumber, amountPaise: po.amountPaise },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: owners,
    }),
    publishDomainEvent({
      eventType: 'finance.settlement.completed',
      aggregateType: 'Settlement',
      aggregateId: String(po.settlementId),
      payload: { settlementRef: po.settlementRef, utrNumber: po.utrNumber },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: owners,
    }),
  ]);

  if (owners[0]) {
    await notificationService.dispatch({
      userId: owners[0],
      event: 'SETTLEMENT_COMPLETED',
      title: `Payout Completed (${po.payoutId})`,
      message: `₹${(po.amountPaise / 100).toFixed(2)} settled to ${po.bankAccountMasked} (UTR ${po.utrNumber}).`,
      metadata: { payoutId: po.payoutId, utrNumber: po.utrNumber },
    });
  }

  return po;
}

router.post(
  '/payouts/:id/action',
  authenticate,
  requireRole('wholesaler', 'super_admin', 'admin'),
  validate(
    z.object({
      action: z.enum(['processing', 'complete', 'fail', 'hold', 'retry']),
      utrNumber: z.string().trim().optional(),
      reason: z.string().trim().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adminBypass = isAdminUser(req);
    const actor = adminBypass ? null : await resolveApprovedWholesalerActor(req, 'manage_finance');
    const po = await WholesalePayout.findById(req.params.id);
    if (!po) throw new AppError(404, 'Payout not found', 'NOT_FOUND');
    if (actor && String(po.wholesalerId) !== String(actor.wholesaler._id)) {
      throw new AppError(403, 'Cross-tenant payout access denied', 'FORBIDDEN');
    }

    const actorName = actor ? actor.actorName : req.user!.fullName;
    const action = req.body.action;

    if (action === 'complete') {
      if (!adminBypass) {
        const settings = await getOrCreateWholesalerFinanceSettings(po.wholesalerId);
        if (!settings.payoutProviderConfigured && !req.body.utrNumber) {
          throw new AppError(403, 'Only authorized Finance/Admin confirmation or signed bank callback with UTR can complete payout.', 'FINANCE_CONFIRMATION_REQUIRED');
        }
      }
      const utr = String(req.body.utrNumber || '').trim();
      if (utr.length < 6) {
        throw new AppError(400, 'Verified bank UTR (>=6 chars) is required to mark payout Completed', 'UTR_REQUIRED');
      }
      if (po.status === 'completed') {
        return ok(res, { payout: po, idempotent: true }, 'Payout already completed');
      }
      if (['failed', 'cancelled'].includes(po.status)) {
        throw new AppError(400, `Cannot complete a ${po.status} payout; retry first`, 'INVALID_STATE');
      }
      const updated = await completeWholesalePayoutVerified({
        payout: po,
        utrNumber: utr,
        actorId: req.user!._id,
        actorName,
      });
      return ok(res, updated, 'Payout completed & reconciled with UTR');
    }

    if (action === 'processing') {
      po.status = 'processing';
    } else if (action === 'hold') {
      po.status = 'on_hold';
      po.holdReason = req.body.reason || 'Compliance review hold';
    } else if (action === 'fail') {
      po.status = 'failed';
      po.failureReason = req.body.reason || 'Bank transfer failed';
      await Settlement.updateOne({ _id: po.settlementId }, { $set: { status: 'failed', approvalStatus: 'failed', failureReason: po.failureReason } });
      await publishDomainEvent({
        eventType: 'finance.payout.failed',
        aggregateType: 'WholesalePayout',
        aggregateId: String(po._id),
        payload: { payoutId: po.payoutId, reason: po.failureReason },
        targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
        targetUserIds: await resolveWholesalerOwnerIds(po.wholesalerId),
      });
    } else if (action === 'retry') {
      if (!['failed', 'on_hold'].includes(po.status)) {
        throw new AppError(400, 'Only failed or held payouts can be retried', 'INVALID_STATE');
      }
      const bank = await WholesalerBankAccount.findById(po.bankAccountId).lean();
      if (!bank || bank.verificationStatus !== 'verified') {
        throw new AppError(400, 'Bank account must remain verified before retrying payout', 'UNVERIFIED_BANK_ACCOUNT');
      }
      po.status = 'initiated';
      po.failureReason = '';
      po.holdReason = '';
      po.retryCount += 1;
      po.idempotencyKey = `${po.idempotencyKey || po.payoutId}_retry_${po.retryCount}`;
      await Settlement.updateOne({ _id: po.settlementId }, { $set: { status: 'processing', approvalStatus: 'processing', failureReason: '' } });
    }

    po.history.push({
      status: po.status,
      actorId: req.user!._id,
      actorName,
      notes: req.body.reason || `Payout action: ${action}`,
      timestamp: new Date(),
    });
    await po.save();
    return ok(res, po, `Payout updated (${po.status})`);
  })
);

router.post(
  '/payouts/webhook',
  validate(
    z.object({
      payoutId: z.string(),
      status: z.enum(['completed', 'failed']),
      utrNumber: z.string().optional(),
      providerReference: z.string().optional(),
      failureReason: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res: Response) => {
    const signature = String(req.headers['x-gateway-signature'] || '');
    if (!paymentGatewayAdapter.verifyWebhookSignature(JSON.stringify(req.body || {}), signature)) {
      throw new AppError(401, 'Invalid payout webhook signature', 'INVALID_WEBHOOK_SIG');
    }

    const po = await WholesalePayout.findOne({ payoutId: req.body.payoutId });
    if (!po) throw new AppError(404, 'Payout not found', 'NOT_FOUND');

    if (po.status === 'completed') {
      return ok(res, { deduplicated: true, payout: po }, 'Payout callback already processed');
    }

    if (req.body.status === 'completed') {
      const utr = String(req.body.utrNumber || '').trim();
      if (utr.length < 6) {
        throw new AppError(400, 'Verified UTR required for completed payout webhook', 'UTR_REQUIRED');
      }
      await completeWholesalePayoutVerified({
        payout: po,
        utrNumber: utr,
        providerReference: req.body.providerReference,
        actorName: 'Payout Provider Webhook',
      });
    } else {
      po.status = 'failed';
      po.failureReason = req.body.failureReason || 'Bank rejected transfer via provider webhook';
      po.history.push({
        status: 'failed',
        actorName: 'Payout Provider Webhook',
        notes: po.failureReason,
        timestamp: new Date(),
      });
      await po.save();
      await Settlement.updateOne({ _id: po.settlementId }, { $set: { status: 'failed', approvalStatus: 'failed', failureReason: po.failureReason } });
      await publishDomainEvent({
        eventType: 'finance.payout.failed',
        aggregateType: 'WholesalePayout',
        aggregateId: String(po._id),
        payload: { payoutId: po.payoutId, reason: po.failureReason },
        targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
        targetUserIds: await resolveWholesalerOwnerIds(po.wholesalerId),
      });
    }

    return ok(res, po, 'Payout webhook reconciled');
  })
);

router.get(
  '/payouts/:id/receipt',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const po = await WholesalePayout.findOne({
      _id: req.params.id,
      wholesalerId: actor.wholesaler._id,
    }).lean();
    if (!po) throw new AppError(404, 'Payout not found', 'NOT_FOUND');

    const buf = buildPdfBuffer({
      title: `Payout Receipt — ${po.payoutId}`,
      category: 'PAYOUT_RECEIPT',
      dateRangeLabel: po.completedAt ? new Date(po.completedAt).toISOString().slice(0, 10) : 'Pending Completion',
      appliedFiltersLabel: `${actor.wholesaler.companyName} | Settlement=${po.settlementRef}`,
      generatedAt: new Date().toISOString(),
      summaryItems: [
        ['Payout ID', po.payoutId],
        ['Settlement Batch', po.settlementRef],
        ['Bank Account', `${po.bankName} (${po.bankAccountMasked}, ${po.ifscCode})`],
        ['Payout Amount (INR)', (po.amountPaise / 100).toFixed(2)],
        ['Method / Mode', `${po.payoutMethod} (${po.providerMode})`],
        ['UTR / Reference', po.utrNumber || po.providerReference || 'Awaiting Confirmation'],
        ['Status', po.status],
      ],
      headers: ['Timestamp', 'Status', 'Actor', 'Notes'],
      rows: (po.history || []).map((h) => [
        new Date(h.timestamp).toISOString(),
        h.status,
        h.actorName || 'System',
        h.notes || '-',
      ]),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payout-receipt-${po.payoutId}.pdf"`);
    return res.status(200).send(buf);
  })
);

// ─── 11. CONSOLIDATED IMMUTABLE FINANCIAL LEDGER ───────────────────────────────
router.get(
  '/ledger',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const data = await buildConsolidatedWholesalerLedger(actor.wholesaler._id);

    const typeFilter = String(req.query.type || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const win = buildFinanceDateWindow({
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });

    const filtered = data.entries.filter((e) => {
      if (!inDateWindow(e.date, win)) return false;
      if (typeFilter !== 'all' && e.transactionType !== typeFilter) return false;
      if (search) {
        return (
          e.entryId.toLowerCase().includes(search) ||
          e.reference.toLowerCase().includes(search) ||
          (e.orderNumber || '').toLowerCase().includes(search) ||
          (e.invoiceNumber || '').toLowerCase().includes(search) ||
          e.remarks.toLowerCase().includes(search)
        );
      }
      return true;
    });

    if (req.query.export) {
      return sendTabularExport({
        res,
        format: String(req.query.export),
        filename: 'wholesaler-financial-ledger',
        title: `Consolidated Financial Ledger — ${actor.wholesaler.companyName}`,
        summaryItems: [
          ['Total Credits (INR)', (data.reconciliation.totalCreditsPaise / 100).toFixed(2)],
          ['Total Debits (INR)', (data.reconciliation.totalDebitsPaise / 100).toFixed(2)],
          ['Reconciled Closing Balance (INR)', (data.reconciliation.closingBalancePaise / 100).toFixed(2)],
        ],
        headers: ['Entry ID', 'Reference', 'Order / Invoice', 'Type', 'Debit (INR)', 'Credit (INR)', 'Running Bal (INR)', 'Source Module', 'Status', 'Date', 'Remarks'],
        rows: filtered.map((e) => [
          e.entryId,
          e.reference,
          e.orderNumber || e.invoiceNumber || '-',
          e.transactionType,
          (e.debitPaise / 100).toFixed(2),
          (e.creditPaise / 100).toFixed(2),
          (e.runningBalancePaise / 100).toFixed(2),
          e.sourceModule,
          e.status,
          new Date(e.date).toISOString().slice(0, 10),
          e.remarks,
        ]),
      });
    }

    return ok(res, { entries: filtered, reconciliation: data.reconciliation });
  })
);

router.post(
  '/ledger/compensating-entry',
  authenticate,
  requireRole('super_admin', 'admin'),
  validate(
    z.object({
      wholesalerId: z.string(),
      reversedEntryRef: z.string().trim().min(3),
      side: z.enum(['debit', 'credit']),
      amountPaise: z.number().int().positive(),
      remarks: z.string().trim().min(5).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const entry = await FinancialLedgerEntry.create({
      entryRef: generateRef('FLE-REV'),
      domain: 'manual_adjustment',
      accountId: req.body.wholesalerId,
      wholesalerId: new Types.ObjectId(req.body.wholesalerId),
      reversedEntryRef: req.body.reversedEntryRef,
      sourceModule: 'financial_ledger_reversal',
      createdBy: req.user!._id,
      createdByName: req.user!.fullName,
      debitPaise: req.body.side === 'debit' ? req.body.amountPaise : 0,
      creditPaise: req.body.side === 'credit' ? req.body.amountPaise : 0,
      referenceType: 'CompensatingReversal',
      referenceId: req.body.reversedEntryRef,
      description: `Compensating reversal for ${req.body.reversedEntryRef}: ${req.body.remarks}`,
      isTestData: false,
    });

    await publishDomainEvent({
      eventType: 'finance.transaction.created',
      aggregateType: 'FinancialLedgerEntry',
      aggregateId: String(entry._id),
      payload: { entryRef: entry.entryRef, reversedEntryRef: entry.reversedEntryRef },
      targetRoles: ['wholesaler', 'super_admin', 'finance_manager'],
      targetUserIds: await resolveWholesalerOwnerIds(new Types.ObjectId(req.body.wholesalerId)),
    });

    return ok(res, entry, 'Immutable compensating ledger entry posted', 201);
  })
);

// ─── 12. FINANCIAL REPORTS (ALL 10 REPORTS IN JSON / CSV / XLSX / PDF) ────────
router.get(
  '/reports',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const reportType = String(req.query.reportType || 'gross_revenue').toLowerCase();
    const format = String(req.query.format || 'json').toLowerCase();

    const snap = await computeWholesalerFinanceSnapshot(actor.wholesaler._id, {
      range: req.query.range ? String(req.query.range) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      retailerId: req.query.retailerId ? String(req.query.retailerId) : undefined,
    });

    let title = 'Financial Report';
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let summaryItems: Array<[string, string | number]> = [['Accounting Basis', snap.settings.accountingBasis]];

    if (reportType === 'gross_revenue') {
      title = '1. Gross Revenue Report';
      headers = ['Order #', 'Invoice #', 'Retailer', 'Ex-Tax Revenue (INR)', 'GST (INR)', 'Gross Value (INR)', 'Order Status', 'Payment Status'];
      rows = snap.revenueRows.map((r) => [
        r.orderNumber,
        r.invoiceNumber || '-',
        r.retailerName,
        (r.exTaxSalesPaise / 100).toFixed(2),
        (r.gstAmountPaise / 100).toFixed(2),
        (r.grossOrderValuePaise / 100).toFixed(2),
        r.orderStatus,
        r.paymentStatus,
      ]);
      summaryItems.push(['Total Recognized Revenue (INR)', (snap.kpis.grossRevenuePaise / 100).toFixed(2)]);
    } else if (reportType === 'commission') {
      title = '2. Platform Commission Report';
      headers = ['Commission Ref', 'Order #', 'Retailer', 'Rule', 'Rate %', 'Net Commission (INR)', 'Commission GST (INR)', 'Status'];
      rows = snap.commissionRows.map((c) => [
        c.commissionRef,
        c.orderNumber,
        c.retailerName,
        c.ruleCode,
        (c.rateBps / 100).toFixed(2),
        (c.netCommissionPaise / 100).toFixed(2),
        (c.commissionTaxPaise / 100).toFixed(2),
        c.status,
      ]);
    } else if (reportType === 'tax_deduction') {
      title = '3. Tax and Deduction Report';
      headers = ['Category', 'Amount (INR)', 'Treatment'];
      rows = [
        ['Invoice Output GST (Collected)', (snap.taxBreakdown.invoiceOutputGstPaise / 100).toFixed(2), 'Statutory Tax Liability (Not Income)'],
        ['CGST + SGST + IGST', `${(snap.taxBreakdown.cgstPaise / 100).toFixed(2)} + ${(snap.taxBreakdown.sgstPaise / 100).toFixed(2)} + ${(snap.taxBreakdown.igstPaise / 100).toFixed(2)}`, 'Output Tax Split'],
        ['GST on Platform Commission', (snap.taxBreakdown.commissionTaxPaise / 100).toFixed(2), 'Deducted where enabled'],
        ['TDS Withheld', (snap.taxBreakdown.tdsWithheldPaise / 100).toFixed(2), 'Statutory Withholding'],
        ['TCS Collected', (snap.taxBreakdown.tcsCollectedPaise / 100).toFixed(2), 'Statutory TCS'],
      ];
    } else if (reportType === 'net_payable') {
      title = '4. Net Payable Calculation Report';
      headers = ['Line Component', 'Amount (INR)'];
      const np = snap.netPayableBreakdown;
      rows = [
        ['Eligible Gross Amount', (np.eligibleGrossAmountPaise / 100).toFixed(2)],
        ['Less: Platform Commission', `-${(np.platformCommissionPaise / 100).toFixed(2)}`],
        ['Less: GST on Commission', `-${(np.commissionTaxPaise / 100).toFixed(2)}`],
        ['Less: TDS / TCS Withheld', `-${((np.tdsDeductionsPaise + np.tcsDeductionsPaise) / 100).toFixed(2)}`],
        ['Less: Authorized Deductions', `-${(np.otherAuthorizedDeductionsPaise / 100).toFixed(2)}`],
        ['Less: Eligible Refund Adjustments', `-${(np.refundAdjustmentsPaise / 100).toFixed(2)}`],
        ['Plus: Prior Settlement Credits', (np.previousSettlementAdjustmentsPaise / 100).toFixed(2)],
        ['Net Payable', (np.netPayablePaise / 100).toFixed(2)],
      ];
    } else if (reportType === 'settlement') {
      title = '5. Settlement Report';
      const stls = await Settlement.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean();
      headers = ['Settlement Ref', 'Gross (INR)', 'Commission (INR)', 'Taxes (INR)', 'Refunds (INR)', 'Net Payable (INR)', 'Status', 'UTR'];
      rows = stls.map((s) => [
        s.settlementRef,
        ((s.grossPaise || 0) / 100).toFixed(2),
        ((s.platformFeePaise || 0) / 100).toFixed(2),
        ((((s.commissionTaxPaise || 0) + (s.taxDeductionPaise || 0)) || 0) / 100).toFixed(2),
        ((s.refundDeductionPaise || 0) / 100).toFixed(2),
        ((s.netPayablePaise || 0) / 100).toFixed(2),
        s.status,
        s.utrNumber || '-',
      ]);
    } else if (reportType === 'refund') {
      title = '6. Refund Report';
      const orderIds = snap.revenueRows.map((r) => new Types.ObjectId(r.orderId));
      const rfds = await Refund.find({ $or: [{ wholesalerId: actor.wholesaler._id }, { orderId: { $in: orderIds } }] }).sort({ createdAt: -1 }).lean();
      headers = ['Refund Ref', 'Category', 'Amount (INR)', 'Status', 'Gateway Ref', 'Reason'];
      rows = rfds.map((r) => [r.refundRef, r.refundCategory || 'full_refund', (r.amountPaise / 100).toFixed(2), r.status, r.gatewayRefundId || '-', r.reason]);
    } else if (reportType === 'payment_transaction') {
      title = '7. Payment Transaction Report';
      const orderIds = snap.revenueRows.map((r) => new Types.ObjectId(r.orderId));
      const pays = orderIds.length ? await Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [];
      headers = ['Payment Ref', 'Method', 'Amount (INR)', 'Status', 'Webhook Verified', 'Gateway Payment ID'];
      rows = pays.map((p) => [p.paymentRef, p.mode, (p.amountPaise / 100).toFixed(2), p.status, p.webhookVerified ? 'Yes' : 'No', p.gatewayPaymentId || '-']);
    } else if (reportType === 'payout') {
      title = '8. Payout Report';
      const pos = await WholesalePayout.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).lean();
      headers = ['Payout ID', 'Settlement', 'Bank Account', 'Amount (INR)', 'Method', 'UTR', 'Status'];
      rows = pos.map((p) => [p.payoutId, p.settlementRef, p.bankAccountMasked, (p.amountPaise / 100).toFixed(2), p.payoutMethod, p.utrNumber || '-', p.status]);
    } else if (reportType === 'outstanding_receivables') {
      title = '9. Outstanding Receivables Report';
      const accts = await SupplierCreditAccount.find({ wholesalerId: actor.wholesaler._id }).populate('buyerId', 'fullName mobile').lean();
      headers = ['Retailer', 'Credit Limit (INR)', 'Outstanding (INR)', 'Repaid (INR)', 'Status', 'Next Due'];
      rows = accts.map((a) => {
        const buyer = a.buyerId as unknown as { fullName?: string; mobile?: string };
        return [
          buyer?.fullName || buyer?.mobile || String(a.buyerId),
          (a.creditLimitPaise / 100).toFixed(2),
          (a.outstandingPaise / 100).toFixed(2),
          ((a.totalRepaidPaise || 0) / 100).toFixed(2),
          a.status,
          a.nextDueDate ? new Date(a.nextDueDate).toISOString().slice(0, 10) : '-',
        ];
      });
    } else {
      title = '10. Financial Ledger Report';
      const ldg = await buildConsolidatedWholesalerLedger(actor.wholesaler._id);
      headers = ['Entry ID', 'Reference', 'Type', 'Debit (INR)', 'Credit (INR)', 'Running Bal (INR)', 'Source'];
      rows = ldg.entries.map((e) => [
        e.entryId,
        e.reference,
        e.transactionType,
        (e.debitPaise / 100).toFixed(2),
        (e.creditPaise / 100).toFixed(2),
        (e.runningBalancePaise / 100).toFixed(2),
        e.sourceModule,
      ]);
    }

    if (format !== 'json') {
      return sendTabularExport({
        res,
        format,
        filename: `wholesaler-${reportType}-report`,
        title: `${title} — ${actor.wholesaler.companyName}`,
        headers,
        rows,
        summaryItems,
      });
    }

    return ok(res, { reportType, title, headers, rows, summaryItems, generatedAt: new Date().toISOString() });
  })
);

// ─── 13. FINANCE SETTINGS ──────────────────────────────────────────────────────
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getOrCreateWholesalerFinanceSettings(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.patch(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      accountingBasis: z.enum(['delivered_orders', 'accepted_orders', 'invoiced_orders']).optional(),
      settlementCycleDays: z.number().int().min(1).max(60).optional(),
      autoSettlementEnabled: z.boolean().optional(),
      autoPayoutSchedule: z.enum(['daily', 'weekly', 'biweekly', 'monthly', 'manual']).optional(),
      minPayoutThresholdPaise: z.number().int().min(0).optional(),
      gstOnCommissionEnabled: z.boolean().optional(),
      commissionGstBps: z.number().int().min(0).max(2800).optional(),
      taxDeductionEnabled: z.boolean().optional(),
      tdsRateBps: z.number().int().min(0).max(2000).optional(),
      tcsRateBps: z.number().int().min(0).max(1000).optional(),
      defaultPayoutMethod: z.enum(['imps', 'neft', 'rtgs', 'upi_payout', 'manual_bank_transfer']).optional(),
      autoCreditNoteOnCompletedRefund: z.boolean().optional(),
      retentionPolicyYears: z.number().int().min(1).max(15).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    await getOrCreateWholesalerFinanceSettings(actor.wholesaler._id);

    const updated = await WholesalerFinanceSettings.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      {
        $set: {
          ...req.body,
          updatedBy: actor.actorId,
          updatedByName: actor.actorName,
        },
      },
      { new: true }
    ).lean();

    await FinanceAuditLog.create({
      action: 'WHOLESALER_FINANCE_SETTINGS_UPDATED',
      entityType: 'WholesalerFinanceSettings',
      entityId: String(actor.wholesaler._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
      summary: `Updated accounting/payout settings for ${actor.wholesaler.companyName}`,
    });

    return ok(res, updated, 'Finance settings updated');
  })
);

export default router;
