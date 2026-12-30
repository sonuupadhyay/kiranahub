import { Types } from 'mongoose';
import { Wholesaler } from '../models/Business.js';
import { CreditAuditLog, CreditReservation, SupplierCreditDueSchedule } from '../models/CreditManagement.js';
import {
  FinancialLedgerEntry,
  ISupplierCreditAccount,
  SupplierCreditAccount,
  SupplierCreditTransaction,
  SupplierCreditTxnType,
} from '../models/Finance.js';
import { RetailerRelationship } from '../models/WholesalerErp.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

export function computeCreditDueDate(
  durationDays = 30,
  rule: 'net_days' | 'end_of_month' | 'fixed_cycle' = 'net_days',
  fromDate = new Date()
): Date {
  const days = Math.max(1, durationDays || 30);
  if (rule === 'end_of_month') {
    const end = new Date(fromDate.getFullYear(), fromDate.getMonth() + 1, 0, 23, 59, 59, 999);
    if (end.getTime() - fromDate.getTime() < 5 * 86400000) {
      return new Date(fromDate.getFullYear(), fromDate.getMonth() + 2, 0, 23, 59, 59, 999);
    }
    return end;
  }
  if (rule === 'fixed_cycle') {
    const d = fromDate.getDate();
    if (d <= 10) return new Date(fromDate.getFullYear(), fromDate.getMonth(), 15, 23, 59, 59, 999);
    return new Date(fromDate.getFullYear(), fromDate.getMonth() + 1, 0, 23, 59, 59, 999);
  }
  return new Date(fromDate.getTime() + days * 86400000);
}

export function getEffectiveCreditCap(
  acct: Pick<ISupplierCreditAccount, 'creditLimitPaise' | 'maxOutstandingPaise'>,
  wholesalerMaxOutstandingPaise?: number
): number {
  let cap = acct.creditLimitPaise || 0;
  if (typeof acct.maxOutstandingPaise === 'number' && acct.maxOutstandingPaise > 0) {
    cap = Math.min(cap, acct.maxOutstandingPaise);
  }
  if (typeof wholesalerMaxOutstandingPaise === 'number' && wholesalerMaxOutstandingPaise > 0) {
    cap = Math.min(cap, wholesalerMaxOutstandingPaise);
  }
  return Math.max(0, cap);
}

