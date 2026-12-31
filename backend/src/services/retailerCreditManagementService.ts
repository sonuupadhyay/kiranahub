import { Types } from 'mongoose';
import { Shop } from '../models/Business.js';
import {
  FinancialLedgerEntry,
  RetailerCreditSettings,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
} from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { Notification } from '../models/Platform.js';
import { RetailerCustomerRelation, RetailerStaffAuditLog, RetailerStaffRole } from '../models/RetailerErp.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { DomainEventType, getShopCreditRecipientUserIds, publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';
import {
  applyVerifiedCreditRepayment,
  generateCreditStatementPayload,
  getEffectiveAccountFacilityStatus,
  syncOverdueObligations,
} from './retailerCreditService.js';
import { ensureShopPresetRoles } from '../modules/shopkeeper/shopkeeperErp.routes.js';

export interface CreditActorContext {
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  shopId: Types.ObjectId;
  permissions: string[];
  isOwner: boolean;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

function istDayBounds(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  return {
    start: new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS),
    end: new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS),
    y,
    m,
  };
}

export function resolveCreditDateWindow(params: { preset?: string; startDate?: string; endDate?: string }) {
  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m } = istDayBounds(now);
  const preset = params.preset || 'last_30_days';

  if (preset === 'today') return { preset, from: todayStart, to: todayEnd };
  if (preset === 'yesterday') {
    return { preset, from: new Date(todayStart.getTime() - 86400000), to: new Date(todayStart.getTime() - 1) };
  }
  if (preset === 'last_7_days') {
    return { preset, from: new Date(todayStart.getTime() - 6 * 86400000), to: todayEnd };
  }
  if (preset === 'this_month') {
    return { preset, from: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS), to: todayEnd };
  }
  if (preset === 'previous_month' || preset === 'last_month') {
    return {
      preset,
      from: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1),
    };
  }
  if (preset === 'custom' && (params.startDate || params.endDate)) {
    const from = params.startDate ? new Date(`${params.startDate}T00:00:00+05:30`) : new Date(todayStart.getTime() - 29 * 86400000);
    const to = params.endDate ? new Date(`${params.endDate}T23:59:59.999+05:30`) : todayEnd;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'Invalid custom date range', 'INVALID_DATE_RANGE');
    }
    return { preset, from, to };
  }
  return { preset: 'last_30_days', from: new Date(todayStart.getTime() - 29 * 86400000), to: todayEnd };
}

async function emitCreditEvents(params: {
  shopId: Types.ObjectId;
  customerId?: Types.ObjectId;
  accountId?: Types.ObjectId;
  events: DomainEventType[];
  payload?: Record<string, unknown>;
}) {
  const targetUserIds = await getShopCreditRecipientUserIds(
    params.shopId,
    params.customerId ? [params.customerId] : []
  );

  for (const evt of params.events) {
    await publishDomainEvent({
      eventType: evt,
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(params.accountId || params.customerId || params.shopId),
      targetUserIds,
      targetRoles: ['admin', 'super_admin', 'finance_manager'],
      payload: {
        shopId: String(params.shopId),
        customerId: params.customerId ? String(params.customerId) : undefined,
        accountId: params.accountId ? String(params.accountId) : undefined,
        ...params.payload,
      },
    }).catch(() => undefined);
  }
}

async function recordCreditAudit(
  actor: CreditActorContext,
  action: string,
  targetId: string,
  details?: Record<string, unknown>
) {
  await RetailerStaffAuditLog.create({
    shopId: actor.shopId,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    action,
    targetType: 'RetailerCredit',
    targetId,
    details,
  }).catch(() => undefined);
}

export async function getOrCreateCreditSettings(shopId: Types.ObjectId) {
  const shop = await Shop.findById(shopId).lean();
  const settings = await RetailerCreditSettings.findOneAndUpdate(
    { shopId },
    {
      $setOnInsert: {
        shopId,
        enabled: shop?.creditEnabled ?? true,
        allowNewTransactions: shop?.creditEnabled ?? true,
        defaultCreditLimitPaise: Math.min(500000, shop?.creditMaxLimitPaise || 500000),
        maximumCustomerOutstandingPaise: shop?.creditMaxLimitPaise || 5000000,
        defaultTenureDays: shop?.creditDefaultTenureDays || 15,
        dueDateRule: shop?.creditDueDateRule || 'days_after_purchase',
        creditPolicyText: shop?.creditPolicyText,
        allowPartialRepayment: shop?.creditAllowPartialRepayment ?? true,
        allowCashRepayment: shop?.creditAllowCashRepayment ?? true,
        blockWhenOverdue: shop?.creditBlockWhenOverdue ?? true,
      },
    },
    { upsert: true, new: true }
  );
  return settings;
}

export async function updateCreditSettings(
  actor: CreditActorContext,
  updates: Record<string, unknown>
) {
  const settings = await getOrCreateCreditSettings(actor.shopId);
  const prevEnabled = settings.enabled && settings.allowNewTransactions;

  Object.assign(settings, updates);
  settings.updatedBy = actor.actorId;
  settings.auditHistory = settings.auditHistory || [];
  settings.auditHistory.push({
    actorId: actor.actorId,
    actorName: actor.actorName,
    changesSummary: Object.keys(updates).join(', '),
    timestamp: new Date(),
  });
  await settings.save();

  // Keep Shop model synced cleanly
  await Shop.updateOne(
    { _id: actor.shopId },
    {
      $set: {
        creditEnabled: Boolean(settings.enabled && settings.allowNewTransactions),
        creditMaxLimitPaise: settings.maximumCustomerOutstandingPaise,
        creditDefaultTenureDays: settings.defaultTenureDays,
        creditDueDateRule: settings.dueDateRule,
        creditPolicyText: settings.creditPolicyText,
        creditAllowPartialRepayment: settings.allowPartialRepayment,
        creditAllowCashRepayment: settings.allowCashRepayment,
        creditBlockWhenOverdue: settings.blockWhenOverdue,
      },
    }
  );

  const nowEnabled = settings.enabled && settings.allowNewTransactions;
  const events: DomainEventType[] = ['credit:account-updated'];
  if (prevEnabled !== nowEnabled) {
    events.push(nowEnabled ? 'credit:enabled' : 'credit:disabled');
  }
  await emitCreditEvents({ shopId: actor.shopId, events, payload: { creditEnabled: nowEnabled } });
  await publishDomainEvent({
    eventType: 'RETAILER_STORE_UPDATED',
    aggregateType: 'Shop',
    aggregateId: String(actor.shopId),
    payload: { shopId: String(actor.shopId), creditEnabled: nowEnabled },
    targetRoles: ['super_admin', 'admin', 'customer'],
  });
  await recordCreditAudit(actor, 'CREDIT_SETTINGS_UPDATED', String(actor.shopId), updates);
  return settings;
}

export function classifyLedgerEffect(txn: {
  type: string;
  amountPaise: number;
  verificationStatus?: string;
}): { debitPaise: number; creditPaise: number; signedDeltaPaise: number; affectsBalance: boolean } {
  if (txn.verificationStatus && txn.verificationStatus !== 'verified') {
    return { debitPaise: 0, creditPaise: 0, signedDeltaPaise: 0, affectsBalance: false };
  }
  if (['CREDIT_LIMIT_CHANGE', 'CREDIT_RESERVATION', 'CREDIT_RESERVATION_RELEASE'].includes(txn.type)) {
    return { debitPaise: 0, creditPaise: 0, signedDeltaPaise: 0, affectsBalance: false };
  }
  if (['credit_sale', 'CREDIT_SALE', 'DEBIT_ADJUSTMENT', 'fee', 'REPAYMENT_REVERSAL'].includes(txn.type)) {
    return { debitPaise: txn.amountPaise, creditPaise: 0, signedDeltaPaise: txn.amountPaise, affectsBalance: true };
  }
  // Repayments, credit adjustments, refund adjustments, credit sale reversals reduce outstanding
  return { debitPaise: 0, creditPaise: txn.amountPaise, signedDeltaPaise: -txn.amountPaise, affectsBalance: true };
}

export async function getReconciledOutstandingForAccount(accountId: Types.ObjectId | string) {
  const txns = await ShopkeeperCreditTransaction.find({ accountId })
    .sort({ createdAt: 1 })
    .select('type amountPaise verificationStatus balanceAfterPaise')
    .lean();

  let running = 0;
  for (const t of txns) {
    const eff = classifyLedgerEffect(t);
    if (eff.affectsBalance) {
      running = Math.max(0, running + eff.signedDeltaPaise);
    }
  }
  return running;
}

