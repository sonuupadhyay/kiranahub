import { Types } from 'mongoose';
import { Shop, Wholesaler } from '../models/Business.js';
import {
  CREDIT_LIFECYCLE_STATUSES,
  CreditAccountMeta,
  CreditAdjustment,
  CreditAuditLog,
  CreditGlobalSettings,
  CreditLifecycleStatus,
  CreditLimitHistory,
  CreditReconciliation,
  CreditRequest,
  CreditReservation,
  CreditSystemType,
  LenderApiLog,
  LenderProduct,
  LenderWebhookEvent,
} from '../models/CreditManagement.js';
import {
  LenderApplication,
  LenderConfig,
  LenderTransaction,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { User } from '../models/User.js';
import { decryptSensitive, generateRef, verifyHmac } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';
import { postBalancedJournalEntry } from './financeAccounting.js';
import { notificationService } from './notifications.js';

export async function getOrCreateCreditSettings() {
  let settings = await CreditGlobalSettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await CreditGlobalSettings.create({ key: 'default' });
    } catch {
      settings = await CreditGlobalSettings.findOne({ key: 'default' });
    }
  }
  return settings!;
}

let activeCreditSync: Promise<void> | null = null;

export async function syncCreditManagementMetadata() {
  if (activeCreditSync) return activeCreditSync;
  activeCreditSync = runCreditSyncImpl().finally(() => {
    activeCreditSync = null;
  });
  return activeCreditSync;
}

async function runCreditSyncImpl() {
  const settings = await getOrCreateCreditSettings();
  const now = new Date();
  const graceMs = (settings.overdueGraceDays || 0) * 86400000;

  // 1. Sync System A (Customer-Retailer) metadata overlays
  const [crAccounts, crMetas] = await Promise.all([
    ShopkeeperCreditAccount.find().lean(),
    CreditAccountMeta.find({ creditSystem: 'customer_retailer' }).lean(),
  ]);
  const crMetaMap = new Map(crMetas.map((m) => [String(m.accountId), m]));
  for (const a of crAccounts) {
    if (!crMetaMap.has(String(a._id))) {
      const txns = await ShopkeeperCreditTransaction.find({ accountId: a._id }).select('type amountPaise createdAt').lean();
      const totalRepaid = txns.filter((t) => t.type === 'repayment').reduce((s, t) => s + t.amountPaise, 0);
      const totalUtil = txns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
      const lastRepay = txns.filter((t) => t.type === 'repayment').sort((x, y) => +new Date((y as any).createdAt || 0) - +new Date((x as any).createdAt || 0))[0];
      const isOverdue = Boolean(a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() + graceMs < now.getTime());
      const derivedStatus: CreditLifecycleStatus =
        a.status === 'blocked'
          ? 'suspended'
          : isOverdue
            ? 'overdue'
            : a.creditLimitPaise > 0 && a.outstandingPaise >= a.creditLimitPaise
              ? 'fully_utilized'
              : a.outstandingPaise > 0
                ? 'partially_utilized'
                : 'active';
      try {
        await CreditAccountMeta.create({
          creditSystem: 'customer_retailer',
          accountId: a._id,
          lifecycleStatus: derivedStatus,
          totalRepaidPaise: totalRepaid,
          totalUtilizedPaise: totalUtil,
          ...(lastRepay ? { lastRepaymentAt: (lastRepay as any).createdAt, lastRepaymentPaise: lastRepay.amountPaise } : {}),
        });
      } catch {
        // Race-safe
      }
    }
  }

  // 2. Sync System B (Retailer-Wholesaler) metadata overlays
  const [rwAccounts, rwMetas] = await Promise.all([
    SupplierCreditAccount.find().lean(),
    CreditAccountMeta.find({ creditSystem: 'retailer_wholesaler' }).lean(),
  ]);
  const rwMetaMap = new Map(rwMetas.map((m) => [String(m.accountId), m]));
  for (const a of rwAccounts) {
    if (!rwMetaMap.has(String(a._id))) {
      const txns = await SupplierCreditTransaction.find({ accountId: a._id }).select('type amountPaise createdAt').lean();
      const totalRepaid = txns.filter((t) => t.type === 'repayment').reduce((s, t) => s + t.amountPaise, 0);
      const totalUtil = txns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
      const lastRepay = txns.filter((t) => t.type === 'repayment').sort((x, y) => +new Date((y as any).createdAt || 0) - +new Date((x as any).createdAt || 0))[0];
      const isOverdue = Boolean(a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() + graceMs < now.getTime());
      const derivedStatus: CreditLifecycleStatus =
        a.status === 'pending'
          ? 'pending_approval'
          : a.status === 'rejected'
            ? 'rejected'
            : a.status === 'blocked'
              ? 'suspended'
              : isOverdue
                ? 'overdue'
                : a.creditLimitPaise > 0 && a.outstandingPaise >= a.creditLimitPaise
                  ? 'fully_utilized'
                  : a.outstandingPaise > 0
                    ? 'partially_utilized'
                    : 'active';
      try {
        await CreditAccountMeta.create({
          creditSystem: 'retailer_wholesaler',
          accountId: a._id,
          lifecycleStatus: derivedStatus,
          totalRepaidPaise: totalRepaid,
          totalUtilizedPaise: totalUtil,
          ...(lastRepay ? { lastRepaymentAt: (lastRepay as any).createdAt, lastRepaymentPaise: lastRepay.amountPaise } : {}),
        });
      } catch {
        // Race-safe
      }
    }
  }

  // 3. Seed LenderProduct records from verified LenderConfig partners if none exist yet for a lender
  const lenders = await LenderConfig.find().lean();
  for (const l of lenders) {
    const existingProd = await LenderProduct.countDocuments({ lenderCode: l.code });
    if (existingProd === 0) {
      for (const t of l.supportedTypes || ['b2c_personal', 'b2b_business']) {
        const pCode = `${l.code}_${t.toUpperCase()}`.slice(0, 32);
        try {
          await LenderProduct.create({
            productCode: pCode,
            lenderId: l._id,
            lenderCode: l.code,
            lenderName: l.name,
            name: `${l.name} (${t === 'b2b_business' ? 'B2B Working Capital' : 'B2C Instant Credit'})`,
            eligibleApplicantType: t,
            minAmountPaise: l.minAmountPaise || 50000,
            maxAmountPaise: l.maxAmountPaise || 50000000,
            tenureOptionsDays: [15, 30, 60, 90],
            aprBps: l.aprRangeBps?.min || 1400,
            processingFeeBps: 150,
            interestInfo: `${((l.aprRangeBps?.min || 1400) / 100).toFixed(2)}% - ${((l.aprRangeBps?.max || 2400) / 100).toFixed(2)}% p.a. (Partner Supplied)`,
            feesAndChargesInfo: '1.50% processing fee per partner KFS schedule',
            source: 'lender_metadata',
            version: 1,
            status: l.isActive ? 'active' : 'inactive',
          });
        } catch {
          // Race-safe
        }
      }
    }
  }
}

