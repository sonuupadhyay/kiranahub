import { Types } from 'mongoose';
import { Wholesaler } from '../models/Business.js';
import { CommissionTransaction } from '../models/CommissionManagement.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  Settlement,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { JournalEntry, TaxRecord } from '../models/FinanceAccounting.js';
import { Order } from '../models/Orders.js';
import {
  WholesalePayout,
  WholesalerBankAccount,
  WholesalerFinanceSettings,
  WholesalerSettlementOrderLock,
  WholesalerTaxAdjustment,
} from '../models/WholesaleFinance.js';
import { RetailerRelationship, WholesaleInvoice } from '../models/WholesalerErp.js';
import { generateRef, sha256 } from '../utils/crypto.js';
import { applyBps } from '../utils/money.js';
import { AppError } from '../utils/errors.js';

export function buildFinanceDateWindow(params: {
  range?: string;
  from?: string;
  to?: string;
}): { start?: Date; end?: Date; label: string } {
  const range = String(params.range || 'all').toLowerCase();
  const now = new Date();
  const istOffsetMs = 330 * 60 * 1000;
  const nowIst = new Date(now.getTime() + istOffsetMs);
  const startOfIstDayUtc = (d: Date) =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0) - istOffsetMs);
  const endOfIstDayUtc = (d: Date) =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999) - istOffsetMs);

  if (range === 'today') {
    return { start: startOfIstDayUtc(nowIst), end: endOfIstDayUtc(nowIst), label: 'Today' };
  }
  if (range === 'yesterday') {
    const y = new Date(nowIst.getTime() - 86400000);
    return { start: startOfIstDayUtc(y), end: endOfIstDayUtc(y), label: 'Yesterday' };
  }
  if (range === '7d' || range === 'last_7_days') {
    const s = new Date(nowIst.getTime() - 6 * 86400000);
    return { start: startOfIstDayUtc(s), end: endOfIstDayUtc(nowIst), label: 'Last 7 Days' };
  }
  if (range === '30d' || range === 'last_30_days') {
    const s = new Date(nowIst.getTime() - 29 * 86400000);
    return { start: startOfIstDayUtc(s), end: endOfIstDayUtc(nowIst), label: 'Last 30 Days' };
  }
  if (range === 'this_month' || range === 'current_month') {
    const s = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), 1));
    return { start: startOfIstDayUtc(s), end: endOfIstDayUtc(nowIst), label: 'Current Month' };
  }
  if (range === 'prev_month' || range === 'previous_month') {
    const first = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), 0));
    return { start: startOfIstDayUtc(first), end: endOfIstDayUtc(last), label: 'Previous Month' };
  }
  if (range === 'fy' || range === 'financial_year') {
    const m = nowIst.getUTCMonth();
    const fyStartYear = m >= 3 ? nowIst.getUTCFullYear() : nowIst.getUTCFullYear() - 1;
    const first = new Date(Date.UTC(fyStartYear, 3, 1));
    return { start: startOfIstDayUtc(first), end: endOfIstDayUtc(nowIst), label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}` };
  }
  if (range === 'custom') {
    const start = params.from ? new Date(params.from) : undefined;
    const end = params.to ? new Date(params.to) : undefined;
    if (end && !Number.isNaN(end.getTime())) end.setUTCHours(23, 59, 59, 999);
    return {
      start: start && !Number.isNaN(start.getTime()) ? start : undefined,
      end: end && !Number.isNaN(end.getTime()) ? end : undefined,
      label: 'Custom Range',
    };
  }
  return { label: 'All Time' };
}

export function inDateWindow(dt: Date | string | undefined, win: { start?: Date; end?: Date }): boolean {
  if (!win.start && !win.end) return true;
  if (!dt) return false;
  const t = new Date(dt).getTime();
  if (Number.isNaN(t)) return false;
  if (win.start && t < win.start.getTime()) return false;
  if (win.end && t > win.end.getTime()) return false;
  return true;
}

export async function getOrCreateWholesalerFinanceSettings(wholesalerId: Types.ObjectId | string) {
  const wId = new Types.ObjectId(String(wholesalerId));
  const existing = await WholesalerFinanceSettings.findOne({ wholesalerId: wId }).lean();
  if (existing) return existing;
  try {
    const doc = await WholesalerFinanceSettings.findOneAndUpdate(
      { wholesalerId: wId },
      { $setOnInsert: { wholesalerId: wId } },
      { upsert: true, new: true }
    ).lean();
    if (doc) return doc;
  } catch {
    const retry = await WholesalerFinanceSettings.findOne({ wholesalerId: wId }).lean();
    if (retry) return retry;
  }
  const created = await WholesalerFinanceSettings.create({ wholesalerId: wId });
  return created.toObject();
}

export async function syncLegacyBankAccountIfNeeded(params: {
  wholesalerId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const count = await WholesalerBankAccount.countDocuments({ wholesalerId: params.wholesalerId, isActive: true });
  if (count > 0) return;

  const ws = await Wholesaler.findById(params.wholesalerId).select('+bankDetails.accountNumberEncrypted').lean();
  if (!ws?.bankDetails?.accountNumberMasked || !ws?.bankDetails?.ifscCode || !ws?.bankDetails?.bankName) return;

  const encrypted = ws.bankDetails.accountNumberEncrypted || ws.bankDetails.accountNumberMasked;
  const acctHash = sha256(`${String(params.wholesalerId)}:${ws.bankDetails.ifscCode.toUpperCase()}:${ws.bankDetails.accountNumberMasked}`);
  try {
    await WholesalerBankAccount.create({
      wholesalerId: params.wholesalerId,
      holderName: ws.bankDetails.holderName || ws.companyName,
      bankName: ws.bankDetails.bankName,
      accountNumberMasked: ws.bankDetails.accountNumberMasked,
      accountNumberEncrypted: encrypted,
      accountNumberHash: acctHash,
      ifscCode: ws.bankDetails.ifscCode.toUpperCase(),
      branchName: ws.bankDetails.branchName || '',
      accountType: 'current',
      verificationStatus: ws.bankDetails.verified ? 'verified' : 'pending',
      verificationMethod: ws.bankDetails.verified ? 'admin_kyc' : undefined,
      verifiedAt: ws.bankDetails.verified ? ws.bankDetails.updatedAt || new Date() : undefined,
      isPrimary: true,
      isActive: true,
      createdBy: params.actorId,
      history: [
        {
          action: 'SYNCED_FROM_ONBOARDING',
          actorId: params.actorId,
          actorName: params.actorName,
          notes: 'Imported from wholesaler business profile bank details',
          timestamp: new Date(),
        },
      ],
    });
  } catch {
    // Ignore concurrent import
  }
}

export async function syncPrimaryBankToWholesalerProfile(wholesalerId: Types.ObjectId) {
  const primary = await WholesalerBankAccount.findOne({ wholesalerId, isPrimary: true, isActive: true })
    .select('+accountNumberEncrypted')
    .lean();
  if (!primary) return;
  await Wholesaler.updateOne(
    { _id: wholesalerId },
    {
      $set: {
        bankDetails: {
          holderName: primary.holderName,
          bankName: primary.bankName,
          accountNumberMasked: primary.accountNumberMasked,
          accountNumberEncrypted: primary.accountNumberEncrypted,
          ifscCode: primary.ifscCode,
          branchName: primary.branchName,
          verified: primary.verificationStatus === 'verified',
          updatedAt: new Date(),
        },
      },
    }
  );
}

export interface OrderEligibilityBreakdown {
  orderId: string;
  orderNumber: string;
  buyerId: string;
  retailerName: string;
  orderDate: Date;
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceDate?: Date;
  grossOrderValuePaise: number;
  exTaxSalesPaise: number;
  gstAmountPaise: number;
  discountPaise: number;
  deliveryChargesPaise: number;
  refundsPaise: number;
  orderStatus: string;
  paymentMode: string;
  paymentStatus: string;
  verifiedPaidPaise: number;
  isCashCollected: boolean;
  isSupplierCreditOrder: boolean;
  isEligibleForSettlement: boolean;
  alreadySettled: boolean;
  commissionPaise: number;
  commissionTaxPaise: number;
  tdsPaise: number;
  tcsPaise: number;
  otherDeductionsPaise: number;
  netPayablePaise: number;
}

export interface FinanceComputationResult {
  settings: Awaited<ReturnType<typeof getOrCreateWholesalerFinanceSettings>>;
  win: { start?: Date; end?: Date; label: string };
  kpis: {
    grossRevenuePaise: number;
    totalOrdersValuePaise: number;
    platformCommissionPaise: number;
    applicableTaxesPaise: number;
    invoiceOutputGstPaise: number;
    commissionTaxPaise: number;
    tdsDeductionsPaise: number;
    tcsDeductionsPaise: number;
    otherAuthorizedDeductionsPaise: number;
    netPayablePaise: number;
    pendingSettlementPaise: number;
    completedSettlementPaise: number;
    refundAmountPaise: number;
    pendingRefundAmountPaise: number;
    totalPaymentsReceivedPaise: number;
    failedTransactionsCount: number;
    failedTransactionsPaise: number;
    processingTransactionsCount: number;
    processingTransactionsPaise: number;
    availableSettlementBalancePaise: number;
    totalPayoutsPaise: number;
    lastPayoutAmountPaise: number;
    lastPayoutDate: Date | null;
    nextScheduledSettlementDate: Date | null;
    unverifiedPaymentsExcludedPaise: number;
    creditSalesExcludedPaise: number;
  };
  netPayableBreakdown: {
    accountingBasis: string;
    eligibleGrossAmountPaise: number;
    eligibleExTaxSalesPaise: number;
    eligibleInvoiceGstPaise: number;
    eligibleDeliveryPaise: number;
    platformCommissionPaise: number;
    commissionTaxPaise: number;
    tdsDeductionsPaise: number;
    tcsDeductionsPaise: number;
    otherAuthorizedDeductionsPaise: number;
    refundAdjustmentsPaise: number;
    previousSettlementAdjustmentsPaise: number;
    alreadySettledNetPaise: number;
    netPayablePaise: number;
    availableForNewSettlementPaise: number;
    eligibleOrderIds: string[];
    doubleDeductionPrevented: boolean;
  };
  revenueRows: OrderEligibilityBreakdown[];
  commissionRows: Array<{
    _id: string;
    commissionRef: string;
    orderId: string;
    orderNumber: string;
    retailerName: string;
    grossOrderValuePaise: number;
    eligibleBasePaise: number;
    ruleCode: string;
    ruleVersion: number;
    calculationMethod: string;
    rateBps: number;
    fixedPaise: number;
    calculatedCommissionPaise: number;
    reversedAmountPaise: number;
    adjustmentDeltaPaise: number;
    netCommissionPaise: number;
    commissionTaxPaise: number;
    status: string;
    formulaSnapshot?: string;
    calculatedAt: Date;
    transactionReference: string;
  }>;
  taxBreakdown: {
    invoiceOutputGstPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    cessPaise: number;
    creditNoteTaxReversedPaise: number;
    debitNoteTaxAddedPaise: number;
    commissionTaxPaise: number;
    tdsWithheldPaise: number;
    tcsCollectedPaise: number;
    approvedAdjustmentsDeductionPaise: number;
    approvedAdjustmentsCreditPaise: number;
    flaggedReviewCount: number;
    rows: Array<Record<string, unknown>>;
    adjustments: Array<Record<string, unknown>>;
    note: string;
  };
}

export async function computeWholesalerFinanceSnapshot(
  wholesalerId: Types.ObjectId | string,
  filters: {
    range?: string;
    from?: string;
    to?: string;
    search?: string;
    retailerId?: string;
    transactionStatus?: string;
    paymentMethod?: string;
    settlementStatus?: string;
    orderId?: string;
    invoiceNumber?: string;
    referenceNumber?: string;
  } = {}
): Promise<FinanceComputationResult> {
  const wId = new Types.ObjectId(String(wholesalerId));
  const settings = await getOrCreateWholesalerFinanceSettings(wId);
  const win = buildFinanceDateWindow({ range: filters.range, from: filters.from, to: filters.to });

  const [
    wsDoc,
    ordersRaw,
    invoicesRaw,
    commTxnsRaw,
    settlementsRaw,
    payoutsRaw,
    creditRepaymentsRaw,
    taxAdjustmentsRaw,
    taxRecordsRaw,
    relDocs,
  ] = await Promise.all([
    Wholesaler.findById(wId).select('companyName gstin state').lean(),
    Order.find({ sellerType: 'wholesaler', sellerId: wId }).sort({ createdAt: -1 }).lean(),
    WholesaleInvoice.find({ wholesalerId: wId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).lean(),
    CommissionTransaction.find({ sellerId: wId }).sort({ createdAt: -1 }).lean(),
    Settlement.find({ sellerType: 'wholesaler', sellerId: wId }).sort({ createdAt: -1 }).lean(),
    WholesalePayout.find({ wholesalerId: wId }).sort({ createdAt: -1 }).lean(),
    SupplierCreditTransaction.find({
      wholesalerId: wId,
      type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] },
      transactionStatus: { $ne: 'rejected' },
    }).lean(),
    WholesalerTaxAdjustment.find({ wholesalerId: wId }).sort({ createdAt: -1 }).lean(),
    TaxRecord.find({ sellerType: 'wholesaler', sellerId: wId }).sort({ createdAt: -1 }).lean(),
    RetailerRelationship.find({ wholesalerId: wId }).select('buyerId businessName ownerName').lean(),
  ]);

  const orderIds = ordersRaw.map((o) => o._id);
  const [paymentsRaw, refundsRaw] = await Promise.all([
    orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [],
    orderIds.length ? Refund.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [],
  ]);

  const retailerNameMap = new Map<string, string>();
  for (const r of relDocs) {
    retailerNameMap.set(String(r.buyerId), r.businessName || r.ownerName || 'Retailer');
  }

  const invByOrder = new Map<string, (typeof invoicesRaw)[number]>();
  const cnTaxByOrder = new Map<string, number>();
  const dnTaxByOrder = new Map<string, number>();
  for (const inv of invoicesRaw) {
    const oid = inv.orderId ? String(inv.orderId) : '';
    if (inv.documentType === 'tax_invoice' && oid && !invByOrder.has(oid)) {
      invByOrder.set(oid, inv);
    } else if (inv.documentType === 'credit_note' && oid && inv.approvalStatus !== 'rejected') {
      cnTaxByOrder.set(oid, (cnTaxByOrder.get(oid) || 0) + (inv.taxPaise || 0));
    } else if (inv.documentType === 'debit_note' && oid) {
      dnTaxByOrder.set(oid, (dnTaxByOrder.get(oid) || 0) + (inv.taxPaise || 0));
    }
  }

  const commByOrder = new Map<string, (typeof commTxnsRaw)[number]>();
  for (const ct of commTxnsRaw) {
    if (ct.sourceOrderId && !commByOrder.has(String(ct.sourceOrderId))) {
      commByOrder.set(String(ct.sourceOrderId), ct);
    }
  }

  const paymentsByOrder = new Map<string, (typeof paymentsRaw)>();
  for (const p of paymentsRaw) {
    const oid = String(p.orderId);
    const list = paymentsByOrder.get(oid) || [];
    list.push(p);
    paymentsByOrder.set(oid, list);
  }

  const refundsByOrder = new Map<string, (typeof refundsRaw)>();
  for (const r of refundsRaw) {
    const oid = String(r.orderId);
    const list = refundsByOrder.get(oid) || [];
    list.push(r);
    refundsByOrder.set(oid, list);
  }

  const creditRepaidByOrder = new Map<string, number>();
  for (const cr of creditRepaymentsRaw) {
    if (cr.orderId) {
      creditRepaidByOrder.set(String(cr.orderId), (creditRepaidByOrder.get(String(cr.orderId)) || 0) + (cr.amountPaise || 0));
    }
  }

  const activeSettledOrLockedOrderIds = new Set<string>();
  for (const s of settlementsRaw) {
    if (!['reversed', 'cancelled', 'failed'].includes(s.status) && s.approvalStatus !== 'cancelled') {
      for (const oid of s.orderIds || []) activeSettledOrLockedOrderIds.add(String(oid));
    }
  }

  const searchLower = String(filters.search || '').trim().toLowerCase();
  const matchesFilters = (o: (typeof ordersRaw)[number], inv?: (typeof invoicesRaw)[number]) => {
    if (!inDateWindow(o.createdAt, win)) return false;
    if (filters.retailerId && String(o.buyerId) !== String(filters.retailerId)) return false;
    if (filters.orderId && String(o._id) !== String(filters.orderId) && !o.orderNumber.toLowerCase().includes(filters.orderId.toLowerCase())) {
      return false;
    }
    if (filters.invoiceNumber && !(inv?.invoiceNumber || '').toLowerCase().includes(filters.invoiceNumber.toLowerCase())) {
      return false;
    }
    if (filters.paymentMethod && filters.paymentMethod !== 'all' && o.paymentMode !== filters.paymentMethod) return false;
    if (filters.transactionStatus && filters.transactionStatus !== 'all' && o.paymentStatus !== filters.transactionStatus && o.status !== filters.transactionStatus) {
      return false;
    }
    if (searchLower) {
      const rName = (retailerNameMap.get(String(o.buyerId)) || o.deliveryAddress?.recipientName || '').toLowerCase();
      const invNum = (inv?.invoiceNumber || '').toLowerCase();
      if (!o.orderNumber.toLowerCase().includes(searchLower) && !rName.includes(searchLower) && !invNum.includes(searchLower)) {
        return false;
      }
    }
    return true;
  };

  const filteredOrders = ordersRaw.filter((o) => matchesFilters(o, invByOrder.get(String(o._id))));

  let totalOrdersValuePaise = 0;
  let grossRevenuePaise = 0;
  let unverifiedPaymentsExcludedPaise = 0;
  let creditSalesExcludedPaise = 0;

  let eligibleGrossAmountPaise = 0;
  let eligibleExTaxSalesPaise = 0;
  let eligibleInvoiceGstPaise = 0;
  let eligibleDeliveryPaise = 0;
  let refundAdjustmentsOnEligibleOrdersPaise = 0;
  const eligibleOrderIds: string[] = [];

  const revenueRows: OrderEligibilityBreakdown[] = [];

  for (const o of filteredOrders) {
    const oid = String(o._id);
    const inv = invByOrder.get(oid);
    const oPayments = paymentsByOrder.get(oid) || [];
    const oRefunds = refundsByOrder.get(oid) || [];
    const comm = commByOrder.get(oid);

    const verifiedGatewayPaid = oPayments
      .filter((p) => p.status === 'verified')
      .reduce((s, p) => s + (p.amountPaise || 0), 0);
    const creditRepaid = creditRepaidByOrder.get(oid) || 0;
    const isCancelledOrRejected = ['cancelled', 'rejected'].includes(o.status);
    const isFullyRefundedOrder = o.status === 'refunded';

    const confirmedRefundPaise = oRefunds
      .filter((r) => ['processed', 'successful'].includes(r.status))
      .reduce((s, r) => s + (r.amountPaise || 0), 0);

    const exTaxSales = Math.max(0, (o.subtotalPaise || 0) - (o.discountPaise || 0));
    const gstAmount = o.taxPaise || 0;
    const deliveryCharges = o.deliveryFeePaise || 0;

    if (!isCancelledOrRejected) {
      totalOrdersValuePaise += o.totalPaise || 0;
    }

    const qualifiesBasis =
      !isCancelledOrRejected &&
      !isFullyRefundedOrder &&
      (settings.accountingBasis === 'accepted_orders'
        ? !['pending', 'pending_acceptance'].includes(o.status)
        : settings.accountingBasis === 'invoiced_orders'
          ? Boolean(inv)
          : ['delivered', 'partially_delivered', 'closed'].includes(o.status));

    if (qualifiesBasis) {
      grossRevenuePaise += exTaxSales;
    }

    const isSupplierCredit = o.paymentMode === 'supplier_credit';
    const isCashCollected =
      verifiedGatewayPaid > 0 ||
      (!isSupplierCredit && o.paymentStatus === 'paid') ||
      (isSupplierCredit && creditRepaid >= o.totalPaise);

    if (!isCancelledOrRejected && !isCashCollected) {
      if (isSupplierCredit) {
        creditSalesExcludedPaise += Math.max(0, (o.totalPaise || 0) - creditRepaid);
      } else {
        unverifiedPaymentsExcludedPaise += o.totalPaise || 0;
      }
    }

    // Order is eligible for platform payout settlement only if delivered/recognized, not refunded/cancelled, AND paid via cash/gateway (not unpaid Udhaar!)
    const isEligibleForSettlement =
      qualifiesBasis && !isSupplierCredit && (verifiedGatewayPaid > 0 || o.paymentStatus === 'paid');

    const commAmount = comm ? comm.netCommissionPaise || 0 : isCancelledOrRejected ? 0 : o.platformFeePaise || 0;
    const commTax = settings.gstOnCommissionEnabled ? applyBps(commAmount, settings.commissionGstBps) : 0;
    const tds = settings.taxDeductionEnabled && settings.tdsRateBps > 0 ? applyBps(exTaxSales, settings.tdsRateBps) : 0;
    const tcs = settings.taxDeductionEnabled && settings.tcsRateBps > 0 ? applyBps(exTaxSales, settings.tcsRateBps) : 0;

    if (isEligibleForSettlement) {
      eligibleGrossAmountPaise += o.totalPaise || 0;
      eligibleExTaxSalesPaise += exTaxSales;
      eligibleInvoiceGstPaise += gstAmount;
      eligibleDeliveryPaise += deliveryCharges;
      // Only subtract partial/confirmed refunds here because fully refunded orders are ALREADY excluded from eligibleGrossAmountPaise!
      refundAdjustmentsOnEligibleOrdersPaise += Math.min(o.totalPaise || 0, confirmedRefundPaise);
      if (!activeSettledOrLockedOrderIds.has(oid)) {
        eligibleOrderIds.push(oid);
      }
    }

    const rowNet = Math.max(
      0,
      (o.totalPaise || 0) - commAmount - commTax - tds - tcs - Math.min(o.totalPaise || 0, confirmedRefundPaise)
    );

    revenueRows.push({
      orderId: oid,
      orderNumber: o.orderNumber,
      buyerId: String(o.buyerId),
      retailerName: retailerNameMap.get(String(o.buyerId)) || o.deliveryAddress?.recipientName || 'Retailer',
      orderDate: o.createdAt || new Date(),
      invoiceId: inv ? String(inv._id) : undefined,
      invoiceNumber: inv?.invoiceNumber,
      invoiceDate: inv?.sentAt || (inv as { createdAt?: Date } | undefined)?.createdAt,
      grossOrderValuePaise: o.totalPaise || 0,
      exTaxSalesPaise: exTaxSales,
      gstAmountPaise: gstAmount,
      discountPaise: o.discountPaise || 0,
      deliveryChargesPaise: deliveryCharges,
      refundsPaise: confirmedRefundPaise,
      orderStatus: o.status,
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      verifiedPaidPaise: verifiedGatewayPaid > 0 ? verifiedGatewayPaid : isCashCollected ? o.totalPaise || 0 : creditRepaid,
      isCashCollected,
      isSupplierCreditOrder: isSupplierCredit,
      isEligibleForSettlement,
      alreadySettled: activeSettledOrLockedOrderIds.has(oid),
      commissionPaise: commAmount,
      commissionTaxPaise: commTax,
      tdsPaise: tds,
      tcsPaise: tcs,
      otherDeductionsPaise: 0,
      netPayablePaise: isEligibleForSettlement ? rowNet : 0,
    });
  }

  // Commission calculations strictly from CommissionTransaction + unmatched active order commissions
  const orderIdSet = new Set(filteredOrders.map((o) => String(o._id)));
  const commissionRows: FinanceComputationResult['commissionRows'] = [];
  const seenCommOrderIds = new Set<string>();

  for (const ct of commTxnsRaw) {
    const oid = ct.sourceOrderId ? String(ct.sourceOrderId) : '';
    if (oid && orderIdSet.size > 0 && !orderIdSet.has(oid) && !inDateWindow(ct.createdAt, win)) continue;
    if (oid && filters.orderId && !ct.sourceOrderNumber.toLowerCase().includes(filters.orderId.toLowerCase())) continue;
    if (oid) seenCommOrderIds.add(oid);

    const ord = ordersRaw.find((o) => String(o._id) === oid);
    const commNet = ct.status === 'not_eligible' ? 0 : ct.netCommissionPaise || 0;
    const cTax = settings.gstOnCommissionEnabled ? applyBps(commNet, settings.commissionGstBps) : 0;

    commissionRows.push({
      _id: String(ct._id),
      commissionRef: ct.commissionRef,
      orderId: oid,
      orderNumber: ct.sourceOrderNumber,
      retailerName: ord ? retailerNameMap.get(String(ord.buyerId)) || ord.deliveryAddress?.recipientName || 'Retailer' : 'Retailer',
      grossOrderValuePaise: ord?.totalPaise || ct.eligibleBasePaise || 0,
      eligibleBasePaise: ct.eligibleBasePaise || 0,
      ruleCode: ct.ruleCode,
      ruleVersion: ct.ruleVersion || 1,
      calculationMethod: ct.calculationMethod,
      rateBps: ct.rateBps || 0,
      fixedPaise: ct.fixedPaise || 0,
      calculatedCommissionPaise: ct.calculatedCommissionPaise || 0,
      reversedAmountPaise: ct.reversedAmountPaise || 0,
      adjustmentDeltaPaise: ct.adjustmentDeltaPaise || 0,
      netCommissionPaise: commNet,
      commissionTaxPaise: cTax,
      status: ct.status,
      formulaSnapshot: ct.formulaSnapshot,
      calculatedAt: ct.createdAt || new Date(),
      transactionReference: ct.commissionRef,
    });
  }

  // Fallback for any eligible order that didn't emit a CommissionTransaction yet
  for (const row of revenueRows) {
    if (!seenCommOrderIds.has(row.orderId) && !['cancelled', 'rejected', 'refunded'].includes(row.orderStatus) && row.commissionPaise > 0) {
      commissionRows.push({
        _id: `ord-${row.orderId}`,
        commissionRef: `COMM-ORD-${row.orderNumber}`,
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        retailerName: row.retailerName,
        grossOrderValuePaise: row.grossOrderValuePaise,
        eligibleBasePaise: row.exTaxSalesPaise,
        ruleCode: 'ORDER_SNAPSHOT',
        ruleVersion: 1,
        calculationMethod: 'percentage',
        rateBps: row.exTaxSalesPaise > 0 ? Math.round((row.commissionPaise / row.exTaxSalesPaise) * 10000) : 0,
        fixedPaise: 0,
        calculatedCommissionPaise: row.commissionPaise,
        reversedAmountPaise: 0,
        adjustmentDeltaPaise: 0,
        netCommissionPaise: row.commissionPaise,
        commissionTaxPaise: row.commissionTaxPaise,
        status: ['delivered', 'closed'].includes(row.orderStatus) ? 'earned' : 'pending',
        formulaSnapshot: 'Derived from order snapshot',
        calculatedAt: row.orderDate,
        transactionReference: row.orderNumber,
      });
    }
  }

  // Totals across eligible orders vs all commissions
  const eligibleRowList = revenueRows.filter((r) => r.isEligibleForSettlement);
  const platformCommissionOnEligiblePaise = eligibleRowList.reduce((s, r) => s + r.commissionPaise, 0);
  const totalCommissionPaise = commissionRows
    .filter((c) => !['reversed', 'not_eligible'].includes(c.status))
    .reduce((s, c) => s + (c.netCommissionPaise || 0), 0);

  const commissionTaxOnEligiblePaise = eligibleRowList.reduce((s, r) => s + r.commissionTaxPaise, 0);
  const tdsDeductionsPaise = eligibleRowList.reduce((s, r) => s + r.tdsPaise, 0);
  const tcsDeductionsPaise = eligibleRowList.reduce((s, r) => s + r.tcsPaise, 0);

  const approvedAdj = taxAdjustmentsRaw.filter((a) => a.approvalStatus === 'approved' && inDateWindow(a.createdAt, win));
  const approvedAdjDeductionPaise = approvedAdj
    .filter((a) => a.direction === 'deduction')
    .reduce((s, a) => s + (a.amountPaise || 0), 0);
  const approvedAdjCreditPaise = approvedAdj
    .filter((a) => a.direction === 'credit_reversal')
    .reduce((s, a) => s + (a.amountPaise || 0), 0);

  const otherRateDeductionPaise =
    settings.otherDeductionRateBps > 0 ? applyBps(eligibleExTaxSalesPaise, settings.otherDeductionRateBps) : 0;
  const otherAuthorizedDeductionsPaise = approvedAdjDeductionPaise + otherRateDeductionPaise;
  const previousSettlementAdjustmentsPaise = approvedAdjCreditPaise;

  // Tax breakdown from Module 10 Invoices + Commission GST + Withheld TDS/TCS
  const periodInvoices = invoicesRaw.filter((inv) => inDateWindow(inv.sentAt || (inv as { createdAt?: Date }).createdAt, win));
  const taxInvs = periodInvoices.filter((i) => i.documentType === 'tax_invoice');
  const creditNotes = periodInvoices.filter((i) => i.documentType === 'credit_note');
  const debitNotes = periodInvoices.filter((i) => i.documentType === 'debit_note');

  let cgstPaise = taxInvs.reduce((s, i) => s + (i.cgstPaise || 0), 0);
  let sgstPaise = taxInvs.reduce((s, i) => s + (i.sgstPaise || 0), 0);
  let igstPaise = taxInvs.reduce((s, i) => s + (i.igstPaise || 0), 0);
  const cessPaise = taxInvs.reduce((s, i) => s + (i.cessPaise || 0), 0);
  const creditNoteTaxReversedPaise = creditNotes.reduce((s, i) => s + (i.taxPaise || 0), 0);
  const debitNoteTaxAddedPaise = debitNotes.reduce((s, i) => s + (i.taxPaise || 0), 0);

  // If orders exist without issued Tax Invoices yet, account order GST accurately from TaxRecord/Order
  let invoiceOutputGstPaise = Math.max(0, cgstPaise + sgstPaise + igstPaise + cessPaise - creditNoteTaxReversedPaise + debitNoteTaxAddedPaise);
  if (taxInvs.length === 0 && filteredOrders.length > 0) {
    invoiceOutputGstPaise = filteredOrders
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((s, o) => s + (o.taxPaise || 0), 0);
    if (taxRecordsRaw.length > 0) {
      cgstPaise = taxRecordsRaw.reduce((s, t) => s + (t.cgstPaise || 0), 0);
      sgstPaise = taxRecordsRaw.reduce((s, t) => s + (t.sgstPaise || 0), 0);
      igstPaise = taxRecordsRaw.reduce((s, t) => s + (t.igstPaise || 0), 0);
    }
  }

  const flaggedTaxRows: Array<Record<string, unknown>> = [];
  if (!wsDoc?.gstin && taxInvs.length > 0) {
    flaggedTaxRows.push({
      flagId: 'MISSING_SUPPLIER_GSTIN',
      severity: 'review_required',
      message: 'Tax invoices exist while supplier GSTIN is blank in Business Profile. Tax classification flagged for review.',
    });
  }
  for (const adj of taxAdjustmentsRaw.filter((a) => a.flaggedForReview)) {
    flaggedTaxRows.push({
      flagId: adj.adjustmentRef,
      severity: 'review_required',
      taxCategory: adj.taxCategory,
      orderNumber: adj.orderNumber,
      message: adj.flagReason || adj.reason,
    });
  }

  // Payments & Refunds aggregation (distinguishing verified collected cash vs pending/failed)
  const filteredPayments = paymentsRaw.filter((p) => {
    const pCreated = (p as { createdAt?: Date }).createdAt;
    if (!inDateWindow(pCreated, win)) return false;
    if (filters.paymentMethod && filters.paymentMethod !== 'all' && p.mode !== filters.paymentMethod) return false;
    return true;
  });
  const verifiedGatewayCashPaise = filteredPayments
    .filter((p) => p.status === 'verified')
    .reduce((s, p) => s + (p.amountPaise || 0), 0);
  const verifiedCreditRepaymentPaise = creditRepaymentsRaw
    .filter((cr) => inDateWindow((cr as { createdAt?: Date }).createdAt, win))
    .reduce((s, cr) => s + (cr.amountPaise || 0), 0);
  const totalPaymentsReceivedPaise = verifiedGatewayCashPaise + verifiedCreditRepaymentPaise;

  const failedPayments = filteredPayments.filter((p) => p.status === 'failed');
  const processingPayments = filteredPayments.filter((p) => ['initiated', 'pending'].includes(p.status));

  const filteredRefunds = refundsRaw.filter((r) => inDateWindow(r.createdAt, win));
  const completedRefundAmountPaise = filteredRefunds
    .filter((r) => ['processed', 'successful'].includes(r.status))
    .reduce((s, r) => s + (r.amountPaise || 0), 0);
  const pendingRefundAmountPaise = filteredRefunds
    .filter((r) => ['requested', 'under_review', 'approved', 'processing'].includes(r.status))
    .reduce((s, r) => s + (r.amountPaise || 0), 0);

  // Settlements & Payouts aggregation (period-filtered where date range provided; lifetime for available balance safety!)
  const filteredSettlements = settlementsRaw.filter((s) => inDateWindow(s.createdAt, win));
  const pendingSettlementPaise = filteredSettlements
    .filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status) && s.approvalStatus !== 'cancelled')
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
  const completedSettlementPaise = filteredSettlements
    .filter((s) => ['settled', 'reconciled'].includes(s.status))
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);

  const settledAllTimeNetPaise = settlementsRaw
    .filter((s) => !['reversed', 'cancelled', 'failed'].includes(s.status) && s.approvalStatus !== 'cancelled')
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);

  const completedPayouts = payoutsRaw.filter((p) => p.status === 'completed');
  const filteredPayouts = payoutsRaw.filter((p) => inDateWindow(p.createdAt, win));
  const totalPayoutsPaise = filteredPayouts
    .filter((p) => p.status === 'completed')
    .reduce((sum, p) => sum + (p.amountPaise || 0), 0);

  const lastCompletedPayout = completedPayouts[0];

  const netPayableTotalPaise = Math.max(
    0,
    eligibleGrossAmountPaise -
      platformCommissionOnEligiblePaise -
      commissionTaxOnEligiblePaise -
      tdsDeductionsPaise -
      tcsDeductionsPaise -
      otherAuthorizedDeductionsPaise -
      refundAdjustmentsOnEligibleOrdersPaise +
      previousSettlementAdjustmentsPaise
  );

  // Unbatched net payable from eligible orders not yet locked into an active Settlement batch
  const unbatchedEligibleRows = eligibleRowList.filter((r) => !r.alreadySettled);
  const unbatchedGross = unbatchedEligibleRows.reduce((s, r) => s + r.grossOrderValuePaise, 0);
  const unbatchedComm = unbatchedEligibleRows.reduce((s, r) => s + r.commissionPaise, 0);
  const unbatchedCommTax = unbatchedEligibleRows.reduce((s, r) => s + r.commissionTaxPaise, 0);
  const unbatchedTds = unbatchedEligibleRows.reduce((s, r) => s + r.tdsPaise, 0);
  const unbatchedTcs = unbatchedEligibleRows.reduce((s, r) => s + r.tcsPaise, 0);
  const unbatchedRefunds = unbatchedEligibleRows.reduce((s, r) => s + Math.min(r.grossOrderValuePaise, r.refundsPaise), 0);
  const availableForNewSettlementPaise = Math.max(
    0,
    unbatchedGross - unbatchedComm - unbatchedCommTax - unbatchedTds - unbatchedTcs - unbatchedRefunds
  );

  // Available Settlement Balance = Approved settlements ready for payout OR unbatched eligible balance
  const approvedAwaitingPayoutPaise = settlementsRaw
    .filter((s) => s.approvalStatus === 'approved' && !['settled', 'reconciled', 'reversed', 'cancelled'].includes(s.status))
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
  const activePayoutsReservedPaise = payoutsRaw
    .filter((p) => ['pending_approval', 'approved', 'initiated', 'processing', 'on_hold'].includes(p.status))
    .reduce((sum, p) => sum + (p.amountPaise || 0), 0);
  const availableSettlementBalancePaise = Math.max(
    0,
    approvedAwaitingPayoutPaise - activePayoutsReservedPaise + availableForNewSettlementPaise
  );

  const applicableTaxesTotalPaise = commissionTaxOnEligiblePaise + tdsDeductionsPaise + tcsDeductionsPaise;

  return {
    settings,
    win,
    kpis: {
      grossRevenuePaise,
      totalOrdersValuePaise,
      platformCommissionPaise: totalCommissionPaise,
      applicableTaxesPaise: applicableTaxesTotalPaise,
      invoiceOutputGstPaise,
      commissionTaxPaise: commissionTaxOnEligiblePaise,
      tdsDeductionsPaise,
      tcsDeductionsPaise,
      otherAuthorizedDeductionsPaise,
      netPayablePaise: netPayableTotalPaise,
      pendingSettlementPaise,
      completedSettlementPaise,
      refundAmountPaise: completedRefundAmountPaise,
      pendingRefundAmountPaise,
      totalPaymentsReceivedPaise,
      failedTransactionsCount: failedPayments.length,
      failedTransactionsPaise: failedPayments.reduce((s, p) => s + (p.amountPaise || 0), 0),
      processingTransactionsCount: processingPayments.length,
      processingTransactionsPaise: processingPayments.reduce((s, p) => s + (p.amountPaise || 0), 0),
      availableSettlementBalancePaise,
      totalPayoutsPaise,
      lastPayoutAmountPaise: lastCompletedPayout?.amountPaise || 0,
      lastPayoutDate: lastCompletedPayout?.completedAt || lastCompletedPayout?.createdAt || null,
      nextScheduledSettlementDate: settings.nextScheduledSettlementDate || null,
      unverifiedPaymentsExcludedPaise,
      creditSalesExcludedPaise,
    },
    netPayableBreakdown: {
      accountingBasis: settings.accountingBasis,
      eligibleGrossAmountPaise,
      eligibleExTaxSalesPaise,
      eligibleInvoiceGstPaise,
      eligibleDeliveryPaise,
      platformCommissionPaise: platformCommissionOnEligiblePaise,
      commissionTaxPaise: commissionTaxOnEligiblePaise,
      tdsDeductionsPaise,
      tcsDeductionsPaise,
      otherAuthorizedDeductionsPaise,
      refundAdjustmentsPaise: refundAdjustmentsOnEligibleOrdersPaise,
      previousSettlementAdjustmentsPaise,
      alreadySettledNetPaise: settledAllTimeNetPaise,
      netPayablePaise: netPayableTotalPaise,
      availableForNewSettlementPaise,
      eligibleOrderIds,
      doubleDeductionPrevented: true,
    },
    revenueRows,
    commissionRows,
    taxBreakdown: {
      invoiceOutputGstPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      cessPaise,
      creditNoteTaxReversedPaise,
      debitNoteTaxAddedPaise,
      commissionTaxPaise: commissionTaxOnEligiblePaise,
      tdsWithheldPaise: tdsDeductionsPaise,
      tcsCollectedPaise: tcsDeductionsPaise,
      approvedAdjustmentsDeductionPaise: approvedAdjDeductionPaise,
      approvedAdjustmentsCreditPaise: approvedAdjCreditPaise,
      flaggedReviewCount: flaggedTaxRows.length,
      rows: flaggedTaxRows,
      adjustments: taxAdjustmentsRaw as unknown as Array<Record<string, unknown>>,
      note: 'Invoice Output GST collected on supply is tracked separately as statutory tax liability and is not platform income.',
    },
  };
}

export async function buildConsolidatedWholesalerLedger(wholesalerId: Types.ObjectId | string) {
  const wId = new Types.ObjectId(String(wholesalerId));
  const [orders, invoices, payouts, settlements, creditTxns, finEntries, jrnEntries, commTxns] = await Promise.all([
    Order.find({ sellerType: 'wholesaler', sellerId: wId }).select('_id orderNumber').lean(),
    WholesaleInvoice.find({ wholesalerId: wId, documentType: { $in: ['tax_invoice', 'credit_note', 'debit_note'] } }).lean(),
    WholesalePayout.find({ wholesalerId: wId }).lean(),
    Settlement.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
    SupplierCreditTransaction.find({ wholesalerId: wId }).lean(),
    FinancialLedgerEntry.find({ $or: [{ wholesalerId: wId }, { accountId: String(wId) }] }).lean(),
    JournalEntry.find({ 'lines.sellerId': wId }).lean(),
    CommissionTransaction.find({ sellerId: wId }).lean(),
  ]);

  const orderIds = orders.map((o) => o._id);
  const orderNumMap = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
  const [payments, refunds] = await Promise.all([
    orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).lean() : [],
    orderIds.length ? Refund.find({ orderId: { $in: orderIds } }).lean() : [],
  ]);

  type RawEntry = {
    entryId: string;
    reference: string;
    orderId?: string;
    orderNumber?: string;
    invoiceNumber?: string;
    settlementId?: string;
    payoutId?: string;
    transactionType: string;
    debitPaise: number;
    creditPaise: number;
    date: Date;
    createdBy: string;
    sourceModule: string;
    remarks: string;
    status: string;
    isImmutable: boolean;
  };

  const rawList: RawEntry[] = [];
  const seenRefs = new Set<string>();

  const pushUnique = (e: RawEntry) => {
    if (seenRefs.has(e.entryId)) return;
    seenRefs.add(e.entryId);
    rawList.push(e);
  };

  for (const p of payments) {
    if (p.status !== 'verified') continue;
    pushUnique({
      entryId: `PAY-${p.paymentRef}`,
      reference: p.paymentRef,
      orderId: String(p.orderId),
      orderNumber: orderNumMap.get(String(p.orderId)) || '-',
      transactionType: 'payment_received',
      debitPaise: 0,
      creditPaise: p.amountPaise || 0,
      date: (p as { createdAt?: Date }).createdAt || new Date(),
      createdBy: 'Gateway / Verification',
      sourceModule: 'payment_transactions',
      remarks: `Verified ${p.mode.toUpperCase()} payment ${p.gatewayPaymentId || ''}`.trim(),
      status: p.status,
      isImmutable: true,
    });
  }

  for (const c of commTxns) {
    if (c.status === 'not_eligible' || c.netCommissionPaise <= 0) continue;
    pushUnique({
      entryId: `COMM-${c.commissionRef}`,
      reference: c.commissionRef,
      orderId: c.sourceOrderId ? String(c.sourceOrderId) : undefined,
      orderNumber: c.sourceOrderNumber,
      transactionType: 'platform_commission',
      debitPaise: c.netCommissionPaise || 0,
      creditPaise: 0,
      date: c.createdAt || new Date(),
      createdBy: `Rule ${c.ruleCode}`,
      sourceModule: 'commission_management',
      remarks: `Platform commission (${c.rateBps ? `${(c.rateBps / 100).toFixed(2)}%` : 'fixed'})`,
      status: c.status,
      isImmutable: true,
    });
  }

  for (const r of refunds) {
    if (!['processed', 'successful'].includes(r.status)) continue;
    pushUnique({
      entryId: `RFD-${r.refundRef}`,
      reference: r.refundRef,
      orderId: String(r.orderId),
      orderNumber: orderNumMap.get(String(r.orderId)) || '-',
      transactionType: 'refund',
      debitPaise: r.amountPaise || 0,
      creditPaise: 0,
      date: r.processedAt || r.createdAt || new Date(),
      createdBy: 'Refund Reconciliation',
      sourceModule: 'refund_management',
      remarks: r.reason || 'Verified refund payout',
      status: r.status,
      isImmutable: true,
    });
  }

  for (const cr of creditTxns) {
    const isCreditRepayment = ['repayment', 'partial_repayment', 'full_repayment', 'credit_adjustment', 'credit_note'].includes(cr.type);
    pushUnique({
      entryId: `CRD-${cr.transactionRef}`,
      reference: cr.transactionRef,
      orderId: cr.orderId ? String(cr.orderId) : undefined,
      orderNumber: cr.orderId ? orderNumMap.get(String(cr.orderId)) : undefined,
      invoiceNumber: cr.invoiceNumber,
      transactionType: cr.type,
      debitPaise: isCreditRepayment ? 0 : cr.amountPaise || 0,
      creditPaise: isCreditRepayment ? cr.amountPaise || 0 : 0,
      date: (cr as { createdAt?: Date }).createdAt || new Date(),
      createdBy: cr.createdByName || 'Retailer Credit Engine',
      sourceModule: 'retailer_credit',
      remarks: cr.notes || `Supplier credit ${cr.type}`,
      status: cr.transactionStatus || 'posted',
      isImmutable: true,
    });
  }

  for (const po of payouts) {
    if (po.status !== 'completed') continue;
    pushUnique({
      entryId: `PO-${po.payoutId}`,
      reference: po.utrNumber || po.payoutId,
      settlementId: String(po.settlementId),
      payoutId: po.payoutId,
      transactionType: 'payout',
      debitPaise: po.amountPaise || 0,
      creditPaise: 0,
      date: po.completedAt || po.createdAt || new Date(),
      createdBy: po.initiatedByName || 'Finance',
      sourceModule: 'payout_management',
      remarks: `Bank payout to ${po.bankAccountMasked} (UTR: ${po.utrNumber || 'Pending'})`,
      status: po.status,
      isImmutable: true,
    });
  }

  for (const fe of finEntries) {
    if (['payment', 'refund'].includes(fe.domain)) continue;
    pushUnique({
      entryId: `FLE-${fe.entryRef}`,
      reference: fe.referenceId || fe.entryRef,
      orderId: fe.orderId ? String(fe.orderId) : undefined,
      invoiceNumber: fe.invoiceNumber,
      settlementId: fe.settlementId ? String(fe.settlementId) : undefined,
      payoutId: fe.payoutId ? String(fe.payoutId) : undefined,
      transactionType: fe.domain,
      debitPaise: fe.debitPaise || 0,
      creditPaise: fe.creditPaise || 0,
      date: (fe as { createdAt?: Date }).createdAt || new Date(),
      createdBy: fe.createdByName || 'Financial Ledger',
      sourceModule: fe.sourceModule || 'financial_ledger',
      remarks: fe.description,
      status: 'posted',
      isImmutable: true,
    });
  }

  for (const inv of invoices) {
    if (inv.documentType === 'credit_note' && inv.approvalStatus !== 'rejected') {
      pushUnique({
        entryId: `CN-${inv.invoiceNumber}`,
        reference: inv.invoiceNumber,
        orderId: inv.orderId ? String(inv.orderId) : undefined,
        orderNumber: inv.orderNumber,
        invoiceNumber: inv.invoiceNumber,
        transactionType: 'credit_note',
        debitPaise: inv.totalPaise || 0,
        creditPaise: 0,
        date: inv.sentAt || (inv as { createdAt?: Date }).createdAt || new Date(),
        createdBy: 'Invoice & Tax Engine',
        sourceModule: 'invoice_tax',
        remarks: inv.reason || `Credit Note ${inv.invoiceNumber}`,
        status: inv.status,
        isImmutable: true,
      });
    } else if (inv.documentType === 'debit_note') {
      pushUnique({
        entryId: `DN-${inv.invoiceNumber}`,
        reference: inv.invoiceNumber,
        orderId: inv.orderId ? String(inv.orderId) : undefined,
        orderNumber: inv.orderNumber,
        invoiceNumber: inv.invoiceNumber,
        transactionType: 'debit_note',
        debitPaise: 0,
        creditPaise: inv.totalPaise || 0,
        date: inv.sentAt || (inv as { createdAt?: Date }).createdAt || new Date(),
        createdBy: 'Invoice & Tax Engine',
        sourceModule: 'invoice_tax',
        remarks: inv.reason || `Debit Note ${inv.invoiceNumber}`,
        status: inv.status,
        isImmutable: true,
      });
    }
  }

  rawList.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let runningBalancePaise = 0;
  const entriesWithBalance = rawList.map((e) => {
    runningBalancePaise += e.creditPaise - e.debitPaise;
    return {
      ...e,
      runningBalancePaise,
    };
  });

  return {
    entries: entriesWithBalance.reverse(), // newest first for UI, computed chronologically!
    reconciliation: {
      totalCreditsPaise: rawList.reduce((s, e) => s + e.creditPaise, 0),
      totalDebitsPaise: rawList.reduce((s, e) => s + e.debitPaise, 0),
      closingBalancePaise: runningBalancePaise,
      settlementBatchCount: settlements.length,
      journalEntryCount: jrnEntries.length,
      reconciledAt: new Date(),
    },
  };
}

export async function generateSettlementBatchForWholesaler(params: {
  wholesalerId: Types.ObjectId | string;
  actorId: Types.ObjectId;
  actorName: string;
  orderIds?: string[];
  idempotencyKey?: string;
  notes?: string;
}) {
  const wId = new Types.ObjectId(String(params.wholesalerId));
  if (params.idempotencyKey) {
    const dup = await Settlement.findOne({ idempotencyKey: params.idempotencyKey, sellerId: wId }).lean();
    if (dup) return { settlement: dup, deduplicated: true };
  }

  const snapshot = await computeWholesalerFinanceSnapshot(wId);
  let targetOrderIds = snapshot.netPayableBreakdown.eligibleOrderIds;
  if (params.orderIds?.length) {
    const requested = new Set(params.orderIds.map(String));
    targetOrderIds = targetOrderIds.filter((id) => requested.has(id));
  }

  if (targetOrderIds.length === 0) {
    throw new AppError(
      400,
      'No unsettled eligible cash-collected delivered B2B orders available for settlement calculation.',
      'NO_ELIGIBLE_ORDERS'
    );
  }

  // Re-verify concurrency lock right before insert: ensure zero overlap with active settlements
  const conflicting = await Settlement.findOne({
    sellerType: 'wholesaler',
    sellerId: wId,
    status: { $nin: ['reversed', 'cancelled', 'failed'] },
    approvalStatus: { $ne: 'cancelled' },
    orderIds: { $in: targetOrderIds.map((id) => new Types.ObjectId(id)) },
  }).lean();
  if (conflicting) {
    throw new AppError(
      409,
      `One or more selected orders are already included in settlement ${conflicting.settlementRef}.`,
      'CONCURRENT_SETTLEMENT_CONFLICT'
    );
  }

  const selectedSet = new Set(targetOrderIds);
  const selectedRows = snapshot.revenueRows.filter((r) => selectedSet.has(r.orderId));
  const grossPaise = selectedRows.reduce((s, r) => s + r.grossOrderValuePaise, 0);
  const platformFeePaise = selectedRows.reduce((s, r) => s + r.commissionPaise, 0);
  const commissionTaxPaise = selectedRows.reduce((s, r) => s + r.commissionTaxPaise, 0);
  const tdsPaise = selectedRows.reduce((s, r) => s + r.tdsPaise, 0);
  const tcsPaise = selectedRows.reduce((s, r) => s + r.tcsPaise, 0);
  const taxDeductionPaise = tdsPaise + tcsPaise;
  const refundDeductionPaise = selectedRows.reduce((s, r) => s + Math.min(r.grossOrderValuePaise, r.refundsPaise), 0);
  const netPayablePaise = Math.max(
    0,
    grossPaise - platformFeePaise - commissionTaxPaise - taxDeductionPaise - refundDeductionPaise
  );

  const primaryBank = await WholesalerBankAccount.findOne({ wholesalerId: wId, isPrimary: true, isActive: true }).lean();
  const minDate = selectedRows.reduce((m, r) => (new Date(r.orderDate) < m ? new Date(r.orderDate) : m), new Date());
  const maxDate = selectedRows.reduce((m, r) => (new Date(r.orderDate) > m ? new Date(r.orderDate) : m), minDate);
  const expectedSettlementDate = new Date(Date.now() + snapshot.settings.settlementCycleDays * 86400000);
  const newSettlementId = new Types.ObjectId();

  // Atomic per-order lock prevents concurrent settlement requests from double-batching the same order
  try {
    await WholesalerSettlementOrderLock.insertMany(
      targetOrderIds.map((id) => ({
        orderId: new Types.ObjectId(id),
        settlementId: newSettlementId,
        wholesalerId: wId,
      })),
      { ordered: true }
    );
  } catch (err) {
    await WholesalerSettlementOrderLock.deleteMany({ settlementId: newSettlementId });
    throw new AppError(
      409,
      'One or more selected orders were concurrently locked into another settlement batch.',
      'CONCURRENT_SETTLEMENT_CONFLICT'
    );
  }

  let settlement;
  try {
    settlement = await Settlement.create({
      _id: newSettlementId,
      settlementRef: generateRef('STL-WS'),
      sellerType: 'wholesaler',
      sellerId: wId,
      orderIds: targetOrderIds.map((id) => new Types.ObjectId(id)),
      grossPaise,
      platformFeePaise,
      commissionTaxPaise,
      chargesPaise: 0,
      taxDeductionPaise,
      otherDeductionsPaise: 0,
      priorAdjustmentPaise: 0,
      refundDeductionPaise,
      netPayablePaise,
      status: 'pending',
      approvalStatus: 'pending_approval',
      idempotencyKey: params.idempotencyKey,
      periodStart: minDate,
      periodEnd: maxDate,
      expectedSettlementDate,
      bankAccountId: primaryBank?._id,
      bankAccountMasked: primaryBank?.accountNumberMasked,
      payoutNotes: params.notes || '',
      calculationSnapshot: {
        accountingBasis: snapshot.settings.accountingBasis,
        orderCount: selectedRows.length,
        exTaxSalesPaise: selectedRows.reduce((s, r) => s + r.exTaxSalesPaise, 0),
        invoiceGstCollectedPaise: selectedRows.reduce((s, r) => s + r.gstAmountPaise, 0),
        tdsRateBps: snapshot.settings.tdsRateBps,
        tcsRateBps: snapshot.settings.tcsRateBps,
        commissionGstBps: snapshot.settings.commissionGstBps,
        doubleDeductionPrevented: true,
        calculatedAt: new Date().toISOString(),
      },
      history: [
        {
          status: 'pending_approval',
          actorId: params.actorId,
          actorName: params.actorName,
          notes: `Calculated from ${selectedRows.length} eligible order(s); net payable ₹${(netPayablePaise / 100).toFixed(2)}`,
          timestamp: new Date(),
        },
      ],
    });
  } catch (err) {
    await WholesalerSettlementOrderLock.deleteMany({ settlementId: newSettlementId });
    throw err;
  }

  await WholesalerFinanceSettings.updateOne(
    { wholesalerId: wId },
    { $set: { nextScheduledSettlementDate: expectedSettlementDate } }
  );

  return { settlement: settlement.toObject(), deduplicated: false };
}