export async function recordCreditAudit(params: {
  action: string;
  entityType: string;
  entityId: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  await CreditAuditLog.create({
    creditSystem: 'retailer_wholesaler',
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    actorName: params.actorName || 'System',
    summary: params.summary,
    metadata: params.metadata || {},
  }).catch(() => {});
}

export async function debitSupplierCreditAtomic(params: {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  amountPaise: number;
  orderId?: Types.ObjectId;
  orderNumber?: string;
  invoiceNumber?: string;
  type?: 'credit_sale' | 'debit_adjustment';
  idempotencyKey?: string;
  notes?: string;
  actorId: Types.ObjectId;
  actorName?: string;
}) {
  if (params.amountPaise <= 0) throw new AppError(400, 'Credit debit amount must be positive', 'INVALID_AMOUNT');

  if (params.idempotencyKey) {
    const existingTxn = await SupplierCreditTransaction.findOne({ idempotencyKey: params.idempotencyKey }).lean();
    if (existingTxn) {
      const existingAcct = await SupplierCreditAccount.findById(existingTxn.accountId);
      return { account: existingAcct!, transaction: existingTxn, deduplicated: true };
    }
  }

  const [wholesaler, acct, rel] = await Promise.all([
    Wholesaler.findById(params.wholesalerId).lean(),
    SupplierCreditAccount.findOne({ wholesalerId: params.wholesalerId, buyerId: params.buyerId }),
    RetailerRelationship.findOne({ wholesalerId: params.wholesalerId, buyerId: params.buyerId }).lean(),
  ]);

  if (!wholesaler || wholesaler.approvalStatus !== 'approved') {
    throw new AppError(404, 'Wholesaler not available for credit', 'WHOLESALER_UNAVAILABLE');
  }
  if (!wholesaler.supplierCreditEnabled) {
    throw new AppError(400, `${wholesaler.companyName} does not have Supplier Credit enabled`, 'SUPPLIER_CREDIT_DISABLED');
  }
  if (rel && ['blocked', 'inactive', 'rejected'].includes(rel.status)) {
    throw new AppError(403, `Retailer account status (${rel.status}) is not eligible for credit`, 'RETAILER_CREDIT_INELIGIBLE');
  }
  if (!acct || acct.status !== 'active') {
    throw new AppError(403, `Approved Supplier Credit account required with ${wholesaler.companyName}`, 'SUPPLIER_CREDIT_REQUIRED');
  }
  if (acct.eligibilityStatus && ['suspended', 'restricted'].includes(acct.eligibilityStatus)) {
    throw new AppError(403, 'Retailer credit eligibility is currently restricted', 'RETAILER_CREDIT_INELIGIBLE');
  }
  if (acct.expiresAt && new Date(acct.expiresAt).getTime() < Date.now()) {
    throw new AppError(403, 'Supplier credit limit has expired pending renewal', 'CREDIT_EXPIRED');
  }

  const cs = wholesaler.creditSettings || {};
  if (params.type !== 'debit_adjustment') {
    if ((cs.minPurchaseForCreditPaise || 0) > 0 && params.amountPaise < (cs.minPurchaseForCreditPaise || 0)) {
      throw new AppError(
        400,
        `Minimum purchase amount for credit is ₹${((cs.minPurchaseForCreditPaise || 0) / 100).toFixed(2)}`,
        'MIN_PURCHASE_FOR_CREDIT'
      );
    }
    if ((cs.maxCreditPerOrderPaise || 0) > 0 && params.amountPaise > (cs.maxCreditPerOrderPaise || 0)) {
      throw new AppError(
        400,
        `Maximum credit allowed per order is ₹${((cs.maxCreditPerOrderPaise || 0) / 100).toFixed(2)}`,
        'MAX_CREDIT_PER_ORDER_EXCEEDED'
      );
    }
  }

  const effectiveCap = getEffectiveCreditCap(acct, cs.maxOutstandingPaise);
  const dueDate = computeCreditDueDate(
    acct.creditPeriodDays || acct.durationDays || cs.defaultTenureDays || 30,
    acct.dueDateRule || cs.defaultDueDateRule || 'net_days'
  );

  // Atomic conditional balance increment guarantees concurrent credit orders cannot overshoot creditLimitPaise (accounting for reservedPaise)
  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    {
      _id: acct._id,
      status: 'active',
      $expr: {
        $lte: [{ $add: ['$outstandingPaise', { $ifNull: ['$reservedPaise', 0] }, params.amountPaise] }, effectiveCap],
      },
    },
    {
      $inc: {
        outstandingPaise: params.amountPaise,
        totalCreditIssuedPaise: params.amountPaise,
      },
      $set: { nextDueDate: dueDate },
    },
    { new: true }
  );

  if (!updatedAcct) {
    throw new AppError(400, `Insufficient supplier credit limit with ${wholesaler.companyName}`, 'CREDIT_LIMIT_EXCEEDED');
  }

  const before = updatedAcct.outstandingPaise - params.amountPaise;
  const txnRef = generateRef(params.type === 'debit_adjustment' ? 'CADJ-DR' : 'SCT');
  const txn = await SupplierCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: params.idempotencyKey,
    accountId: updatedAcct._id,
    wholesalerId: params.wholesalerId,
    buyerId: params.buyerId,
    type: params.type || 'credit_sale',
    entrySide: 'debit',
    amountPaise: params.amountPaise,
    balanceBeforePaise: before,
    balanceAfterPaise: updatedAcct.outstandingPaise,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber,
    dueDate,
    transactionStatus: 'posted',
    notes: params.notes || `Supplier credit order ${params.orderNumber || ''}`.trim(),
    createdBy: params.actorId,
    createdByName: params.actorName || 'System',
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'supplier_credit',
    accountId: String(updatedAcct._id),
    debitPaise: params.amountPaise,
    creditPaise: 0,
    referenceType: params.orderNumber ? 'B2BOrder' : 'CreditDebitAdjustment',
    referenceId: params.orderNumber || txnRef,
    description: params.notes || `Supplier credit debit ${txnRef}`,
  });

  await Promise.all([
    notificationService.dispatch({
      userId: String(params.buyerId),
      event: 'SUPPLIER_CREDIT_DEBITED',
      title: `Credit Utilized: ₹${(params.amountPaise / 100).toFixed(2)}`,
      message: `${wholesaler.companyName} debited ₹${(params.amountPaise / 100).toFixed(2)}${params.orderNumber ? ` for ${params.orderNumber}` : ''}. Available credit: ₹${(Math.max(0, effectiveCap - updatedAcct.outstandingPaise) / 100).toFixed(2)}.`,
      metadata: { accountId: String(updatedAcct._id), txnRef, orderNumber: params.orderNumber },
    }),
    publishDomainEvent({
      eventType: 'credit.sale.created',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(params.buyerId), String(wholesaler.ownerId)],
      targetRoles: ['super_admin', 'finance_manager'],
      payload: {
        wholesalerId: String(params.wholesalerId),
        buyerId: String(params.buyerId),
        accountId: String(updatedAcct._id),
        txnRef,
        amountPaise: params.amountPaise,
        outstandingPaise: updatedAcct.outstandingPaise,
        orderNumber: params.orderNumber,
      },
    }),
    publishDomainEvent({
      eventType: 'credit.outstanding.updated',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(params.buyerId), String(wholesaler.ownerId)],
      payload: {
        wholesalerId: String(params.wholesalerId),
        accountId: String(updatedAcct._id),
        outstandingPaise: updatedAcct.outstandingPaise,
      },
    }),
  ]).catch(() => {});

  return { account: updatedAcct, transaction: txn, deduplicated: false };
}