export async function getRetailerCreditDashboard(
  actor: CreditActorContext,
  query: { datePreset?: string; startDate?: string; endDate?: string }
) {
  await syncOverdueObligations({ shopId: actor.shopId });
  const { preset, from, to } = resolveCreditDateWindow({
    preset: query.datePreset,
    startDate: query.startDate,
    endDate: query.endDate,
  });

  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m } = istDayBounds(now);
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const soon7d = new Date(now.getTime() + 7 * 86400000);

  const [accounts, requests, txns, obligations] = await Promise.all([
    ShopkeeperCreditAccount.find({ shopId: actor.shopId }).populate('customerId', 'fullName mobile').lean(),
    ShopkeeperCreditRequest.find({ shopId: actor.shopId }).lean(),
    ShopkeeperCreditTransaction.find({ shopId: actor.shopId }).sort({ createdAt: 1 }).lean(),
    ShopkeeperRepaymentObligation.find({ shopId: actor.shopId }).lean(),
  ]);

  const activeAccounts = accounts.filter((a) => a.status === 'active' && a.facilityStatus !== 'suspended');
  const enabledAccounts = activeAccounts.filter((a) => a.creditEnabled !== false);
  const suspendedAccounts = accounts.filter((a) => a.status === 'blocked' || a.facilityStatus === 'suspended');
  const fullyRepaidAccounts = accounts.filter((a) => a.outstandingPaise === 0 && (a.totalPurchasesPaise || 0) > 0);

  const totalCreditLimitPaise = activeAccounts.reduce((s, a) => s + Number(a.creditLimitPaise || 0), 0);
  const totalOutstandingPaise = accounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  const totalAvailableCreditPaise = activeAccounts.reduce(
    (s, a) => s + Math.max(0, Number(a.creditLimitPaise || 0) - Number(a.outstandingPaise || 0)),
    0
  );

  const overdueObs = obligations.filter((o) => (o.status === 'overdue' || new Date(o.dueDate) < now) && o.remainingPaise > 0);
  const overdueCustIds = new Set(overdueObs.map((o) => String(o.customerId)));
  const totalOverduePaise = overdueObs.reduce((s, o) => s + Number(o.remainingPaise || 0), 0);
  const upcomingObs = obligations.filter(
    (o) => ['open', 'partial'].includes(o.status) && o.remainingPaise > 0 && new Date(o.dueDate) >= now && new Date(o.dueDate) <= soon7d
  );

  const isCreditSale = (t: string) => ['credit_sale', 'CREDIT_SALE'].includes(t);
  const isRepay = (t: string) => ['repayment', 'partial_repayment', 'full_repayment', 'REPAYMENT'].includes(t);
  const readDt = (doc: unknown) => {
    const raw = (doc as { createdAt?: Date | string })?.createdAt;
    return raw ? new Date(raw) : now;
  };

  const todaySalesPaise = txns
    .filter((t) => isCreditSale(t.type) && readDt(t) >= todayStart && readDt(t) <= todayEnd)
    .reduce((s, t) => s + Number(t.amountPaise || 0), 0);
  const monthlySalesPaise = txns
    .filter((t) => isCreditSale(t.type) && readDt(t) >= monthStart && readDt(t) <= todayEnd)
    .reduce((s, t) => s + Number(t.amountPaise || 0), 0);
  const todayRepaymentsPaise = txns
    .filter((t) => isRepay(t.type) && t.verificationStatus === 'verified' && readDt(t) >= todayStart && readDt(t) <= todayEnd)
    .reduce((s, t) => s + Number(t.amountPaise || 0), 0);
  const monthlyRepaymentsPaise = txns
    .filter((t) => isRepay(t.type) && t.verificationStatus === 'verified' && readDt(t) >= monthStart && readDt(t) <= todayEnd)
    .reduce((s, t) => s + Number(t.amountPaise || 0), 0);

  const kpis = {
    totalCreditCustomers: accounts.length,
    activeCreditAccounts: activeAccounts.length,
    creditEnabledCustomers: enabledAccounts.length,
    totalCreditLimitPaise,
    totalCreditUtilizedPaise: totalOutstandingPaise,
    totalAvailableCreditPaise,
    totalOutstandingBalancePaise: totalOutstandingPaise,
    todaysCreditSalesPaise: todaySalesPaise,
    monthlyCreditSalesPaise: monthlySalesPaise,
    todaysRepaymentsPaise: todayRepaymentsPaise,
    monthlyRepaymentsPaise: monthlyRepaymentsPaise,
    upcomingDuePaymentsCount: upcomingObs.length,
    overdueCustomersCount: overdueCustIds.size,
    totalOverdueAmountPaise: totalOverduePaise,
    fullyRepaidAccountsCount: fullyRepaidAccounts.length,
    suspendedCreditAccountsCount: suspendedAccounts.length,
    pendingRequestsCount: requests.filter((r) => ['pending', 'under_review', 'more_info_required'].includes(r.status)).length,
  };

  // Monthly Sales & Repayments (6 months)
  const sixMonthsAgo = new Date(Date.UTC(y, m - 5, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const monthlyMap = new Map<string, { month: string; creditSalesPaise: number; repaymentsPaise: number }>();
  for (const t of txns) {
    const dt = readDt(t);
    if (dt < sixMonthsAgo || dt > todayEnd) continue;
    const key = new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const cur = monthlyMap.get(key) || { month: key, creditSalesPaise: 0, repaymentsPaise: 0 };
    if (isCreditSale(t.type)) cur.creditSalesPaise += t.amountPaise;
    if (isRepay(t.type) && t.verificationStatus === 'verified') cur.repaymentsPaise += t.amountPaise;
    monthlyMap.set(key, cur);
  }
  const monthlySeries = Array.from(monthlyMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((x) => ({
      month: x.month,
      creditSalesRupees: Number((x.creditSalesPaise / 100).toFixed(2)),
      repaymentsRupees: Number((x.repaymentsPaise / 100).toFixed(2)),
    }));

  // Outstanding Balance Trends within window
  const dailyOutMap = new Map<string, { date: string; outstandingPaise: number; repaymentsPaise: number }>();
  for (const t of txns) {
    const dt = readDt(t);
    if (dt < from || dt > to) continue;
    const key = new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = dailyOutMap.get(key) || { date: key, outstandingPaise: 0, repaymentsPaise: 0 };
    cur.outstandingPaise = t.balanceAfterPaise;
    if (isRepay(t.type) && t.verificationStatus === 'verified') cur.repaymentsPaise += t.amountPaise;
    dailyOutMap.set(key, cur);
  }
  const outstandingTrends = Array.from(dailyOutMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      outstandingRupees: Number((d.outstandingPaise / 100).toFixed(2)),
      repaymentsRupees: Number((d.repaymentsPaise / 100).toFixed(2)),
    }));

  // Transaction distribution
  const distMap = new Map<string, number>();
  for (const t of txns) {
    const dt = readDt(t);
    if (dt < from || dt > to) continue;
    distMap.set(t.type, (distMap.get(t.type) || 0) + 1);
  }
  const transactionDistribution = Array.from(distMap.entries()).map(([type, count]) => ({ type, count }));

  const topCreditCustomers = [...accounts]
    .sort((a, b) => (b.totalPurchasesPaise || 0) - (a.totalPurchasesPaise || 0))
    .slice(0, 8)
    .map((a) => {
      const cust = a.customerId as unknown as { fullName?: string } | null;
      return {
        name: cust?.fullName || 'Customer',
        utilizedRupees: Number(((a.outstandingPaise || 0) / 100).toFixed(2)),
        totalPurchasesRupees: Number(((a.totalPurchasesPaise || 0) / 100).toFixed(2)),
        repaidRupees: Number(((a.totalRepaidPaise || 0) / 100).toFixed(2)),
      };
    });

  return {
    window: { preset, from, to },
    kpis,
    charts: {
      monthlyCreditSales: monthlySeries.map((r) => ({ month: r.month, salesRupees: r.creditSalesRupees })),
      monthlyRepayments: monthlySeries.map((r) => ({ month: r.month, repaymentsRupees: r.repaymentsRupees })),
      outstandingBalanceTrends: outstandingTrends,
      creditUtilization: [
        { name: 'Utilized Credit', value: Number((totalOutstandingPaise / 100).toFixed(2)) },
        { name: 'Available Credit', value: Number((totalAvailableCreditPaise / 100).toFixed(2)) },
      ],
      paidVsUnpaid: [
        { name: 'Repaid', value: Number((accounts.reduce((s, a) => s + (a.totalRepaidPaise || 0), 0) / 100).toFixed(2)) },
        { name: 'Outstanding', value: Number((totalOutstandingPaise / 100).toFixed(2)) },
      ],
      overdueVsCurrent: [
        { name: 'Overdue', value: Number((totalOverduePaise / 100).toFixed(2)) },
        { name: 'Current (Not Due)', value: Number((Math.max(0, totalOutstandingPaise - totalOverduePaise) / 100).toFixed(2)) },
      ],
      topCreditCustomers,
      repaymentPerformance: monthlySeries,
      transactionDistribution,
    },
  };
}

