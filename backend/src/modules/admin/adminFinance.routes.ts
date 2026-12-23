import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import {
  CommissionAdjustment,
  CommissionReversal,
  CommissionTransaction,
} from '../../models/CommissionManagement.js';
import { Payment, Refund, Settlement, WalletTransaction } from '../../models/Finance.js';
import {
  ChartOfAccount,
  CodCollectionRecord,
  FinanceAuditLog,
  JournalEntry,
  PayableRecord,
  ReceivableRecord,
  ReconciliationRecord,
  TaxRecord,
} from '../../models/FinanceAccounting.js';
import { Order } from '../../models/Orders.js';
import { User } from '../../models/User.js';
import { paymentGatewayAdapter } from '../../integrations/adapters.js';
import {
  approveJournalEntry,
  backfillFinanceLedgers,
  ensureDefaultChartOfAccounts,
  formatPeriodKey,
  getOrCreateFinanceSettings,
  postBalancedJournalEntry,
  recordCodCollection,
  recordPayoutSettlementJournal,
  recordRefundJournalAndTax,
  recordVerifiedPaymentJournal,
  reverseJournalEntry,
} from '../../services/financeAccounting.js';
import { evaluateAndRecognizeOrderCommission, reverseOrderCommissionForEvent } from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function buildDateRangeQuery(query: Record<string, unknown>) {
  const range = String(query.range || 'all');
  const fromStr = query.from ? String(query.from) : '';
  const toStr = query.to ? String(query.to) : '';
  const now = new Date();
  let start: Date | null = null;
  let end: Date | null = null;

  if (range === 'today') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  } else if (range === 'yesterday') {
    const y = new Date(now.getTime() - 86400000);
    start = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), 0, 0, 0));
    end = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), 23, 59, 59, 999));
  } else if (range === '7d') {
    start = new Date(now.getTime() - 7 * 86400000);
  } else if (range === '30d') {
    start = new Date(now.getTime() - 30 * 86400000);
  } else if (range === 'this_month') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
  } else if (range === 'prev_month') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
  } else if (range === 'this_year') {
    start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0));
  } else if (range === 'custom') {
    if (fromStr) start = new Date(fromStr);
    if (toStr) {
      end = new Date(toStr);
      end.setUTCHours(23, 59, 59, 999);
    }
  }

  if (!start && !end) return undefined;
  const dateFilter: Record<string, Date> = {};
  if (start && !Number.isNaN(start.getTime())) dateFilter.$gte = start;
  if (end && !Number.isNaN(end.getTime())) dateFilter.$lte = end;
  return Object.keys(dateFilter).length ? dateFilter : undefined;
}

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

async function getSellerMap(items: Array<{ sellerType?: string; sellerId?: Types.ObjectId }>) {
  const shopIds = items.filter((i) => i.sellerType === 'shop' && i.sellerId).map((i) => i.sellerId!);
  const wsIds = items.filter((i) => i.sellerType === 'wholesaler' && i.sellerId).map((i) => i.sellerId!);
  const [shops, wholesalers] = await Promise.all([
    shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('name').lean() : [],
    wsIds.length ? Wholesaler.find({ _id: { $in: wsIds } }).select('companyName businessName').lean() : [],
  ]);
  const map = new Map<string, string>();
  for (const s of shops) map.set(`shop:${String(s._id)}`, s.name);
  for (const w of wholesalers) map.set(`wholesaler:${String(w._id)}`, w.companyName || w.businessName || 'Wholesaler');
  return map;
}

// 1. SIDEBAR COUNTS FOR ALL 27+ FIN-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('finance.view'),
  asyncHandler(async (_req, res) => {
    await backfillFinanceLedgers();

    const [
      allTx,
      b2cOrdersWithPay,
      b2bOrdersWithPay,
      upiTx,
      cardTx,
      codCount,
      walletCount,
      refundsCount,
      failedTx,
      retailerPayouts,
      wholesalerPayouts,
      pendingPayouts,
      processingPayouts,
      successfulPayouts,
      failedPayouts,
      payoutRecons,
      commCount,
      taxCount,
      taxUnreconciled,
      openReceivables,
      openPayables,
      coaCount,
      journalCount,
      reconOpen,
      settledCount,
    ] = await Promise.all([
      Payment.countDocuments(),
      Payment.aggregate([
        { $lookup: { from: 'orders', localField: 'orderId', foreignField: '_id', as: 'ord' } },
        { $unwind: '$ord' },
        { $match: { 'ord.orderType': 'b2c' } },
        { $count: 'cnt' },
      ]),
      Payment.aggregate([
        { $lookup: { from: 'orders', localField: 'orderId', foreignField: '_id', as: 'ord' } },
        { $unwind: '$ord' },
        { $match: { 'ord.orderType': 'b2b' } },
        { $count: 'cnt' },
      ]),
      Payment.countDocuments({ mode: 'upi' }),
      Payment.countDocuments({ mode: { $in: ['card', 'netbanking', 'gateway'] } }),
      CodCollectionRecord.countDocuments(),
      WalletTransaction.countDocuments(),
      Refund.countDocuments(),
      Payment.countDocuments({ status: 'failed' }),
      Settlement.countDocuments({ sellerType: 'shop' }),
      Settlement.countDocuments({ sellerType: 'wholesaler' }),
      Settlement.countDocuments({ status: { $in: ['pending', 'on_hold'] } }),
      Settlement.countDocuments({ status: 'processing' }),
      Settlement.countDocuments({ status: { $in: ['settled', 'reconciled'] } }),
      Settlement.countDocuments({ status: { $in: ['failed', 'reversed'] } }),
      ReconciliationRecord.countDocuments({ reconType: 'payout' }),
      CommissionTransaction.countDocuments(),
      TaxRecord.countDocuments(),
      TaxRecord.countDocuments({ reconciliationStatus: 'pending' }),
      ReceivableRecord.countDocuments({ status: { $in: ['open', 'partial', 'overdue'] } }),
      PayableRecord.countDocuments({ status: { $in: ['pending', 'partially_paid', 'on_hold'] } }),
      ChartOfAccount.countDocuments({ isActive: true }),
      JournalEntry.countDocuments(),
      ReconciliationRecord.countDocuments({ matchStatus: { $in: ['unmatched', 'amount_mismatch', 'duplicate'] } }),
      Settlement.countDocuments({ status: { $in: ['settled', 'reconciled'] } }),
    ]);

    return ok(res, {
      'fin-pay-all': allTx,
      'fin-pay-b2c': b2cOrdersWithPay[0]?.cnt || 0,
      'fin-pay-b2b': b2bOrdersWithPay[0]?.cnt || 0,
      'fin-pay-upi': upiTx,
      'fin-pay-card': cardTx,
      'fin-pay-cod': codCount,
      'fin-pay-wallet': walletCount,
      'fin-pay-refunds': refundsCount,
      'fin-pay-failed': failedTx,
      'fin-payout-retailer': retailerPayouts,
      'fin-payout-wholesaler': wholesalerPayouts,
      'fin-payout-pending': pendingPayouts,
      'fin-payout-processing': processingPayouts,
      'fin-payout-successful': successfulPayouts,
      'fin-payout-failed': failedPayouts,
      'fin-payout-reconciliation': payoutRecons,
      'fin-comm-records': commCount,
      'fin-tax-records': taxCount,
      'fin-tax-reconciliation': taxUnreconciled,
      'fin-receivables': openReceivables,
      'fin-payables': openPayables,
      'fin-ledger': coaCount,
      'fin-journal': journalCount,
      'fin-reconciliation': reconOpen,
      'fin-settlement-reports': settledCount,
    });
  })
);