export function deriveAccountSnapshot(params: {
  creditLimitPaise: number;
  outstandingPaise: number;
  reservedPaise: number;
  nextDueDate?: Date;
  baseStatus: string;
  metaStatus?: string;
  nearLimitPct: number;
  graceMs: number;
}) {
  const now = Date.now();
  const limit = Math.max(0, params.creditLimitPaise || 0);
  const utilized = Math.max(0, params.outstandingPaise || 0);
  const reserved = Math.max(0, params.reservedPaise || 0);
  const available = Math.max(0, limit - utilized - reserved);
  const utilizationPct = limit > 0 ? Math.min(999, Math.round(((utilized + reserved) * 100) / limit)) : 0;
  const isOverdue = Boolean(utilized > 0 && params.nextDueDate && new Date(params.nextDueDate).getTime() + params.graceMs < now);
  const daysOverdue = isOverdue && params.nextDueDate ? Math.max(1, Math.floor((now - new Date(params.nextDueDate).getTime()) / 86400000)) : 0;
  const isNearLimit = limit > 0 && utilizationPct >= params.nearLimitPct && utilized < limit;
  let effectiveStatus = params.metaStatus || params.baseStatus || 'active';
  if (params.baseStatus === 'blocked') effectiveStatus = 'suspended';
  else if (params.baseStatus === 'pending') effectiveStatus = 'pending_approval';
  else if (params.baseStatus === 'rejected') effectiveStatus = 'rejected';
  else if (isOverdue && !['on_hold', 'suspended', 'closed'].includes(effectiveStatus)) effectiveStatus = 'overdue';

  return {
    approvedLimitPaise: limit,
    utilizedPaise: utilized,
    reservedPaise: reserved,
    availableCreditPaise: available,
    outstandingPaise: utilized,
    utilizationPct,
    isOverdue,
    daysOverdue,
    overdueAmountPaise: isOverdue ? utilized : 0,
    isNearLimit,
    lifecycleStatus: effectiveStatus,
  };
}