export async function listCreditCustomers(
  actor: CreditActorContext,
  query: { filter?: string; search?: string; sortBy?: string; page?: number; limit?: number }
) {
  await syncOverdueObligations({ shopId: actor.shopId });

  const [accounts, requests, obligations, storeRelations] = await Promise.all([
    ShopkeeperCreditAccount.find({ shopId: actor.shopId })
      .populate('customerId', 'fullName mobile email createdAt status')
      .lean(),
    ShopkeeperCreditRequest.find({ shopId: actor.shopId })
      .populate('customerId', 'fullName mobile email createdAt')
      .sort({ createdAt: -1 })
      .lean(),
    ShopkeeperRepaymentObligation.find({
      shopId: actor.shopId,
      status: { $in: ['open', 'partial', 'overdue'] },
      remainingPaise: { $gt: 0 },
    }).lean(),
    RetailerCustomerRelation.find({ shopId: actor.shopId }).select('customerId').lean(),
  ]);

  const acctCustIds = new Set(accounts.map((a) => String((a.customerId as unknown as { _id?: Types.ObjectId })?._id || a.customerId)));
  const relCustIds = storeRelations.map((r) => r.customerId).filter((id) => !acctCustIds.has(String(id)));
  const prospectUsers = relCustIds.length
    ? await User.find({ _id: { $in: relCustIds } }).select('fullName mobile email createdAt status').lean()
    : [];

  const now = new Date();
  const obsByAcct = new Map<string, typeof obligations>();
  for (const ob of obligations) {
    const k = String(ob.accountId);
    const list = obsByAcct.get(k) || [];
    list.push(ob);
    obsByAcct.set(k, list);
  }

  let rows: any[] = await Promise.all(
    accounts.map(async (a) => {
      const cust = a.customerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string; createdAt?: Date };
      const aObs = obsByAcct.get(String(a._id)) || [];
      const overdueObs = aObs.filter((o) => o.status === 'overdue' || new Date(o.dueDate) < now);
      const overduePaise = overdueObs.reduce((s, o) => s + Number(o.remainingPaise || 0), 0);
      const effStatus = await getEffectiveAccountFacilityStatus(a);
      const ledgerReconciledPaise = await getReconciledOutstandingForAccount(a._id);

      return {
        customerId: String(cust?._id || a.customerId),
        customerCode: `CUS-${String(cust?._id || a.customerId).slice(-6).toUpperCase()}`,
        fullName: cust?.fullName || 'Customer',
        mobile: cust?.mobile || '—',
        email: cust?.email,
        registeredAt: cust?.createdAt,
        accountId: String(a._id),
        hasAccount: true,
        creditLimitPaise: a.creditLimitPaise,
        usedCreditPaise: a.outstandingPaise,
        outstandingPaise: a.outstandingPaise,
        ledgerReconciledPaise,
        isLedgerReconciled: ledgerReconciledPaise === a.outstandingPaise,
        availableCreditPaise: Math.max(0, a.creditLimitPaise - a.outstandingPaise),
        isOverLimit: a.outstandingPaise > a.creditLimitPaise,
        overLimitPaise: Math.max(0, a.outstandingPaise - a.creditLimitPaise),
        utilizationPct: a.creditLimitPaise > 0 ? Math.min(100, Math.round((a.outstandingPaise / a.creditLimitPaise) * 100)) : 0,
        overdueAmountPaise: overduePaise,
        nextDueDate: a.nextDueDate,
        lastRepaymentAt: a.lastRepaymentAt,
        totalPurchasesPaise: a.totalPurchasesPaise || 0,
        totalRepaidPaise: a.totalRepaidPaise || 0,
        durationDays: a.durationDays,
        dueDateRule: a.dueDateRule,
        creditEnabled: a.creditEnabled !== false,
        requiresExplicitTermsAcceptance: Boolean(a.requiresExplicitTermsAcceptance),
        termsAccepted: Boolean(a.termsAcceptedAt),
        termsAcceptedAt: a.termsAcceptedAt,
        accountStatus: a.creditEnabled === false ? 'credit_disabled' : effStatus,
        pendingRequestId: String(
          requests.find((r) => String((r.customerId as unknown as { _id?: Types.ObjectId })?._id || r.customerId) === String(cust?._id || a.customerId) && ['pending', 'under_review', 'more_info_required'].includes(r.status))?._id || ''
        ),
      };
    })
  );

  // Include store customers without credit account yet (when filter = all or no_account)
  if (!query.filter || query.filter === 'all' || query.filter === 'no_account') {
    for (const u of prospectUsers) {
      const pendingReq = requests.find(
        (r) => String((r.customerId as unknown as { _id?: Types.ObjectId })?._id || r.customerId) === String(u._id) && ['pending', 'under_review', 'more_info_required'].includes(r.status)
      );
      rows.push({
        customerId: String(u._id),
        customerCode: `CUS-${String(u._id).slice(-6).toUpperCase()}`,
        fullName: u.fullName,
        mobile: u.mobile,
        email: u.email,
        registeredAt: u.createdAt,
        accountId: null,
        hasAccount: false,
        creditLimitPaise: 0,
        usedCreditPaise: 0,
        outstandingPaise: 0,
        ledgerReconciledPaise: 0,
        isLedgerReconciled: true,
        availableCreditPaise: 0,
        utilizationPct: 0,
        overdueAmountPaise: 0,
        totalPurchasesPaise: 0,
        totalRepaidPaise: 0,
        durationDays: 15,
        creditEnabled: false,
        termsAccepted: false,
        accountStatus: pendingReq ? 'pending_approval' : 'not_enabled',
        pendingRequestId: pendingReq ? String(pendingReq._id) : '',
      });
    }
  }

  const f = query.filter || 'all';
  if (f === 'active') rows = rows.filter((r) => r.hasAccount && ['active', 'approved'].includes(r.accountStatus) && r.creditEnabled);
  else if (f === 'pending_approval') rows = rows.filter((r) => Boolean(r.pendingRequestId) || r.accountStatus === 'pending_approval');
  else if (f === 'credit_disabled') rows = rows.filter((r) => !r.creditEnabled && r.hasAccount);
  else if (f === 'suspended') rows = rows.filter((r) => r.accountStatus === 'suspended');
  else if (f === 'fully_repaid') rows = rows.filter((r) => r.hasAccount && r.outstandingPaise === 0 && r.totalPurchasesPaise > 0);
  else if (f === 'overdue') rows = rows.filter((r) => r.overdueAmountPaise > 0);
  else if (f === 'near_limit') rows = rows.filter((r) => r.hasAccount && r.utilizationPct >= 80);
  else if (f === 'high_outstanding' || f === 'outstanding') rows = rows.filter((r) => r.outstandingPaise > 0);

  if (query.search?.trim()) {
    const q = query.search.trim().toLowerCase();
    const matchedOrdCustIds = new Set(
      (await Order.find({ sellerType: 'shop', sellerId: actor.shopId, orderNumber: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).select('buyerId').lean()).map((o) => String(o.buyerId))
    );
    const matchedTxnCustIds = new Set(
      (await ShopkeeperCreditTransaction.find({ shopId: actor.shopId, transactionRef: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).select('customerId').lean()).map((t) => String(t.customerId))
    );
    rows = rows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q) ||
        r.mobile.toLowerCase().includes(q) ||
        matchedOrdCustIds.has(r.customerId) ||
        matchedTxnCustIds.has(r.customerId)
    );
  }

  const sort = query.sortBy || 'outstanding';
  rows.sort((a, b) => {
    if (sort === 'limit') return b.creditLimitPaise - a.creditLimitPaise;
    if (sort === 'overdue') return b.overdueAmountPaise - a.overdueAmountPaise;
    if (sort === 'name') return a.fullName.localeCompare(b.fullName);
    return b.outstandingPaise - a.outstandingPaise;
  });

  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
  return {
    items: rows.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / limit)) },
    requests,
  };
}