// 2. CENTRALIZED FINANCE DASHBOARD (ALL 20 KPIs + BREAKDOWNS)
router.get(
  '/dashboard',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const dateFilter = buildDateRangeQuery(req.query);
    const channelFilter = req.query.channel && req.query.channel !== 'all' ? String(req.query.channel) : '';
    const methodFilter = req.query.paymentMethod && req.query.paymentMethod !== 'all' ? String(req.query.paymentMethod) : '';
    const statusFilter = req.query.status && req.query.status !== 'all' ? String(req.query.status) : '';

    const orderMatch: Record<string, unknown> = { status: { $nin: ['cancelled', 'rejected'] } };
    if (dateFilter) orderMatch.createdAt = dateFilter;
    if (channelFilter) orderMatch.orderType = channelFilter;
    if (methodFilter) orderMatch.paymentMode = methodFilter;

    const paymentMatch: Record<string, unknown> = {};
    if (dateFilter) paymentMatch.createdAt = dateFilter;
    if (methodFilter) paymentMatch.mode = methodFilter;
    if (statusFilter) paymentMatch.status = statusFilter;

    const createdAtFilter = dateFilter ? { createdAt: dateFilter } : {};

    const [
      orders,
      payments,
      refunds,
      settlements,
      commissions,
      reversals,
      adjustments,
      taxRecords,
      receivables,
      payables,
      codRecords,
      walletTxns,
      journalCount,
      pendingJournalApprovals,
      reconMismatchCount,
      recentAudit,
    ] = await Promise.all([
      Order.find(orderMatch).select('orderType paymentMode paymentStatus totalPaise subtotalPaise discountPaise taxPaise platformFeePaise deliveryFeePaise createdAt').lean(),
      Payment.find(paymentMatch).populate('orderId', 'orderType').lean(),
      Refund.find(createdAtFilter).lean(),
      Settlement.find(createdAtFilter).lean(),
      CommissionTransaction.find({
        ...(dateFilter ? { createdAt: dateFilter } : {}),
        ...(channelFilter ? { transactionType: channelFilter } : {}),
        status: { $in: ['earned', 'settled', 'eligible', 'partially_reversed'] },
      }).lean(),
      CommissionReversal.find(createdAtFilter).lean(),
      CommissionAdjustment.find({ ...createdAtFilter, approvalStatus: 'approved' }).lean(),
      TaxRecord.find({
        ...createdAtFilter,
        ...(channelFilter ? { transactionType: channelFilter } : {}),
      }).lean(),
      ReceivableRecord.find({ status: { $in: ['open', 'partial', 'overdue'] } }).lean(),
      PayableRecord.find({ status: { $in: ['pending', 'partially_paid', 'on_hold'] } }).lean(),
      CodCollectionRecord.find(createdAtFilter).lean(),
      WalletTransaction.find(createdAtFilter).lean(),
      JournalEntry.countDocuments(createdAtFilter),
      JournalEntry.countDocuments({ approvalStatus: 'pending_approval', status: 'draft' }),
      ReconciliationRecord.countDocuments({ matchStatus: { $in: ['unmatched', 'amount_mismatch', 'duplicate'] } }),
      FinanceAuditLog.find().sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    const filteredPayments = channelFilter
      ? payments.filter((p) => {
          const ord = p.orderId as unknown as { orderType?: string } | null;
          return ord?.orderType === channelFilter;
        })
      : payments;

    // 1. GMV (distinct from Platform Revenue!)
    const grossMerchandiseValuePaise = orders.reduce((s, o) => s + (o.totalPaise || 0), 0);

    // 2 & 3. Platform Commission & Revenue (never count GMV or seller payables!)
    const totalCommissionEarnedPaise = commissions.reduce((s, c) => s + (c.netCommissionPaise || 0), 0);
    const platformFeesPaise = orders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const recognizedCommissionOrFeePaise = totalCommissionEarnedPaise > 0 ? totalCommissionEarnedPaise : platformFeesPaise;
    const totalDeliveryFeesPaise = orders.reduce((s, o) => s + (o.deliveryFeePaise || 0), 0);
    const grossPlatformRevenuePaise = recognizedCommissionOrFeePaise + totalDeliveryFeesPaise;
    const reversedCommPaise = reversals.reduce((s, r) => s + (r.reversalAmountPaise || 0), 0);
    const negativeAdjPaise = adjustments
      .filter((a) => a.adjustmentType === 'debit')
      .reduce((s, a) => s + (a.amountPaise || 0), 0);
    const netPlatformRevenuePaise = Math.max(0, grossPlatformRevenuePaise - reversedCommPaise - negativeAdjPaise);

    // 4 & 5. B2C vs B2B Verified Payments
    const verifiedPayments = filteredPayments.filter((p) => p.status === 'verified' || p.status === 'refunded');
    const b2cPaymentsPaise = verifiedPayments
      .filter((p) => ((p.orderId as unknown as { orderType?: string } | null)?.orderType || 'b2c') === 'b2c')
      .reduce((s, p) => s + (p.amountPaise || 0), 0);
    const b2bPaymentsPaise = verifiedPayments
      .filter((p) => ((p.orderId as unknown as { orderType?: string } | null)?.orderType || 'b2c') === 'b2b')
      .reduce((s, p) => s + (p.amountPaise || 0), 0);

    // 7 & 8. Tax Collected vs Net Tax Payable (with CGST/SGST/IGST)
    const totalTaxCollectedPaise = taxRecords.reduce((s, t) => s + (t.totalTaxPaise || 0), 0);
    const totalTaxPayablePaise = taxRecords.reduce((s, t) => s + (t.netTaxPayablePaise || 0), 0);
    const taxBreakdown = taxRecords.reduce(
      (acc, t) => {
        acc.cgstPaise += t.cgstPaise || 0;
        acc.sgstPaise += t.sgstPaise || 0;
        acc.igstPaise += t.igstPaise || 0;
        acc.refundAdjustedPaise += t.refundAdjustedTaxPaise || 0;
        return acc;
      },
      { cgstPaise: 0, sgstPaise: 0, igstPaise: 0, refundAdjustedPaise: 0 }
    );

    // 9. Refunds Processed
    const processedRefunds = refunds.filter((r) => ['processed', 'successful'].includes(r.status));
    const totalRefundsProcessedPaise = processedRefunds.reduce((s, r) => s + (r.amountPaise || 0), 0);

    // 10 & 11. Settlements / Payouts Completed vs Pending
    const completedSettlements = settlements.filter((s) => ['settled', 'reconciled'].includes(s.status));
    const pendingSettlements = settlements.filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status));
    const totalPayoutsCompletedPaise = completedSettlements.reduce((s, st) => s + (st.netPayablePaise || 0), 0);
    const pendingPayoutsPaise = pendingSettlements.reduce((s, st) => s + (st.netPayablePaise || 0), 0);

    // 12, 13, 14, 15. Receivables & Payables
    const outstandingReceivablesPaise = receivables.reduce((s, r) => s + (r.outstandingAmountPaise || 0), 0);
    const retailerPayablesPaise = payables
      .filter((p) => p.payeeType === 'shop')
      .reduce((s, p) => s + Math.max(0, (p.netPayablePaise || 0) - (p.paidAmountPaise || 0)), 0);
    const wholesalerPayablesPaise = payables
      .filter((p) => p.payeeType === 'wholesaler')
      .reduce((s, p) => s + Math.max(0, (p.netPayablePaise || 0) - (p.paidAmountPaise || 0)), 0);
    const outstandingPayablesPaise = retailerPayablesPaise + wholesalerPayablesPaise;

    // 16, 17, 18. Successful / Failed / Pending Transaction counts
    const successfulTransactionsCount = verifiedPayments.length;
    const failedTransactionsCount = filteredPayments.filter((p) => p.status === 'failed').length;
    const pendingPayments = filteredPayments.filter((p) => p.status === 'pending' || p.status === 'initiated');
    const pendingPaymentsCount = pendingPayments.length;
    const pendingPaymentsPaise = pendingPayments.reduce((s, p) => s + (p.amountPaise || 0), 0);

    // 19. COD Collections
    const codCollectedPaise = codRecords
      .filter((c) => c.collectionStatus === 'collected' || c.collectionStatus === 'short_collected')
      .reduce((s, c) => s + (c.collectedAmountPaise || 0), 0);
    const codPendingPaise = codRecords
      .filter((c) => c.collectionStatus === 'pending')
      .reduce((s, c) => s + (c.orderAmountPaise || 0), 0);

    // 20. Wallet Transactions Volume
    const walletVolumePaise = walletTxns.reduce((s, w) => s + (w.amountPaise || 0), 0);
    const walletCount = walletTxns.length;

    // Payment mode breakdown
    const methodTotals: Record<string, { count: number; amountPaise: number }> = {};
    for (const p of verifiedPayments) {
      const m = p.mode || 'upi';
      if (!methodTotals[m]) methodTotals[m] = { count: 0, amountPaise: 0 };
      methodTotals[m].count += 1;
      methodTotals[m].amountPaise += p.amountPaise || 0;
    }

    // Daily trend (last 14 buckets from orders + journals)
    const dayMap = new Map<string, { date: string; gmvPaise: number; b2cPaise: number; b2bPaise: number; revenuePaise: number; taxPaise: number }>();
    for (const o of orders) {
      const key = new Date(o.createdAt || Date.now()).toISOString().slice(0, 10);
      const bucket = dayMap.get(key) || { date: key, gmvPaise: 0, b2cPaise: 0, b2bPaise: 0, revenuePaise: 0, taxPaise: 0 };
      bucket.gmvPaise += o.totalPaise || 0;
      if (o.orderType === 'b2b') bucket.b2bPaise += o.totalPaise || 0;
      else bucket.b2cPaise += o.totalPaise || 0;
      bucket.revenuePaise += (o.platformFeePaise || 0) + (o.deliveryFeePaise || 0);
      bucket.taxPaise += o.taxPaise || 0;
      dayMap.set(key, bucket);
    }
    const dailyTrend = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-14);

    return ok(res, {
      kpis: {
        grossMerchandiseValuePaise,
        grossPlatformRevenuePaise,
        netPlatformRevenuePaise,
        b2cPaymentsPaise,
        b2bPaymentsPaise,
        totalCommissionEarnedPaise: recognizedCommissionOrFeePaise,
        totalTaxCollectedPaise,
        totalTaxPayablePaise,
        totalRefundsProcessedPaise,
        totalPayoutsCompletedPaise,
        pendingPayoutsPaise,
        pendingPayoutsCount: pendingSettlements.length,
        outstandingReceivablesPaise,
        outstandingPayablesPaise,
        retailerPayablesPaise,
        wholesalerPayablesPaise,
        successfulTransactionsCount,
        failedTransactionsCount,
        pendingPaymentsCount,
        pendingPaymentsPaise,
        codCollectedPaise,
        codPendingPaise,
        walletVolumePaise,
        walletCount,
      },
      summaryMeta: {
        journalCount,
        pendingJournalApprovals,
        reconMismatchCount,
        completedSettlementCount: completedSettlements.length,
        processedRefundsCount: processedRefunds.length,
      },
      taxBreakdown,
      methodTotals,
      dailyTrend,
      recentAudit,
    });
  })
);