export async function creditSupplierCreditAtomic(params: {
  accountId: Types.ObjectId;
  amountPaise: number;
  type: Extract<SupplierCreditTxnType, 'repayment' | 'partial_repayment' | 'full_repayment' | 'credit_adjustment' | 'credit_note' | 'reversal' | 'refund_adjustment'>;
  paymentMethod?: string;
  paymentReference?: string;
  paymentProofUrl?: string;
  orderId?: Types.ObjectId;
  invoiceNumber?: string;
  reversedTransactionRef?: string;
  idempotencyKey?: string;
  notes?: string;
  actorId: Types.ObjectId;
  actorName?: string;
  allowOverBalanceCap?: boolean;
}) {
  if (params.amountPaise <= 0) throw new AppError(400, 'Credit amount must be positive', 'INVALID_AMOUNT');

  if (params.idempotencyKey) {
    const existingTxn = await SupplierCreditTransaction.findOne({ idempotencyKey: params.idempotencyKey }).lean();
    if (existingTxn) {
      const existingAcct = await SupplierCreditAccount.findById(existingTxn.accountId);
      return { account: existingAcct!, transaction: existingTxn, deduplicated: true };
    }
  }

  const acct = await SupplierCreditAccount.findById(params.accountId);
  if (!acct) throw new AppError(404, 'Supplier credit account not found', 'CREDIT_ACCOUNT_NOT_FOUND');

  const isRepay = ['repayment', 'partial_repayment', 'full_repayment'].includes(params.type);
  const effectiveApplyPaise = params.allowOverBalanceCap ? Math.min(acct.outstandingPaise, params.amountPaise) : params.amountPaise;

  if (effectiveApplyPaise <= 0) {
    throw new AppError(400, 'Outstanding credit balance is already settled (₹0.00)', 'NO_OUTSTANDING_BALANCE');
  }

  // Atomic check & decrement so concurrent repayments never drive outstanding negative
  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    {
      _id: acct._id,
      $expr: { $gte: ['$outstandingPaise', effectiveApplyPaise] },
    },
    {
      $inc: {
        outstandingPaise: -effectiveApplyPaise,
        ...(isRepay ? { totalRepaidPaise: effectiveApplyPaise } : {}),
      },
      ...(isRepay ? { $set: { lastRepaymentAt: new Date(), lastRepaymentPaise: effectiveApplyPaise } } : {}),
    },
    { new: true }
  );

  if (!updatedAcct) {
    throw new AppError(400, 'Repayment or credit exceeds current outstanding balance', 'OVERPAYMENT');
  }

  if (updatedAcct.outstandingPaise === 0 && updatedAcct.nextDueDate) {
    await SupplierCreditAccount.updateOne({ _id: updatedAcct._id }, { $unset: { nextDueDate: 1 } });
    updatedAcct.nextDueDate = undefined;
  }

  const before = updatedAcct.outstandingPaise + effectiveApplyPaise;
  const resolvedType: SupplierCreditTxnType = isRepay
    ? updatedAcct.outstandingPaise === 0
      ? 'full_repayment'
      : 'partial_repayment'
    : params.type;

  const txnRef = generateRef(isRepay ? 'SUP-RPY' : 'CADJ-CR');
  const txn = await SupplierCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: params.idempotencyKey,
    accountId: updatedAcct._id,
    wholesalerId: updatedAcct.wholesalerId,
    buyerId: updatedAcct.buyerId,
    type: resolvedType,
    entrySide: 'credit',
    amountPaise: effectiveApplyPaise,
    balanceBeforePaise: before,
    balanceAfterPaise: updatedAcct.outstandingPaise,
    paymentMethod: params.paymentMethod,
    paymentReference: params.paymentReference,
    paymentProofUrl: params.paymentProofUrl,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber,
    reversedTransactionRef: params.reversedTransactionRef,
    transactionStatus: 'verified',
    notes: params.notes,
    createdBy: params.actorId,
    createdByName: params.actorName || 'System',
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'supplier_credit',
    accountId: String(updatedAcct._id),
    debitPaise: 0,
    creditPaise: effectiveApplyPaise,
    referenceType: isRepay ? 'CreditRepayment' : 'CreditAdjustment',
    referenceId: txnRef,
    description: params.notes || `${resolvedType} ${txnRef}`,
  });

  if (isRepay) {
    await applyRepaymentToDueSchedules(updatedAcct._id, effectiveApplyPaise).catch(() => {});
  }

  const ws = await Wholesaler.findById(updatedAcct.wholesalerId).select('companyName ownerId').lean();
  await Promise.all([
    publishDomainEvent({
      eventType: isRepay ? 'credit.repayment.verified' : 'credit.adjustment.approved',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(updatedAcct.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      targetRoles: ['super_admin', 'finance_manager'],
      payload: {
        wholesalerId: String(updatedAcct.wholesalerId),
        buyerId: String(updatedAcct.buyerId),
        accountId: String(updatedAcct._id),
        txnRef,
        amountPaise: effectiveApplyPaise,
        outstandingPaise: updatedAcct.outstandingPaise,
        settled: updatedAcct.outstandingPaise === 0,
      },
    }),
    publishDomainEvent({
      eventType: 'credit.outstanding.updated',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(updatedAcct.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      payload: {
        wholesalerId: String(updatedAcct.wholesalerId),
        accountId: String(updatedAcct._id),
        outstandingPaise: updatedAcct.outstandingPaise,
      },
    }),
    publishDomainEvent({
      eventType: isRepay ? 'wholesaler-credit:repayment-verified' : 'wholesaler-credit:outstanding-updated',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(updatedAcct.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
      payload: {
        wholesalerId: String(updatedAcct.wholesalerId),
        accountId: String(updatedAcct._id),
        txnRef,
        amountPaise: effectiveApplyPaise,
        outstandingPaise: updatedAcct.outstandingPaise,
      },
    }),
  ]).catch(() => {});

  return { account: updatedAcct, transaction: txn, deduplicated: false };
}

async function validateWholesalerCreditAccountEligibility(params: {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  amountPaise: number;
}) {
  const [wholesaler, acct, rel] = await Promise.all([
    Wholesaler.findById(params.wholesalerId).lean(),
    SupplierCreditAccount.findOne({ wholesalerId: params.wholesalerId, buyerId: params.buyerId }),
    RetailerRelationship.findOne({ wholesalerId: params.wholesalerId, buyerId: params.buyerId }).lean(),
  ]);

  if (!wholesaler || wholesaler.approvalStatus !== 'approved') {
    throw new AppError(404, 'Wholesaler not available for credit', 'WHOLESALER_UNAVAILABLE');
  }
  if (!wholesaler.supplierCreditEnabled) {
    throw new AppError(400, `${wholesaler.companyName} does not have Supplier Credit enabled`, 'SUPPLIER_CREDIT_DISABLED');
  }
  if (rel && ['blocked', 'inactive', 'rejected'].includes(rel.status)) {
    throw new AppError(403, `Retailer account status (${rel.status}) is not eligible for credit`, 'RETAILER_CREDIT_INELIGIBLE');
  }
  if (!acct || acct.status !== 'active') {
    throw new AppError(403, `Approved Supplier Credit account required with ${wholesaler.companyName}`, 'SUPPLIER_CREDIT_REQUIRED');
  }
  if (acct.termsAccepted === false) {
    throw new AppError(403, 'Wholesaler credit terms must be accepted before placing credit purchase orders', 'CREDIT_TERMS_NOT_ACCEPTED');
  }
  if (acct.eligibilityStatus && ['suspended', 'restricted'].includes(acct.eligibilityStatus)) {
    throw new AppError(403, 'Retailer credit eligibility is currently restricted', 'RETAILER_CREDIT_INELIGIBLE');
  }
  if (acct.expiresAt && new Date(acct.expiresAt).getTime() < Date.now()) {
    throw new AppError(403, 'Supplier credit limit has expired pending renewal', 'CREDIT_EXPIRED');
  }

  const cs = wholesaler.creditSettings || {};
  if ((cs.minPurchaseForCreditPaise || 0) > 0 && params.amountPaise < (cs.minPurchaseForCreditPaise || 0)) {
    throw new AppError(
      400,
      `Minimum purchase amount for credit is ₹${((cs.minPurchaseForCreditPaise || 0) / 100).toFixed(2)}`,
      'MIN_PURCHASE_FOR_CREDIT'
    );
  }
  if ((cs.maxCreditPerOrderPaise || 0) > 0 && params.amountPaise > (cs.maxCreditPerOrderPaise || 0)) {
    throw new AppError(
      400,
      `Maximum credit allowed per order is ₹${((cs.maxCreditPerOrderPaise || 0) / 100).toFixed(2)}`,
      'MAX_CREDIT_PER_ORDER_EXCEEDED'
    );
  }

  const effectiveCap = getEffectiveCreditCap(acct, cs.maxOutstandingPaise);
  const dueDate = computeCreditDueDate(
    acct.creditPeriodDays || acct.durationDays || cs.defaultTenureDays || 30,
    acct.dueDateRule || cs.defaultDueDateRule || 'net_days'
  );

  return { wholesaler, acct, effectiveCap, dueDate, cs };
}

export async function upsertSupplierDueSchedule(params: {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  accountId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  invoiceId?: Types.ObjectId;
  invoiceNumber?: string;
  addDuePaise: number;
  dueDate: Date;
}) {
  const existing = await SupplierCreditDueSchedule.findOne({ accountId: params.accountId, orderId: params.orderId });
  if (existing) {
    existing.dueAmountPaise += params.addDuePaise;
    existing.remainingAmountPaise += params.addDuePaise;
    existing.dueDate = params.dueDate;
    if (params.invoiceId) existing.invoiceId = params.invoiceId;
    if (params.invoiceNumber) existing.invoiceNumber = params.invoiceNumber;
    existing.status = existing.dueDate.getTime() < Date.now() ? 'overdue' : existing.paidAmountPaise > 0 ? 'partially_paid' : 'upcoming';
    await existing.save();
    return existing;
  }
  return SupplierCreditDueSchedule.create({
    scheduleNumber: generateRef('SCDS'),
    wholesalerId: params.wholesalerId,
    buyerId: params.buyerId,
    accountId: params.accountId,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    invoiceId: params.invoiceId,
    invoiceNumber: params.invoiceNumber || '',
    dueAmountPaise: params.addDuePaise,
    paidAmountPaise: 0,
    remainingAmountPaise: params.addDuePaise,
    dueDate: params.dueDate,
    status: params.dueDate.getTime() < Date.now() ? 'overdue' : 'upcoming',
  });
}

export async function applyRepaymentToDueSchedules(accountId: Types.ObjectId, amountPaise: number) {
  let rem = Math.max(0, amountPaise);
  if (rem <= 0) return;
  const schedules = await SupplierCreditDueSchedule.find({
    accountId,
    remainingAmountPaise: { $gt: 0 },
  }).sort({ dueDate: 1, createdAt: 1 });

  for (const s of schedules) {
    if (rem <= 0) break;
    const take = Math.min(rem, s.remainingAmountPaise);
    s.paidAmountPaise += take;
    s.remainingAmountPaise -= take;
    s.status = s.remainingAmountPaise === 0 ? 'paid' : 'partially_paid';
    await s.save();
    rem -= take;
  }
}

export async function reserveSupplierCreditAtomic(params: {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  amountPaise: number;
  orderId: Types.ObjectId;
  orderNumber: string;
  invoiceNumber?: string;
  idempotencyKey: string;
  notes?: string;
  actorId: Types.ObjectId;
  actorName?: string;
}) {
  if (params.amountPaise <= 0) throw new AppError(400, 'Credit reservation amount must be positive', 'INVALID_AMOUNT');

  const existingRes = await CreditReservation.findOne({ idempotencyKey: params.idempotencyKey }).lean();
  if (existingRes) {
    const acct = await SupplierCreditAccount.findById(existingRes.accountId);
    const txn = await SupplierCreditTransaction.findOne({ idempotencyKey: `${params.idempotencyKey}:TXN` }).lean();
    return { reservation: existingRes, account: acct!, transaction: txn, deduplicated: true };
  }

  const { wholesaler, acct, effectiveCap, dueDate } = await validateWholesalerCreditAccountEligibility(params);

  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    {
      _id: acct._id,
      status: 'active',
      $expr: {
        $lte: [{ $add: ['$outstandingPaise', { $ifNull: ['$reservedPaise', 0] }, params.amountPaise] }, effectiveCap],
      },
    },
    {
      $inc: { reservedPaise: params.amountPaise },
    },
    { new: true }
  );

  if (!updatedAcct) {
    throw new AppError(400, `Insufficient available supplier credit limit with ${wholesaler.companyName}`, 'CREDIT_LIMIT_EXCEEDED');
  }

  const reservedAfter = updatedAcct.reservedPaise || params.amountPaise;
  const availableBefore = Math.max(0, effectiveCap - updatedAcct.outstandingPaise - Math.max(0, reservedAfter - params.amountPaise));
  const availableAfter = Math.max(0, effectiveCap - updatedAcct.outstandingPaise - reservedAfter);

  const reservation = await CreditReservation.create({
    reservationRef: generateRef('WCRSV'),
    idempotencyKey: params.idempotencyKey,
    creditSystem: 'retailer_wholesaler',
    accountId: updatedAcct._id,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    reservedAmountPaise: params.amountPaise,
    utilizedAmountPaise: 0,
    releasedAmountPaise: 0,
    availableBeforePaise: availableBefore,
    availableAfterPaise: availableAfter,
    dueDate,
    status: 'reserved',
    notes: params.notes || `Reserved supplier credit for PO ${params.orderNumber} (awaits dispatch)`,
  });

  const txnRef = generateRef('SCRSV');
  const txn = await SupplierCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: `${params.idempotencyKey}:TXN`,
    accountId: updatedAcct._id,
    wholesalerId: params.wholesalerId,
    buyerId: params.buyerId,
    type: 'credit_reservation',
    entrySide: 'debit',
    amountPaise: params.amountPaise,
    balanceBeforePaise: updatedAcct.outstandingPaise,
    balanceAfterPaise: updatedAcct.outstandingPaise,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber,
    dueDate,
    transactionStatus: 'posted',
    notes: `Credit reservation ${reservation.reservationRef} for PO ${params.orderNumber} (billing on dispatch)`,
    createdBy: params.actorId,
    createdByName: params.actorName || 'System',
  });

  await Promise.all([
    publishDomainEvent({
      eventType: 'wholesaler-credit:reservation-created',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(params.buyerId), String(wholesaler.ownerId)],
      payload: {
        wholesalerId: String(params.wholesalerId),
        accountId: String(updatedAcct._id),
        orderId: String(params.orderId),
        orderNumber: params.orderNumber,
        reservedAmountPaise: params.amountPaise,
        reservedPaise: reservedAfter,
      },
    }),
    publishDomainEvent({
      eventType: 'wholesaler-credit:purchase-created',
      aggregateType: 'Order',
      aggregateId: String(params.orderId),
      targetUserIds: [String(params.buyerId), String(wholesaler.ownerId)],
      payload: {
        wholesalerId: String(params.wholesalerId),
        orderId: String(params.orderId),
        orderNumber: params.orderNumber,
        amountPaise: params.amountPaise,
        trigger: 'on_dispatch',
      },
    }),
  ]).catch(() => {});

  return { reservation, account: updatedAcct, transaction: txn, deduplicated: false };
}