export async function getCreditCustomerDetail(actor: CreditActorContext, customerId: string) {
  if (!Types.ObjectId.isValid(customerId)) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  const custObjId = new Types.ObjectId(customerId);
  await syncOverdueObligations({ shopId: actor.shopId, customerId: custObjId });

  const [user, account, requests, ledger, obligations, recentOrders] = await Promise.all([
    User.findById(custObjId).select('fullName mobile email createdAt status').lean(),
    ShopkeeperCreditAccount.findOne({ shopId: actor.shopId, customerId: custObjId }).lean(),
    ShopkeeperCreditRequest.find({ shopId: actor.shopId, customerId: custObjId }).sort({ createdAt: -1 }).lean(),
    ShopkeeperCreditTransaction.find({ shopId: actor.shopId, customerId: custObjId }).sort({ createdAt: -1 }).limit(100).lean(),
    ShopkeeperRepaymentObligation.find({ shopId: actor.shopId, customerId: custObjId }).sort({ dueDate: 1 }).lean(),
    Order.find({ sellerType: 'shop', sellerId: actor.shopId, buyerId: custObjId, paymentMode: 'shopkeeper_credit' })
      .select('orderNumber totalPaise status createdAt')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
  ]);

  if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  if (!account && requests.length === 0) {
    const rel = await RetailerCustomerRelation.findOne({ shopId: actor.shopId, customerId: custObjId }).lean();
    if (!rel && recentOrders.length === 0) {
      throw new AppError(404, 'Customer is not associated with your store', 'CUSTOMER_NOT_ASSOCIATED');
    }
  }

  const now = new Date();
  const overdueAmountPaise = obligations
    .filter((o) => (o.status === 'overdue' || new Date(o.dueDate) < now) && o.remainingPaise > 0)
    .reduce((s, o) => s + Number(o.remainingPaise || 0), 0);

  return {
    customer: user,
    account: account
      ? {
          ...account,
          availableCreditPaise: Math.max(0, account.creditLimitPaise - account.outstandingPaise),
          isOverLimit: account.outstandingPaise > account.creditLimitPaise,
          overLimitPaise: Math.max(0, account.outstandingPaise - account.creditLimitPaise),
          overdueAmountPaise,
          utilizationPct: account.creditLimitPaise > 0 ? Math.min(100, Math.round((account.outstandingPaise / account.creditLimitPaise) * 100)) : 0,
        }
      : null,
    requests,
    ledger,
    obligations,
    recentOrders,
  };
}

export async function enableOrConfigureCustomerCredit(params: {
  actor: CreditActorContext;
  customerId: string;
  creditLimitPaise: number;
  durationDays?: number;
  dueDateRule?: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  fixedCalendarDay?: number;
  gracePeriodDays?: number;
  maxOutstandingPaise?: number;
  approvalPolicy?: 'auto_within_rules' | 'retailer_approval_always';
  requireTermsAcceptance?: boolean;
  repaymentTerms?: string;
  conditions?: string;
  reason?: string;
}) {
  if (!Types.ObjectId.isValid(params.customerId)) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  const custObjId = new Types.ObjectId(params.customerId);
  const cust = await User.findById(custObjId).select('fullName').lean();
  if (!cust) throw new AppError(404, 'Customer not found', 'CUSTOMER_NOT_FOUND');

  const settings = await getOrCreateCreditSettings(params.actor.shopId);
  if (params.creditLimitPaise < 1000) throw new AppError(400, 'Credit limit must be at least ₹10', 'INVALID_LIMIT');

  const acct = await ShopkeeperCreditAccount.findOne({ shopId: params.actor.shopId, customerId: custObjId });
  const isNew = !acct;
  const wasUnverified = Boolean(acct && (!acct.isCustomerVerified || acct.facilityStatus !== 'active'));
  const previousLimit = acct?.creditLimitPaise || 0;
  const tenure = params.durationDays || acct?.durationDays || settings.defaultTenureDays || 15;
  let resolvedAcct: NonNullable<typeof acct>;

  if (!acct) {
    resolvedAcct = await ShopkeeperCreditAccount.create({
      shopId: params.actor.shopId,
      customerId: custObjId,
      creditLimitPaise: params.creditLimitPaise,
      outstandingPaise: 0,
      durationDays: tenure,
      dueDateRule: params.dueDateRule || settings.dueDateRule,
      fixedCalendarDay: params.fixedCalendarDay ?? settings.fixedCalendarDay,
      gracePeriodDays: params.gracePeriodDays ?? settings.gracePeriodDays,
      maxOutstandingPaise: params.maxOutstandingPaise ?? settings.maximumCustomerOutstandingPaise,
      creditEnabled: true,
      approvalPolicy: params.approvalPolicy || settings.approvalPolicy,
      requiresExplicitTermsAcceptance: params.requireTermsAcceptance ?? settings.requireTermsAcceptance,
      repaymentTerms: params.repaymentTerms || `${tenure}-day Khata credit`,
      conditions: params.conditions,
      status: 'active',
      facilityStatus: 'active',
      isCustomerVerified: true,
      approvedBy: params.actor.actorId,
      approvedAt: new Date(),
      activatedAt: new Date(),
      limitChangeAudit: [
        {
          previousLimitPaise: 0,
          newLimitPaise: params.creditLimitPaise,
          reason: params.reason || 'Credit account enabled',
          actorId: params.actor.actorId,
          actorName: params.actor.actorName,
          actorRole: params.actor.actorRole,
          timestamp: new Date(),
        },
      ],
    });
  } else {
    acct.creditLimitPaise = params.creditLimitPaise;
    acct.creditEnabled = true;
    acct.status = 'active';
    acct.facilityStatus = 'active';
    acct.isCustomerVerified = true;
    acct.durationDays = tenure;
    if (params.dueDateRule) acct.dueDateRule = params.dueDateRule;
    if (typeof params.fixedCalendarDay === 'number') acct.fixedCalendarDay = params.fixedCalendarDay;
    if (typeof params.gracePeriodDays === 'number') acct.gracePeriodDays = params.gracePeriodDays;
    if (typeof params.maxOutstandingPaise === 'number') acct.maxOutstandingPaise = params.maxOutstandingPaise;
    if (params.approvalPolicy) acct.approvalPolicy = params.approvalPolicy;
    if (typeof params.requireTermsAcceptance === 'boolean') {
      acct.requiresExplicitTermsAcceptance = params.requireTermsAcceptance;
    }
    if (params.repaymentTerms) acct.repaymentTerms = params.repaymentTerms;
    if (params.conditions !== undefined) acct.conditions = params.conditions;
    acct.approvedBy = params.actor.actorId;
    acct.approvedAt = new Date();
    acct.activatedAt = acct.activatedAt || new Date();
    acct.limitChangeAudit = acct.limitChangeAudit || [];
    acct.limitChangeAudit.push({
      previousLimitPaise: previousLimit,
      newLimitPaise: params.creditLimitPaise,
      reason: params.reason || 'Credit limit / terms updated',
      actorId: params.actor.actorId,
      actorName: params.actor.actorName,
      actorRole: params.actor.actorRole,
      timestamp: new Date(),
    });
    await acct.save();
    resolvedAcct = acct;
  }

  // Auto-resolve any open customer credit requests for this shop+customer
  await ShopkeeperCreditRequest.updateMany(
    {
      shopId: params.actor.shopId,
      customerId: custObjId,
      status: { $in: ['pending', 'under_review', 'more_info_required'] },
    },
    {
      $set: {
        status: 'approved',
        accountId: resolvedAcct._id,
        approvedLimitPaise: params.creditLimitPaise,
        approvedTenureDays: tenure,
        retailerResponseNotes: params.reason || 'Approved by retailer',
        decidedBy: params.actor.actorId,
        decidedAt: new Date(),
      },
      $push: {
        auditHistory: {
          action: 'APPROVED',
          actorId: params.actor.actorId,
          actorName: params.actor.actorName,
          actorRole: params.actor.actorRole,
          notes: params.reason || `Approved ₹${(params.creditLimitPaise / 100).toFixed(0)}`,
          timestamp: new Date(),
        },
      },
    }
  );

  // Also record an immutable CREDIT_LIMIT_CHANGE entry on ledger when limit changed
  if (previousLimit !== params.creditLimitPaise) {
    await ShopkeeperCreditTransaction.create({
      transactionRef: generateRef('KHT-LIM'),
      accountId: resolvedAcct._id,
      shopId: params.actor.shopId,
      customerId: custObjId,
      type: 'CREDIT_LIMIT_CHANGE',
      amountPaise: Math.max(1, Math.abs(params.creditLimitPaise - previousLimit)),
      balanceBeforePaise: resolvedAcct.outstandingPaise,
      balanceAfterPaise: resolvedAcct.outstandingPaise,
      previousLimitPaise: previousLimit,
      newLimitPaise: params.creditLimitPaise,
      adjustmentReason: params.reason || 'Credit limit updated',
      notes: `Limit changed ₹${(previousLimit / 100).toFixed(2)} → ₹${(params.creditLimitPaise / 100).toFixed(2)}`,
      actorRole: params.actor.actorRole,
      approvedBy: params.actor.actorId,
      createdBy: params.actor.actorId,
    });
  }

  await RetailerCustomerRelation.findOneAndUpdate(
    { shopId: params.actor.shopId, customerId: custObjId },
    {
      $set: { 'manualCreditRestriction.restricted': false },
      $setOnInsert: { shopId: params.actor.shopId, customerId: custObjId, associationSource: 'khata_credit', status: 'active' },
    },
    { upsert: true }
  );

  const isReduction = !isNew && !wasUnverified && params.creditLimitPaise < previousLimit;
  const isOverLimit = resolvedAcct.outstandingPaise > resolvedAcct.creditLimitPaise;
  const shopDoc = await Shop.findById(params.actor.shopId).select('name').lean();
  const shopLabel = shopDoc?.name || 'Store';

  await notificationService.dispatch({
    userId: custObjId,
    event: isNew || wasUnverified ? 'KHATA_CREDIT_APPROVED' : 'KHATA_CREDIT_UPDATED',
    category: 'payments',
    title:
      isNew || wasUnverified
        ? `Store Khata Credit Approved (${shopLabel})`
        : isReduction
          ? `Store Khata Limit Reduced (${shopLabel})`
          : `Store Khata Limit Increased (${shopLabel})`,
    message: isOverLimit
      ? `Your credit limit at ${shopLabel} is now ₹${(params.creditLimitPaise / 100).toFixed(2)}. Outstanding ₹${(resolvedAcct.outstandingPaise / 100).toFixed(2)} currently exceeds the limit; repay excess to unlock credit checkout.`
      : `Your approved credit limit at ${shopLabel} is ₹${(params.creditLimitPaise / 100).toFixed(2)} (${tenure} days). Available: ₹${(Math.max(0, resolvedAcct.creditLimitPaise - resolvedAcct.outstandingPaise) / 100).toFixed(2)}.`,
    metadata: { accountId: resolvedAcct._id, shopId: params.actor.shopId },
  }).catch(() => undefined);

  const eventsToEmit: DomainEventType[] = [
    isNew ? 'credit:account-created' : 'credit:account-updated',
    ...(isNew || wasUnverified ? (['credit:account-approved', 'customer:credit-approved'] as DomainEventType[]) : []),
    'credit:enabled',
    'credit:facility_activated',
    'credit:limit-updated',
    ...(isReduction ? (['credit:limit-reduced'] as DomainEventType[]) : []),
    'credit:balance-updated',
    'credit:outstanding-updated',
  ];

  await emitCreditEvents({
    shopId: params.actor.shopId,
    customerId: custObjId,
    accountId: resolvedAcct._id,
    events: eventsToEmit,
    payload: {
      creditLimitPaise: resolvedAcct.creditLimitPaise,
      previousLimitPaise: previousLimit,
      outstandingPaise: resolvedAcct.outstandingPaise,
      availableCreditPaise: Math.max(0, resolvedAcct.creditLimitPaise - resolvedAcct.outstandingPaise),
      isOverLimit,
    },
  });
  await recordCreditAudit(params.actor, 'CREDIT_LIMIT_CONFIGURED', `${params.customerId}`, {
    previousLimit,
    newLimit: params.creditLimitPaise,
    reason: params.reason,
  });

  return resolvedAcct;
}