// 3. PAYMENT TRANSACTIONS (ALL, B2C, B2B, UPI, CARD, FAILED)
router.get(
  '/transactions',
  requirePermission('finance.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const scope = String(req.query.scope || 'all');
    const search = String(req.query.search || '').trim();
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const dateFilter = buildDateRangeQuery(req.query);
    const { page, limit, skip } = parsePagination(req.query);

    const query: Record<string, unknown> = {};
    if (dateFilter) query.createdAt = dateFilter;
    if (scope === 'upi') query.mode = 'upi';
    else if (scope === 'card') query.mode = { $in: ['card', 'netbanking', 'gateway'] };
    else if (scope === 'failed') query.status = 'failed';
    if (statusFilter && statusFilter !== 'all') query.status = statusFilter;

    if (search) {
      query.$or = [
        { paymentRef: { $regex: search, $options: 'i' } },
        { gatewayPaymentId: { $regex: search, $options: 'i' } },
        { gatewayOrderId: { $regex: search, $options: 'i' } },
      ];
    }

    const raw = await Payment.find(query)
      .populate('orderId', 'orderNumber orderType sellerType sellerId status paymentMode totalPaise')
      .populate('payerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .lean();

    const filtered = raw.filter((p) => {
      const ord = p.orderId as unknown as { orderType?: string; orderNumber?: string } | null;
      if (scope === 'b2c' && ord?.orderType !== 'b2c') return false;
      if (scope === 'b2b' && ord?.orderType !== 'b2b') return false;
      if (search && ord?.orderNumber && ord.orderNumber.toLowerCase().includes(search.toLowerCase())) return true;
      return true;
    });

    const sellerMap = await getSellerMap(
      filtered.map((f) => {
        const ord = f.orderId as unknown as { sellerType?: string; sellerId?: Types.ObjectId } | null;
        return { sellerType: ord?.sellerType, sellerId: ord?.sellerId };
      })
    );

    const rows = filtered.map((p) => {
      const ord = p.orderId as unknown as { _id?: Types.ObjectId; orderNumber?: string; orderType?: string; sellerType?: string; sellerId?: Types.ObjectId; paymentMode?: string } | null;
      const payer = p.payerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      return {
        _id: p._id,
        paymentRef: p.paymentRef,
        orderId: ord?._id || p.orderId,
        orderNumber: ord?.orderNumber || '—',
        channel: ord?.orderType || 'b2c',
        sellerName: ord?.sellerId ? sellerMap.get(`${ord.sellerType}:${String(ord.sellerId)}`) || 'Seller' : 'Platform',
        payerName: payer?.fullName || 'Customer',
        payerMobile: payer?.mobile || '',
        mode: p.mode,
        amountPaise: p.amountPaise,
        status: p.status,
        gatewayOrderId: p.gatewayOrderId || '',
        gatewayPaymentId: p.gatewayPaymentId || '',
        webhookVerified: p.webhookVerified,
        createdAt: (p as { createdAt?: Date }).createdAt,
      };
    });

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        `finance-transactions-${scope}`,
        ['Payment Ref', 'Order #', 'Channel', 'Payer', 'Seller', 'Mode', 'Amount (INR)', 'Status', 'Gateway Ref', 'Date'],
        rows.map((r) => [
          r.paymentRef,
          r.orderNumber,
          r.channel.toUpperCase(),
          r.payerName,
          r.sellerName,
          r.mode,
          (r.amountPaise / 100).toFixed(2),
          r.status,
          r.gatewayPaymentId || r.gatewayOrderId || '-',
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

router.post(
  '/transactions/:id/verify',
  requirePermission('finance.verify_payments'),
  validate(z.object({ gatewayPaymentId: z.string().min(3).optional(), note: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findById(req.params.id);
    if (!payment) throw new AppError(404, 'Payment record not found', 'NOT_FOUND');
    if (payment.status === 'verified') {
      const jrn = await recordVerifiedPaymentJournal({ paymentId: payment._id, actorId: req.user!._id, actorName: req.user!.fullName });
      return ok(res, { payment, journal: jrn?.entry, idempotent: true }, 'Payment already verified');
    }

    if (!payment.gatewayPaymentId && !req.body.gatewayPaymentId) {
      throw new AppError(400, 'Gateway transaction reference is required to confirm payment', 'MISSING_GATEWAY_REF');
    }
    payment.status = 'verified';
    if (req.body.gatewayPaymentId) payment.gatewayPaymentId = req.body.gatewayPaymentId;
    payment.webhookVerified = true;
    await payment.save();

    const ord = await Order.findByIdAndUpdate(payment.orderId, { paymentStatus: 'paid' }, { new: true });
    if (ord) {
      await evaluateAndRecognizeOrderCommission({
        orderId: ord._id,
        eventType: 'payment_captured',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        idempotencyKey: `${String(ord._id)}:payment_captured:${payment.paymentRef}`,
      });
    }
    const jrn = await recordVerifiedPaymentJournal({ paymentId: payment._id, actorId: req.user!._id, actorName: req.user!.fullName });

    await FinanceAuditLog.create({
      action: 'PAYMENT_ADMIN_VERIFIED',
      entityType: 'Payment',
      entityId: String(payment._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Verified ${payment.paymentRef}${req.body.note ? `: ${req.body.note}` : ''}`,
    });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'PAYMENT_VERIFIED', resourceType: 'Payment', resourceId: payment.paymentRef, req });
    await publishDomainEvent({ eventType: 'PAYMENT_VERIFIED', aggregateType: 'Payment', aggregateId: String(payment._id), payload: { paymentRef: payment.paymentRef }, targetRoles: ['super_admin', 'finance_manager'] });

    return ok(res, { payment, journal: jrn?.entry || null }, 'Payment verified & posted to general ledger');
  })
);

// 4. COD COLLECTIONS
router.get(
  '/cod-collections',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const { page, limit, skip } = parsePagination(req.query);
    const search = String(req.query.search || '').trim();
    const status = req.query.status ? String(req.query.status) : '';
    const q: Record<string, unknown> = {};
    if (status && status !== 'all') q.collectionStatus = status;
    if (search) {
      q.$or = [
        { codRef: { $regex: search, $options: 'i' } },
        { orderNumber: { $regex: search, $options: 'i' } },
        { customerName: { $regex: search, $options: 'i' } },
        { deliveryPartnerName: { $regex: search, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      CodCollectionRecord.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CodCollectionRecord.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/cod-collections/:orderId/verify',
  requirePermission('finance.verify_payments'),
  validate(z.object({ collectedAmountPaise: z.number().min(0), remitNow: z.boolean().optional(), referenceNote: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rec = await recordCodCollection({
      orderId: String(req.params.orderId),
      collectedAmountPaise: req.body.collectedAmountPaise,
      remitNow: req.body.remitNow,
      referenceNote: req.body.referenceNote,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'COD_COLLECTION_VERIFIED', resourceType: 'CodCollectionRecord', resourceId: String(rec?._id || req.params.orderId), req });
    return ok(res, rec, 'COD collection verified & reconciled');
  })
);

// 5. WALLET LEDGER & REFUNDS
router.get(
  '/wallet-ledger',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = String(req.query.search || '').trim();
    const type = req.query.type ? String(req.query.type) : '';
    const q: Record<string, unknown> = {};
    if (type && type !== 'all') q.type = type;
    if (search) {
      q.$or = [
        { reference: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      WalletTransaction.find(q).populate('userId', 'fullName mobile').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      WalletTransaction.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.get(
  '/refunds',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const status = req.query.status ? String(req.query.status) : '';
    const search = String(req.query.search || '').trim();
    const q: Record<string, unknown> = {};
    if (status && status !== 'all') q.status = status;
    if (search) {
      q.$or = [
        { refundRef: { $regex: search, $options: 'i' } },
        { reason: { $regex: search, $options: 'i' } },
        { gatewayRefundId: { $regex: search, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      Refund.find(q)
        .populate('orderId', 'orderNumber orderType totalPaise')
        .populate('requesterId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Refund.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/refunds/:id/transition',
  requirePermission('refunds.manage'),
  validate(z.object({ status: z.enum(['under_review', 'approved', 'processing', 'processed', 'failed', 'rejected']), note: z.string().max(400).optional(), gatewayRefundId: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const refund = await Refund.findById(req.params.id);
    if (!refund) throw new AppError(404, 'Refund not found', 'NOT_FOUND');

    const prevStatus = refund.status;
    if (['processed', 'successful'].includes(prevStatus) && req.body.status === 'processed') {
      return ok(res, { refund, idempotent: true }, 'Refund already processed');
    }

    if (req.body.status === 'processed' && !refund.isManualMode && !refund.gatewayRefundId && !req.body.gatewayRefundId) {
      const payment = await Payment.findById(refund.paymentId).lean();
      const gw = await paymentGatewayAdapter.processRefund({
        refundRef: refund.refundRef,
        paymentRef: payment?.paymentRef || refund.refundRef,
        gatewayPaymentId: payment?.gatewayPaymentId,
        amountPaise: refund.amountPaise,
        idempotencyKey: refund.idempotencyKey || `gw_rfd_${String(refund._id)}`,
      });
      refund.gatewayRefundId = gw.gatewayRefundId;
      refund.gatewayStatus = gw.status;
      refund.gatewayConfirmedAt = new Date();
    } else if (req.body.gatewayRefundId) {
      refund.gatewayRefundId = req.body.gatewayRefundId;
    }

    refund.status = req.body.status;
    refund.processedBy = req.user!._id;
    if (req.body.status === 'processed') refund.processedAt = new Date();
    refund.history = refund.history || [];
    refund.history.push({
      status: req.body.status,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      notes: req.body.note || '',
      timestamp: new Date(),
    });
    await refund.save();

    if (req.body.status === 'processed') {
      const ord = await Order.findByIdAndUpdate(refund.orderId, { status: 'refunded', paymentStatus: 'refunded' }, { new: true });
      await Payment.updateOne({ _id: refund.paymentId }, { status: 'refunded' });
      if (ord) {
        await reverseOrderCommissionForEvent({
          orderId: ord._id,
          triggerEvent: refund.amountPaise >= ord.totalPaise ? 'full_refund' : 'partial_refund',
          affectedOrderAmountPaise: refund.amountPaise,
          reason: refund.reason || `Refund ${refund.refundRef} processed`,
          idempotencyKey: refund.returnId ? `rev_ret_or_rfd_${String(refund.returnId)}` : `rev_rfd_${String(refund._id)}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
      }
      await recordRefundJournalAndTax({ refundId: refund._id, actorId: req.user!._id, actorName: req.user!.fullName });
      await publishDomainEvent({ eventType: 'REFUND_COMPLETED', aggregateType: 'Refund', aggregateId: String(refund._id), payload: { refundRef: refund.refundRef, amountPaise: refund.amountPaise }, targetRoles: ['super_admin', 'finance_manager'] });
    }

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `FIN_REFUND_${req.body.status.toUpperCase()}`, resourceType: 'Refund', resourceId: refund.refundRef, req });
    return ok(res, refund, 'Refund status updated');
  })
);

// 6. PAYOUT MANAGEMENT (RETAILER, WHOLESALER, PENDING, PROCESSING, SUCCESSFUL, FAILED, RECONCILIATION)
router.get(
  '/payouts',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const scope = String(req.query.scope || 'all');
    const search = String(req.query.search || '').trim();
    const { page, limit, skip } = parsePagination(req.query);
    const dateFilter = buildDateRangeQuery(req.query);

    const q: Record<string, unknown> = {};
    if (dateFilter) q.createdAt = dateFilter;
    if (scope === 'retailer') q.sellerType = 'shop';
    else if (scope === 'wholesaler') q.sellerType = 'wholesaler';
    else if (scope === 'pending') q.status = { $in: ['pending', 'on_hold'] };
    else if (scope === 'processing') q.status = 'processing';
    else if (scope === 'successful') q.status = { $in: ['settled', 'reconciled'] };
    else if (scope === 'failed') q.status = { $in: ['failed', 'reversed'] };

    if (search) {
      q.$or = [
        { settlementRef: { $regex: search, $options: 'i' } },
        { utrNumber: { $regex: search, $options: 'i' } },
        { bankAccountMasked: { $regex: search, $options: 'i' } },
      ];
    }

    const raw = await Settlement.find(q).sort({ createdAt: -1 }).lean();
    const sellerMap = await getSellerMap(raw.map((s) => ({ sellerType: s.sellerType, sellerId: s.sellerId })));
    const enriched = raw.map((s) => ({
      ...s,
      sellerName: sellerMap.get(`${s.sellerType}:${String(s.sellerId)}`) || 'Seller',
      ordersCount: (s.orderIds || []).length,
    }));

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        `finance-payouts-${scope}`,
        ['Settlement Ref', 'Seller Type', 'Seller', 'Orders', 'Gross (INR)', 'Commission/Fee (INR)', 'Refund Ded. (INR)', 'Net Payable (INR)', 'Status', 'UTR', 'Date'],
        enriched.map((e) => [
          e.settlementRef,
          e.sellerType,
          e.sellerName,
          e.ordersCount,
          (e.grossPaise / 100).toFixed(2),
          (e.platformFeePaise / 100).toFixed(2),
          ((e.refundDeductionPaise || 0) / 100).toFixed(2),
          (e.netPayablePaise / 100).toFixed(2),
          e.status,
          e.utrNumber || '-',
          new Date(e.createdAt || Date.now()).toISOString(),
        ])
      );
    }

    return ok(res, enriched.slice(skip, skip + limit), 'Success', 200, {
      total: enriched.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(enriched.length / limit)),
    });
  })
);

