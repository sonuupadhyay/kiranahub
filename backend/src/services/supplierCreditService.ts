import { Types } from 'mongoose';
import { Wholesaler } from '../models/Business.js';
import { CreditAuditLog } from '../models/CreditManagement.js';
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

  // Atomic conditional balance increment guarantees concurrent credit orders cannot overshoot creditLimitPaise
  const updatedAcct = await SupplierCreditAccount.findOneAndUpdate(
    {
      _id: acct._id,
      status: 'active',
      $expr: {
        $lte: [{ $add: ['$outstandingPaise', params.amountPaise] }, effectiveCap],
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
  ]).catch(() => {});

  return { account: updatedAcct, transaction: txn, deduplicated: false };
}