export async function grantCustomerCreditByLookup(params: {
  actor: CreditActorContext;
  customerId?: string;
  customerMobile?: string;
  customerEmail?: string;
  creditLimitPaise: number;
  durationDays?: number;
  dueDateRule?: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  fixedCalendarDay?: number;
  gracePeriodDays?: number;
  maxOutstandingPaise?: number;
  approvalPolicy?: 'auto_within_rules' | 'retailer_approval_always';
  requireTermsAcceptance?: boolean;
  repaymentTerms?: string;
  conditions?: string;
  reason?: string;
}) {
  let targetId = params.customerId;
  if (!targetId) {
    const query: Record<string, unknown> = {};
    if (params.customerMobile) {
      query.mobile = params.customerMobile.trim();
    } else if (params.customerEmail) {
      query.email = params.customerEmail.trim().toLowerCase();
    } else {
      throw new AppError(400, 'Customer ID, mobile number, or email is required', 'CUSTOMER_LOOKUP_REQUIRED');
    }
    const found = await User.findOne(query).select('_id').lean();
    if (!found) {
      throw new AppError(404, 'No registered customer found with those details', 'CUSTOMER_NOT_FOUND');
    }
    targetId = String(found._id);
  }
  return enableOrConfigureCustomerCredit({
    actor: params.actor,
    customerId: targetId,
    creditLimitPaise: params.creditLimitPaise,
    durationDays: params.durationDays,
    dueDateRule: params.dueDateRule,
    fixedCalendarDay: params.fixedCalendarDay,
    gracePeriodDays: params.gracePeriodDays,
    maxOutstandingPaise: params.maxOutstandingPaise,
    approvalPolicy: params.approvalPolicy,
    requireTermsAcceptance: params.requireTermsAcceptance,
    repaymentTerms: params.repaymentTerms,
    conditions: params.conditions,
    reason: params.reason || 'Granted directly by retailer',
  });
}

export async function listRetailerCreditRequests(actor: CreditActorContext, status?: string) {
  const filter: Record<string, unknown> = { shopId: actor.shopId };
  if (status && status !== 'all') {
    if (status === 'open') {
      filter.status = { $in: ['pending', 'under_review', 'more_info_required'] };
    } else {
      filter.status = status;
    }
  }
  const requests = await ShopkeeperCreditRequest.find(filter)
    .populate('customerId', 'fullName mobile email')
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const custIds = requests.map((r) => (r.customerId as { _id?: Types.ObjectId })?._id || r.customerId);
  const existingAccounts = custIds.length
    ? await ShopkeeperCreditAccount.find({ shopId: actor.shopId, customerId: { $in: custIds } }).lean()
    : [];
  const acctMap = new Map(existingAccounts.map((a) => [String(a.customerId), a]));

  return requests.map((r) => {
    const cid = String((r.customerId as { _id?: Types.ObjectId })?._id || r.customerId);
    const existing = acctMap.get(cid);
    return {
      ...r,
      customerId: cid,
      customerName: (r.customerId as { fullName?: string })?.fullName || 'Customer',
      customerMobile: (r.customerId as { mobile?: string })?.mobile || '—',
      existingAccount: existing
        ? {
            accountId: String(existing._id),
            creditLimitPaise: existing.creditLimitPaise,
            outstandingPaise: existing.outstandingPaise,
            status: existing.facilityStatus || existing.status,
          }
        : null,
    };
  });
}

export async function decideRetailerCreditRequest(params: {
  actor: CreditActorContext;
  requestId: string;
  decision: 'approve' | 'reject' | 'request_info';
  approvedLimitPaise?: number;
  durationDays?: number;
  repaymentTerms?: string;
  conditions?: string;
  rejectionReason?: string;
  notes?: string;
}) {
  if (!Types.ObjectId.isValid(params.requestId)) {
    throw new AppError(404, 'Credit request not found', 'NOT_FOUND');
  }
  const reqDoc = await ShopkeeperCreditRequest.findOne({ _id: params.requestId, shopId: params.actor.shopId });
  if (!reqDoc) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');

  const now = new Date();
  if (params.decision === 'approve') {
    const finalLimit = params.approvedLimitPaise ?? reqDoc.requestedLimitPaise;
    const finalDays = params.durationDays ?? reqDoc.preferredTenureDays;
    const acct = await enableOrConfigureCustomerCredit({
      actor: params.actor,
      customerId: String(reqDoc.customerId),
      creditLimitPaise: finalLimit,
      durationDays: finalDays,
      repaymentTerms: params.repaymentTerms,
      conditions: params.conditions,
      reason: params.notes || 'Approved customer Khata request',
    });
    const refreshedReq = await ShopkeeperCreditRequest.findById(reqDoc._id).lean();
    await emitCreditEvents({
      shopId: params.actor.shopId,
      customerId: reqDoc.customerId,
      accountId: acct._id,
      events: ['credit:request_approved'],
      payload: { requestId: String(reqDoc._id), approvedLimitPaise: finalLimit },
    });
    return { request: refreshedReq, account: acct };
  }

  if (params.decision === 'reject') {
    const reason = (params.rejectionReason || params.notes || '').trim();
    if (reason.length < 3) {
      throw new AppError(400, 'Rejection reason is required (min 3 characters)', 'REJECTION_REASON_REQUIRED');
    }
    reqDoc.status = 'rejected';
    reqDoc.rejectionReason = reason;
    reqDoc.retailerResponseNotes = params.notes || reason;
    reqDoc.decidedBy = params.actor.actorId;
    reqDoc.decidedAt = now;
    reqDoc.auditHistory.push({
      action: 'REJECTED',
      actorId: params.actor.actorId,
      actorName: params.actor.actorName,
      actorRole: params.actor.actorRole,
      notes: reason,
      timestamp: now,
    });
    await reqDoc.save();
    await ShopkeeperCreditAccount.updateOne(
      { shopId: params.actor.shopId, customerId: reqDoc.customerId },
      { $set: { facilityStatus: 'rejected', isCustomerVerified: false, rejectedAt: now, rejectionReason: reason } }
    );
    await notificationService.dispatch({
      userId: reqDoc.customerId,
      event: 'KHATA_CREDIT_REJECTED',
      category: 'payments',
      title: 'Store Khata Request Declined',
      message: `Reason: ${reason}`,
      metadata: { requestId: reqDoc._id, shopId: params.actor.shopId },
    }).catch(() => undefined);
    await emitCreditEvents({
      shopId: params.actor.shopId,
      customerId: reqDoc.customerId,
      accountId: reqDoc.accountId,
      events: ['credit:request_rejected', 'credit:account-updated'],
      payload: { requestId: String(reqDoc._id), rejectionReason: reason },
    });
    return { request: reqDoc };
  }

  const infoNote = (params.notes || '').trim();
  if (infoNote.length < 3) {
    throw new AppError(400, 'Information request note is required', 'INFO_NOTES_REQUIRED');
  }
  reqDoc.status = 'more_info_required';
  reqDoc.retailerResponseNotes = infoNote;
  reqDoc.auditHistory.push({
    action: 'REQUESTED_MORE_INFO',
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
    actorRole: params.actor.actorRole,
    notes: infoNote,
    timestamp: now,
  });
  await reqDoc.save();
  await ShopkeeperCreditAccount.updateOne(
    { shopId: params.actor.shopId, customerId: reqDoc.customerId },
    { $set: { facilityStatus: 'under_review' } }
  );
  await notificationService.dispatch({
    userId: reqDoc.customerId,
    event: 'KHATA_INFO_REQUESTED',
    category: 'payments',
    title: 'Additional Information Requested for Credit',
    message: infoNote,
    metadata: { requestId: reqDoc._id, shopId: params.actor.shopId },
  }).catch(() => undefined);
  await emitCreditEvents({
    shopId: params.actor.shopId,
    customerId: reqDoc.customerId,
    accountId: reqDoc.accountId,
    events: ['credit:request_updated'],
    payload: { requestId: String(reqDoc._id), status: 'more_info_required', notes: infoNote },
  });
  return { request: reqDoc };
}