export async function reserveOrderCredit(params: {
  creditSystem: 'customer_retailer' | 'retailer_wholesaler';
  accountId: Types.ObjectId | string;
  orderId: Types.ObjectId | string;
  orderNumber: string;
  amountPaise: number;
  dueDate?: Date;
  idempotencyKey?: string;
  actorId?: Types.ObjectId | string;
}) {
  if (params.amountPaise <= 0) throw new AppError(400, 'Reservation amount must be positive', 'INVALID_AMOUNT');
  if (params.idempotencyKey) {
    const existing = await CreditReservation.findOne({ idempotencyKey: params.idempotencyKey }).lean();
    if (existing) return { reservation: existing, idempotent: true };
  }

  const acct =
    params.creditSystem === 'customer_retailer'
      ? await ShopkeeperCreditAccount.findById(params.accountId).lean()
      : await SupplierCreditAccount.findById(params.accountId).lean();
  if (!acct) throw new AppError(404, 'Credit account not found', 'CREDIT_ACCOUNT_NOT_FOUND');
  if (acct.status !== 'active') throw new AppError(403, `Credit account is ${acct.status}`, 'CREDIT_ACCOUNT_INACTIVE');

  const meta = await CreditAccountMeta.findOne({ creditSystem: params.creditSystem, accountId: acct._id }).lean();
  if (meta && ['on_hold', 'suspended', 'closed', 'rejected'].includes(meta.lifecycleStatus)) {
    throw new AppError(403, `Credit facility is ${meta.lifecycleStatus}`, 'CREDIT_ACCOUNT_RESTRICTED');
  }

  const availableBefore = Math.max(0, acct.creditLimitPaise - acct.outstandingPaise - (meta?.reservedPaise || 0));
  if (params.amountPaise > availableBefore) {
    throw new AppError(400, `Insufficient available credit limit (Available: ₹${(availableBefore / 100).toFixed(2)})`, 'CREDIT_LIMIT_EXCEEDED');
  }

  await CreditAccountMeta.findOneAndUpdate(
    { creditSystem: params.creditSystem, accountId: acct._id },
    { $inc: { reservedPaise: params.amountPaise } },
    { upsert: true }
  );

  const rsv = await CreditReservation.create({
    reservationRef: generateRef('CRSV'),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    creditSystem: params.creditSystem,
    accountId: acct._id,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    reservedAmountPaise: params.amountPaise,
    utilizedAmountPaise: 0,
    releasedAmountPaise: 0,
    availableBeforePaise: availableBefore,
    availableAfterPaise: availableBefore - params.amountPaise,
    dueDate: params.dueDate,
    status: 'reserved',
  });

  await CreditAuditLog.create({
    creditSystem: params.creditSystem,
    action: 'CREDIT_RESERVED',
    entityType: 'CreditReservation',
    entityId: String(rsv._id),
    ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
    summary: `Reserved ₹${(params.amountPaise / 100).toFixed(2)} for order ${params.orderNumber}`,
  });
  await publishDomainEvent({
    eventType: 'CREDIT_RESERVATION_UPDATED',
    aggregateType: 'CreditReservation',
    aggregateId: String(rsv._id),
    payload: { creditSystem: params.creditSystem, orderNumber: params.orderNumber, status: 'reserved' },
    targetRoles: ['super_admin', 'finance_manager'],
  });

  return { reservation: rsv.toObject(), idempotent: false };
}

