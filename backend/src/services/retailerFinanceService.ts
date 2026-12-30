import { Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { IShop, Shop } from '../models/Business.js';
import { CommissionReversal, CommissionTransaction } from '../models/CommissionManagement.js';
import { SupplierCreditRepayment } from '../models/CreditManagement.js';
import { CommissionRule } from '../models/Enterprise.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
} from '../models/Finance.js';
import { TaxRecord } from '../models/FinanceAccounting.js';
import { Order, PosBill } from '../models/Orders.js';
import {
  RetailerBankAccount,
  RetailerFinancialStatement,
  RetailerPayout,
  RetailerPayoutStatus,
  RetailerSettlementSettings,
} from '../models/RetailerErp.js';
import { User } from '../models/User.js';
import { decryptSensitive, generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildPdfBuffer, buildXlsxBuffer } from '../utils/reportExporters.js';
import { evaluateAndRecognizeOrderCommission } from './commissions.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { recordPayoutSettlementJournal } from './financeAccounting.js';
import { notificationService } from './notifications.js';

export type FinanceDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom'
  | 'all';

export function resolveFinanceDateWindow(
  preset?: string,
  startDate?: string,
  endDate?: string
): { from: Date; to: Date; preset: FinanceDatePreset; label: string } {
  const now = new Date();
  const istOffsetMs = 5.5 * 3600000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();
  const startOfDay = (yr: number, mo: number, dy: number) =>
    new Date(Date.UTC(yr, mo, dy) - istOffsetMs);
  const endOfDay = (yr: number, mo: number, dy: number) =>
    new Date(Date.UTC(yr, mo, dy, 23, 59, 59, 999) - istOffsetMs);

  switch (preset) {
    case 'today':
      return { preset: 'today', from: startOfDay(y, m, d), to: now, label: 'Today' };
    case 'yesterday':
      return {
        preset: 'yesterday',
        from: startOfDay(y, m, d - 1),
        to: endOfDay(y, m, d - 1),
        label: 'Yesterday',
      };
    case 'last_7_days':
      return {
        preset: 'last_7_days',
        from: new Date(startOfDay(y, m, d).getTime() - 6 * 86400000),
        to: now,
        label: 'Last 7 Days',
      };
    case 'last_30_days':
      return {
        preset: 'last_30_days',
        from: new Date(startOfDay(y, m, d).getTime() - 29 * 86400000),
        to: now,
        label: 'Last 30 Days',
      };
    case 'last_month': {
      const prevY = m === 0 ? y - 1 : y;
      const prevM = m === 0 ? 11 : m - 1;
      const from = startOfDay(prevY, prevM, 1);
      const to = new Date(startOfDay(y, m, 1).getTime() - 1);
      return { preset: 'last_month', from, to, label: 'Last Month' };
    }
    case 'this_year':
      return {
        preset: 'this_year',
        from: startOfDay(y, 0, 1),
        to: now,
        label: 'This Year',
      };
    case 'all':
      return {
        preset: 'all',
        from: new Date(Date.UTC(2020, 0, 1)),
        to: now,
        label: 'All Time',
      };
    case 'custom': {
      const parsedFrom = startDate ? new Date(startDate) : new Date(startOfDay(y, m, d).getTime() - 29 * 86400000);
      const parsedTo = endDate ? new Date(endDate) : now;
      if (Number.isNaN(parsedFrom.getTime()) || Number.isNaN(parsedTo.getTime())) {
        throw new AppError(400, 'Invalid custom date range');
      }
      if (parsedTo.getUTCHours() === 0 && parsedTo.getUTCMinutes() === 0 && endDate && endDate.length <= 10) {
        parsedTo.setUTCHours(23, 59, 59, 999);
      }
      return {
        preset: 'custom',
        from: parsedFrom,
        to: parsedTo,
        label: `${parsedFrom.toISOString().slice(0, 10)} to ${parsedTo.toISOString().slice(0, 10)}`,
      };
    }
    case 'this_month':
    default:
      return {
        preset: 'this_month',
        from: startOfDay(y, m, 1),
        to: now,
        label: 'This Month',
      };
  }
}

export async function emitRetailerFinanceEvent(
  eventType: DomainEventType,
  shopId: Types.ObjectId | string,
  payload: Record<string, unknown> = {}
) {
  await publishDomainEvent({
    eventType,
    aggregateType: 'RetailerFinance',
    aggregateId: String(shopId),
    payload: {
      shopId: String(shopId),
      ...payload,
    },
  });
}

export async function getOrCreateRetailerSettlementSettings(shop: IShop) {
  let settings = await RetailerSettlementSettings.findOne({ shopId: shop._id });
  if (!settings) {
    settings = await RetailerSettlementSettings.create({
      shopId: shop._id,
      gstin: shop.gstin || undefined,
      pan: shop.panNumber || undefined,
    });
  }
  return settings;
}

export function sanitizeBankAccountView(account: Record<string, unknown>) {
  const { accountNumberEncrypted: _omit, ...rest } = account;
  return {
    ...rest,
    _id: String(account._id || ''),
    accountNumberMasked: String(account.accountNumberMasked || '****'),
  };
}

/**
 * Lazily synchronizes legacy Shop.bankDetails into RetailerBankAccount if no normalized rows exist yet.
 */
export async function syncLegacyShopBankAccount(shop: IShop) {
  const existingCount = await RetailerBankAccount.countDocuments({ shopId: shop._id, isActive: true });
  if (existingCount === 0 && shop.bankDetails?.accountNumberEncrypted && shop.bankDetails?.ifscCode) {
    await RetailerBankAccount.create({
      shopId: shop._id,
      accountHolderName: shop.bankDetails.accountHolderName || shop.name,
      accountNumberEncrypted: shop.bankDetails.accountNumberEncrypted,
      accountNumberMasked: shop.bankDetails.accountNumberMasked || '****',
      bankName: shop.bankDetails.bankName || 'Unknown Bank',
      bankCode: shop.bankDetails.bankCode,
      branchName: shop.bankDetails.branchName,
      branchAddress: shop.bankDetails.branchAddress,
      bankCity: shop.bankDetails.bankCity,
      bankDistrict: shop.bankDetails.bankDistrict,
      bankState: shop.bankDetails.bankState,
      ifscCode: shop.bankDetails.ifscCode,
      micrCode: shop.bankDetails.micrCode,
      bankContact: shop.bankDetails.bankContact,
      upiId: shop.bankDetails.upiId,
      accountType: 'current',
      isPrimary: true,
      verificationStatus: shop.bankDetails.verificationStatus || 'pending_verification',
      verificationMethod: 'admin_manual',
      verificationNotes: shop.bankDetails.verificationNotes,
      verifiedBy: shop.bankDetails.verifiedBy,
      verifiedAt: shop.bankDetails.verifiedAt,
      isActive: true,
    });
  }
  const rows = await RetailerBankAccount.find({ shopId: shop._id, isActive: true })
    .select('-accountNumberEncrypted')
    .sort({ isPrimary: -1, createdAt: -1 })
    .lean();
  return rows.map((r) => sanitizeBankAccountView(r as unknown as Record<string, unknown>));
}

function getDateKeyIST(dt: Date): string {
  const ist = new Date(dt.getTime() + 5.5 * 3600000);
  return ist.toISOString().slice(0, 10);
}

function getWeekKeyIST(dt: Date): string {
  const ist = new Date(dt.getTime() + 5.5 * 3600000);
  const start = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  const day = start.getUTCDay() || 7;
  start.setUTCDate(start.getUTCDate() - day + 1);
  return start.toISOString().slice(0, 10);
}

function getMonthKeyIST(dt: Date): string {
  const ist = new Date(dt.getTime() + 5.5 * 3600000);
  return ist.toISOString().slice(0, 7);
}

function getYearKeyIST(dt: Date): string {
  const ist = new Date(dt.getTime() + 5.5 * 3600000);
  return String(ist.getUTCFullYear());
}