export async function disableOrUpdateCreditStatus(params: {
  actor: CreditActorContext;
  customerId: string;
  action: 'disable' | 'suspend' | 'reactivate';
  reason?: string;
}) {
  const acct = await ShopkeeperCreditAccount.findOne({ shopId: params.actor.shopId, customerId: params.customerId });
  if (!acct) throw new AppError(404, 'Customer credit account not found', 'NOT_FOUND');

  if (params.action === 'disable') {
    // Disabling new credit NEVER erases existing balances or blocks repayments
    acct.creditEnabled = false;
    await acct.save();
    await notificationService.dispatch({
      userId: acct.customerId,
      event: 'KHATA_DISABLED',
      category: 'payments',
      title: 'New Store Credit Paused',
      message: `New credit purchases are paused (${params.reason || 'by retailer'}). Existing balance ₹${(acct.outstandingPaise / 100).toFixed(2)} remains payable.`,
      metadata: { accountId: acct._id, shopId: params.actor.shopId },
    }).catch(() => undefined);
    await emitCreditEvents({
      shopId: params.actor.shopId,
      customerId: acct.customerId,
      accountId: acct._id,
      events: ['credit:disabled', 'credit:account-updated', 'credit:balance-updated'],
    });
  } else if (params.action === 'suspend') {
    acct.status = 'blocked';
    acct.facilityStatus = 'suspended';
    acct.creditEnabled = false;
    acct.suspendedAt = new Date();
    acct.suspensionReason = params.reason || 'Suspended by retailer';
    await acct.save();
    await RetailerCustomerRelation.updateOne(
      { shopId: params.actor.shopId, customerId: acct.customerId },
      { manualCreditRestriction: { restricted: true, reason: acct.suspensionReason, updatedBy: params.actor.actorId, updatedAt: new Date() } }
    );
    await notificationService.dispatch({
      userId: acct.customerId,
      event: 'KHATA_SUSPENDED',
      category: 'payments',
      title: 'Store Khata Facility Suspended',
      message: `Your store Khata facility was suspended${params.reason ? `: ${params.reason}` : '.'}`,
      metadata: { accountId: acct._id, shopId: params.actor.shopId },
    }).catch(() => undefined);
    await emitCreditEvents({
      shopId: params.actor.shopId,
      customerId: acct.customerId,
      accountId: acct._id,
      events: ['credit:account-suspended', 'credit:facility_suspended', 'credit:account-updated', 'credit:balance-updated'],
    });
  } else if (params.action === 'reactivate') {
    acct.status = 'active';
    acct.facilityStatus = 'active';
    acct.creditEnabled = true;
    acct.isCustomerVerified = true;
    acct.suspendedAt = undefined;
    acct.suspensionReason = undefined;
    await acct.save();
    await RetailerCustomerRelation.updateOne(
      { shopId: params.actor.shopId, customerId: acct.customerId },
      { manualCreditRestriction: { restricted: false, updatedBy: params.actor.actorId, updatedAt: new Date() } }
    );
    await notificationService.dispatch({
      userId: acct.customerId,
      event: 'KHATA_REACTIVATED',
      category: 'payments',
      title: 'Store Khata Facility Reactivated',
      message: `Your store Khata limit of ₹${(acct.creditLimitPaise / 100).toFixed(2)} is active again.`,
      metadata: { accountId: acct._id, shopId: params.actor.shopId },
    }).catch(() => undefined);
    await emitCreditEvents({
      shopId: params.actor.shopId,
      customerId: acct.customerId,
      accountId: acct._id,
      events: ['credit:account-reactivated', 'credit:facility_activated', 'credit:enabled', 'credit:account-updated', 'credit:balance-updated'],
    });
  }

  await recordCreditAudit(params.actor, `CREDIT_${params.action.toUpperCase()}`, params.customerId, { reason: params.reason });
  return acct;
}

export async function recordRetailerManualRepayment(params: {
  actor: CreditActorContext;
  customerId: string;
  amountPaise: number;
  paymentMethod: string;
  paymentReference: string;
  notes?: string;
  idempotencyKey?: string;
}) {
  const acct = await ShopkeeperCreditAccount.findOne({ shopId: params.actor.shopId, customerId: params.customerId });
  if (!acct) throw new AppError(404, 'Customer credit account not found', 'NOT_FOUND');

  const res = await applyVerifiedCreditRepayment({
    accountId: acct._id,
    amountPaise: params.amountPaise,
    paymentMethod: params.paymentMethod,
    paymentReference: params.paymentReference,
    actorId: params.actor.actorId,
    actorRole: 'retail_shopkeeper',
    notes: params.notes || 'Repayment recorded by retailer',
    idempotencyKey: params.idempotencyKey || `ret_rep_${String(acct._id)}_${params.paymentReference}`,
  });

  await recordCreditAudit(params.actor, 'CREDIT_REPAYMENT_RECORDED', res.transaction.transactionRef, {
    customerId: params.customerId,
    amountPaise: params.amountPaise,
  });
  return res;
}