export async function convertReservationToUtilized(params: {
  reservationId: string;
  utilizeAmountPaise?: number;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const rsv = await CreditReservation.findById(params.reservationId);
  if (!rsv) throw new AppError(404, 'Credit reservation not found', 'NOT_FOUND');
  if (['utilized', 'released', 'cancelled'].includes(rsv.status)) {
    return { reservation: rsv.toObject(), idempotent: true };
  }
  const remainingReserved = Math.max(0, rsv.reservedAmountPaise - rsv.utilizedAmountPaise - rsv.releasedAmountPaise);
  const applyAmt = params.utilizeAmountPaise !== undefined ? Math.min(remainingReserved, Math.round(params.utilizeAmountPaise)) : remainingReserved;
  if (applyAmt <= 0) throw new AppError(400, 'No remaining reserved credit to utilize', 'INVALID_STATE');

  if (rsv.creditSystem === 'customer_retailer') {
    const acct = await ShopkeeperCreditAccount.findById(rsv.accountId);
    if (!acct) throw new AppError(404, 'Khata account not found');
    const before = acct.outstandingPaise;
    acct.outstandingPaise += applyAmt;
    acct.nextDueDate = rsv.dueDate || new Date(Date.now() + acct.durationDays * 86400000);
    await acct.save();
    await ShopkeeperCreditTransaction.create({
      transactionRef: generateRef('KHT-UTL'),
      accountId: acct._id,
      shopId: acct.shopId,
      customerId: acct.customerId,
      type: 'credit_sale',
      amountPaise: applyAmt,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      orderId: rsv.orderId,
      dueDate: acct.nextDueDate,
      notes: `Reservation ${rsv.reservationRef} converted to utilization (${rsv.orderNumber})`,
      createdBy: new Types.ObjectId(String(params.actorId)),
    });
  } else {
    const acct = await SupplierCreditAccount.findById(rsv.accountId);
    if (!acct) throw new AppError(404, 'Supplier credit account not found');
    const before = acct.outstandingPaise;
    acct.outstandingPaise += applyAmt;
    acct.nextDueDate = rsv.dueDate || new Date(Date.now() + acct.durationDays * 86400000);
    await acct.save();
    await SupplierCreditTransaction.create({
      transactionRef: generateRef('SUP-UTL'),
      accountId: acct._id,
      wholesalerId: acct.wholesalerId,
      buyerId: acct.buyerId,
      type: 'credit_sale',
      amountPaise: applyAmt,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      orderId: rsv.orderId,
      dueDate: acct.nextDueDate,
      notes: `Reservation ${rsv.reservationRef} converted to utilization (${rsv.orderNumber})`,
      createdBy: new Types.ObjectId(String(params.actorId)),
    });
  }

  rsv.utilizedAmountPaise += applyAmt;
  rsv.releasedAmountPaise += Math.max(0, remainingReserved - applyAmt);
  rsv.status = rsv.releasedAmountPaise > 0 ? 'partially_utilized' : 'utilized';
  await rsv.save();

  await CreditAccountMeta.updateOne(
    { creditSystem: rsv.creditSystem, accountId: rsv.accountId },
    { $inc: { reservedPaise: -remainingReserved, totalUtilizedPaise: applyAmt } }
  );

  await publishDomainEvent({
    eventType: 'CREDIT_RESERVATION_UPDATED',
    aggregateType: 'CreditReservation',
    aggregateId: String(rsv._id),
    payload: { creditSystem: rsv.creditSystem, status: rsv.status },
    targetRoles: ['super_admin', 'finance_manager'],
  });
  return { reservation: rsv.toObject(), idempotent: false };
}

export async function releaseOrderCreditReservation(params: {
  reservationId: string;
  reason?: string;
  actorId?: Types.ObjectId | string;
}) {
  const rsv = await CreditReservation.findById(params.reservationId);
  if (!rsv) throw new AppError(404, 'Credit reservation not found', 'NOT_FOUND');
  if (['utilized', 'released', 'cancelled'].includes(rsv.status)) {
    return { reservation: rsv.toObject(), idempotent: true };
  }
  const remaining = Math.max(0, rsv.reservedAmountPaise - rsv.utilizedAmountPaise - rsv.releasedAmountPaise);
  rsv.releasedAmountPaise += remaining;
  rsv.status = 'released';
  if (params.reason) rsv.notes = params.reason;
  await rsv.save();

  if (remaining > 0) {
    await CreditAccountMeta.updateOne(
      { creditSystem: rsv.creditSystem, accountId: rsv.accountId },
      { $inc: { reservedPaise: -remaining } }
    );
  }
  await CreditAuditLog.create({
    creditSystem: rsv.creditSystem,
    action: 'CREDIT_RESERVATION_RELEASED',
    entityType: 'CreditReservation',
    entityId: String(rsv._id),
    ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
    summary: `Released ₹${(remaining / 100).toFixed(2)} reservation for order ${rsv.orderNumber}`,
  });
  return { reservation: rsv.toObject(), idempotent: false };
}

/**
 * Records verified full/partial repayment for System A, System B, or System C (lender-confirmed).
 * Prevents duplicate paymentReference posting & syncs Module 13 double-entry journal for A & B.
 */
export async function recordVerifiedRepayment(params: {
  creditSystem: CreditSystemType;
  accountId: string;
  amountPaise: number;
  paymentMethod: string;
  paymentReference: string;
  notes?: string;
  lenderConfirmed?: boolean;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const amt = Math.round(params.amountPaise);
  if (amt <= 0) throw new AppError(400, 'Repayment amount must be positive', 'INVALID_AMOUNT');
  const ref = String(params.paymentReference || '').trim();
  if (ref.length < 3) throw new AppError(400, 'Verified payment reference is required', 'PAYMENT_REF_REQUIRED');

  if (params.creditSystem === 'customer_retailer') {
    const dup = await ShopkeeperCreditTransaction.findOne({ accountId: params.accountId, type: 'repayment', paymentReference: ref }).lean();
    if (dup) throw new AppError(409, 'Duplicate repayment reference already recorded', 'DUPLICATE_REPAYMENT');
    const acct = await ShopkeeperCreditAccount.findById(params.accountId);
    if (!acct) throw new AppError(404, 'Customer-Retailer credit account not found', 'NOT_FOUND');
    if (amt > acct.outstandingPaise) throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= amt;
    await acct.save();
    const txn = await ShopkeeperCreditTransaction.create({
      transactionRef: generateRef('CR-RPY'),
      accountId: acct._id,
      shopId: acct.shopId,
      customerId: acct.customerId,
      type: 'repayment',
      amountPaise: amt,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: params.paymentMethod,
      paymentReference: ref,
      notes: params.notes || 'Admin verified Khata repayment',
      createdBy: new Types.ObjectId(String(params.actorId)),
    });
    await CreditAccountMeta.findOneAndUpdate(
      { creditSystem: 'customer_retailer', accountId: acct._id },
      {
        $set: {
          lastRepaymentAt: new Date(),
          lastRepaymentPaise: amt,
          lifecycleStatus: acct.outstandingPaise === 0 ? 'active' : 'partially_utilized',
        },
        $inc: { totalRepaidPaise: amt },
      },
      { upsert: true }
    );
    await postBalancedJournalEntry({
      idempotencyKey: `jrn_cred_cr_${String(txn._id)}`,
      sourceEvent: 'CUSTOMER_CREDIT_REPAYMENT',
      sourceType: 'receivable',
      sourceId: String(txn._id),
      reference: ref,
      channel: 'b2c',
      description: `Customer-Retailer Khata repayment (${txn.transactionRef})`,
      lines: [
        { accountCode: params.paymentMethod === 'cash' ? '1030' : '1020', debitPaise: amt, creditPaise: 0, memo: ref },
        { accountCode: '1110', debitPaise: 0, creditPaise: amt, memo: txn.transactionRef },
      ],
      actorId: params.actorId,
      actorName: params.actorName,
    });
    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      payload: { creditSystem: 'customer_retailer', amountPaise: amt, outstandingPaise: acct.outstandingPaise },
      targetRoles: ['super_admin', 'finance_manager'],
      targetUserIds: [String(acct.customerId)],
    });
    return { transaction: txn.toObject(), outstandingPaise: acct.outstandingPaise };
  }

  if (params.creditSystem === 'retailer_wholesaler') {
    const dup = await SupplierCreditTransaction.findOne({ accountId: params.accountId, type: 'repayment', paymentReference: ref }).lean();
    if (dup) throw new AppError(409, 'Duplicate B2B repayment reference already recorded', 'DUPLICATE_REPAYMENT');
    const acct = await SupplierCreditAccount.findById(params.accountId);
    if (!acct) throw new AppError(404, 'Retailer-Wholesaler credit account not found', 'NOT_FOUND');
    if (amt > acct.outstandingPaise) throw new AppError(400, 'Repayment exceeds outstanding B2B balance', 'OVERPAYMENT');

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= amt;
    await acct.save();
    const txn = await SupplierCreditTransaction.create({
      transactionRef: generateRef('RW-RPY'),
      accountId: acct._id,
      wholesalerId: acct.wholesalerId,
      buyerId: acct.buyerId,
      type: 'repayment',
      amountPaise: amt,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: params.paymentMethod,
      paymentReference: ref,
      notes: params.notes || 'Admin verified B2B supplier credit repayment',
      createdBy: new Types.ObjectId(String(params.actorId)),
    });
    await CreditAccountMeta.findOneAndUpdate(
      { creditSystem: 'retailer_wholesaler', accountId: acct._id },
      {
        $set: {
          lastRepaymentAt: new Date(),
          lastRepaymentPaise: amt,
          lifecycleStatus: acct.outstandingPaise === 0 ? 'active' : 'partially_utilized',
        },
        $inc: { totalRepaidPaise: amt },
      },
      { upsert: true }
    );
    await postBalancedJournalEntry({
      idempotencyKey: `jrn_cred_rw_${String(txn._id)}`,
      sourceEvent: 'B2B_CREDIT_REPAYMENT',
      sourceType: 'receivable',
      sourceId: String(txn._id),
      reference: ref,
      channel: 'b2b',
      description: `Retailer-Wholesaler B2B credit repayment (${txn.transactionRef})`,
      lines: [
        { accountCode: params.paymentMethod === 'cash' ? '1030' : '1020', debitPaise: amt, creditPaise: 0, memo: ref },
        { accountCode: '1120', debitPaise: 0, creditPaise: amt, memo: txn.transactionRef },
      ],
      actorId: params.actorId,
      actorName: params.actorName,
    });
    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      payload: { creditSystem: 'retailer_wholesaler', amountPaise: amt, outstandingPaise: acct.outstandingPaise },
      targetRoles: ['super_admin', 'finance_manager'],
      targetUserIds: [String(acct.buyerId)],
    });
    return { transaction: txn.toObject(), outstandingPaise: acct.outstandingPaise };
  }

  // Third-Party Lender repayment requires verified lender confirmation!
  if (!params.lenderConfirmed) {
    throw new AppError(400, 'Third-party lender repayments require verified lender confirmation or webhook event.', 'LENDER_CONFIRMATION_REQUIRED');
  }
  const app = await LenderApplication.findById(params.accountId);
  if (!app) throw new AppError(404, 'Lender credit account not found', 'NOT_FOUND');
  const dupLnd = await LenderTransaction.findOne({ applicationId: app._id, webhookId: ref }).lean();
  if (dupLnd) throw new AppError(409, 'Duplicate lender repayment reference', 'DUPLICATE_REPAYMENT');
  if (amt > app.outstandingPaise) throw new AppError(400, 'Repayment exceeds lender outstanding balance', 'OVERPAYMENT');

  app.outstandingPaise -= amt;
  if (app.outstandingPaise === 0) {
    app.status = 'closed';
    app.repaymentSchedule.forEach((s) => {
      s.status = 'paid';
      s.paidAt = new Date();
    });
  }
  await app.save();
  const ltx = await LenderTransaction.create({
    transactionRef: generateRef('LND-RPY'),
    applicationId: app._id,
    eventType: 'REPAYMENT_CONFIRMED',
    amountPaise: amt,
    status: app.status,
    isTestData: app.isTestData,
    webhookId: ref,
    notes: params.notes || 'Lender-verified repayment reconciliation',
  });
  return { transaction: ltx.toObject(), outstandingPaise: app.outstandingPaise };
}