function computeCommissionForOrderList(
  orders: Array<{
    _id: Types.ObjectId;
    orderNumber: string;
    totalPaise: number;
    subtotalPaise: number;
    discountPaise: number;
    taxPaise: number;
    platformFeePaise: number;
    status: string;
    paymentStatus: string;
    paymentMode: string;
    createdAt?: Date;
  }>,
  commTxns: Array<{
    _id: Types.ObjectId;
    commissionRef: string;
    sourceOrderId?: Types.ObjectId;
    sourceOrderNumber: string;
    eligibleBasePaise: number;
    rateBps: number;
    fixedPaise: number;
    calculatedCommissionPaise: number;
    reversedAmountPaise: number;
    adjustmentDeltaPaise: number;
    netCommissionPaise: number;
    status: string;
    ruleCode: string;
    formulaSnapshot?: string;
    createdAt?: Date;
  }>,
  taxRecords: Array<{
    orderId?: Types.ObjectId;
    sourceType: string;
    totalTaxPaise: number;
  }>
) {
  const commByOrderId = new Map<string, typeof commTxns>();
  for (const ct of commTxns) {
    if (!ct.sourceOrderId) continue;
    const key = String(ct.sourceOrderId);
    const list = commByOrderId.get(key) || [];
    list.push(ct);
    commByOrderId.set(key, list);
  }

  const commTaxByOrderId = new Map<string, number>();
  for (const tr of taxRecords) {
    if (tr.sourceType === 'commission' && tr.orderId) {
      const key = String(tr.orderId);
      commTaxByOrderId.set(key, (commTaxByOrderId.get(key) || 0) + (tr.totalTaxPaise || 0));
    }
  }

  let totalCalculatedCommissionPaise = 0;
  let totalReversedCommissionPaise = 0;
  let totalNetCommissionPaise = 0;
  let totalCommissionTaxPaise = 0;

  const orderCommRows = orders.map((order) => {
    const linkedTxns = commByOrderId.get(String(order._id)) || [];
    const hasEngineTxns = linkedTxns.length > 0;
    const calculatedPaise = hasEngineTxns
      ? linkedTxns.reduce((s, c) => s + (c.calculatedCommissionPaise || 0), 0)
      : order.platformFeePaise || 0;
    const reversedPaise = hasEngineTxns
      ? linkedTxns.reduce((s, c) => s + (c.reversedAmountPaise || 0), 0)
      : order.status === 'cancelled' || order.status === 'refunded'
        ? order.platformFeePaise || 0
        : 0;
    const adjustmentPaise = hasEngineTxns
      ? linkedTxns.reduce((s, c) => s + (c.adjustmentDeltaPaise || 0), 0)
      : 0;
    const netPaise = hasEngineTxns
      ? linkedTxns.reduce((s, c) => s + (c.netCommissionPaise || 0), 0)
      : Math.max(0, calculatedPaise - reversedPaise);
    const commTaxPaise = commTaxByOrderId.get(String(order._id)) || 0;

    totalCalculatedCommissionPaise += calculatedPaise;
    totalReversedCommissionPaise += reversedPaise;
    totalNetCommissionPaise += netPaise;
    totalCommissionTaxPaise += commTaxPaise;

    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      orderStatus: order.status,
      paymentStatus: order.paymentStatus,
      orderTotalPaise: order.totalPaise,
      eligibleBasePaise: hasEngineTxns
        ? linkedTxns[0].eligibleBasePaise
        : Math.max(0, order.subtotalPaise - (order.discountPaise || 0)),
      rateBps: hasEngineTxns ? linkedTxns[0].rateBps : 0,
      ruleCode: hasEngineTxns ? linkedTxns.map((x) => x.ruleCode).join(', ') : 'ORDER_PLATFORM_FEE',
      calculatedCommissionPaise: calculatedPaise,
      reversedCommissionPaise: reversedPaise,
      adjustmentDeltaPaise: adjustmentPaise,
      netCommissionPaise: netPaise,
      commissionTaxPaise: commTaxPaise,
      netReceivableBeforeOrderTaxRefundPaise: order.totalPaise - netPaise - commTaxPaise,
      commissionStatus: hasEngineTxns ? linkedTxns[0].status : order.paymentStatus === 'paid' ? 'eligible' : 'pending',
    };
  });

  // Also add any standalone TaxRecord(sourceType='commission') without orderId
  const extraCommTaxPaise = taxRecords
    .filter((tr) => tr.sourceType === 'commission' && !tr.orderId)
    .reduce((s, tr) => s + (tr.totalTaxPaise || 0), 0);
  totalCommissionTaxPaise += extraCommTaxPaise;

  return {
    totalCalculatedCommissionPaise,
    totalReversedCommissionPaise,
    totalNetCommissionPaise,
    totalCommissionTaxPaise,
    orderCommRows,
  };
}