export async function reverseCreditLedgerTransaction(params: {
  actor: CreditActorContext;
  transactionRefOrId: string;
  reason: string;
}) {
  const query = Types.ObjectId.isValid(params.transactionRefOrId)
    ? { _id: params.transactionRefOrId, shopId: params.actor.shopId }
    : { transactionRef: params.transactionRefOrId, shopId: params.actor.shopId };
  const orig = await ShopkeeperCreditTransaction.findOne(query);
  if (!orig) throw new AppError(404, 'Credit transaction not found', 'NOT_FOUND');
  if (['reversal', 'CREDIT_REVERSAL', 'REPAYMENT_REVERSAL', 'CREDIT_LIMIT_CHANGE'].includes(orig.type)) {
    throw new AppError(400, 'This entry type cannot be reversed', 'INVALID_REVERSAL');
  }

  const alreadyReversed = await ShopkeeperCreditTransaction.findOne({ reversedTransactionRef: orig.transactionRef }).lean();
  if (alreadyReversed) {
    throw new AppError(409, 'Transaction has already been reversed', 'ALREADY_REVERSED');
  }

  const acct = await ShopkeeperCreditAccount.findById(orig.accountId);
  if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

  const isRepaymentOrig = ['repayment', 'partial_repayment', 'full_repayment', 'REPAYMENT'].includes(orig.type);
  const before = acct.outstandingPaise;
  const revType = isRepaymentOrig ? 'REPAYMENT_REVERSAL' : 'CREDIT_REVERSAL';

  if (isRepaymentOrig) {
    // Reversing a verified repayment increases outstanding balance back
    acct.outstandingPaise += orig.amountPaise;
    acct.totalRepaidPaise = Math.max(0, (acct.totalRepaidPaise || 0) - orig.amountPaise);
  } else {
    // Reversing a credit sale reduces outstanding without negative balance
    if (orig.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Cannot reverse more than remaining outstanding balance; use adjustment instead', 'EXCEEDS_OUTSTANDING');
    }
    acct.outstandingPaise -= orig.amountPaise;
  }
  await acct.save();

  const revRef = generateRef('KHT-REV');
  const revTxn = await ShopkeeperCreditTransaction.create({
    transactionRef: revRef,
    idempotencyKey: `rev_${orig.transactionRef}`,
    accountId: acct._id,
    shopId: acct.shopId,
    customerId: acct.customerId,
    type: revType,
    amountPaise: orig.amountPaise,
    balanceBeforePaise: before,
    balanceAfterPaise: acct.outstandingPaise,
    orderId: orig.orderId,
    orderNumber: orig.orderNumber,
    reversedTransactionRef: orig.transactionRef,
    adjustmentReason: params.reason,
    notes: `Reversal of ${orig.transactionRef}: ${params.reason}`,
    actorRole: params.actor.actorRole,
    approvedBy: params.actor.actorId,
    createdBy: params.actor.actorId,
  });

  if (orig.obligationId && !isRepaymentOrig) {
    await ShopkeeperRepaymentObligation.updateOne(
      { _id: orig.obligationId },
      { $set: { remainingPaise: 0, status: 'paid', paidAt: new Date() } }
    );
  } else if (isRepaymentOrig) {
    // Re-open obligation if repayment was reversed
    await ShopkeeperRepaymentObligation.updateOne(
      { accountId: acct._id, status: 'paid' },
      { $set: { status: 'open', remainingPaise: orig.amountPaise, paidAt: undefined } }
    );
  }

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG-REV'),
    domain: 'shopkeeper_credit',
    accountId: String(acct._id),
    debitPaise: isRepaymentOrig ? orig.amountPaise : 0,
    creditPaise: isRepaymentOrig ? 0 : orig.amountPaise,
    referenceType: 'ShopkeeperCreditReversal',
    referenceId: revRef,
    description: `${revType} of ${orig.transactionRef}`,
  });

  await emitCreditEvents({
    shopId: acct.shopId,
    customerId: acct.customerId,
    accountId: acct._id,
    events: [
      isRepaymentOrig ? 'credit:repayment-reversed' : 'credit:transaction-reversed',
      'credit:balance-updated',
      'credit:outstanding-updated',
    ],
    payload: { revRef, origRef: orig.transactionRef, outstandingPaise: acct.outstandingPaise },
  });
  await recordCreditAudit(params.actor, revType, revRef, { origRef: orig.transactionRef, reason: params.reason });

  return { account: acct, reversalTransaction: revTxn };
}

export async function postAuthorizedCreditAdjustment(params: {
  actor: CreditActorContext;
  customerId: string;
  adjustmentType: 'CREDIT_ADJUSTMENT' | 'DEBIT_ADJUSTMENT';
  amountPaise: number;
  reason: string;
  idempotencyKey?: string;
}) {
  const acct = await ShopkeeperCreditAccount.findOne({ shopId: params.actor.shopId, customerId: params.customerId });
  if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

  const idem = params.idempotencyKey || `adj_${String(acct._id)}_${Date.now()}`;
  const existing = await ShopkeeperCreditTransaction.findOne({ idempotencyKey: idem }).lean();
  if (existing) return { account: acct, transaction: existing, idempotentReplay: true };

  if (params.adjustmentType === 'CREDIT_ADJUSTMENT' && params.amountPaise > acct.outstandingPaise) {
    throw new AppError(400, 'Credit adjustment cannot create negative outstanding balance', 'NEGATIVE_OUTSTANDING_BLOCKED');
  }

  const before = acct.outstandingPaise;
  acct.outstandingPaise =
    params.adjustmentType === 'DEBIT_ADJUSTMENT'
      ? acct.outstandingPaise + params.amountPaise
      : acct.outstandingPaise - params.amountPaise;
  await acct.save();

  const txnRef = generateRef('KHT-ADJ');
  const txn = await ShopkeeperCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: idem,
    accountId: acct._id,
    shopId: acct.shopId,
    customerId: acct.customerId,
    type: params.adjustmentType,
    amountPaise: params.amountPaise,
    balanceBeforePaise: before,
    balanceAfterPaise: acct.outstandingPaise,
    adjustmentReason: params.reason,
    notes: `${params.adjustmentType}: ${params.reason}`,
    actorRole: params.actor.actorRole,
    approvedBy: params.actor.actorId,
    createdBy: params.actor.actorId,
  });

  await emitCreditEvents({
    shopId: acct.shopId,
    customerId: acct.customerId,
    accountId: acct._id,
    events: ['credit:adjustment-created', 'credit:balance-updated', 'credit:outstanding-updated'],
    payload: { txnRef, type: params.adjustmentType, amountPaise: params.amountPaise, outstandingPaise: acct.outstandingPaise },
  });
  await recordCreditAudit(params.actor, params.adjustmentType, txnRef, { reason: params.reason, amountPaise: params.amountPaise });

  return { account: acct, transaction: txn, idempotentReplay: false };
}

export async function listUpcomingDueObligations(
  actor: CreditActorContext,
  query: { filter?: string; startDate?: string; endDate?: string }
) {
  await syncOverdueObligations({ shopId: actor.shopId });
  const now = new Date();
  const { start: todayStart, end: todayEnd } = istDayBounds(now);

  let from = todayStart;
  let to = new Date(todayEnd.getTime() + 15 * 86400000);
  const f = query.filter || '15_days';
  if (f === 'today') {
    from = todayStart;
    to = todayEnd;
  } else if (f === 'tomorrow') {
    from = new Date(todayEnd.getTime() + 1);
    to = new Date(todayEnd.getTime() + 86400000);
  } else if (f === '7_days') {
    from = todayStart;
    to = new Date(todayEnd.getTime() + 7 * 86400000);
  } else if (f === 'custom' && (query.startDate || query.endDate)) {
    from = query.startDate ? new Date(`${query.startDate}T00:00:00+05:30`) : todayStart;
    to = query.endDate ? new Date(`${query.endDate}T23:59:59.999+05:30`) : to;
  }

  const obs = await ShopkeeperRepaymentObligation.find({
    shopId: actor.shopId,
    status: { $in: ['open', 'partial'] },
    remainingPaise: { $gt: 0 },
    dueDate: { $gte: from, $lte: to },
  })
    .populate('customerId', 'fullName mobile')
    .sort({ dueDate: 1 })
    .lean();

  return obs.map((o) => {
    const cust = o.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
    const daysRemaining = Math.max(0, Math.ceil((new Date(o.dueDate).getTime() - now.getTime()) / 86400000));
    return {
      ...o,
      customerName: cust?.fullName || 'Customer',
      customerMobile: cust?.mobile || '—',
      daysRemaining,
    };
  });
}

export async function listOverdueObligations(
  actor: CreditActorContext,
  bucket?: string
) {
  await syncOverdueObligations({ shopId: actor.shopId });
  const now = new Date();
  const obs = await ShopkeeperRepaymentObligation.find({
    shopId: actor.shopId,
    status: 'overdue',
    remainingPaise: { $gt: 0 },
  })
    .populate('customerId', 'fullName mobile')
    .populate('accountId', 'status facilityStatus creditEnabled creditLimitPaise outstandingPaise lastRepaymentAt')
    .sort({ dueDate: 1 })
    .lean();

  let rows = obs.map((o) => {
    const cust = o.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
    const acct = o.accountId as unknown as {
      _id?: Types.ObjectId;
      status?: string;
      creditEnabled?: boolean;
      outstandingPaise?: number;
      lastRepaymentAt?: Date;
    } | null;
    const daysOverdue = Math.max(1, Math.floor((now.getTime() - new Date(o.dueDate).getTime()) / 86400000));
    return {
      ...o,
      customerId: String(cust?._id || o.customerId),
      customerName: cust?.fullName || 'Customer',
      customerMobile: cust?.mobile || '—',
      accountStatus: acct?.creditEnabled === false ? 'credit_disabled' : acct?.status || 'active',
      accountOutstandingPaise: acct?.outstandingPaise || o.remainingPaise,
      lastRepaymentAt: acct?.lastRepaymentAt,
      daysOverdue,
    };
  });

  if (bucket === '1_7') rows = rows.filter((r) => r.daysOverdue >= 1 && r.daysOverdue <= 7);
  else if (bucket === '8_15') rows = rows.filter((r) => r.daysOverdue >= 8 && r.daysOverdue <= 15);
  else if (bucket === '16_30') rows = rows.filter((r) => r.daysOverdue >= 16 && r.daysOverdue <= 30);
  else if (bucket === '31_60') rows = rows.filter((r) => r.daysOverdue >= 31 && r.daysOverdue <= 60);
  else if (bucket === '60_plus') rows = rows.filter((r) => r.daysOverdue > 60);

  return rows;
}