export async function decideCreditRequest(params: {
  requestId: string;
  decision: 'under_review' | 'approved' | 'partially_approved' | 'rejected' | 'cancelled' | 'wholesaler_approve' | 'wholesaler_reject';
  approvedLimitPaise?: number;
  reason: string;
  effectiveFrom?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const reqDoc = await CreditRequest.findById(params.requestId);
  if (!reqDoc) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');

  if (params.decision === 'wholesaler_approve' || params.decision === 'wholesaler_reject') {
    reqDoc.wholesalerDecisionStatus = params.decision === 'wholesaler_approve' ? 'approved' : 'rejected';
    reqDoc.wholesalerDecidedBy = new Types.ObjectId(String(params.actorId));
    reqDoc.wholesalerDecidedAt = new Date();
    if (params.decision === 'wholesaler_reject') reqDoc.status = 'rejected';
    reqDoc.approvalHistory.push({
      status: `wholesaler_${reqDoc.wholesalerDecisionStatus}`,
      approvedLimitPaise: reqDoc.approvedLimitPaise,
      actorId: new Types.ObjectId(String(params.actorId)),
      actorName: params.actorName,
      note: params.reason,
      timestamp: new Date(),
    });
    await reqDoc.save();
    await publishDomainEvent({ eventType: 'CREDIT_REQUEST_UPDATED', aggregateType: 'CreditRequest', aggregateId: String(reqDoc._id), payload: { status: reqDoc.status, wholesalerDecisionStatus: reqDoc.wholesalerDecisionStatus }, targetRoles: ['super_admin', 'finance_manager'] });
    return reqDoc.toObject();
  }

  if (params.decision === 'approved' || params.decision === 'partially_approved') {
    if (reqDoc.creditSystem === 'retailer_wholesaler' && reqDoc.wholesalerApprovalRequired && reqDoc.wholesalerDecisionStatus !== 'approved') {
      throw new AppError(400, 'Wholesaler approval is required before finalizing this B2B credit request.', 'WHOLESALER_APPROVAL_REQUIRED');
    }
    const finalLimit = params.approvedLimitPaise !== undefined ? Math.round(params.approvedLimitPaise) : reqDoc.requestedLimitPaise;
    if (finalLimit <= 0) throw new AppError(400, 'Approved credit limit must be positive', 'INVALID_LIMIT');

    const effectiveDate = params.effectiveFrom ? new Date(params.effectiveFrom) : new Date();
    let targetAccountId = reqDoc.accountId;
    let prevLimit = reqDoc.currentLimitPaise || 0;

    if (reqDoc.creditSystem === 'customer_retailer') {
      let acct = targetAccountId
        ? await ShopkeeperCreditAccount.findById(targetAccountId)
        : await ShopkeeperCreditAccount.findOne({ shopId: reqDoc.shopId, customerId: reqDoc.customerId });
      if (acct) {
        prevLimit = acct.creditLimitPaise;
        acct.creditLimitPaise = finalLimit;
        acct.status = 'active';
        await acct.save();
      } else if (reqDoc.shopId && reqDoc.customerId) {
        acct = await ShopkeeperCreditAccount.create({
          shopId: reqDoc.shopId,
          customerId: reqDoc.customerId,
          creditLimitPaise: finalLimit,
          outstandingPaise: 0,
          durationDays: [7, 15, 30].includes(reqDoc.requestedTenureDays) ? (reqDoc.requestedTenureDays as 7 | 15 | 30) : 15,
          status: 'active',
        });
      }
      targetAccountId = acct?._id;
    } else {
      let acct = targetAccountId
        ? await SupplierCreditAccount.findById(targetAccountId)
        : await SupplierCreditAccount.findOne({ wholesalerId: reqDoc.wholesalerId, buyerId: reqDoc.buyerId });
      if (acct) {
        prevLimit = acct.creditLimitPaise;
        acct.creditLimitPaise = finalLimit;
        acct.durationDays = reqDoc.requestedTenureDays || acct.durationDays;
        acct.status = 'active';
        acct.approvedBy = new Types.ObjectId(String(params.actorId));
        acct.approvedAt = new Date();
        await acct.save();
      } else if (reqDoc.wholesalerId && reqDoc.buyerId) {
        acct = await SupplierCreditAccount.create({
          wholesalerId: reqDoc.wholesalerId,
          buyerId: reqDoc.buyerId,
          creditLimitPaise: finalLimit,
          outstandingPaise: 0,
          durationDays: reqDoc.requestedTenureDays || 30,
          status: 'active',
          approvedBy: new Types.ObjectId(String(params.actorId)),
          approvedAt: new Date(),
        });
      }
      targetAccountId = acct?._id;
    }

    if (targetAccountId) {
      reqDoc.accountId = targetAccountId;
      await CreditAccountMeta.findOneAndUpdate(
        { creditSystem: reqDoc.creditSystem, accountId: targetAccountId },
        { $set: { lifecycleStatus: 'active', effectiveFrom: effectiveDate, updatedBy: new Types.ObjectId(String(params.actorId)), updatedByName: params.actorName } },
        { upsert: true }
      );
      await CreditLimitHistory.create({
        creditSystem: reqDoc.creditSystem,
        accountId: targetAccountId,
        requestId: reqDoc._id,
        previousLimitPaise: prevLimit,
        newLimitPaise: finalLimit,
        previousStatus: reqDoc.status,
        newStatus: 'active',
        effectiveFrom: effectiveDate,
        reason: params.reason,
        changedBy: new Types.ObjectId(String(params.actorId)),
        changedByName: params.actorName,
      });
    }

    reqDoc.approvedLimitPaise = finalLimit;
    reqDoc.effectiveFrom = effectiveDate;
  }

  reqDoc.status = params.decision;
  reqDoc.decisionReason = params.reason;
  reqDoc.decidedBy = new Types.ObjectId(String(params.actorId));
  reqDoc.decidedByName = params.actorName;
  reqDoc.decidedAt = new Date();
  reqDoc.approvalHistory.push({
    status: params.decision,
    approvedLimitPaise: reqDoc.approvedLimitPaise,
    actorId: new Types.ObjectId(String(params.actorId)),
    actorName: params.actorName,
    note: params.reason,
    timestamp: new Date(),
  });
  await reqDoc.save();

  await CreditAuditLog.create({
    creditSystem: reqDoc.creditSystem,
    action: `CREDIT_REQUEST_${params.decision.toUpperCase()}`,
    entityType: 'CreditRequest',
    entityId: String(reqDoc._id),
    actorId: new Types.ObjectId(String(params.actorId)),
    actorName: params.actorName,
    summary: `${reqDoc.requestNumber} -> ${params.decision} (${params.reason})`,
  });

  const targetUser = reqDoc.customerId || reqDoc.buyerId;
  if (targetUser) {
    await notificationService.dispatch({
      userId: targetUser,
      event: `CREDIT_REQUEST_${params.decision.toUpperCase()}`,
      title: `Credit Request ${reqDoc.requestNumber} ${params.decision.replace(/_/g, ' ')}`,
      message: params.reason,
    });
  }
  await publishDomainEvent({ eventType: 'CREDIT_REQUEST_UPDATED', aggregateType: 'CreditRequest', aggregateId: String(reqDoc._id), payload: { status: reqDoc.status }, targetRoles: ['super_admin', 'finance_manager'] });
  return reqDoc.toObject();
}

export async function updateCreditLimitAndStatus(params: {
  creditSystem: 'customer_retailer' | 'retailer_wholesaler';
  accountId: string;
  creditLimitPaise?: number;
  lifecycleStatus?: CreditLifecycleStatus;
  reason: string;
  effectiveFrom?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const acct =
    params.creditSystem === 'customer_retailer'
      ? await ShopkeeperCreditAccount.findById(params.accountId)
      : await SupplierCreditAccount.findById(params.accountId);
  if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

  const prevLimit = acct.creditLimitPaise;
  const prevBaseStatus = acct.status;
  const newLimit = params.creditLimitPaise !== undefined ? Math.round(params.creditLimitPaise) : prevLimit;
  if (newLimit < 0) throw new AppError(400, 'Credit limit cannot be negative', 'INVALID_LIMIT');

  if (params.creditLimitPaise !== undefined) {
    acct.creditLimitPaise = newLimit;
  }
  if (params.lifecycleStatus) {
    if (!CREDIT_LIFECYCLE_STATUSES.includes(params.lifecycleStatus)) {
      throw new AppError(400, 'Invalid credit lifecycle status', 'INVALID_STATUS');
    }
    if (['suspended', 'on_hold', 'closed'].includes(params.lifecycleStatus)) {
      acct.status = 'blocked';
    } else if (params.lifecycleStatus === 'rejected' && params.creditSystem === 'retailer_wholesaler') {
      (acct as any).status = 'rejected';
    } else if (['active', 'partially_utilized', 'fully_utilized', 'repayment_due', 'overdue'].includes(params.lifecycleStatus)) {
      acct.status = 'active';
    }
  }
  await acct.save();

  await CreditAccountMeta.findOneAndUpdate(
    { creditSystem: params.creditSystem, accountId: acct._id },
    {
      $set: {
        ...(params.lifecycleStatus ? { lifecycleStatus: params.lifecycleStatus } : {}),
        ...(params.effectiveFrom ? { effectiveFrom: new Date(params.effectiveFrom) } : {}),
        updatedBy: new Types.ObjectId(String(params.actorId)),
        updatedByName: params.actorName,
      },
    },
    { upsert: true }
  );

  await CreditLimitHistory.create({
    creditSystem: params.creditSystem,
    accountId: acct._id,
    previousLimitPaise: prevLimit,
    newLimitPaise: newLimit,
    previousStatus: prevBaseStatus,
    newStatus: params.lifecycleStatus || acct.status,
    effectiveFrom: params.effectiveFrom ? new Date(params.effectiveFrom) : new Date(),
    reason: params.reason,
    changedBy: new Types.ObjectId(String(params.actorId)),
    changedByName: params.actorName,
  });

  await CreditAuditLog.create({
    creditSystem: params.creditSystem,
    action: 'CREDIT_LIMIT_OR_STATUS_UPDATED',
    entityType: params.creditSystem === 'customer_retailer' ? 'ShopkeeperCreditAccount' : 'SupplierCreditAccount',
    entityId: String(acct._id),
    actorId: new Types.ObjectId(String(params.actorId)),
    actorName: params.actorName,
    summary: `Limit ${prevLimit} -> ${newLimit} paise; status=${params.lifecycleStatus || acct.status}`,
  });

  await publishDomainEvent({
    eventType: 'CREDIT_LIMIT_UPDATED',
    aggregateType: 'CreditAccount',
    aggregateId: String(acct._id),
    payload: { creditSystem: params.creditSystem, creditLimitPaise: newLimit, status: params.lifecycleStatus || acct.status },
    targetRoles: ['super_admin', 'finance_manager'],
  });
  return acct.toObject();
}

export async function processThirdPartyLenderWebhook(params: {
  webhookEventId: string;
  lenderCode: string;
  eventType: string;
  externalReference?: string;
  applicationNumber: string;
  status?: string;
  approvedLimitPaise?: number;
  outstandingPaise?: number;
  rawBody: string;
  signature: string;
  payload: Record<string, unknown>;
}) {
  const lender = await LenderConfig.findOne({ code: params.lenderCode }).select('+webhookSecretEncrypted').lean();
  let secret: string | undefined;
  if (lender?.webhookSecretEncrypted) {
    try {
      secret = decryptSensitive(lender.webhookSecretEncrypted);
    } catch {
      secret = undefined;
    }
  }
  const sigValid = verifyHmac(params.rawBody, params.signature, secret);
  if (!sigValid) {
    await LenderWebhookEvent.create({
      webhookEventId: params.webhookEventId || generateRef('WHK-REJ'),
      lenderCode: params.lenderCode || 'UNKNOWN',
      eventType: params.eventType || 'UNKNOWN',
      externalReference: params.externalReference || '',
      applicationNumber: params.applicationNumber || '',
      payload: params.payload,
      signatureValid: false,
      processingStatus: 'rejected',
      errorDetails: 'HMAC webhook signature mismatch',
      processedAt: new Date(),
    });
    throw new AppError(401, 'Invalid third-party lender webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const existing = await LenderWebhookEvent.findOne({ webhookEventId: params.webhookEventId }).lean();
  if (existing) {
    return { duplicate: true, event: existing };
  }

  const app = await LenderApplication.findOne({ applicationNumber: params.applicationNumber });
  if (!app) {
    const failedEvent = await LenderWebhookEvent.create({
      webhookEventId: params.webhookEventId,
      lenderCode: params.lenderCode,
      eventType: params.eventType,
      externalReference: params.externalReference || '',
      applicationNumber: params.applicationNumber,
      payload: params.payload,
      signatureValid: true,
      processingStatus: 'failed',
      errorDetails: 'Referenced lender application not found',
      processedAt: new Date(),
    });
    throw new AppError(404, 'Referenced lender application not found', 'NOT_FOUND', { eventId: failedEvent._id });
  }

  if (params.status) app.status = params.status as any;
  if (typeof params.approvedLimitPaise === 'number' && params.approvedLimitPaise >= 0) {
    app.approvedLimitPaise = Math.round(params.approvedLimitPaise);
  }
  if (typeof params.outstandingPaise === 'number' && params.outstandingPaise >= 0) {
    app.outstandingPaise = Math.round(params.outstandingPaise);
  }
  await app.save();

  await LenderTransaction.create({
    transactionRef: generateRef('LTX-WHK'),
    applicationId: app._id,
    eventType: params.eventType || 'WEBHOOK_SYNC',
    amountPaise: typeof params.outstandingPaise === 'number' ? params.outstandingPaise : 0,
    status: app.status,
    isTestData: app.isTestData,
    webhookId: params.webhookEventId,
    notes: `Verified webhook from ${params.lenderCode}`,
  });

  const storedEvent = await LenderWebhookEvent.create({
    webhookEventId: params.webhookEventId,
    lenderCode: params.lenderCode,
    eventType: params.eventType,
    externalReference: params.externalReference || '',
    applicationNumber: params.applicationNumber,
    payload: params.payload,
    signatureValid: true,
    processingStatus: 'processed',
    processedAt: new Date(),
  });

  await publishDomainEvent({
    eventType: 'LENDER_WEBHOOK_RECEIVED',
    aggregateType: 'LenderApplication',
    aggregateId: String(app._id),
    payload: { webhookEventId: params.webhookEventId, status: app.status, applicationNumber: app.applicationNumber },
    targetRoles: ['super_admin', 'finance_manager'],
    targetUserIds: [String(app.applicantId)],
  });

  return { duplicate: false, event: storedEvent.toObject(), application: app.toObject() };
}

export async function runThirdPartyLenderReconciliation(actorId?: Types.ObjectId | string, actorName = 'System') {
  const apps = await LenderApplication.find().lean();
  let evaluated = 0;
  let mismatches = 0;

  for (const a of apps) {
    const txns = await LenderTransaction.find({ applicationId: a._id }).lean();
    const disbursedSum = txns.filter((t) => t.eventType === 'DIRECT_DISBURSEMENT').reduce((s, t) => s + t.amountPaise, 0);
    const repaidSum = txns.filter((t) => t.eventType.includes('REPAYMENT')).reduce((s, t) => s + t.amountPaise, 0);
    const externalReported = Math.max(0, (a.kfsDocument?.totalRepayablePaise ?? disbursedSum) - repaidSum);
    const variance = (a.outstandingPaise || 0) - (disbursedSum > 0 ? externalReported : a.outstandingPaise || 0);
    const matchStatus =
      txns.length === 0
        ? 'missing_lender_response'
        : variance !== 0 && disbursedSum > 0
          ? 'amount_mismatch'
          : 'matched';
    if (matchStatus !== 'matched') mismatches += 1;

    await CreditReconciliation.findOneAndUpdate(
      { idempotencyKey: `recon_lnd_${String(a._id)}` },
      {
        $setOnInsert: { reconRef: generateRef('CRCN') },
        $set: {
          creditSystem: 'third_party_lender',
          lenderCode: a.lenderCode,
          targetType: 'LenderApplication',
          targetId: String(a._id),
          internalRef: a.applicationNumber,
          externalRef: txns[0]?.transactionRef || '',
          internalAmountPaise: a.outstandingPaise || 0,
          externalAmountPaise: disbursedSum > 0 ? externalReported : a.outstandingPaise || 0,
          variancePaise: variance,
          internalStatus: a.status,
          externalStatus: txns[txns.length - 1]?.status || 'no_response',
          matchStatus,
        },
      },
      { upsert: true }
    );
    evaluated += 1;
  }

  await CreditAuditLog.create({
    creditSystem: 'third_party_lender',
    action: 'LENDER_RECONCILIATION_RUN',
    entityType: 'CreditReconciliation',
    entityId: 'lender_batch',
    ...(actorId && Types.ObjectId.isValid(String(actorId)) ? { actorId: new Types.ObjectId(String(actorId)) } : {}),
    actorName,
    summary: `Reconciled ${evaluated} third-party lender records (${mismatches} exceptions)`,
  });
  await publishDomainEvent({ eventType: 'CREDIT_RECONCILED', aggregateType: 'CreditReconciliation', aggregateId: 'third_party_lender', payload: { evaluated, mismatches }, targetRoles: ['super_admin', 'finance_manager'] });
  return { evaluated, mismatches };
}