export async function getRetailerFinanceSnapshot(params: {
  shop: IShop;
  preset?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
  orderStatus?: string;
}) {
  const { shop, preset, startDate, endDate, paymentMethod, orderStatus } = params;
  const window = resolveFinanceDateWindow(preset, startDate, endDate);
  const settings = await getOrCreateRetailerSettlementSettings(shop);

  const b2cBaseQuery: Record<string, unknown> = {
    orderType: 'b2c',
    sellerType: 'shop',
    sellerId: shop._id,
    createdAt: { $gte: window.from, $lte: window.to },
  };
  if (paymentMethod && paymentMethod !== 'all') {
    b2cBaseQuery.paymentMode = paymentMethod;
  }
  if (orderStatus && orderStatus !== 'all') {
    b2cBaseQuery.status = orderStatus;
  }

  const posBaseQuery: Record<string, unknown> = {
    shopId: shop._id,
    createdAt: { $gte: window.from, $lte: window.to },
  };
  if (paymentMethod && paymentMethod !== 'all') {
    posBaseQuery.paymentMode = paymentMethod;
  }

  const [
    b2cOrdersAllInWindow,
    allB2cOrderIdsForShop,
    posBillsInWindow,
    commTxnsInWindow,
    commReversalsInWindow,
    taxRecordsInWindow,
    settlementsAll,
    payoutsAll,
    khataAccounts,
    bankAccounts,
  ] = await Promise.all([
    Order.find(b2cBaseQuery).sort({ createdAt: -1 }).lean(),
    Order.find({ orderType: 'b2c', sellerType: 'shop', sellerId: shop._id })
      .select('_id orderNumber')
      .lean(),
    settings.includePosInGrossSales ? PosBill.find(posBaseQuery).sort({ createdAt: -1 }).lean() : Promise.resolve([]),
    CommissionTransaction.find({
      sellerType: 'shop',
      sellerId: shop._id,
      transactionType: 'b2c',
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
    CommissionReversal.find({
      sellerType: 'shop',
      sellerId: shop._id,
      transactionType: 'b2c',
      approvalStatus: 'approved',
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
    TaxRecord.find({
      sellerId: shop._id,
      transactionType: { $in: ['b2c', 'platform'] },
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
    Settlement.find({ sellerType: 'shop', sellerId: shop._id }).sort({ createdAt: -1 }).lean(),
    RetailerPayout.find({ shopId: shop._id }).sort({ createdAt: -1 }).lean(),
    ShopkeeperCreditAccount.find({ shopId: shop._id }).select('outstandingPaise totalCreditGivenPaise').lean(),
    syncLegacyShopBankAccount(shop),
  ]);

  const b2cOrderIdsSet = allB2cOrderIdsForShop.map((o) => o._id);
  const b2cOrderNumberMap = new Map(allB2cOrderIdsForShop.map((o) => [String(o._id), o.orderNumber]));

  const refundsAll = b2cOrderIdsSet.length
    ? await Refund.find({ orderId: { $in: b2cOrderIdsSet } }).sort({ createdAt: -1 }).lean()
    : [];
  const refundsInWindow = refundsAll.filter((r) => {
    const dt = r.createdAt ? new Date(r.createdAt) : null;
    return dt ? dt >= window.from && dt <= window.to : false;
  });

  const eligibleOrders = b2cOrdersAllInWindow.filter(
    (o) => !['cancelled', 'rejected'].includes(o.status)
  );
  const deliveredPaidOrders = eligibleOrders.filter(
    (o) => ['delivered', 'received', 'partially_delivered'].includes(o.status) && o.paymentStatus === 'paid'
  );

  const onlineGrossSalesPaise = eligibleOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
  const onlineSubtotalPaise = eligibleOrders.reduce((s, o) => s + (o.subtotalPaise || 0), 0);
  const retailerDiscountsPaise = eligibleOrders.reduce((s, o) => s + (o.discountPaise || 0), 0);
  const posGrossSalesPaise = posBillsInWindow.reduce((s, b) => s + (b.totalPaise || 0), 0);
  const grossSalesPaise = onlineGrossSalesPaise + posGrossSalesPaise;
  const totalOrders = eligibleOrders.length + posBillsInWindow.length;

  const commAnalysis = computeCommissionForOrderList(
    eligibleOrders as unknown as Parameters<typeof computeCommissionForOrderList>[0],
    commTxnsInWindow as unknown as Parameters<typeof computeCommissionForOrderList>[1],
    taxRecordsInWindow as unknown as Parameters<typeof computeCommissionForOrderList>[2]
  );

  // Tax calculations from authentic Order, PosBill, TaxRecord & Settlement fields
  const orderTaxSummary = eligibleOrders.reduce(
    (acc, o) => {
      const orderTax = o.taxPaise || 0;
      const itemCgst = (o.items || []).reduce((s, i) => s + (i.cgstPaise || 0), 0);
      const itemSgst = (o.items || []).reduce((s, i) => s + (i.sgstPaise || 0), 0);
      const itemIgst = (o.items || []).reduce((s, i) => s + (i.igstPaise || 0), 0);
      const splitKnown = itemCgst + itemSgst + itemIgst > 0;
      acc.totalOrderTaxPaise += orderTax;
      if (splitKnown) {
        acc.cgstPaise += itemCgst;
        acc.sgstPaise += itemSgst;
        acc.igstPaise += itemIgst;
      } else {
        acc.cgstPaise += Math.floor(orderTax / 2);
        acc.sgstPaise += orderTax - Math.floor(orderTax / 2);
      }
      return acc;
    },
    { totalOrderTaxPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 }
  );
  const posTaxPaise = posBillsInWindow.reduce((s, b) => s + (b.taxPaise || 0), 0);
  const posHalf = Math.floor(posTaxPaise / 2);
  orderTaxSummary.totalOrderTaxPaise += posTaxPaise;
  orderTaxSummary.cgstPaise += posHalf;
  orderTaxSummary.sgstPaise += posTaxPaise - posHalf;

  const refundAdjustedTaxPaise = taxRecordsInWindow
    .filter((t) => t.sourceType === 'refund')
    .reduce((s, t) => s + (t.refundAdjustedTaxPaise || t.totalTaxPaise || 0), 0);

  const completedRefundsInWindow = refundsInWindow.filter((r) =>
    ['processed', 'successful'].includes(r.status)
  );
  const pendingRefundsInWindow = refundsInWindow.filter((r) =>
    ['requested', 'under_review', 'approved', 'processing'].includes(r.status)
  );
  const totalRefundsPaise = completedRefundsInWindow.reduce((s, r) => s + (r.amountPaise || 0), 0);

  const settlementsInWindow = settlementsAll.filter((s) => {
    const dt = s.createdAt ? new Date(s.createdAt) : null;
    return dt ? dt >= window.from && dt <= window.to : false;
  });
  const commissionTaxFromSettlements = settlementsInWindow.reduce(
    (s, stl) => s + (stl.commissionTaxPaise || 0),
    0
  );
  const commissionTaxPaise = Math.max(commAnalysis.totalCommissionTaxPaise, commissionTaxFromSettlements);
  const taxDeductionsPaise = settlementsInWindow.reduce((s, stl) => s + (stl.taxDeductionPaise || 0), 0);
  const priorAdjustmentsPaise = settlementsInWindow.reduce((s, stl) => s + (stl.priorAdjustmentPaise || 0), 0);

  const applicableGstTaxPaise = orderTaxSummary.totalOrderTaxPaise;
  const netEarningsPaise = Math.max(
    0,
    grossSalesPaise -
      commAnalysis.totalNetCommissionPaise -
      commissionTaxPaise -
      taxDeductionsPaise -
      totalRefundsPaise +
      priorAdjustmentsPaise
  );

  // Payout buckets across active Payouts & Unlinked Settlements
  const payoutsBySettlementId = new Map<string, typeof payoutsAll[number]>();
  for (const p of payoutsAll) {
    if (p.settlementId && ['pending', 'processing', 'paid', 'on_hold'].includes(p.status)) {
      payoutsBySettlementId.set(String(p.settlementId), p);
    }
  }

  const pendingPayoutPaise =
    payoutsAll.filter((p) => p.status === 'pending').reduce((s, p) => s + p.amountPaise, 0) +
    settlementsAll
      .filter((s) => s.status === 'pending' && !payoutsBySettlementId.has(String(s._id)))
      .reduce((s, stl) => s + (stl.netPayablePaise || 0), 0);

  const processingPayoutPaise =
    payoutsAll.filter((p) => p.status === 'processing').reduce((s, p) => s + p.amountPaise, 0) +
    settlementsAll
      .filter((s) => s.status === 'processing' && !payoutsBySettlementId.has(String(s._id)))
      .reduce((s, stl) => s + (stl.netPayablePaise || 0), 0);

  const completedPayoutPaise =
    payoutsAll.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amountPaise, 0) +
    settlementsAll
      .filter((s) => ['settled', 'reconciled'].includes(s.status) && !payoutsBySettlementId.has(String(s._id)))
      .reduce((s, stl) => s + (stl.netPayablePaise || 0), 0);

  const failedPayoutPaise = payoutsAll
    .filter((p) => p.status === 'failed')
    .reduce((s, p) => s + p.amountPaise, 0);

  const onHoldPayoutPaise =
    payoutsAll.filter((p) => p.status === 'on_hold').reduce((s, p) => s + p.amountPaise, 0) +
    settlementsAll
      .filter((s) => s.status === 'on_hold' && !payoutsBySettlementId.has(String(s._id)))
      .reduce((s, stl) => s + (stl.netPayablePaise || 0), 0);

  // Settled or in-payout order IDs across ALL settlements for this shop
  const settledOrderIds = new Set(
    settlementsAll.flatMap((s) => (s.orderIds || []).map((id) => String(id)))
  );
  const unsettledDeliveredOrders = await Order.find({
    orderType: 'b2c',
    sellerType: 'shop',
    sellerId: shop._id,
    status: { $in: ['delivered', 'received', 'partially_delivered'] },
    paymentStatus: 'paid',
  })
    .select('orderNumber totalPaise platformFeePaise taxPaise paymentMode createdAt')
    .lean();

  const eligibleUnsettledOrders = unsettledDeliveredOrders.filter(
    (o) => !settledOrderIds.has(String(o._id))
  );
  const unsettledEligibleNetPaise = eligibleUnsettledOrders.reduce(
    (s, o) => s + Math.max(0, (o.totalPaise || 0) - (o.platformFeePaise || 0)),
    0
  );
  const pendingSettlementBatchesPaise = settlementsAll
    .filter((s) => s.status === 'pending' && !payoutsBySettlementId.has(String(s._id)))
    .reduce((s, stl) => s + (stl.netPayablePaise || 0), 0);
  const availableForSettlementPaise = unsettledEligibleNetPaise + pendingSettlementBatchesPaise;

  const totalOutstandingReceivablesPaise = khataAccounts.reduce(
    (s, a) => s + (a.outstandingPaise || 0),
    0
  );

  // 9 Chart Datasets
  const dailyMap = new Map<string, { grossPaise: number; commissionPaise: number; taxPaise: number; refundPaise: number; orders: number }>();
  const weeklyMap = new Map<string, { grossPaise: number; commissionPaise: number; netPaise: number; orders: number }>();
  const monthlyMap = new Map<string, { grossPaise: number; commissionPaise: number; taxPaise: number; netPaise: number; orders: number }>();
  const yearlyMap = new Map<string, { grossPaise: number; netPaise: number; orders: number }>();
  const paymentMethodMap = new Map<string, { method: string; amountPaise: number; count: number }>();

  const ensureDaily = (k: string) => {
    if (!dailyMap.has(k)) dailyMap.set(k, { grossPaise: 0, commissionPaise: 0, taxPaise: 0, refundPaise: 0, orders: 0 });
    return dailyMap.get(k)!;
  };
  const ensureWeekly = (k: string) => {
    if (!weeklyMap.has(k)) weeklyMap.set(k, { grossPaise: 0, commissionPaise: 0, netPaise: 0, orders: 0 });
    return weeklyMap.get(k)!;
  };
  const ensureMonthly = (k: string) => {
    if (!monthlyMap.has(k)) monthlyMap.set(k, { grossPaise: 0, commissionPaise: 0, taxPaise: 0, netPaise: 0, orders: 0 });
    return monthlyMap.get(k)!;
  };
  const ensureYearly = (k: string) => {
    if (!yearlyMap.has(k)) yearlyMap.set(k, { grossPaise: 0, netPaise: 0, orders: 0 });
    return yearlyMap.get(k)!;
  };

  for (const row of commAnalysis.orderCommRows) {
    const dt = row.orderDate ? new Date(row.orderDate) : new Date();
    const o = eligibleOrders.find((x) => String(x._id) === row.orderId);
    const oTax = o?.taxPaise || 0;
    const netRow = Math.max(0, row.orderTotalPaise - row.netCommissionPaise - row.commissionTaxPaise);

    const dBucket = ensureDaily(getDateKeyIST(dt));
    dBucket.grossPaise += row.orderTotalPaise;
    dBucket.commissionPaise += row.netCommissionPaise;
    dBucket.taxPaise += oTax;
    dBucket.orders += 1;

    const wBucket = ensureWeekly(getWeekKeyIST(dt));
    wBucket.grossPaise += row.orderTotalPaise;
    wBucket.commissionPaise += row.netCommissionPaise;
    wBucket.netPaise += netRow;
    wBucket.orders += 1;

    const mBucket = ensureMonthly(getMonthKeyIST(dt));
    mBucket.grossPaise += row.orderTotalPaise;
    mBucket.commissionPaise += row.netCommissionPaise;
    mBucket.taxPaise += oTax;
    mBucket.netPaise += netRow;
    mBucket.orders += 1;

    const yBucket = ensureYearly(getYearKeyIST(dt));
    yBucket.grossPaise += row.orderTotalPaise;
    yBucket.netPaise += netRow;
    yBucket.orders += 1;

    const method = o?.paymentMode || 'unknown';
    const pm = paymentMethodMap.get(method) || { method, amountPaise: 0, count: 0 };
    pm.amountPaise += row.orderTotalPaise;
    pm.count += 1;
    paymentMethodMap.set(method, pm);
  }

  for (const bill of posBillsInWindow) {
    const dt = (bill as unknown as { createdAt?: Date }).createdAt ? new Date((bill as unknown as { createdAt: Date }).createdAt) : new Date();
    const dBucket = ensureDaily(getDateKeyIST(dt));
    dBucket.grossPaise += bill.totalPaise || 0;
    dBucket.taxPaise += bill.taxPaise || 0;
    dBucket.orders += 1;

    const wBucket = ensureWeekly(getWeekKeyIST(dt));
    wBucket.grossPaise += bill.totalPaise || 0;
    wBucket.netPaise += bill.totalPaise || 0;
    wBucket.orders += 1;

    const mBucket = ensureMonthly(getMonthKeyIST(dt));
    mBucket.grossPaise += bill.totalPaise || 0;
    mBucket.taxPaise += bill.taxPaise || 0;
    mBucket.netPaise += bill.totalPaise || 0;
    mBucket.orders += 1;

    const yBucket = ensureYearly(getYearKeyIST(dt));
    yBucket.grossPaise += bill.totalPaise || 0;
    yBucket.netPaise += bill.totalPaise || 0;
    yBucket.orders += 1;

    const method = `pos_${bill.paymentMode}`;
    const pm = paymentMethodMap.get(method) || { method, amountPaise: 0, count: 0 };
    pm.amountPaise += bill.totalPaise || 0;
    pm.count += 1;
    paymentMethodMap.set(method, pm);
  }

  const refundTrendMap = new Map<string, { period: string; amountPaise: number; count: number }>();
  for (const ref of completedRefundsInWindow) {
    const dt = ref.createdAt ? new Date(ref.createdAt) : new Date();
    const dKey = getDateKeyIST(dt);
    ensureDaily(dKey).refundPaise += ref.amountPaise || 0;
    const rt = refundTrendMap.get(dKey) || { period: dKey, amountPaise: 0, count: 0 };
    rt.amountPaise += ref.amountPaise || 0;
    rt.count += 1;
    refundTrendMap.set(dKey, rt);
  }

  const payoutChartMap = new Map<string, { period: string; paidPaise: number; pendingPaise: number; processingPaise: number; failedPaise: number; onHoldPaise: number }>();
  for (const p of payoutsAll) {
    const dt = p.paidAt || p.createdAt || new Date();
    const mKey = getMonthKeyIST(new Date(dt));
    const entry = payoutChartMap.get(mKey) || { period: mKey, paidPaise: 0, pendingPaise: 0, processingPaise: 0, failedPaise: 0, onHoldPaise: 0 };
    if (p.status === 'paid') entry.paidPaise += p.amountPaise;
    else if (p.status === 'pending') entry.pendingPaise += p.amountPaise;
    else if (p.status === 'processing') entry.processingPaise += p.amountPaise;
    else if (p.status === 'failed') entry.failedPaise += p.amountPaise;
    else if (p.status === 'on_hold') entry.onHoldPaise += p.amountPaise;
    payoutChartMap.set(mKey, entry);
  }

  const commByRuleMap = new Map<string, { ruleCode: string; calculatedPaise: number; reversedPaise: number; netPaise: number; orderCount: number }>();
  for (const row of commAnalysis.orderCommRows) {
    const c = commByRuleMap.get(row.ruleCode) || {
      ruleCode: row.ruleCode,
      calculatedPaise: 0,
      reversedPaise: 0,
      netPaise: 0,
      orderCount: 0,
    };
    c.calculatedPaise += row.calculatedCommissionPaise;
    c.reversedPaise += row.reversedCommissionPaise;
    c.netPaise += row.netCommissionPaise;
    c.orderCount += 1;
    commByRuleMap.set(row.ruleCode, c);
  }

  const dailySales = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      ...val,
      netPaise: Math.max(0, val.grossPaise - val.commissionPaise - val.refundPaise),
    }));

  const weeklySales = Array.from(weeklyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, val]) => ({ weekStart, ...val }));

  const monthlySales = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, val]) => ({ month, ...val }));

  const yearlySales = Array.from(yearlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, val]) => ({ year, ...val }));

  const grossVsNetEarnings = dailySales.map((d) => ({
    period: d.date,
    grossPaise: d.grossPaise,
    netPaise: d.netPaise,
    commissionPaise: d.commissionPaise,
    refundPaise: d.refundPaise,
  }));

  const primaryBank = bankAccounts.find((b) => (b as { isPrimary?: boolean }).isPrimary) || bankAccounts[0] || null;

  return {
    window: {
      preset: window.preset,
      label: window.label,
      from: window.from.toISOString(),
      to: window.to.toISOString(),
    },
    kpis: {
      grossSalesPaise,
      onlineGrossSalesPaise,
      posGrossSalesPaise,
      totalOrders,
      onlineOrdersCount: eligibleOrders.length,
      posBillsCount: posBillsInWindow.length,
      deliveredPaidOrdersCount: deliveredPaidOrders.length,
      platformCommissionPaise: commAnalysis.totalNetCommissionPaise,
      calculatedCommissionPaise: commAnalysis.totalCalculatedCommissionPaise,
      reversedCommissionPaise: commAnalysis.totalReversedCommissionPaise,
      commissionTaxPaise,
      applicableGstTaxPaise,
      cgstPaise: orderTaxSummary.cgstPaise,
      sgstPaise: orderTaxSummary.sgstPaise,
      igstPaise: orderTaxSummary.igstPaise,
      refundAdjustedTaxPaise,
      taxDeductionsPaise,
      priorAdjustmentsPaise,
      retailerDiscountsPaise,
      onlineSubtotalPaise,
      totalRefundsPaise,
      pendingRefundsPaise: pendingRefundsInWindow.reduce((s, r) => s + (r.amountPaise || 0), 0),
      completedRefundCount: completedRefundsInWindow.length,
      netEarningsPaise,
      pendingPayoutPaise,
      processingPayoutPaise,
      completedPayoutPaise,
      failedPayoutPaise,
      onHoldPayoutPaise,
      availableForSettlementPaise,
      unsettledEligibleNetPaise,
      unsettledEligibleOrdersCount: eligibleUnsettledOrders.length,
      totalOutstandingReceivablesPaise,
    },
    charts: {
      dailySales,
      weeklySales,
      monthlySales,
      yearlySales,
      grossVsNetEarnings,
      commissionBreakdown: Array.from(commByRuleMap.values()),
      payoutHistoryChart: Array.from(payoutChartMap.values()).sort((a, b) => a.period.localeCompare(b.period)),
      refundTrends: Array.from(refundTrendMap.values()).sort((a, b) => a.period.localeCompare(b.period)),
      paymentMethodBreakdown: Array.from(paymentMethodMap.values()),
    },
    records: {
      orderCommissionRows: commAnalysis.orderCommRows,
      commissionReversals: commReversalsInWindow,
      taxRecords: taxRecordsInWindow,
      settlements: settlementsAll,
      payouts: payoutsAll,
      refunds: refundsInWindow.map((r) => ({
        ...r,
        orderNumber: b2cOrderNumberMap.get(String(r.orderId)) || 'N/A',
      })),
      eligibleUnsettledOrders,
      bankAccounts,
      primaryBank,
    },
    settings,
  };
}