export async function sendDeduplicatedObligationReminder(
  actor: CreditActorContext,
  obligationId: string
) {
  const ob = await ShopkeeperRepaymentObligation.findOne({ _id: obligationId, shopId: actor.shopId });
  if (!ob) throw new AppError(404, 'Repayment obligation not found', 'NOT_FOUND');

  const now = new Date();
  if (ob.lastReminderAt && now.getTime() - new Date(ob.lastReminderAt).getTime() < 12 * 3600 * 1000) {
    throw new AppError(409, 'Reminder already dispatched recently for this due obligation', 'DUPLICATE_REMINDER_PREVENTED');
  }

  ob.lastReminderAt = now;
  await ob.save();

  await notificationService.dispatch({
    userId: ob.customerId,
    event: 'CREDIT_DUE_REMINDER',
    category: 'payments',
    title: `Khata Payment Reminder (${ob.obligationNumber})`,
    message: `Remaining balance ₹${(ob.remainingPaise / 100).toFixed(2)} for order ${ob.orderNumber || ob.creditTxnRef} is due ${new Date(ob.dueDate).toLocaleDateString('en-IN')}.`,
    dedupeKey: `khata_rem_${ob._id}_${now.toISOString().slice(0, 10)}`,
  }).catch(() => undefined);

  await emitCreditEvents({
    shopId: actor.shopId,
    customerId: ob.customerId,
    accountId: ob.accountId,
    events: ['credit:due-approaching'],
    payload: { obligationNumber: ob.obligationNumber, remainingPaise: ob.remainingPaise },
  });
  return ob;
}

export async function getCreditLedgerEntries(
  actor: CreditActorContext,
  query: { customerId?: string; type?: string; search?: string; page?: number; limit?: number }
) {
  const filter: Record<string, unknown> = { shopId: actor.shopId };
  if (query.customerId && Types.ObjectId.isValid(query.customerId)) {
    filter.customerId = new Types.ObjectId(query.customerId);
  }
  if (query.type && query.type !== 'all') {
    filter.type = query.type;
  }
  if (query.search?.trim()) {
    const rx = new RegExp(query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ transactionRef: rx }, { orderNumber: rx }, { paymentReference: rx }, { notes: rx }];
  }

  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));

  const [entries, total] = await Promise.all([
    ShopkeeperCreditTransaction.find(filter)
      .populate('customerId', 'fullName mobile')
      .populate('createdBy', 'fullName')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ShopkeeperCreditTransaction.countDocuments(filter),
  ]);

  return {
    items: entries.map((e) => {
      const eff = classifyLedgerEffect(e);
      const cust = e.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      return {
        ...e,
        customerName: cust?.fullName || 'Customer',
        customerMobile: cust?.mobile || '—',
        debitPaise: eff.debitPaise,
        creditPaise: eff.creditPaise,
      };
    }),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getCustomerStatementForShop(
  actor: CreditActorContext,
  customerId: string,
  query: { startDate?: string; endDate?: string; typeFilter?: string }
) {
  const acct = await ShopkeeperCreditAccount.findOne({ shopId: actor.shopId, customerId }).lean();
  if (!acct) throw new AppError(404, 'Customer credit account not found', 'NOT_FOUND');

  const statement = await generateCreditStatementPayload({
    accountId: acct._id,
    from: query.startDate ? new Date(`${query.startDate}T00:00:00+05:30`) : undefined,
    to: query.endDate ? new Date(`${query.endDate}T23:59:59.999+05:30`) : undefined,
    typeFilter: query.typeFilter,
  });

  await emitCreditEvents({
    shopId: actor.shopId,
    customerId: acct.customerId,
    accountId: acct._id,
    events: ['credit:statement-generated'],
  });
  return statement;
}

export async function getCreditReportsSummary(
  actor: CreditActorContext,
  query: { datePreset?: string; startDate?: string; endDate?: string }
) {
  const { preset, from, to } = resolveCreditDateWindow({
    preset: query.datePreset,
    startDate: query.startDate,
    endDate: query.endDate,
  });
  const [dash, overdue, customers] = await Promise.all([
    getRetailerCreditDashboard(actor, { datePreset: preset, startDate: query.startDate, endDate: query.endDate }),
    listOverdueObligations(actor),
    listCreditCustomers(actor, { limit: 100 }),
  ]);

  const txns = await ShopkeeperCreditTransaction.find({
    shopId: actor.shopId,
    createdAt: { $gte: from, $lte: to },
  }).lean();

  const totalCreditSalesWindowPaise = txns
    .filter((t) => ['credit_sale', 'CREDIT_SALE'].includes(t.type))
    .reduce((s, t) => s + t.amountPaise, 0);
  const totalRepaidWindowPaise = txns
    .filter((t) => ['repayment', 'partial_repayment', 'full_repayment', 'REPAYMENT'].includes(t.type) && t.verificationStatus === 'verified')
    .reduce((s, t) => s + t.amountPaise, 0);

  const aging = {
    bucket_1_7: overdue.filter((r) => r.daysOverdue <= 7).reduce((s, r) => s + r.remainingPaise, 0),
    bucket_8_15: overdue.filter((r) => r.daysOverdue >= 8 && r.daysOverdue <= 15).reduce((s, r) => s + r.remainingPaise, 0),
    bucket_16_30: overdue.filter((r) => r.daysOverdue >= 16 && r.daysOverdue <= 30).reduce((s, r) => s + r.remainingPaise, 0),
    bucket_31_60: overdue.filter((r) => r.daysOverdue >= 31 && r.daysOverdue <= 60).reduce((s, r) => s + r.remainingPaise, 0),
    bucket_60_plus: overdue.filter((r) => r.daysOverdue > 60).reduce((s, r) => s + r.remainingPaise, 0),
  };

  return {
    window: { preset, from, to },
    summary: {
      totalCreditSalesWindowPaise,
      totalRepaidWindowPaise,
      recoveryRatePct:
        totalCreditSalesWindowPaise > 0
          ? Number(Math.min(100, (totalRepaidWindowPaise / totalCreditSalesWindowPaise) * 100).toFixed(2))
          : 0,
      ...dash.kpis,
    },
    aging,
    customers: customers.items,
    overdueAccounts: overdue,
  };
}

export async function getCreditNotifications(actor: CreditActorContext) {
  const shop = await Shop.findById(actor.shopId).select('ownerId').lean();
  const [ownerNotifs, recentObligations] = await Promise.all([
    shop?.ownerId
      ? Notification.find({
          userId: shop.ownerId,
          $or: [{ event: /CREDIT|KHATA/i }, { category: 'payments' }],
        })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean()
      : [],
    ShopkeeperRepaymentObligation.find({ shopId: actor.shopId, lastReminderAt: { $exists: true } })
      .populate('customerId', 'fullName mobile')
      .sort({ lastReminderAt: -1 })
      .limit(30)
      .lean(),
  ]);
  return { notifications: ownerNotifs, reminderLog: recentObligations };
}

export async function getAndUpdateCreditRolePermissions(
  actor: CreditActorContext,
  updates?: Array<{ roleCode: string; permissions: string[] }>
) {
  await ensureShopPresetRoles(actor.shopId);
  if (updates && updates.length > 0) {
    if (!actor.isOwner && actor.actorRole !== 'store_manager') {
      throw new AppError(403, 'Only owner or store manager can modify credit role permissions', 'FORBIDDEN');
    }
    const creditPerms = new Set(['khata.manage', 'credit.approve', 'credit.limit.manage', 'credit.repayment.record', 'credit.reverse', 'credit.adjust']);
    for (const u of updates) {
      const role = await RetailerStaffRole.findOne({ shopId: actor.shopId, roleCode: u.roleCode });
      if (!role) continue;
      const nonCreditPerms = role.permissions.filter((p) => !creditPerms.has(p));
      const cleanCredit = u.permissions.filter((p) => creditPerms.has(p));
      role.permissions = Array.from(new Set([...nonCreditPerms, ...cleanCredit]));
      await role.save();
    }
    await recordCreditAudit(actor, 'CREDIT_PERMISSIONS_UPDATED', String(actor.shopId));
  }
  return RetailerStaffRole.find({ shopId: actor.shopId }).sort({ isSystemPreset: -1, name: 1 }).lean();
}