export async function postCreditFromReservationOnDispatchAtomic(params: {
  orderId: Types.ObjectId;
  orderNumber: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  invoiceId?: Types.ObjectId;
  invoiceNumber?: string;
  dispatchAmountPaise: number;
  dispatchRef: string;
  actorId: Types.ObjectId;
  actorName?: string;
}) {
  const idemKey = `DISP_POST_${String(params.orderId)}_${params.dispatchRef}`;
  const existingTxn = await SupplierCreditTransaction.findOne({ idempotencyKey: idemKey }).lean();
  if (existingTxn) {
    const existingAcct = await SupplierCreditAccount.findById(existingTxn.accountId);
    return { account: existingAcct, transaction: existingTxn, postedPaise: 0, deduplicated: true };
  }

  const reservation = await CreditReservation.findOne({
    creditSystem: 'retailer_wholesaler',
    orderId: params.orderId,
    status: { $in: ['reserved', 'partially_utilized'] },
  });
  if (!reservation) {
    return { account: null, transaction: null, postedPaise: 0, deduplicated: false };
  }

  const remainingReserved = Math.max(
    0,
    reservation.reservedAmountPaise - reservation.utilizedAmountPaise - reservation.releasedAmountPaise
  );
  const postAmount = Math.min(remainingReserved, Math.max(0, Math.round(params.dispatchAmountPaise)));
  if (postAmount <= 0) {
    return { account: null, transaction: null, postedPaise: 0, deduplicated: false };
  }

  const [wholesaler, acct] = await Promise.all([
    Wholesaler.findById(params.wholesalerId).select('ownerId companyName creditSettings').lean(),
    SupplierCreditAccount.findById(reservation.accountId),
  ]);
  if (!acct) return { account: null, transaction: null, postedPaise: 0, deduplicated: false };

  const cs = wholesaler?.creditSettings || {};
  const dueDate =
    reservation.dueDate ||
    computeCreditDueDate(
      acct.creditPeriodDays || acct.durationDays || cs.defaultTenureDays || 30,
      acct.dueDateRule || cs.defaultDueDateRule || 'net_days'
    );

  const decrementReserve = Math.min(acct.reservedPaise || 0, postAmount);
  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    { _id: acct._id },
    {
      $inc: {
        reservedPaise: -decrementReserve,
        outstandingPaise: postAmount,
        totalCreditIssuedPaise: postAmount,
      },
      $set: { nextDueDate: dueDate },
    },
    { new: true }
  );
  if (!updatedAcct) throw new AppError(500, 'Failed to post dispatch credit');

  reservation.utilizedAmountPaise += postAmount;
  const accounted = reservation.utilizedAmountPaise + reservation.releasedAmountPaise;
  reservation.status = accounted >= reservation.reservedAmountPaise ? 'utilized' : 'partially_utilized';
  await reservation.save();

  const before = updatedAcct.outstandingPaise - postAmount;
  const txnRef = generateRef('SCT');
  const txn = await SupplierCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: idemKey,
    accountId: updatedAcct._id,
    wholesalerId: params.wholesalerId,
    buyerId: params.buyerId,
    type: 'credit_sale',
    entrySide: 'debit',
    amountPaise: postAmount,
    balanceBeforePaise: before,
    balanceAfterPaise: updatedAcct.outstandingPaise,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber,
    dueDate,
    transactionStatus: 'posted',
    notes: `Posted supplier credit on dispatch (${params.dispatchRef}) for PO ${params.orderNumber}`,
    createdBy: params.actorId,
    createdByName: params.actorName || 'Wholesaler',
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'supplier_credit',
    accountId: String(updatedAcct._id),
    debitPaise: postAmount,
    creditPaise: 0,
    referenceType: 'B2BOrderDispatch',
    referenceId: `${params.orderNumber}:${params.dispatchRef}`,
    description: `Supplier credit posted on dispatch ${params.dispatchRef}`,
  });

  await upsertSupplierDueSchedule({
    wholesalerId: params.wholesalerId,
    buyerId: params.buyerId,
    accountId: updatedAcct._id,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    invoiceId: params.invoiceId,
    invoiceNumber: params.invoiceNumber,
    addDuePaise: postAmount,
    dueDate,
  });

  await Promise.all([
    publishDomainEvent({
      eventType: 'wholesaler-credit:purchase-posted',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(params.buyerId), ...(wholesaler?.ownerId ? [String(wholesaler.ownerId)] : [])],
      payload: {
        wholesalerId: String(params.wholesalerId),
        accountId: String(updatedAcct._id),
        orderId: String(params.orderId),
        orderNumber: params.orderNumber,
        dispatchRef: params.dispatchRef,
        amountPaise: postAmount,
        outstandingPaise: updatedAcct.outstandingPaise,
      },
    }),
    publishDomainEvent({
      eventType: 'wholesaler-credit:outstanding-updated',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: [String(params.buyerId), ...(wholesaler?.ownerId ? [String(wholesaler.ownerId)] : [])],
      payload: {
        wholesalerId: String(params.wholesalerId),
        accountId: String(updatedAcct._id),
        outstandingPaise: updatedAcct.outstandingPaise,
        reservedPaise: updatedAcct.reservedPaise || 0,
      },
    }),
  ]).catch(() => {});

  return { account: updatedAcct, transaction: txn, postedPaise: postAmount, deduplicated: false };
}