export async function getCategorizedRetailerPayments(params: {
  shop: IShop;
  category?: string;
  preset?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  method?: string;
  search?: string;
}) {
  const { shop, category = 'all', preset, startDate, endDate, status, method, search } = params;
  const window = resolveFinanceDateWindow(preset, startDate, endDate);
  const dateFilter = { createdAt: { $gte: window.from, $lte: window.to } };

  const [b2cOrders, b2bOrders, posBills, creditRepayments, payouts, ledgerEntries] = await Promise.all([
    Order.find({ orderType: 'b2c', sellerType: 'shop', sellerId: shop._id, ...dateFilter })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
    Order.find({ orderType: 'b2b', buyerId: shop.ownerId, ...dateFilter })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
    PosBill.find({ shopId: shop._id, ...dateFilter }).sort({ createdAt: -1 }).limit(200).lean(),
    SupplierCreditRepayment.find({ buyerId: shop.ownerId, ...dateFilter })
      .sort({ createdAt: -1 })
      .limit(150)
      .lean(),
    RetailerPayout.find({ shopId: shop._id, ...dateFilter }).sort({ createdAt: -1 }).limit(150).lean(),
    FinancialLedgerEntry.find({ accountId: String(shop._id), ...dateFilter })
      .sort({ createdAt: -1 })
      .limit(150)
      .lean(),
  ]);

  const b2cOrderIds = b2cOrders.map((o) => o._id);
  const [b2cPayments, b2cRefunds] = await Promise.all([
    b2cOrderIds.length
      ? Payment.find({ orderId: { $in: b2cOrderIds } }).sort({ createdAt: -1 }).lean()
      : Promise.resolve([]),
    b2cOrderIds.length
      ? Refund.find({ orderId: { $in: b2cOrderIds } }).sort({ createdAt: -1 }).lean()
      : Promise.resolve([]),
  ]);

  const paymentByOrderId = new Map(b2cPayments.map((p) => [String(p.orderId), p]));
  const b2cOrderMap = new Map(b2cOrders.map((o) => [String(o._id), o]));

  const transactions: Array<{
    id: string;
    ref: string;
    category:
      | 'b2c_customer_payment'
      | 'b2b_wholesaler_payment'
      | 'wholesaler_credit_repayment'
      | 'retailer_payout'
      | 'customer_refund'
      | 'adjustment';
    direction: 'inflow' | 'outflow' | 'settlement';
    orderOrEntityRef: string;
    paymentMethod: string;
    amountPaise: number;
    status: string;
    referenceNumber: string;
    description: string;
    timestamp: Date;
  }> = [];

  for (const o of b2cOrders) {
    const pay = paymentByOrderId.get(String(o._id));
    transactions.push({
      id: `b2c_${String(o._id)}`,
      ref: pay?.paymentRef || o.orderNumber,
      category: 'b2c_customer_payment',
      direction: 'inflow',
      orderOrEntityRef: o.orderNumber,
      paymentMethod: pay?.mode || o.paymentMode,
      amountPaise: pay?.amountPaise || o.totalPaise,
      status: pay?.status || o.paymentStatus,
      referenceNumber: pay?.gatewayPaymentId || pay?.paymentRef || o.orderNumber,
      description: `B2C customer order payment (${o.orderNumber})`,
      timestamp: (pay as unknown as { createdAt?: Date })?.createdAt || o.createdAt || new Date(),
    });
  }

  for (const bill of posBills) {
    transactions.push({
      id: `pos_${String(bill._id)}`,
      ref: bill.billNumber,
      category: 'b2c_customer_payment',
      direction: 'inflow',
      orderOrEntityRef: bill.billNumber,
      paymentMethod: `pos_${bill.paymentMode}`,
      amountPaise: bill.totalPaise,
      status: 'verified',
      referenceNumber: bill.billNumber,
      description: `POS counter sale (${bill.billNumber})`,
      timestamp: (bill as unknown as { createdAt?: Date }).createdAt || new Date(),
    });
  }

  for (const o of b2bOrders) {
    transactions.push({
      id: `b2b_${String(o._id)}`,
      ref: o.orderNumber,
      category: 'b2b_wholesaler_payment',
      direction: 'outflow',
      orderOrEntityRef: o.orderNumber,
      paymentMethod: o.paymentMode,
      amountPaise: o.totalPaise,
      status: o.paymentStatus,
      referenceNumber: o.invoiceNumber || o.orderNumber,
      description: `B2B wholesale purchase payment (${o.orderNumber})`,
      timestamp: o.createdAt || new Date(),
    });
  }

  for (const rep of creditRepayments) {
    transactions.push({
      id: `rep_${String(rep._id)}`,
      ref: rep.repaymentNumber,
      category: 'wholesaler_credit_repayment',
      direction: 'outflow',
      orderOrEntityRef: rep.invoiceNumber || rep.repaymentNumber,
      paymentMethod: rep.paymentMethod || 'bank_transfer',
      amountPaise: rep.amountPaidPaise,
      status: rep.verificationStatus,
      referenceNumber: rep.paymentReference || rep.repaymentNumber,
      description: `Wholesaler credit repayment (${rep.repaymentNumber})`,
      timestamp: (rep as unknown as { createdAt?: Date }).createdAt || new Date(),
    });
  }

  for (const p of payouts) {
    transactions.push({
      id: `pay_${String(p._id)}`,
      ref: p.payoutId,
      category: 'retailer_payout',
      direction: 'settlement',
      orderOrEntityRef: p.settlementRef,
      paymentMethod: p.payoutMethod,
      amountPaise: p.amountPaise,
      status: p.status,
      referenceNumber: p.utrNumber || p.providerReference || p.payoutId,
      description: `Retailer bank settlement payout (${p.payoutId})`,
      timestamp: p.paidAt || p.createdAt || new Date(),
    });
  }

  for (const r of b2cRefunds) {
    const linked = b2cOrderMap.get(String(r.orderId));
    transactions.push({
      id: `ref_${String(r._id)}`,
      ref: r.refundRef,
      category: 'customer_refund',
      direction: 'outflow',
      orderOrEntityRef: linked?.orderNumber || r.refundRef,
      paymentMethod: r.paymentMethod || 'original_source',
      amountPaise: r.amountPaise,
      status: r.status,
      referenceNumber: r.gatewayRefundId || r.refundRef,
      description: `Customer refund (${r.reason})`,
      timestamp: r.createdAt || new Date(),
    });
  }

  for (const l of ledgerEntries) {
    if (['manual_adjustment', 'commission', 'tax'].includes(l.domain)) {
      transactions.push({
        id: `adj_${String(l._id)}`,
        ref: l.entryRef,
        category: 'adjustment',
        direction: l.creditPaise >= l.debitPaise ? 'inflow' : 'outflow',
        orderOrEntityRef: l.referenceId,
        paymentMethod: 'ledger_entry',
        amountPaise: Math.max(l.creditPaise, l.debitPaise),
        status: 'posted',
        referenceNumber: l.entryRef,
        description: l.description,
        timestamp: (l as unknown as { createdAt?: Date }).createdAt || new Date(),
      });
    }
  }

  const filtered = transactions
    .filter((t) => (category === 'all' ? true : t.category === category))
    .filter((t) => (!status || status === 'all' ? true : t.status === status))
    .filter((t) => (!method || method === 'all' ? true : t.paymentMethod === method))
    .filter((t) => {
      if (!search?.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        t.ref.toLowerCase().includes(q) ||
        t.orderOrEntityRef.toLowerCase().includes(q) ||
        t.referenceNumber.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const summary = {
    b2cInflowPaise: transactions
      .filter((t) => t.category === 'b2c_customer_payment')
      .reduce((s, t) => s + t.amountPaise, 0),
    b2bOutflowPaise: transactions
      .filter((t) => t.category === 'b2b_wholesaler_payment' || t.category === 'wholesaler_credit_repayment')
      .reduce((s, t) => s + t.amountPaise, 0),
    payoutsPaise: transactions
      .filter((t) => t.category === 'retailer_payout' && t.status === 'paid')
      .reduce((s, t) => s + t.amountPaise, 0),
    refundsPaise: transactions
      .filter((t) => t.category === 'customer_refund' && ['processed', 'successful'].includes(t.status))
      .reduce((s, t) => s + t.amountPaise, 0),
  };

  return { window, transactions: filtered, summary };
}

/**
 * Generates or selects an eligible pending settlement for a retailer and creates an idempotent RetailerPayout request.
 * Never allows a retailer to self-approve or mark a payout as paid.
 */
export async function requestRetailerPayout(params: {
  shop: IShop;
  actorId: Types.ObjectId;
  actorName: string;
  settlementId?: string;
  bankAccountId?: string;
  payoutMethod?: 'bank_transfer' | 'imps' | 'neft' | 'rtgs' | 'upi';
  idempotencyKey?: string;
  notes?: string;
}) {
  const { shop, actorId, actorName, settlementId, bankAccountId, payoutMethod, idempotencyKey, notes } = params;
  const settings = await getOrCreateRetailerSettlementSettings(shop);

  if (idempotencyKey) {
    const existingByIdem = await RetailerPayout.findOne({ shopId: shop._id, idempotencyKey });
    if (existingByIdem) {
      return { payout: existingByIdem, idempotent: true };
    }
  }

  await syncLegacyShopBankAccount(shop);
  const bankQuery: Record<string, unknown> = { shopId: shop._id, isActive: true };
  if (bankAccountId && Types.ObjectId.isValid(bankAccountId)) {
    bankQuery._id = new Types.ObjectId(bankAccountId);
  }
  const bankAccounts = await RetailerBankAccount.find(bankQuery)
    .sort({ isPrimary: -1, createdAt: -1 })
    .lean();
  const selectedBank = bankAccounts[0];

  if (!selectedBank) {
    throw new AppError(400, 'Please add a settlement bank account before requesting a payout.', 'BANK_DETAILS_REQUIRED');
  }
  if (settings.requireBankVerificationBeforePayout && selectedBank.verificationStatus !== 'verified') {
    throw new AppError(
      400,
      'Your selected bank account must be verified before payouts can be requested.',
      'BANK_VERIFICATION_REQUIRED'
    );
  }

  let targetSettlement = settlementId && Types.ObjectId.isValid(settlementId)
    ? await Settlement.findOne({ _id: settlementId, sellerType: 'shop', sellerId: shop._id })
    : await Settlement.findOne({ sellerType: 'shop', sellerId: shop._id, status: 'pending' }).sort({ createdAt: 1 });

  if (!targetSettlement) {
    const existingSettledOrderIds = new Set(
      (await Settlement.find({ sellerType: 'shop', sellerId: shop._id }).select('orderIds').lean()).flatMap((s) =>
        (s.orderIds || []).map((id) => String(id))
      )
    );
    const deliveredOrders = (
      await Order.find({
        orderType: 'b2c',
        sellerType: 'shop',
        sellerId: shop._id,
        status: { $in: ['delivered', 'received', 'partially_delivered'] },
        paymentStatus: 'paid',
      }).lean()
    ).filter((o) => !existingSettledOrderIds.has(String(o._id)));

    if (deliveredOrders.length === 0) {
      throw new AppError(400, 'No eligible delivered & paid B2C orders or pending settlements available for payout.', 'NO_ELIGIBLE_EARNINGS');
    }

    const grossPaise = deliveredOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const platformFeePaise = deliveredOrders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const orderIds = deliveredOrders.map((o) => o._id);

    // Deduct unprocessed verified refunds against those orders if not already deducted
    const verifiedRefunds = await Refund.find({
      orderId: { $in: orderIds },
      status: { $in: ['processed', 'successful'] },
    }).lean();
    const refundDeductionPaise = verifiedRefunds.reduce((s, r) => s + (r.amountPaise || 0), 0);
    const netPayablePaise = Math.max(0, grossPaise - platformFeePaise - refundDeductionPaise);

    if (netPayablePaise < (settings.minimumPayoutThresholdPaise || 100)) {
      throw new AppError(
        400,
        `Available balance is below minimum payout threshold of Rs. ${(settings.minimumPayoutThresholdPaise / 100).toFixed(2)}.`,
        'BELOW_MIN_THRESHOLD'
      );
    }

    targetSettlement = await Settlement.create({
      settlementRef: generateRef('STL'),
      sellerType: 'shop',
      sellerId: shop._id,
      orderIds,
      grossPaise,
      platformFeePaise,
      commissionTaxPaise: 0,
      taxDeductionPaise: 0,
      refundDeductionPaise,
      netPayablePaise,
      status: 'pending',
      bankAccountMasked: selectedBank.accountNumberMasked,
      payoutNotes: notes || 'Generated for retailer payout request',
      history: [
        {
          status: 'pending',
          actorId,
          actorName,
          notes: 'Settlement batch generated for retailer payout',
          timestamp: new Date(),
        },
      ],
    });
  }

  const activeExistingPayout = await RetailerPayout.findOne({
    settlementId: targetSettlement._id,
    status: { $in: ['pending', 'processing', 'paid', 'on_hold'] },
  });
  if (activeExistingPayout) {
    if (idempotencyKey && activeExistingPayout.idempotencyKey === idempotencyKey) {
      return { payout: activeExistingPayout, idempotent: true };
    }
    throw new AppError(409, `A ${activeExistingPayout.status} payout already exists for settlement ${targetSettlement.settlementRef}.`, 'DUPLICATE_PAYOUT');
  }

  if (targetSettlement.netPayablePaise <= 0) {
    throw new AppError(400, 'Settlement net payable amount must be positive to initiate a payout.', 'ZERO_PAYABLE');
  }
  if (targetSettlement.netPayablePaise < (settings.minimumPayoutThresholdPaise || 100)) {
    throw new AppError(
      400,
      `Settlement net payable is below minimum threshold of Rs. ${(settings.minimumPayoutThresholdPaise / 100).toFixed(2)}.`,
      'BELOW_MIN_THRESHOLD'
    );
  }

  const payout = await RetailerPayout.create({
    payoutId: generateRef('RPY'),
    idempotencyKey: idempotencyKey || generateRef('IDEM'),
    shopId: shop._id,
    settlementId: targetSettlement._id,
    settlementIds: [targetSettlement._id],
    settlementRef: targetSettlement.settlementRef,
    bankAccountId: selectedBank._id,
    bankAccountMasked: selectedBank.accountNumberMasked,
    beneficiaryName: selectedBank.accountHolderName,
    bankName: selectedBank.bankName,
    ifscCode: selectedBank.ifscCode,
    upiId: selectedBank.upiId,
    grossPaise: targetSettlement.grossPaise,
    commissionPaise: targetSettlement.platformFeePaise || 0,
    commissionTaxPaise: targetSettlement.commissionTaxPaise || 0,
    taxDeductionPaise: targetSettlement.taxDeductionPaise || 0,
    refundDeductionPaise: targetSettlement.refundDeductionPaise || 0,
    amountPaise: targetSettlement.netPayablePaise,
    payoutMethod: payoutMethod || settings.preferredPayoutMethod || 'bank_transfer',
    providerMode: process.env.RAZORPAYX_KEY_ID ? 'gateway_payout' : 'manual_settlement',
    status: 'pending',
    requestedBy: actorId,
    requestedByName: actorName,
    notes: notes?.trim() || 'Payout requested by retailer',
    history: [
      {
        status: 'pending',
        actorId,
        actorName,
        notes: 'Payout requested; awaiting platform verification & transfer',
        timestamp: new Date(),
      },
    ],
  });

  await emitRetailerFinanceEvent('finance:payout-created', shop._id, {
    payoutId: payout.payoutId,
    settlementRef: payout.settlementRef,
    amountPaise: payout.amountPaise,
    status: payout.status,
  });

  await notificationService.dispatch({
    userId: shop.ownerId,
    event: 'PAYOUT_REQUESTED',
    title: 'Payout Request Submitted',
    message: `Payout ${payout.payoutId} for Rs. ${(payout.amountPaise / 100).toFixed(2)} is pending settlement processing.`,
    category: 'payments',
    metadata: { payoutId: payout.payoutId, settlementRef: payout.settlementRef },
  });

  return { payout, idempotent: false };
}

/**
 * Authorized Admin/Finance transition for RetailerPayout lifecycle.
 * Strictly enforces valid transitions:
 * - pending -> processing | on_hold | failed
 * - processing -> paid (with required UTR / gateway ref) | failed | on_hold
 * - on_hold -> pending
 * - failed -> pending
 */
export async function transitionRetailerPayoutStatus(params: {
  payoutId: string;
  targetStatus: RetailerPayoutStatus;
  actorId: Types.ObjectId;
  actorName: string;
  utrNumber?: string;
  providerReference?: string;
  reason?: string;
  notes?: string;
}) {
  const { payoutId, targetStatus, actorId, actorName, utrNumber, providerReference, reason, notes } = params;
  const query = Types.ObjectId.isValid(payoutId)
    ? { _id: new Types.ObjectId(payoutId) }
    : { payoutId };
  const payout = await RetailerPayout.findOne(query);
  if (!payout) throw new AppError(404, 'Retailer payout not found', 'PAYOUT_NOT_FOUND');

  const current = payout.status;
  const allowed: Record<RetailerPayoutStatus, RetailerPayoutStatus[]> = {
    pending: ['processing', 'on_hold', 'failed'],
    processing: ['paid', 'failed', 'on_hold'],
    on_hold: ['pending'],
    failed: ['pending'],
    paid: [],
  };

  if (current === targetStatus) {
    return { payout, idempotent: true };
  }
  if (!allowed[current].includes(targetStatus)) {
    throw new AppError(
      400,
      `Invalid payout status transition from "${current}" to "${targetStatus}".`,
      'INVALID_PAYOUT_TRANSITION'
    );
  }
  if (targetStatus === 'paid' && (!utrNumber || utrNumber.trim().length < 4)) {
    throw new AppError(400, 'Verified UTR or bank reference number (min 4 chars) is required to mark payout as Paid.', 'UTR_REQUIRED');
  }
  if ((targetStatus === 'on_hold' || targetStatus === 'failed') && (!reason || reason.trim().length < 3)) {
    throw new AppError(400, `A clear reason is required when marking payout as ${targetStatus}.`, 'REASON_REQUIRED');
  }

  const settlement = payout.settlementId ? await Settlement.findById(payout.settlementId) : null;

  await withTransactionOrFallback(async (session) => {
    payout.status = targetStatus;
    payout.processedBy = actorId;
    payout.processedByName = actorName;
    payout.processedAt = new Date();
    if (providerReference) payout.providerReference = providerReference.trim();

    if (targetStatus === 'paid') {
      payout.utrNumber = utrNumber!.trim();
      payout.paidAt = new Date();
      payout.holdReason = undefined;
      payout.failureReason = undefined;
    } else if (targetStatus === 'on_hold') {
      payout.holdReason = reason!.trim();
    } else if (targetStatus === 'failed') {
      payout.failureReason = reason!.trim();
    } else if (targetStatus === 'pending' && current === 'failed') {
      payout.retryCount = (payout.retryCount || 0) + 1;
      payout.failureReason = undefined;
    } else if (targetStatus === 'pending' && current === 'on_hold') {
      payout.holdReason = undefined;
    }

    payout.history.push({
      status: targetStatus,
      actorId,
      actorName,
      notes: notes || reason || (utrNumber ? `UTR: ${utrNumber.trim()}` : `Status updated to ${targetStatus}`),
      timestamp: new Date(),
    });
    await payout.save({ session: session ?? undefined });

    if (settlement) {
      if (targetStatus === 'processing') settlement.status = 'processing';
      else if (targetStatus === 'on_hold') {
        settlement.status = 'on_hold';
        settlement.holdReason = reason!.trim();
        settlement.holdPlacedBy = actorId;
        settlement.holdPlacedAt = new Date();
      } else if (targetStatus === 'pending') {
        settlement.status = 'pending';
        if (current === 'on_hold') settlement.releasedAt = new Date();
      } else if (targetStatus === 'failed') {
        settlement.status = 'failed';
        settlement.failureReason = reason!.trim();
        settlement.retryCount = (settlement.retryCount || 0) + 1;
      } else if (targetStatus === 'paid') {
        settlement.status = 'settled';
        settlement.utrNumber = utrNumber!.trim();
        settlement.settledAt = new Date();
        settlement.approvalStatus = 'completed';
      }
      settlement.history = settlement.history || [];
      settlement.history.push({
        status: settlement.status,
        actorId,
        actorName,
        notes: `Payout ${payout.payoutId} -> ${targetStatus}`,
        timestamp: new Date(),
      });
      await settlement.save({ session: session ?? undefined });
    }
  });

  if (targetStatus === 'paid' && settlement) {
    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'payout',
      accountId: String(payout.shopId),
      settlementId: settlement._id,
      sourceModule: 'retailer_finance',
      createdBy: actorId,
      createdByName: actorName,
      debitPaise: payout.amountPaise,
      creditPaise: 0,
      referenceType: 'RetailerPayout',
      referenceId: payout.payoutId,
      description: `Retailer payout ${payout.payoutId} settled via ${payout.payoutMethod} UTR ${payout.utrNumber}`,
    });

    for (const oid of settlement.orderIds || []) {
      await evaluateAndRecognizeOrderCommission({
        orderId: oid,
        eventType: 'payment_settled',
        actorId,
        actorName,
        idempotencyKey: `${String(oid)}:payment_settled:${settlement.settlementRef}`,
      });
    }

    await recordPayoutSettlementJournal({
      settlementId: settlement._id,
      actorId,
      actorName,
    });
  }

  const shop = await Shop.findById(payout.shopId).select('ownerId').lean();
  await emitRetailerFinanceEvent('finance:payout-updated', payout.shopId, {
    payoutId: payout.payoutId,
    status: payout.status,
    utrNumber: payout.utrNumber,
    amountPaise: payout.amountPaise,
  });
  await emitRetailerFinanceEvent('finance:earnings-updated', payout.shopId, { payoutId: payout.payoutId });
  await emitRetailerFinanceEvent('finance:reconciliation-updated', payout.shopId, { payoutId: payout.payoutId });

  if (shop?.ownerId) {
    await notificationService.dispatch({
      userId: shop.ownerId,
      event: 'PAYOUT_STATUS_UPDATED',
      title: `Payout ${targetStatus === 'paid' ? 'Paid' : targetStatus.replace('_', ' ')}`,
      message:
        targetStatus === 'paid'
          ? `Payout ${payout.payoutId} (Rs. ${(payout.amountPaise / 100).toFixed(2)}) settled with UTR ${payout.utrNumber}.`
          : `Payout ${payout.payoutId} status updated to ${targetStatus}${reason ? `: ${reason}` : ''}.`,
      category: 'payments',
      metadata: { payoutId: payout.payoutId, status: targetStatus, utrNumber: payout.utrNumber },
    });
  }

  return { payout, idempotent: false };
}

/**
 * Computes financial reconciliation across orders, commissions, refunds, settlements, payouts, and ledger entries.
 */
export async function computeRetailerReconciliation(shop: IShop, preset?: string, startDate?: string, endDate?: string) {
  const snapshot = await getRetailerFinanceSnapshot({ shop, preset: preset || 'all', startDate, endDate });
  const { kpis, records } = snapshot;

  const expectedSettledOrPayablePaise = Math.max(
    0,
    kpis.grossSalesPaise -
      kpis.posGrossSalesPaise - // POS counter cash/UPI collected directly by shop
      kpis.platformCommissionPaise -
      kpis.commissionTaxPaise -
      kpis.totalRefundsPaise
  );

  const settledTotalPaise = kpis.completedPayoutPaise;
  const inFlightPayoutPaise = kpis.pendingPayoutPaise + kpis.processingPayoutPaise + kpis.onHoldPayoutPaise;
  const accountedSettlementTotalPaise =
    settledTotalPaise + inFlightPayoutPaise + kpis.unsettledEligibleNetPaise;

  const ledgerEntries = await FinancialLedgerEntry.find({ accountId: String(shop._id) }).lean();
  const ledgerDebitsPaise = ledgerEntries.reduce((s, l) => s + (l.debitPaise || 0), 0);
  const ledgerCreditsPaise = ledgerEntries.reduce((s, l) => s + (l.creditPaise || 0), 0);

  const checks: Array<{
    checkCode: string;
    label: string;
    expectedPaise: number;
    actualPaise: number;
    variancePaise: number;
    status: 'matched' | 'attention_required';
    details: string;
  }> = [
    {
      checkCode: 'ONLINE_EARNINGS_VS_SETTLEMENTS',
      label: 'Online B2C Net Earnings vs Settled + Pending Payouts',
      expectedPaise: expectedSettledOrPayablePaise,
      actualPaise: accountedSettlementTotalPaise,
      variancePaise: expectedSettledOrPayablePaise - accountedSettlementTotalPaise,
      status:
        Math.abs(expectedSettledOrPayablePaise - accountedSettlementTotalPaise) <= 100
          ? 'matched'
          : 'attention_required',
      details: 'Includes undelivered / unpaid COD or awaiting settlement orders when non-zero.',
    },
    {
      checkCode: 'PAYOUT_VS_SETTLEMENT_RECORDS',
      label: 'Settled Batches vs Completed Payouts',
      expectedPaise: records.settlements
        .filter((s) => ['settled', 'reconciled'].includes(s.status))
        .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0),
      actualPaise: kpis.completedPayoutPaise,
      variancePaise:
        records.settlements
          .filter((s) => ['settled', 'reconciled'].includes(s.status))
          .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0) - kpis.completedPayoutPaise,
      status: 'matched',
      details: 'Every paid settlement corresponds cleanly to verified bank/UTR payout.',
    },
    {
      checkCode: 'UNSETTLED_DELIVERED_ORDERS',
      label: 'Delivered Paid B2C Orders Pending Settlement Batch',
      expectedPaise: 0,
      actualPaise: kpis.unsettledEligibleNetPaise,
      variancePaise: kpis.unsettledEligibleNetPaise,
      status: kpis.unsettledEligibleOrdersCount === 0 ? 'matched' : 'attention_required',
      details: `${kpis.unsettledEligibleOrdersCount} delivered paid order(s) ready for next settlement cycle.`,
    },
  ];

  // Mark settlement mismatch if needed
  checks[1].status = checks[1].variancePaise === 0 ? 'matched' : 'attention_required';

  const hasAttention = checks.some((c) => c.status === 'attention_required');

  return {
    window: snapshot.window,
    reconciliationStatus: hasAttention ? 'attention_required' : 'reconciled',
    summary: {
      expectedOnlineNetPaise: expectedSettledOrPayablePaise,
      accountedSettlementTotalPaise,
      settledTotalPaise,
      inFlightPayoutPaise,
      unsettledEligibleNetPaise: kpis.unsettledEligibleNetPaise,
      failedPayoutPaise: kpis.failedPayoutPaise,
      ledgerDebitsPaise,
      ledgerCreditsPaise,
    },
    checks,
  };
}