router.post(
  '/payouts/generate',
  requirePermission('finance.approve_payouts'),
  validate(z.object({ sellerType: z.enum(['shop', 'wholesaler']).optional(), sellerId: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existingSettledOrderIds = new Set(
      (await Settlement.find({ status: { $ne: 'reversed' } }).select('orderIds').lean()).flatMap((s) => (s.orderIds || []).map((id) => String(id)))
    );
    const filter: Record<string, unknown> = { status: 'delivered', paymentStatus: 'paid' };
    if (req.body.sellerType) filter.sellerType = req.body.sellerType;
    if (req.body.sellerId && Types.ObjectId.isValid(req.body.sellerId)) filter.sellerId = new Types.ObjectId(req.body.sellerId);

    const candidateOrders = (await Order.find(filter).lean()).filter((o) => !existingSettledOrderIds.has(String(o._id)));
    if (candidateOrders.length === 0) {
      return ok(res, { createdCount: 0, batches: [] }, 'No unsettled eligible delivered & paid orders found');
    }

    const grouped = new Map<string, typeof candidateOrders>();
    for (const o of candidateOrders) {
      const k = `${o.sellerType}:${String(o.sellerId)}`;
      const arr = grouped.get(k) || [];
      arr.push(o);
      grouped.set(k, arr);
    }

    const batches: unknown[] = [];
    for (const [k, orders] of grouped.entries()) {
      const [sType, sId] = k.split(':') as ['shop' | 'wholesaler', string];
      const grossPaise = orders.reduce((s, o) => s + (o.totalPaise || 0), 0);
      const platformFeePaise = orders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
      const netPayablePaise = Math.max(0, grossPaise - platformFeePaise);
      const stl = await Settlement.create({
        settlementRef: generateRef('STL'),
        sellerType: sType,
        sellerId: sId,
        orderIds: orders.map((o) => o._id),
        grossPaise,
        platformFeePaise,
        chargesPaise: 0,
        taxDeductionPaise: 0,
        refundDeductionPaise: 0,
        netPayablePaise,
        status: 'pending',
        history: [
          {
            status: 'pending',
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            notes: `Generated from ${orders.length} eligible order(s)`,
            timestamp: new Date(),
          },
        ],
      });
      await PayableRecord.updateMany(
        { orderId: { $in: orders.map((o) => o._id) } },
        { $set: { settlementId: stl._id } }
      );
      batches.push(stl);
    }

    await FinanceAuditLog.create({
      action: 'PAYOUT_BATCHES_GENERATED',
      entityType: 'Settlement',
      entityId: String((batches[0] as { _id?: Types.ObjectId } | undefined)?._id || 'batch'),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Generated ${batches.length} seller payout batch(es)`,
    });
    return ok(res, { createdCount: batches.length, batches }, `${batches.length} payout batch(es) generated`, 201);
  })
);

router.post(
  '/payouts/:id/action',
  requirePermission('finance.approve_payouts'),
  validate(
    z.object({
      action: z.enum(['under_review', 'approve', 'hold', 'release_hold', 'process', 'mark_settled', 'mark_failed', 'retry']),
      utrNumber: z.string().optional(),
      reason: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const stl = await Settlement.findById(req.params.id);
    if (!stl) throw new AppError(404, 'Settlement payout not found', 'NOT_FOUND');

    const prevStatus = stl.status;
    const action = req.body.action;

    if (action === 'mark_settled') {
      const utr = String(req.body.utrNumber || stl.utrNumber || '').trim();
      if (utr.length < 4) {
        throw new AppError(400, 'Verified bank UTR / transfer reference (>=4 chars) is required to mark payout settled.', 'UTR_REQUIRED');
      }
      stl.status = 'settled';
      stl.utrNumber = utr;
      stl.settledAt = new Date();
    } else if (action === 'approve' || action === 'process') {
      // Never fabricate bank completion when approving: transition to processing (requires verified UTR for settled)
      stl.status = 'processing';
    } else if (action === 'hold') {
      stl.status = 'on_hold';
      stl.holdReason = req.body.reason || 'Compliance hold';
    } else if (action === 'release_hold' || action === 'under_review') {
      stl.status = 'pending';
      stl.holdReason = '';
    } else if (action === 'mark_failed') {
      stl.status = 'failed';
      stl.failureReason = req.body.reason || 'Bank transfer failed';
    } else if (action === 'retry') {
      if (!['failed', 'on_hold'].includes(stl.status)) {
        throw new AppError(400, 'Only failed or held payouts can be retried', 'INVALID_STATE');
      }
      stl.status = 'processing';
      stl.retryCount = (stl.retryCount || 0) + 1;
      stl.failureReason = '';
    }

    stl.history = stl.history || [];
    stl.history.push({
      status: stl.status,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      notes: req.body.reason || req.body.utrNumber || `Action: ${action}`,
      timestamp: new Date(),
    });
    await stl.save();

    const wsOwnerTarget =
      stl.sellerType === 'wholesaler'
        ? await Wholesaler.findById(stl.sellerId).select('ownerId').lean()
        : null;
    const targetUserIds = wsOwnerTarget?.ownerId ? [String(wsOwnerTarget.ownerId)] : [];

    if (stl.status === 'settled') {
      await recordPayoutSettlementJournal({ settlementId: stl._id, actorId: req.user!._id, actorName: req.user!.fullName });
      for (const oid of stl.orderIds || []) {
        await evaluateAndRecognizeOrderCommission({
          orderId: oid,
          eventType: 'payment_settled',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          idempotencyKey: `${String(oid)}:payment_settled:${stl.settlementRef}`,
        });
      }
      await publishDomainEvent({ eventType: 'SETTLEMENT_COMPLETED', aggregateType: 'Settlement', aggregateId: String(stl._id), payload: { settlementRef: stl.settlementRef, utrNumber: stl.utrNumber }, targetRoles: ['super_admin', 'finance_manager'], targetUserIds });
    }

    await FinanceAuditLog.create({
      action: `PAYOUT_${action.toUpperCase()}`,
      entityType: 'Settlement',
      entityId: String(stl._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `${stl.settlementRef}: ${prevStatus} -> ${stl.status}`,
    });
    await publishDomainEvent({ eventType: 'PAYOUT_UPDATED', aggregateType: 'Settlement', aggregateId: String(stl._id), payload: { settlementRef: stl.settlementRef, status: stl.status }, targetRoles: ['super_admin', 'finance_manager'], targetUserIds });

    return ok(res, stl, `Payout updated (${stl.status})`);
  })
);

// 7. FINANCIAL RECONCILIATION
router.get(
  '/reconciliation',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const reconType = req.query.reconType ? String(req.query.reconType) : '';
    const matchStatus = req.query.matchStatus ? String(req.query.matchStatus) : '';
    const q: Record<string, unknown> = {};
    if (reconType && reconType !== 'all') q.reconType = reconType;
    if (matchStatus && matchStatus !== 'all') q.matchStatus = matchStatus;

    const [items, total, summary] = await Promise.all([
      ReconciliationRecord.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ReconciliationRecord.countDocuments(q),
      ReconciliationRecord.aggregate([{ $group: { _id: '$matchStatus', count: { $sum: 1 }, totalVariancePaise: { $sum: '$variancePaise' } } }]),
    ]);

    return ok(res, { items, summary }, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/reconciliation/run',
  requirePermission('finance.reconcile'),
  validate(z.object({ scope: z.enum(['all', 'payment', 'payout', 'cod', 'tax']).default('all') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await backfillFinanceLedgers();
    let created = 0;
    let updated = 0;

    if (req.body.scope === 'all' || req.body.scope === 'payment') {
      const payments = await Payment.find().sort({ createdAt: -1 }).limit(100).lean();
      for (const p of payments) {
        const externalPresent = Boolean(p.gatewayPaymentId || p.mode === 'cash');
        const matchStatus =
          p.status === 'verified' && externalPresent
            ? 'matched'
            : p.status === 'verified' && !externalPresent
              ? 'unmatched'
              : 'unmatched';
        const resUp = await ReconciliationRecord.findOneAndUpdate(
          { idempotencyKey: `recon_pay_${String(p._id)}` },
          {
            $setOnInsert: { reconRef: generateRef('RCN') },
            $set: {
              reconType: 'payment',
              targetType: 'Payment',
              targetId: String(p._id),
              internalRef: p.paymentRef,
              externalRef: p.gatewayPaymentId || p.gatewayOrderId || '',
              internalAmountPaise: p.amountPaise,
              externalAmountPaise: p.status === 'verified' ? p.amountPaise : 0,
              variancePaise: p.status === 'verified' ? 0 : p.amountPaise,
              matchStatus,
              periodKey: formatPeriodKey((p as { createdAt?: Date }).createdAt || new Date()),
            },
          },
          { upsert: true, new: true }
        );
        if (resUp) created += 1;
        else updated += 1;
      }
    }

    if (req.body.scope === 'all' || req.body.scope === 'payout') {
      const settlements = await Settlement.find().sort({ createdAt: -1 }).limit(100).lean();
      for (const s of settlements) {
        const hasUtr = Boolean(s.utrNumber && s.utrNumber.length >= 4);
        const matchStatus = ['settled', 'reconciled'].includes(s.status) && hasUtr ? 'matched' : 'unmatched';
        await ReconciliationRecord.findOneAndUpdate(
          { idempotencyKey: `recon_stl_${String(s._id)}` },
          {
            $setOnInsert: { reconRef: generateRef('RCN') },
            $set: {
              reconType: 'payout',
              targetType: 'Settlement',
              targetId: String(s._id),
              internalRef: s.settlementRef,
              externalRef: s.utrNumber || '',
              internalAmountPaise: s.netPayablePaise,
              externalAmountPaise: matchStatus === 'matched' ? s.netPayablePaise : 0,
              variancePaise: matchStatus === 'matched' ? 0 : s.netPayablePaise,
              matchStatus,
              periodKey: formatPeriodKey(s.createdAt || new Date()),
            },
          },
          { upsert: true }
        );
        created += 1;
      }
    }

    if (req.body.scope === 'all' || req.body.scope === 'cod') {
      const cods = await CodCollectionRecord.find().sort({ createdAt: -1 }).limit(100).lean();
      for (const c of cods) {
        const variance = (c.orderAmountPaise || 0) - (c.collectedAmountPaise || 0);
        const matchStatus =
          c.collectionStatus === 'collected' && variance === 0
            ? 'matched'
            : variance !== 0 && c.collectedAmountPaise > 0
              ? 'amount_mismatch'
              : 'unmatched';
        await ReconciliationRecord.findOneAndUpdate(
          { idempotencyKey: `recon_cod_${String(c._id)}` },
          {
            $setOnInsert: { reconRef: generateRef('RCN') },
            $set: {
              reconType: 'cod',
              targetType: 'CodCollectionRecord',
              targetId: String(c._id),
              internalRef: c.codRef,
              externalRef: c.orderNumber,
              internalAmountPaise: c.orderAmountPaise,
              externalAmountPaise: c.collectedAmountPaise,
              variancePaise: variance,
              matchStatus,
              periodKey: formatPeriodKey((c as unknown as { createdAt?: Date }).createdAt || new Date()),
            },
          },
          { upsert: true }
        );
        created += 1;
      }
    }

    await FinanceAuditLog.create({
      action: 'RECONCILIATION_RUN',
      entityType: 'ReconciliationRecord',
      entityId: req.body.scope,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Executed ${req.body.scope} reconciliation pass (${created} evaluated)`,
    });
    await publishDomainEvent({ eventType: 'FINANCE_RECONCILED', aggregateType: 'ReconciliationRecord', aggregateId: req.body.scope, payload: { processed: created }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, { processed: created + updated }, 'Reconciliation check completed');
  })
);

router.post(
  '/reconciliation/:id/resolve',
  requirePermission('finance.reconcile'),
  validate(z.object({ resolutionNote: z.string().min(3).max(500), evidenceUrl: z.string().optional(), externalRef: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rec = await ReconciliationRecord.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          matchStatus: 'resolved',
          resolutionNote: req.body.resolutionNote,
          ...(req.body.evidenceUrl ? { evidenceUrl: req.body.evidenceUrl } : {}),
          ...(req.body.externalRef ? { externalRef: req.body.externalRef } : {}),
          resolvedBy: req.user!._id,
          resolvedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!rec) throw new AppError(404, 'Reconciliation item not found', 'NOT_FOUND');

    if (rec.reconType === 'payout' && Types.ObjectId.isValid(rec.targetId)) {
      await Settlement.updateOne({ _id: rec.targetId, status: 'settled' }, { $set: { status: 'reconciled' } });
    }
    await FinanceAuditLog.create({
      action: 'RECONCILIATION_RESOLVED',
      entityType: 'ReconciliationRecord',
      entityId: String(rec._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: `Resolved ${rec.reconRef}: ${req.body.resolutionNote}`,
    });
    return ok(res, rec, 'Reconciliation discrepancy marked resolved');
  })
);

// 8. COMMISSION & TAX RECORDS
router.get(
  '/commission-tax',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const view = String(req.query.view || 'tax');
    const periodKey = req.query.periodKey ? String(req.query.periodKey) : '';
    const { page, limit, skip } = parsePagination(req.query);

    if (view === 'commission') {
      const q: Record<string, unknown> = {};
      if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
      if (req.query.channel && req.query.channel !== 'all') q.transactionType = String(req.query.channel);
      const [items, total] = await Promise.all([
        CommissionTransaction.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        CommissionTransaction.countDocuments(q),
      ]);
      return ok(res, { items }, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
    }

    const tq: Record<string, unknown> = {};
    if (periodKey) tq.periodKey = periodKey;
    if (view === 'reconciliation') {
      if (req.query.status && req.query.status !== 'all') tq.reconciliationStatus = String(req.query.status);
    }
    const [items, total, totalsAgg] = await Promise.all([
      TaxRecord.find(tq).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      TaxRecord.countDocuments(tq),
      TaxRecord.aggregate([
        { $match: tq },
        {
          $group: {
            _id: null,
            taxableValuePaise: { $sum: '$taxableValuePaise' },
            cgstPaise: { $sum: '$cgstPaise' },
            sgstPaise: { $sum: '$sgstPaise' },
            igstPaise: { $sum: '$igstPaise' },
            totalTaxPaise: { $sum: '$totalTaxPaise' },
            refundAdjustedTaxPaise: { $sum: '$refundAdjustedTaxPaise' },
            netTaxPayablePaise: { $sum: '$netTaxPayablePaise' },
          },
        },
      ]),
    ]);
    return ok(res, { items, totals: totalsAgg[0] || {} }, 'Success', 200, {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

router.post(
  '/tax/:id/reconcile',
  requirePermission('finance.manage_tax'),
  validate(z.object({ reconciliationStatus: z.enum(['reconciled', 'adjusted']), notes: z.string().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tax = await TaxRecord.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          reconciliationStatus: req.body.reconciliationStatus,
          notes: req.body.notes || '',
          reconciledBy: req.user!._id,
          reconciledAt: new Date(),
        },
      },
      { new: true }
    );
    if (!tax) throw new AppError(404, 'Tax record not found', 'NOT_FOUND');
    await publishDomainEvent({ eventType: 'FINANCE_TAX_UPDATED', aggregateType: 'TaxRecord', aggregateId: String(tax._id), payload: { taxRef: tax.taxRef, reconciliationStatus: tax.reconciliationStatus }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, tax, 'Tax record reconciled');
  })
);

// 9. RECEIVABLES & PAYABLES
router.get(
  '/receivables',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const { page, limit, skip } = parsePagination(req.query);
    const status = req.query.status ? String(req.query.status) : '';
    const q: Record<string, unknown> = {};
    if (status && status !== 'all') q.status = status;
    if (req.query.search) {
      const s = String(req.query.search);
      q.$or = [{ receivableRef: { $regex: s, $options: 'i' } }, { partyName: { $regex: s, $options: 'i' } }, { orderNumber: { $regex: s, $options: 'i' } }];
    }
    const [items, total, totals] = await Promise.all([
      ReceivableRecord.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ReceivableRecord.countDocuments(q),
      ReceivableRecord.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, outstandingPaise: { $sum: '$outstandingAmountPaise' } } },
      ]),
    ]);
    return ok(res, { items, totals }, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/receivables/:id/payment',
  requirePermission('finance.manage'),
  validate(z.object({ amountPaise: z.number().int().positive(), method: z.string().default('upi'), reference: z.string().optional(), note: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rec = await ReceivableRecord.findById(req.params.id);
    if (!rec) throw new AppError(404, 'Receivable record not found', 'NOT_FOUND');
    if (rec.outstandingAmountPaise <= 0 || rec.status === 'paid') {
      throw new AppError(400, 'Receivable is already fully paid', 'ALREADY_PAID');
    }
    const applied = Math.min(rec.outstandingAmountPaise, Math.round(req.body.amountPaise));
    rec.amountReceivedPaise += applied;
    rec.outstandingAmountPaise -= applied;
    rec.status = rec.outstandingAmountPaise === 0 ? 'paid' : 'partial';
    rec.paymentsHistory.push({
      amountPaise: applied,
      method: req.body.method,
      reference: req.body.reference || generateRef('RCVP'),
      note: req.body.note || '',
      recordedBy: req.user!._id,
      recordedAt: new Date(),
    });
    await rec.save();

    await postBalancedJournalEntry({
      idempotencyKey: `jrn_rcv_${String(rec._id)}_${rec.paymentsHistory.length}`,
      sourceEvent: 'RECEIVABLE_REPAYMENT',
      sourceType: 'receivable',
      sourceId: String(rec._id),
      reference: rec.receivableRef,
      channel: rec.sourceType.startsWith('b2b') ? 'b2b' : 'b2c',
      description: `Receivable recovery ${rec.receivableRef} (${rec.partyName})`,
      lines: [
        { accountCode: req.body.method === 'cash' ? '1030' : '1020', debitPaise: applied, creditPaise: 0, memo: `Recovered via ${req.body.method}` },
        { accountCode: rec.sourceType.startsWith('b2b') ? '1120' : '1110', debitPaise: 0, creditPaise: applied, memo: rec.receivableRef },
      ],
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await publishDomainEvent({ eventType: 'FINANCE_RECEIVABLE_UPDATED', aggregateType: 'ReceivableRecord', aggregateId: String(rec._id), payload: { receivableRef: rec.receivableRef, outstandingAmountPaise: rec.outstandingAmountPaise }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, rec, 'Receivable payment recorded');
  })
);

router.get(
  '/payables',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.payeeType && req.query.payeeType !== 'all') q.payeeType = String(req.query.payeeType);
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    if (req.query.search) {
      const s = String(req.query.search);
      q.$or = [{ payableRef: { $regex: s, $options: 'i' } }, { payeeName: { $regex: s, $options: 'i' } }, { orderNumber: { $regex: s, $options: 'i' } }];
    }
    const [items, total, totals] = await Promise.all([
      PayableRecord.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PayableRecord.countDocuments(q),
      PayableRecord.aggregate([{ $group: { _id: '$payeeType', count: { $sum: 1 }, netPayablePaise: { $sum: '$netPayablePaise' } } }]),
    ]);
    return ok(res, { items, totals }, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

// 10. ACCOUNTING LEDGER (CHART OF ACCOUNTS) & DOUBLE-ENTRY JOURNAL ENTRIES
router.get(
  '/ledger',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await ensureDefaultChartOfAccounts();
    const accounts = await ChartOfAccount.find({ isActive: true }).sort({ accountCode: 1 }).lean();
    const recentJournals = await JournalEntry.find({ status: { $in: ['posted', 'reversed'] } })
      .sort({ entryDate: -1 })
      .limit(50)
      .lean();

    const accountFilter = req.query.accountCode ? String(req.query.accountCode) : '';
    const lineEntries: Array<Record<string, unknown>> = [];
    for (const j of recentJournals) {
      for (const l of j.lines) {
        if (accountFilter && l.accountCode !== accountFilter) continue;
        lineEntries.push({
          entryId: j._id,
          entryNumber: j.entryNumber,
          entryDate: j.entryDate,
          sourceEvent: j.sourceEvent,
          reference: j.reference,
          description: j.description,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debitPaise: l.debitPaise,
          creditPaise: l.creditPaise,
          memo: l.memo,
          status: j.status,
        });
      }
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'general-ledger',
        ['Entry #', 'Date', 'Account Code', 'Account Name', 'Debit (INR)', 'Credit (INR)', 'Description', 'Reference'],
        lineEntries.map((r) => [
          String(r.entryNumber),
          new Date(String(r.entryDate)).toISOString(),
          String(r.accountCode),
          String(r.accountName),
          (Number(r.debitPaise || 0) / 100).toFixed(2),
          (Number(r.creditPaise || 0) / 100).toFixed(2),
          String(r.description),
          String(r.reference || ''),
        ])
      );
    }

    return ok(res, { accounts, ledgerLines: lineEntries });
  })
);

router.get(
  '/journal-entries',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    if (req.query.sourceType && req.query.sourceType !== 'all') q.sourceType = String(req.query.sourceType);
    if (req.query.search) {
      const s = String(req.query.search);
      q.$or = [{ entryNumber: { $regex: s, $options: 'i' } }, { reference: { $regex: s, $options: 'i' } }, { description: { $regex: s, $options: 'i' } }];
    }
    const [items, total] = await Promise.all([
      JournalEntry.find(q).sort({ entryDate: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      JournalEntry.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/journal-entries',
  requirePermission('finance.post_journal'),
  validate(
    z.object({
      idempotencyKey: z.string().optional(),
      sourceEvent: z.string().min(2).default('MANUAL_ADJUSTMENT'),
      sourceType: z.enum(['payment', 'refund', 'settlement', 'payout', 'cod', 'wallet', 'commission', 'tax', 'receivable', 'payable', 'manual']).default('manual'),
      reference: z.string().optional(),
      channel: z.enum(['b2c', 'b2b', 'platform']).default('platform'),
      description: z.string().min(3).max(500),
      stageForApproval: z.boolean().optional(),
      lines: z
        .array(
          z.object({
            accountCode: z.string().min(2),
            debitPaise: z.number().int().min(0),
            creditPaise: z.number().int().min(0),
            memo: z.string().optional(),
          })
        )
        .min(2),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateFinanceSettings();
    const shouldStage =
      req.body.stageForApproval !== undefined ? Boolean(req.body.stageForApproval) : Boolean(settings.requireMakerCheckerForJournals && !req.user?.roles.includes('super_admin'));

    const result = await postBalancedJournalEntry({
      idempotencyKey: req.body.idempotencyKey,
      sourceEvent: req.body.sourceEvent,
      sourceType: req.body.sourceType,
      reference: req.body.reference,
      channel: req.body.channel,
      description: req.body.description,
      lines: req.body.lines,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      requireApproval: shouldStage,
    });
    return ok(res, result.entry, result.idempotent ? 'Duplicate journal ignored (idempotent)' : 'Journal entry recorded', result.idempotent ? 200 : 201);
  })
);

router.post(
  '/journal-entries/:id/approve',
  requirePermission('finance.approve_journal'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await approveJournalEntry({
      entryId: String(req.params.id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, updated, 'Journal entry approved and posted to ledger');
  })
);

router.post(
  '/journal-entries/:id/reverse',
  requirePermission('finance.approve_journal'),
  validate(z.object({ reason: z.string().min(4).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await reverseJournalEntry({
      entryId: String(req.params.id),
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, 'Balanced reversal entry created (original entry preserved immutably)');
  })
);

// 11. SETTLEMENT REPORTS & COMPREHENSIVE FINANCIAL STATEMENTS (TRIAL BALANCE, P&L, BALANCE SHEET, CASH FLOW)
router.get(
  '/settlement-reports',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    const settlements = await Settlement.find().sort({ createdAt: -1 }).limit(100).lean();
    const sellerMap = await getSellerMap(settlements.map((s) => ({ sellerType: s.sellerType, sellerId: s.sellerId })));
    const rows = settlements.map((s) => ({
      ...s,
      sellerName: sellerMap.get(`${s.sellerType}:${String(s.sellerId)}`) || 'Seller',
    }));

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'settlement-reports',
        ['Settlement Ref', 'Seller Type', 'Seller Name', 'Gross (INR)', 'Commission (INR)', 'Net Payable (INR)', 'Status', 'UTR', 'Settled At'],
        rows.map((r) => [
          r.settlementRef,
          r.sellerType,
          r.sellerName,
          (r.grossPaise / 100).toFixed(2),
          (r.platformFeePaise / 100).toFixed(2),
          (r.netPayablePaise / 100).toFixed(2),
          r.status,
          r.utrNumber || '-',
          r.settledAt ? new Date(r.settledAt).toISOString() : '-',
        ])
      );
    }

    const summary = rows.reduce(
      (acc, r) => {
        acc.totalGrossPaise += r.grossPaise || 0;
        acc.totalCommissionPaise += r.platformFeePaise || 0;
        acc.totalNetPayablePaise += r.netPayablePaise || 0;
        if (['settled', 'reconciled'].includes(r.status)) acc.settledCount += 1;
        return acc;
      },
      { totalGrossPaise: 0, totalCommissionPaise: 0, totalNetPayablePaise: 0, settledCount: 0 }
    );
    return ok(res, { items: rows, summary });
  })
);

router.get(
  '/reports',
  requirePermission('finance.view'),
  asyncHandler(async (req, res) => {
    await backfillFinanceLedgers();
    const accounts = await ChartOfAccount.find({ isActive: true }).sort({ accountCode: 1 }).lean();
    const entries = await JournalEntry.find({ status: 'posted', appliedToBalances: true }).lean();

    // Trial balance computed directly from posted immutable journal lines
    const accountTotals = new Map<string, { debitPaise: number; creditPaise: number }>();
    for (const e of entries) {
      for (const l of e.lines) {
        const cur = accountTotals.get(l.accountCode) || { debitPaise: 0, creditPaise: 0 };
        cur.debitPaise += l.debitPaise || 0;
        cur.creditPaise += l.creditPaise || 0;
        accountTotals.set(l.accountCode, cur);
      }
    }

    const trialBalance = accounts.map((a) => {
      const t = accountTotals.get(a.accountCode) || { debitPaise: 0, creditPaise: 0 };
      const net = a.normalBalance === 'debit' ? t.debitPaise - t.creditPaise : t.creditPaise - t.debitPaise;
      return {
        accountCode: a.accountCode,
        name: a.name,
        nameHi: a.nameHi,
        category: a.category,
        normalBalance: a.normalBalance,
        debitPaise: t.debitPaise,
        creditPaise: t.creditPaise,
        closingBalancePaise: net,
      };
    });

    const totalTrialDebitsPaise = trialBalance.reduce((s, r) => s + r.debitPaise, 0);
    const totalTrialCreditsPaise = trialBalance.reduce((s, r) => s + r.creditPaise, 0);

    const revenueRows = trialBalance.filter((r) => r.category === 'revenue');
    const expenseRows = trialBalance.filter((r) => r.category === 'expense');
    const assetRows = trialBalance.filter((r) => r.category === 'asset');
    const liabilityRows = trialBalance.filter((r) => r.category === 'liability');
    const equityRows = trialBalance.filter((r) => r.category === 'equity');

    const totalRevenuePaise = revenueRows.reduce((s, r) => s + r.closingBalancePaise, 0);
    const totalExpensesPaise = expenseRows.reduce((s, r) => s + r.closingBalancePaise, 0);
    const netProfitPaise = totalRevenuePaise - totalExpensesPaise;

    const totalAssetsPaise = assetRows.reduce((s, r) => s + r.closingBalancePaise, 0);
    const totalLiabilitiesPaise = liabilityRows.reduce((s, r) => s + r.closingBalancePaise, 0);
    const totalEquityPaise = equityRows.reduce((s, r) => s + r.closingBalancePaise, 0) + netProfitPaise;

    const cashInflowPaise = entries
      .flatMap((e) => e.lines)
      .filter((l) => ['1010', '1020', '1030'].includes(l.accountCode))
      .reduce((s, l) => s + (l.debitPaise || 0), 0);
    const cashOutflowPaise = entries
      .flatMap((e) => e.lines)
      .filter((l) => ['1010', '1020', '1030'].includes(l.accountCode))
      .reduce((s, l) => s + (l.creditPaise || 0), 0);

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'trial-balance-financial-statements',
        ['Account Code', 'Account Name', 'Category', 'Total Debits (INR)', 'Total Credits (INR)', 'Closing Balance (INR)'],
        trialBalance.map((r) => [
          r.accountCode,
          r.name,
          r.category.toUpperCase(),
          (r.debitPaise / 100).toFixed(2),
          (r.creditPaise / 100).toFixed(2),
          (r.closingBalancePaise / 100).toFixed(2),
        ])
      );
    }

    return ok(res, {
      trialBalance,
      trialBalanceBalanced: totalTrialDebitsPaise === totalTrialCreditsPaise,
      totalTrialDebitsPaise,
      totalTrialCreditsPaise,
      profitAndLoss: {
        revenueRows,
        expenseRows,
        totalRevenuePaise,
        totalExpensesPaise,
        netProfitPaise,
      },
      balanceSheet: {
        assetRows,
        liabilityRows,
        equityRows,
        totalAssetsPaise,
        totalLiabilitiesPaise,
        totalEquityPaise,
        balanced: totalAssetsPaise === totalLiabilitiesPaise + totalEquityPaise,
      },
      cashFlow: {
        cashInflowPaise,
        cashOutflowPaise,
        netCashFlowPaise: cashInflowPaise - cashOutflowPaise,
      },
    });
  })
);

// 12. ANALYTICS & SETTINGS
router.get(
  '/analytics',
  requirePermission('finance.view'),
  asyncHandler(async (_req, res) => {
    const [paymentsByMode, ordersByChannel, payoutStatusAgg, taxByState] = await Promise.all([
      Payment.aggregate([
        { $match: { status: { $in: ['verified', 'refunded'] } } },
        { $group: { _id: '$mode', count: { $sum: 1 }, amountPaise: { $sum: '$amountPaise' } } },
      ]),
      Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        {
          $group: {
            _id: '$orderType',
            orders: { $sum: 1 },
            gmvPaise: { $sum: '$totalPaise' },
            platformFeePaise: { $sum: '$platformFeePaise' },
            taxPaise: { $sum: '$taxPaise' },
          },
        },
      ]),
      Settlement.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, netPayablePaise: { $sum: '$netPayablePaise' } } },
      ]),
      TaxRecord.aggregate([
        {
          $group: {
            _id: '$stateTo',
            cgstPaise: { $sum: '$cgstPaise' },
            sgstPaise: { $sum: '$sgstPaise' },
            igstPaise: { $sum: '$igstPaise' },
            netTaxPayablePaise: { $sum: '$netTaxPayablePaise' },
          },
        },
      ]),
    ]);
    return ok(res, { paymentsByMode, ordersByChannel, payoutStatusAgg, taxByState });
  })
);

router.get(
  '/settings',
  requirePermission('finance.view'),
  asyncHandler(async (_req, res) => ok(res, await getOrCreateFinanceSettings()))
);

router.put(
  '/settings',
  requirePermission('finance.settings'),
  validate(
    z.object({
      fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
      defaultGstRatePercent: z.number().min(0).max(28).optional(),
      platformOriginState: z.string().min(2).max(80).optional(),
      requireMakerCheckerForPayouts: z.boolean().optional(),
      requireMakerCheckerForJournals: z.boolean().optional(),
      autoPostJournalsOnVerifiedEvents: z.boolean().optional(),
      settlementCycleDays: z.number().int().min(1).max(60).optional(),
      roundingPolicy: z.enum(['nearest_paise', 'floor_paise', 'ceil_paise']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateFinanceSettings();
    Object.assign(settings, req.body, {
      updatedBy: req.user!._id,
      updatedByName: req.user!.fullName,
    });
    await settings.save();
    await FinanceAuditLog.create({
      action: 'FINANCE_SETTINGS_UPDATED',
      entityType: 'FinanceGlobalSettings',
      entityId: String(settings._id),
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      summary: 'Updated global finance & double-entry settings',
      afterState: req.body,
    });
    return ok(res, settings, 'Finance settings updated');
  })
);

export default router;