export async function releaseSupplierCreditReservationAtomic(params: {
  orderId: Types.ObjectId;
  orderNumber: string;
  reason: string;
  actorId: Types.ObjectId;
  actorName?: string;
}) {
  const reservation = await CreditReservation.findOne({
    creditSystem: 'retailer_wholesaler',
    orderId: params.orderId,
    status: { $in: ['reserved', 'partially_utilized'] },
  });
  if (!reservation) return { releasedPaise: 0 };

  const rem = Math.max(0, reservation.reservedAmountPaise - reservation.utilizedAmountPaise - reservation.releasedAmountPaise);
  if (rem <= 0) {
    reservation.status = reservation.utilizedAmountPaise > 0 ? 'utilized' : 'released';
    await reservation.save();
    return { releasedPaise: 0 };
  }

  const acct = await SupplierCreditAccount.findById(reservation.accountId);
  if (!acct) return { releasedPaise: 0 };

  const dec = Math.min(acct.reservedPaise || 0, rem);
  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    { _id: acct._id },
    { $inc: { reservedPaise: -dec } },
    { new: true }
  );

  reservation.releasedAmountPaise += rem;
  reservation.status = reservation.utilizedAmountPaise > 0 ? 'utilized' : 'released';
  reservation.notes = `${reservation.notes} | Released: ${params.reason}`;
  await reservation.save();

  await SupplierCreditTransaction.create({
    transactionRef: generateRef('SCREL'),
    idempotencyKey: `REL_${reservation._id}_${reservation.releasedAmountPaise}`,
    accountId: acct._id,
    wholesalerId: acct.wholesalerId,
    buyerId: acct.buyerId,
    type: 'credit_reservation_release',
    entrySide: 'credit',
    amountPaise: rem,
    balanceBeforePaise: updatedAcct?.outstandingPaise ?? acct.outstandingPaise,
    balanceAfterPaise: updatedAcct?.outstandingPaise ?? acct.outstandingPaise,
    orderId: params.orderId,
    transactionStatus: 'posted',
    notes: `Released unused credit reservation for ${params.orderNumber}: ${params.reason}`,
    createdBy: params.actorId,
    createdByName: params.actorName || 'System',
  });

  const ws = await Wholesaler.findById(acct.wholesalerId).select('ownerId').lean();
  await publishDomainEvent({
    eventType: 'wholesaler-credit:reservation-released',
    aggregateType: 'SupplierCreditAccount',
    aggregateId: String(acct._id),
    targetUserIds: [String(acct.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
    payload: {
      wholesalerId: String(acct.wholesalerId),
      accountId: String(acct._id),
      orderId: String(params.orderId),
      orderNumber: params.orderNumber,
      releasedPaise: rem,
      reservedPaise: updatedAcct?.reservedPaise || 0,
    },
  }).catch(() => {});

  return { releasedPaise: rem, account: updatedAcct };
}

export async function reverseSupplierCreditRepaymentAtomic(params: {
  repaymentTxnRef: string;
  reason: string;
  actorId: Types.ObjectId;
  actorName?: string;
}) {
  const orig = await SupplierCreditTransaction.findOne({ transactionRef: params.repaymentTxnRef });
  if (!orig) throw new AppError(404, 'Repayment transaction not found', 'NOT_FOUND');
  if (!['repayment', 'partial_repayment', 'full_repayment'].includes(orig.type)) {
    throw new AppError(400, 'Only verified repayment entries can be reversed', 'INVALID_TXN_TYPE');
  }
  const dup = await SupplierCreditTransaction.findOne({
    type: 'repayment_reversal',
    reversedTransactionRef: orig.transactionRef,
  }).lean();
  if (dup) throw new AppError(409, 'This repayment has already been reversed', 'ALREADY_REVERSED');

  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    { _id: orig.accountId },
    { $inc: { outstandingPaise: orig.amountPaise } },
    { new: true }
  );
  if (!updatedAcct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

  const revRef = generateRef('RPY-REV');
  const revTxn = await SupplierCreditTransaction.create({
    transactionRef: revRef,
    idempotencyKey: `REV_${orig.transactionRef}`,
    accountId: updatedAcct._id,
    wholesalerId: updatedAcct.wholesalerId,
    buyerId: updatedAcct.buyerId,
    type: 'repayment_reversal',
    entrySide: 'debit',
    amountPaise: orig.amountPaise,
    balanceBeforePaise: updatedAcct.outstandingPaise - orig.amountPaise,
    balanceAfterPaise: updatedAcct.outstandingPaise,
    orderId: orig.orderId,
    invoiceNumber: orig.invoiceNumber,
    reversedTransactionRef: orig.transactionRef,
    transactionStatus: 'posted',
    notes: `Reversal of ${orig.transactionRef}: ${params.reason}`,
    createdBy: params.actorId,
    createdByName: params.actorName || 'Wholesaler',
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'supplier_credit',
    accountId: String(updatedAcct._id),
    debitPaise: orig.amountPaise,
    creditPaise: 0,
    referenceType: 'RepaymentReversal',
    referenceId: revRef,
    description: `Repayment reversal ${orig.transactionRef}: ${params.reason}`,
  });

  const ws = await Wholesaler.findById(updatedAcct.wholesalerId).select('ownerId').lean();
  await publishDomainEvent({
    eventType: 'wholesaler-credit:repayment-reversed',
    aggregateType: 'SupplierCreditAccount',
    aggregateId: String(updatedAcct._id),
    targetUserIds: [String(updatedAcct.buyerId), ...(ws?.ownerId ? [String(ws.ownerId)] : [])],
    payload: {
      accountId: String(updatedAcct._id),
      originalTxnRef: orig.transactionRef,
      reversalTxnRef: revRef,
      outstandingPaise: updatedAcct.outstandingPaise,
    },
  }).catch(() => {});

  return { account: updatedAcct, reversalTransaction: revTxn };
}