export async function generateRetailerStatementExport(params: {
  shop: IShop;
  actorId: Types.ObjectId;
  actorName: string;
  statementType:
    | 'sales'
    | 'commission'
    | 'tax_gst'
    | 'payout'
    | 'refund'
    | 'reconciliation'
    | 'monthly_summary'
    | 'annual_financial'
    | 'full_ledger';
  format: 'pdf' | 'xlsx' | 'csv';
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { shop, actorId, actorName, statementType, format, preset, startDate, endDate } = params;
  const snapshot = await getRetailerFinanceSnapshot({ shop, preset, startDate, endDate });
  const { kpis, records, window } = snapshot;

  let headers: string[] = [];
  let rows: Array<Array<string | number>> = [];
  let title = `Retailer ${statementType.replace(/_/g, ' ').toUpperCase()} Statement`;

  if (statementType === 'sales' || statementType === 'monthly_summary' || statementType === 'annual_financial') {
    headers = ['Order / Ref', 'Date', 'Payment Mode', 'Status', 'Order Total (INR)', 'Commission (INR)', 'Net (INR)'];
    rows = records.orderCommissionRows.map((r) => [
      r.orderNumber,
      r.orderDate ? new Date(r.orderDate).toISOString().slice(0, 10) : '',
      r.paymentStatus,
      r.orderStatus,
      (r.orderTotalPaise / 100).toFixed(2),
      (r.netCommissionPaise / 100).toFixed(2),
      ((r.orderTotalPaise - r.netCommissionPaise - r.commissionTaxPaise) / 100).toFixed(2),
    ]);
  } else if (statementType === 'commission') {
    headers = ['Order Ref', 'Rule Code', 'Base (INR)', 'Calculated (INR)', 'Reversed (INR)', 'Net Commission (INR)', 'Comm Tax (INR)', 'Status'];
    rows = records.orderCommissionRows.map((r) => [
      r.orderNumber,
      r.ruleCode,
      (r.eligibleBasePaise / 100).toFixed(2),
      (r.calculatedCommissionPaise / 100).toFixed(2),
      (r.reversedCommissionPaise / 100).toFixed(2),
      (r.netCommissionPaise / 100).toFixed(2),
      (r.commissionTaxPaise / 100).toFixed(2),
      r.commissionStatus,
    ]);
  } else if (statementType === 'tax_gst') {
    headers = ['Tax Ref', 'Source', 'Order Number', 'Taxable (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total Tax (INR)', 'Status'];
    rows = records.taxRecords.map((t) => [
      t.taxRef,
      t.sourceType,
      t.orderNumber || '',
      ((t.taxableValuePaise || 0) / 100).toFixed(2),
      ((t.cgstPaise || 0) / 100).toFixed(2),
      ((t.sgstPaise || 0) / 100).toFixed(2),
      ((t.igstPaise || 0) / 100).toFixed(2),
      ((t.totalTaxPaise || 0) / 100).toFixed(2),
      t.reconciliationStatus,
    ]);
  } else if (statementType === 'payout') {
    headers = ['Payout ID', 'Settlement Ref', 'Bank / Masked', 'Method', 'Amount (INR)', 'Status', 'UTR / Ref', 'Date'];
    rows = records.payouts.map((p) => [
      p.payoutId,
      p.settlementRef,
      `${p.bankName} (${p.bankAccountMasked})`,
      p.payoutMethod,
      (p.amountPaise / 100).toFixed(2),
      p.status,
      p.utrNumber || p.providerReference || 'Pending',
      p.paidAt ? new Date(p.paidAt).toISOString().slice(0, 10) : p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
    ]);
  } else if (statementType === 'refund') {
    headers = ['Refund Ref', 'Order Number', 'Category', 'Amount (INR)', 'Status', 'Reason', 'Date'];
    rows = records.refunds.map((r) => [
      r.refundRef,
      r.orderNumber,
      r.refundCategory || 'full_refund',
      ((r.amountPaise || 0) / 100).toFixed(2),
      r.status,
      r.reason,
      r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '',
    ]);
  } else if (statementType === 'reconciliation') {
    const recon = await computeRetailerReconciliation(shop, preset, startDate, endDate);
    headers = ['Check Code', 'Reconciliation Item', 'Expected (INR)', 'Actual (INR)', 'Variance (INR)', 'Status'];
    rows = recon.checks.map((c) => [
      c.checkCode,
      c.label,
      (c.expectedPaise / 100).toFixed(2),
      (c.actualPaise / 100).toFixed(2),
      (c.variancePaise / 100).toFixed(2),
      c.status,
    ]);
  } else {
    // full_ledger
    const payments = await getCategorizedRetailerPayments({ shop, preset, startDate, endDate });
    headers = ['Ref', 'Category', 'Direction', 'Entity Ref', 'Method', 'Amount (INR)', 'Status', 'Reference'];
    rows = payments.transactions.map((t) => [
      t.ref,
      t.category,
      t.direction,
      t.orderOrEntityRef,
      t.paymentMethod,
      (t.amountPaise / 100).toFixed(2),
      t.status,
      t.referenceNumber,
    ]);
  }

  const summaryItems = [
    { label: 'Store Name', value: shop.name },
    { label: 'Gross Sales', value: `INR ${(kpis.grossSalesPaise / 100).toFixed(2)}` },
    { label: 'Platform Commission', value: `INR ${(kpis.platformCommissionPaise / 100).toFixed(2)}` },
    { label: 'Commission Tax + GST', value: `INR ${((kpis.commissionTaxPaise + kpis.applicableGstTaxPaise) / 100).toFixed(2)}` },
    { label: 'Total Refunds', value: `INR ${(kpis.totalRefundsPaise / 100).toFixed(2)}` },
    { label: 'Net Earnings', value: `INR ${(kpis.netEarningsPaise / 100).toFixed(2)}` },
    { label: 'Completed Payouts', value: `INR ${(kpis.completedPayoutPaise / 100).toFixed(2)}` },
    { label: 'Pending Payouts', value: `INR ${(kpis.pendingPayoutPaise / 100).toFixed(2)}` },
  ];

  const statementRecord = await RetailerFinancialStatement.create({
    statementRef: generateRef('RFS'),
    shopId: shop._id,
    statementType,
    format,
    datePreset: window.preset,
    periodStart: new Date(window.from),
    periodEnd: new Date(window.to),
    rowCount: rows.length,
    totalGrossPaise: kpis.grossSalesPaise,
    totalCommissionPaise: kpis.platformCommissionPaise,
    totalTaxPaise: kpis.applicableGstTaxPaise + kpis.commissionTaxPaise,
    totalRefundPaise: kpis.totalRefundsPaise,
    totalNetEarningsPaise: kpis.netEarningsPaise,
    totalPayoutPaise: kpis.completedPayoutPaise,
    generatedBy: actorId,
    generatedByName: actorName,
  });

  await emitRetailerFinanceEvent('finance:statement-generated', shop._id, {
    statementRef: statementRecord.statementRef,
    statementType,
    format,
    rowCount: rows.length,
  });

  let buffer: Buffer;
  let contentType: string;
  let extension: string;

  if (format === 'xlsx') {
    buffer = await buildXlsxBuffer({
      title,
      summaryRows: summaryItems.map((s) => [s.label, s.value]),
      headers,
      rows,
    });
    contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    extension = 'xlsx';
  } else if (format === 'csv') {
    const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
    buffer = Buffer.from(lines.join('\n'), 'utf8');
    contentType = 'text/csv; charset=utf-8';
    extension = 'csv';
  } else {
    buffer = await buildPdfBuffer({
      title,
      category: 'Retailer Finance & Settlement',
      dateRangeLabel: window.label,
      appliedFiltersLabel: `Shop: ${shop.name} | Type: ${statementType}`,
      generatedAt: new Date().toISOString(),
      summaryItems: summaryItems.map((s) => [s.label, s.value]),
      headers,
      rows,
    });
    contentType = 'application/pdf';
    extension = 'pdf';
  }

  return {
    statementRecord,
    buffer,
    contentType,
    filename: `${statementRecord.statementRef}_${statementType}.${extension}`,
  };
}

/**
 * Helper used only for internal masked display audit verification tests or admin verification checks without ever returning full account numbers to UI.
 */
export async function adminVerifyRetailerBankAccount(params: {
  shopId: string;
  bankAccountId?: string;
  status: 'verified' | 'rejected';
  notes?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const shop = await Shop.findById(params.shopId);
  if (!shop) throw new AppError(404, 'Retailer shop not found');
  await syncLegacyShopBankAccount(shop);

  const bankQuery: Record<string, unknown> = { shopId: shop._id, isActive: true };
  if (params.bankAccountId && Types.ObjectId.isValid(params.bankAccountId)) {
    bankQuery._id = new Types.ObjectId(params.bankAccountId);
  } else {
    bankQuery.isPrimary = true;
  }

  const acct = await RetailerBankAccount.findOne(bankQuery);
  if (!acct) throw new AppError(404, 'Retailer bank account not found');

  // Verify encrypted account decrypts cleanly (data integrity check without exposing digits)
  const plainAcct = decryptSensitive(acct.accountNumberEncrypted);
  if (!plainAcct || plainAcct.length < 9) {
    throw new AppError(400, 'Stored bank account fails encryption/length integrity check');
  }

  acct.verificationStatus = params.status;
  acct.verificationNotes = params.notes?.trim() || (params.status === 'verified' ? 'Verified by platform finance admin' : 'Rejected by admin');
  acct.verifiedBy = params.actorId;
  acct.verifiedByName = params.actorName;
  acct.verifiedAt = new Date();
  await acct.save();

  if (acct.isPrimary && shop.bankDetails) {
    shop.bankDetails.verificationStatus = params.status;
    shop.bankDetails.verificationNotes = acct.verificationNotes;
    shop.bankDetails.verifiedBy = params.actorId;
    shop.bankDetails.verifiedAt = new Date();
    await shop.save();
  }

  await emitRetailerFinanceEvent('finance:bank-details-updated', shop._id, {
    bankAccountId: String(acct._id),
    verificationStatus: params.status,
  });

  return sanitizeBankAccountView(acct.toObject() as unknown as Record<string, unknown>);
}
