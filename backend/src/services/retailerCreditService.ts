import { Types } from 'mongoose';
import { notificationAdapter } from '../integrations/adapters.js';
import { IShop, Shop } from '../models/Business.js';
import {
  FinancialLedgerEntry,
  IShopkeeperCreditAccount,
  RetailerCreditSettings,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
} from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { getShopCreditRecipientUserIds, publishDomainEvent } from './events.js';

export function computeObligationDueDate(params: {
  baseDate?: Date;
  durationDays: number;
  dueDateRule?: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  fixedCalendarDay?: number;
  gracePeriodDays?: number;
}): Date {
  const base = params.baseDate || new Date();
  const grace = Math.max(0, params.gracePeriodDays || 0);
  if (params.dueDateRule === 'fixed_calendar_day' && params.fixedCalendarDay) {
    const day = Math.min(28, Math.max(1, params.fixedCalendarDay));
    const candidate = new Date(base.getFullYear(), base.getMonth(), day, 23, 59, 59, 999);
    const resolved =
      candidate.getTime() <= base.getTime() + 3 * 86400000
        ? new Date(base.getFullYear(), base.getMonth() + 1, day, 23, 59, 59, 999)
        : candidate;
    return grace > 0 ? new Date(resolved.getTime() + grace * 86400000) : resolved;
  }
  return new Date(base.getTime() + ((params.durationDays || 15) + grace) * 86400000);
}

export async function syncOverdueObligations(filter: { customerId?: Types.ObjectId; shopId?: Types.ObjectId; accountId?: Types.ObjectId }) {
  const now = new Date();
  const match: Record<string, unknown> = {
    status: { $in: ['open', 'partial', 'partially_paid'] },
    remainingPaise: { $gt: 0 },
    dueDate: { $lt: now },
  };
  if (filter.customerId) match.customerId = filter.customerId;
  if (filter.shopId) match.shopId = filter.shopId;
  if (filter.accountId) match.accountId = filter.accountId;

  const updated = await ShopkeeperRepaymentObligation.updateMany(match, { $set: { status: 'overdue' } });
  if ((updated.modifiedCount || 0) > 0) {
    await publishDomainEvent({
      eventType: 'credit:overdue_updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(filter.accountId || filter.customerId || filter.shopId || 'all'),
      targetUserIds: [
        ...(filter.customerId ? [String(filter.customerId)] : []),
      ],
      targetRoles: ['retail_shopkeeper', 'admin', 'super_admin'],
      payload: { modifiedCount: updated.modifiedCount },
    });
    await publishDomainEvent({
      eventType: 'customer:credit-overdue',
      aggregateType: 'RetailerCustomer',
      aggregateId: String(filter.shopId || filter.customerId || 'all'),
      targetRoles: ['retail_shopkeeper', 'admin'],
      payload: { shopId: filter.shopId ? String(filter.shopId) : undefined, customerId: filter.customerId ? String(filter.customerId) : undefined, modifiedCount: updated.modifiedCount },
    });
  }
}

export async function getEffectiveAccountFacilityStatus(acct: {
  status?: string;
  facilityStatus?: string;
  expiresAt?: Date | string | null;
  isCustomerVerified?: boolean;
}): Promise<string> {
  if (acct.status === 'blocked' || acct.facilityStatus === 'suspended') return 'suspended';
  if (acct.facilityStatus === 'rejected') return 'rejected';
  if (acct.facilityStatus === 'closed') return 'closed';
  if (acct.expiresAt && new Date(acct.expiresAt) < new Date()) return 'expired';
  if (!acct.isCustomerVerified) {
    if (acct.facilityStatus === 'under_review') return 'under_review';
    return 'request_pending';
  }
  return acct.facilityStatus || 'active';
}

export async function postAtomicCreditPurchase(params: {
  shop: IShop;
  customerId: Types.ObjectId;
  orderId?: Types.ObjectId;
  orderNumber: string;
  totalPaise: number;
  actorId: Types.ObjectId;
  actorRole?: string;
  idempotencyKey?: string;
}) {
  const { shop, customerId, orderId, orderNumber, totalPaise, actorId, actorRole } = params;
  const idemKey = params.idempotencyKey || `kht_sale_${orderNumber}`;

  const existingTxn = await ShopkeeperCreditTransaction.findOne({ idempotencyKey: idemKey }).lean();
  if (existingTxn) {
    const [existingAcct, existingOb] = await Promise.all([
      ShopkeeperCreditAccount.findById(existingTxn.accountId),
      ShopkeeperRepaymentObligation.findOne({ creditTxnRef: existingTxn.transactionRef }),
    ]);
    return { account: existingAcct!, transaction: existingTxn, obligation: existingOb, idempotentReplay: true };
  }

  const credSettings = await RetailerCreditSettings.findOne({ shopId: shop._id }).lean();
  if (!shop.creditEnabled || (credSettings && (!credSettings.enabled || !credSettings.allowNewTransactions))) {
    throw new AppError(400, `${shop.name} does not allow new credit orders at this time`, 'CREDIT_DISABLED');
  }
  if (shop.creditMinOrderPaise && totalPaise < shop.creditMinOrderPaise) {
    throw new AppError(
      400,
      `Minimum order amount for Digital Khata at ${shop.name} is ₹${(shop.creditMinOrderPaise / 100).toFixed(2)}`,
      'CREDIT_MIN_ORDER_NOT_MET'
    );
  }
  if (shop.creditMaxOrderPaise && totalPaise > shop.creditMaxOrderPaise) {
    throw new AppError(
      400,
      `Maximum single order allowed on Digital Khata at ${shop.name} is ₹${(shop.creditMaxOrderPaise / 100).toFixed(2)}`,
      'CREDIT_MAX_ORDER_EXCEEDED'
    );
  }

  const acct = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId });
  if (!acct || acct.status !== 'active' || !acct.isCustomerVerified || acct.creditEnabled === false) {
    throw new AppError(403, 'You do not have an enabled active Khata credit account with this shop', 'CREDIT_NOT_APPROVED');
  }
  if ((acct.requiresExplicitTermsAcceptance || credSettings?.requireTermsAcceptance) && !acct.termsAcceptedAt) {
    throw new AppError(
      403,
      `Please review and accept ${shop.name}'s credit terms and conditions before placing a credit order`,
      'CREDIT_TERMS_NOT_ACCEPTED'
    );
  }
  const maxCustOut = acct.maxOutstandingPaise ?? credSettings?.maximumCustomerOutstandingPaise;
  if (maxCustOut && acct.outstandingPaise + totalPaise > maxCustOut) {
    throw new AppError(
      400,
      `Order exceeds maximum allowed customer outstanding balance of ₹${(maxCustOut / 100).toFixed(2)}`,
      'MAX_CUSTOMER_OUTSTANDING_EXCEEDED'
    );
  }
  if (credSettings?.maximumPortfolioOutstandingPaise && credSettings.maximumPortfolioOutstandingPaise > 0) {
    const portAgg = await ShopkeeperCreditAccount.aggregate([
      { $match: { shopId: shop._id } },
      { $group: { _id: null, totalOut: { $sum: '$outstandingPaise' } } },
    ]);
    const currentPort = Number(portAgg[0]?.totalOut || 0);
    if (currentPort + totalPaise > credSettings.maximumPortfolioOutstandingPaise) {
      throw new AppError(
        400,
        'Retailer credit portfolio limit temporarily reached; please use another payment method',
        'MAX_PORTFOLIO_OUTSTANDING_EXCEEDED'
      );
    }
  }
  const effStatus = await getEffectiveAccountFacilityStatus(acct);
  if (!['active', 'approved'].includes(effStatus)) {
    throw new AppError(403, `Your Digital Khata facility is currently ${effStatus.replace('_', ' ')}`, 'CREDIT_FACILITY_INACTIVE');
  }

  await syncOverdueObligations({ accountId: acct._id, customerId });
  const now = new Date();
  const overdueObCount = await ShopkeeperRepaymentObligation.countDocuments({
    accountId: acct._id,
    status: 'overdue',
    remainingPaise: { $gt: 0 },
  });
  const legacyOverdue = Boolean(acct.nextDueDate && new Date(acct.nextDueDate) < now && acct.outstandingPaise > 0);
  if ((shop.creditBlockWhenOverdue !== false) && (overdueObCount > 0 || legacyOverdue)) {
    throw new AppError(400, 'Please clear your overdue Digital Khata balance before placing a credit order', 'CREDIT_OVERDUE');
  }

  const dueDate = computeObligationDueDate({
    baseDate: now,
    durationDays: acct.durationDays || 15,
    dueDateRule: acct.dueDateRule || shop.creditDueDateRule || 'days_after_purchase',
    fixedCalendarDay: acct.fixedCalendarDay,
  });

  // Atomic check-and-increment prevents concurrent credit limit overuse
  const updatedAcct = await ShopkeeperCreditAccount.findOneAndUpdate(
    {
      _id: acct._id,
      shopId: shop._id,
      customerId,
      status: 'active',
      isCustomerVerified: true,
      $expr: { $lte: [{ $add: ['$outstandingPaise', totalPaise] }, '$creditLimitPaise'] },
    },
    {
      $inc: { outstandingPaise: totalPaise, totalPurchasesPaise: totalPaise },
      $set: { lastPurchaseAt: now, facilityStatus: 'active', ...(!acct.nextDueDate || acct.outstandingPaise === 0 ? { nextDueDate: dueDate } : {}) },
    },
    { new: true }
  );

  if (!updatedAcct) {
    const remaining = Math.max(0, acct.creditLimitPaise - acct.outstandingPaise);
    throw new AppError(
      400,
      `Insufficient remaining shopkeeper credit limit. Remaining: ₹${(remaining / 100).toFixed(2)}`,
      'CREDIT_LIMIT_EXCEEDED'
    );
  }

  const balanceAfter = updatedAcct.outstandingPaise;
  const balanceBefore = Math.max(0, balanceAfter - totalPaise);
  const txnRef = generateRef('KHT');

  const txn = await ShopkeeperCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: idemKey,
    accountId: updatedAcct._id,
    shopId: shop._id,
    customerId,
    type: 'credit_sale',
    amountPaise: totalPaise,
    balanceBeforePaise: balanceBefore,
    balanceAfterPaise: balanceAfter,
    orderId,
    orderNumber,
    verificationStatus: 'verified',
    verifiedAt: now,
    dueDate,
    notes: `Credit purchase for order ${orderNumber}`,
    actorRole: actorRole || 'customer',
    createdBy: actorId,
  });

  const obligation = await ShopkeeperRepaymentObligation.create({
    obligationNumber: generateRef('OBL'),
    accountId: updatedAcct._id,
    shopId: shop._id,
    customerId,
    orderId,
    orderNumber,
    creditTxnRef: txnRef,
    principalPaise: totalPaise,
    paidPaise: 0,
    remainingPaise: totalPaise,
    dueDate,
    status: 'open',
    termsSnapshot: {
      durationDays: acct.durationDays || 15,
      dueDateRule: acct.dueDateRule || shop.creditDueDateRule || 'days_after_purchase',
      fixedCalendarDay: acct.fixedCalendarDay,
      repaymentTerms: acct.repaymentTerms || `${acct.durationDays || 15}-day interest-free Khata credit`,
    },
  });

  await ShopkeeperCreditTransaction.updateOne({ _id: txn._id }, { $set: { obligationId: obligation._id } });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'shopkeeper_credit',
    accountId: String(updatedAcct._id),
    debitPaise: totalPaise,
    creditPaise: 0,
    referenceType: 'Order',
    referenceId: orderNumber,
    description: `Shopkeeper credit sale ${orderNumber}`,
  });

  const targetIds = await getShopCreditRecipientUserIds(shop._id, [customerId, shop.ownerId]);
  await Promise.all([
    notificationAdapter.notify({
      userId: customerId,
      event: 'CREDIT_PURCHASE',
      title: `Digital Khata Purchase Confirmed (${orderNumber})`,
      message: `₹${(totalPaise / 100).toFixed(2)} billed to your ${shop.name} Khata. Due by ${dueDate.toLocaleDateString('en-IN')}.`,
      metadata: { orderId, accountId: updatedAcct._id, txnRef },
    }),
    notificationAdapter.notify({
      userId: shop.ownerId,
      event: 'CREDIT_PURCHASE',
      title: `Customer Credit Purchase (${orderNumber})`,
      message: `₹${(totalPaise / 100).toFixed(2)} added to customer Udhaar ledger.`,
      metadata: { orderId, accountId: updatedAcct._id, txnRef },
    }),
    publishDomainEvent({
      eventType: 'credit:purchase_created',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['admin', 'super_admin', 'finance_manager'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(shop._id),
        customerId: String(customerId),
        txnRef,
        orderNumber,
        amountPaise: totalPaise,
        outstandingPaise: balanceAfter,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - balanceAfter),
        dueDate,
      },
    }),
    publishDomainEvent({
      eventType: 'credit:balance_updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(shop._id),
        customerId: String(customerId),
        outstandingPaise: balanceAfter,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - balanceAfter),
      },
    }),
    publishDomainEvent({
      eventType: 'credit:balance-updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(shop._id),
        customerId: String(customerId),
        outstandingPaise: balanceAfter,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - balanceAfter),
      },
    }),
    publishDomainEvent({
      eventType: 'customer:credit-utilized',
      aggregateType: 'RetailerCustomer',
      aggregateId: `${String(shop._id)}:${String(customerId)}`,
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'admin'],
      payload: { shopId: String(shop._id), customerId: String(customerId), amountPaise: totalPaise, outstandingPaise: balanceAfter },
    }),
    publishDomainEvent({
      eventType: 'credit:order-created',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(shop._id), customerId: String(customerId), orderNumber, txnRef, amountPaise: totalPaise, outstandingPaise: balanceAfter },
    }),
    publishDomainEvent({
      eventType: 'credit:transaction-created',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(shop._id), customerId: String(customerId), txnRef, type: 'CREDIT_SALE', amountPaise: totalPaise, outstandingPaise: balanceAfter },
    }),
    publishDomainEvent({
      eventType: 'credit:outstanding-updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(shop._id), customerId: String(customerId), outstandingPaise: balanceAfter, availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - balanceAfter) },
    }),
  ]);

  return { account: updatedAcct, transaction: txn, obligation, idempotentReplay: false };
}

export async function compensateFailedCreditPurchase(params: {
  transactionRef: string;
  actorId: Types.ObjectId;
  reason: string;
}) {
  const orig = await ShopkeeperCreditTransaction.findOne({ transactionRef: params.transactionRef }).lean();
  if (!orig) return;
  const alreadyRev = await ShopkeeperCreditTransaction.findOne({ reversedTransactionRef: orig.transactionRef }).lean();
  if (alreadyRev) return;

  const updated = await ShopkeeperCreditAccount.findOneAndUpdate(
    { _id: orig.accountId, outstandingPaise: { $gte: orig.amountPaise } },
    { $inc: { outstandingPaise: -orig.amountPaise, totalPurchasesPaise: -orig.amountPaise } },
    { new: true }
  );
  if (!updated) return;

  await ShopkeeperRepaymentObligation.updateOne(
    { creditTxnRef: orig.transactionRef },
    { $set: { remainingPaise: 0, status: 'paid', paidAt: new Date() } }
  );

  await ShopkeeperCreditTransaction.create({
    transactionRef: generateRef('KHT-REV'),
    accountId: orig.accountId,
    shopId: orig.shopId,
    customerId: orig.customerId,
    type: 'reversal',
    amountPaise: orig.amountPaise,
    balanceBeforePaise: updated.outstandingPaise + orig.amountPaise,
    balanceAfterPaise: updated.outstandingPaise,
    orderId: orig.orderId,
    orderNumber: orig.orderNumber,
    reversedTransactionRef: orig.transactionRef,
    notes: `Automatic rollback: ${params.reason}`,
    actorRole: 'system',
    createdBy: params.actorId,
  });
}

export async function applyVerifiedCreditRepayment(params: {
  accountId: Types.ObjectId | string;
  amountPaise: number;
  paymentMethod: string;
  paymentReference: string;
  paymentId?: Types.ObjectId;
  actorId: Types.ObjectId;
  actorRole: 'customer' | 'retail_shopkeeper' | 'admin';
  notes?: string;
  idempotencyKey?: string;
}) {
  const idemKey = params.idempotencyKey || `kht_rpy_${params.accountId}_${params.paymentReference}`;
  const existingTxn = await ShopkeeperCreditTransaction.findOne({ idempotencyKey: idemKey }).lean();
  if (existingTxn) {
    const existingAcct = await ShopkeeperCreditAccount.findById(existingTxn.accountId);
    return { account: existingAcct!, transaction: existingTxn, idempotentReplay: true };
  }

  const acct = await ShopkeeperCreditAccount.findById(params.accountId);
  if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
  if (params.amountPaise > acct.outstandingPaise) {
    throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');
  }

  const shop = await Shop.findById(acct.shopId).lean();
  if (params.actorRole === 'customer' && shop && shop.creditAllowPartialRepayment === false && params.amountPaise < acct.outstandingPaise) {
    throw new AppError(400, `${shop.name} requires full repayment of outstanding ₹${(acct.outstandingPaise / 100).toFixed(2)}`, 'PARTIAL_REPAYMENT_DISABLED');
  }

  const now = new Date();
  const updatedAcct = await ShopkeeperCreditAccount.findOneAndUpdate(
    { _id: acct._id, outstandingPaise: { $gte: params.amountPaise } },
    {
      $inc: { outstandingPaise: -params.amountPaise, totalRepaidPaise: params.amountPaise },
      $set: { lastRepaymentAt: now },
    },
    { new: true }
  );
  if (!updatedAcct) {
    throw new AppError(409, 'Concurrent repayment exceeded remaining outstanding balance', 'OVERPAYMENT');
  }

  const before = updatedAcct.outstandingPaise + params.amountPaise;
  const after = updatedAcct.outstandingPaise;
  const txnType = after === 0 ? 'full_repayment' : 'partial_repayment';

  // FIFO allocate repayment across open/partial/overdue obligations
  let remainingToAllocate = params.amountPaise;
  const obligations = await ShopkeeperRepaymentObligation.find({
    accountId: updatedAcct._id,
    status: { $in: ['open', 'partial', 'overdue'] },
    remainingPaise: { $gt: 0 },
  }).sort({ dueDate: 1, createdAt: 1 });

  for (const ob of obligations) {
    if (remainingToAllocate <= 0) break;
    const applyAmt = Math.min(remainingToAllocate, ob.remainingPaise);
    ob.paidPaise += applyAmt;
    ob.remainingPaise -= applyAmt;
    remainingToAllocate -= applyAmt;
    if (ob.remainingPaise === 0) {
      ob.status = 'paid';
      ob.paidAt = now;
    } else if (ob.status === 'open') {
      ob.status = new Date(ob.dueDate) < now ? 'overdue' : 'partial';
    }
    await ob.save();
  }

  // Refresh nextDueDate to earliest unpaid obligation (or clear if zero)
  const earliestOpen = await ShopkeeperRepaymentObligation.findOne({
    accountId: updatedAcct._id,
    status: { $in: ['open', 'partial', 'overdue'] },
    remainingPaise: { $gt: 0 },
  })
    .sort({ dueDate: 1 })
    .lean();

  if (after === 0) {
    updatedAcct.nextDueDate = undefined;
  } else if (earliestOpen) {
    updatedAcct.nextDueDate = earliestOpen.dueDate;
  }
  await updatedAcct.save();

  const txnRef = generateRef('KHT-RPY');
  const txn = await ShopkeeperCreditTransaction.create({
    transactionRef: txnRef,
    idempotencyKey: idemKey,
    accountId: updatedAcct._id,
    shopId: updatedAcct.shopId,
    customerId: updatedAcct.customerId,
    type: txnType,
    amountPaise: params.amountPaise,
    balanceBeforePaise: before,
    balanceAfterPaise: after,
    paymentMethod: params.paymentMethod,
    paymentReference: params.paymentReference,
    paymentId: params.paymentId,
    verificationStatus: 'verified',
    verifiedBy: params.actorId,
    verifiedAt: now,
    notes:
      params.notes ||
      `${after === 0 ? 'Full' : 'Partial'} Khata repayment (${params.paymentMethod.toUpperCase()})`,
    actorRole: params.actorRole,
    createdBy: params.actorId,
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'shopkeeper_credit',
    accountId: String(updatedAcct._id),
    debitPaise: 0,
    creditPaise: params.amountPaise,
    referenceType: 'ShopkeeperCreditTransaction',
    referenceId: txnRef,
    description: `Verified ${txnType.replace('_', ' ')} ${txnRef}`,
  });

  const targetIds = await getShopCreditRecipientUserIds(updatedAcct.shopId, [
    updatedAcct.customerId,
    shop?.ownerId,
  ]);
  await Promise.all([
    notificationAdapter.notify({
      userId: updatedAcct.customerId,
      event: 'CREDIT_REPAID',
      title: `Khata Repayment Confirmed (${txnRef})`,
      message: `₹${(params.amountPaise / 100).toFixed(2)} credited to your ${shop?.name || 'Retail Store'} Udhaar. Remaining balance: ₹${(after / 100).toFixed(2)}.`,
      metadata: { accountId: updatedAcct._id, txnRef },
    }),
    ...(shop
      ? [
          notificationAdapter.notify({
            userId: shop.ownerId,
            event: 'CREDIT_REPAID',
            title: `Khata Repayment Received (${txnRef})`,
            message: `Received ₹${(params.amountPaise / 100).toFixed(2)} via ${params.paymentMethod.toUpperCase()}.`,
            metadata: { accountId: updatedAcct._id, txnRef },
          }),
        ]
      : []),
    publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['super_admin', 'admin', 'finance_manager', 'retail_shopkeeper'],
      payload: { accountId: String(updatedAcct._id), shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), txnRef, amountPaise: params.amountPaise, outstandingPaise: after },
    }),
    publishDomainEvent({
      eventType: 'credit:repayment_received',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['super_admin', 'admin', 'finance_manager'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(updatedAcct.shopId),
        customerId: String(updatedAcct.customerId),
        txnRef,
        type: txnType,
        amountPaise: params.amountPaise,
        outstandingPaise: after,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - after),
      },
    }),
    publishDomainEvent({
      eventType: 'credit:balance_updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(updatedAcct.shopId),
        customerId: String(updatedAcct.customerId),
        outstandingPaise: after,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - after),
      },
    }),
    publishDomainEvent({
      eventType: 'credit:balance-updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: {
        accountId: String(updatedAcct._id),
        shopId: String(updatedAcct.shopId),
        customerId: String(updatedAcct.customerId),
        outstandingPaise: after,
        availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - after),
      },
    }),
    publishDomainEvent({
      eventType: 'customer:credit-repaid',
      aggregateType: 'RetailerCustomer',
      aggregateId: `${String(updatedAcct.shopId)}:${String(updatedAcct.customerId)}`,
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'admin'],
      payload: { shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), amountPaise: params.amountPaise, outstandingPaise: after },
    }),
    publishDomainEvent({
      eventType: 'credit:repayment-created',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), txnRef, amountPaise: params.amountPaise, outstandingPaise: after },
    }),
    publishDomainEvent({
      eventType: 'credit:repayment-recorded',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), txnRef, amountPaise: params.amountPaise, outstandingPaise: after },
    }),
    publishDomainEvent({
      eventType: 'credit:repayment-verified',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), txnRef, amountPaise: params.amountPaise, outstandingPaise: after },
    }),
    publishDomainEvent({
      eventType: 'credit:outstanding-updated',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(updatedAcct._id),
      targetUserIds: targetIds,
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      payload: { accountId: String(updatedAcct._id), shopId: String(updatedAcct.shopId), customerId: String(updatedAcct.customerId), outstandingPaise: after, availableCreditPaise: Math.max(0, updatedAcct.creditLimitPaise - after) },
    }),
  ]);

  return { account: updatedAcct, transaction: txn, idempotentReplay: false };
}

export async function buildCustomerCreditDashboard(customerId: Types.ObjectId) {
  await syncOverdueObligations({ customerId });
  const now = new Date();
  const soonThreshold = new Date(now.getTime() + 7 * 86400000);

  const [accounts, transactions, requests, obligations] = await Promise.all([
    ShopkeeperCreditAccount.find({ customerId })
      .populate(
        'shopId',
        'name slug mobile address city pincode shopPhotoUrl creditEnabled creditPolicyText creditDefaultTenureDays creditDueDateRule creditAllowPartialRepayment creditAllowCashRepayment creditMinOrderPaise creditMaxOrderPaise'
      )
      .sort({ updatedAt: -1 })
      .lean(),
    ShopkeeperCreditTransaction.find({ customerId })
      .populate('shopId', 'name slug')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
    ShopkeeperCreditRequest.find({ customerId })
      .populate('shopId', 'name slug shopPhotoUrl pincode')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    ShopkeeperRepaymentObligation.find({ customerId })
      .populate('shopId', 'name slug')
      .sort({ dueDate: 1 })
      .limit(200)
      .lean(),
  ]);

  const obsByAcct = new Map<string, typeof obligations>();
  for (const ob of obligations) {
    const k = String(ob.accountId);
    if (!obsByAcct.has(k)) obsByAcct.set(k, []);
    obsByAcct.get(k)!.push(ob);
  }

  let totalApprovedLimitPaise = 0;
  let totalAvailableCreditSumPaise = 0;
  let usedCreditPaise = 0;
  let totalOutstandingPaise = 0;
  let overdueAmountPaise = 0;
  let upcomingRepaymentPaise = 0;
  let earliestNextDueDate: Date | null = null;
  let totalRepaidPaise = 0;

  const retailerCards = await Promise.all(
    accounts.map(async (a) => {
      const facilityStatus = await getEffectiveAccountFacilityStatus(a);
      const acctObs = obsByAcct.get(String(a._id)) || [];
      const obOverdue = acctObs
        .filter((o) => o.status === 'overdue' && o.remainingPaise > 0)
        .reduce((s, o) => s + o.remainingPaise, 0);
      const legacyOverdue =
        acctObs.length === 0 && a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now
          ? a.outstandingPaise
          : 0;
      const acctOverduePaise = obOverdue || legacyOverdue;

      const obUpcoming = acctObs
        .filter((o) => ['open', 'partial', 'partially_paid'].includes(o.status) && o.remainingPaise > 0 && new Date(o.dueDate) >= now && new Date(o.dueDate) <= soonThreshold)
        .reduce((s, o) => s + o.remainingPaise, 0);
      const legacyUpcoming =
        acctObs.length === 0 && a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) >= now && new Date(a.nextDueDate) <= soonThreshold
          ? a.outstandingPaise
          : 0;
      const acctUpcomingPaise = obUpcoming || legacyUpcoming;

      const isActiveFacility =
        ['active', 'approved'].includes(facilityStatus) &&
        a.isCustomerVerified !== false &&
        a.creditEnabled !== false;
      const availableCreditPaise = isActiveFacility ? Math.max(0, a.creditLimitPaise - a.outstandingPaise) : 0;
      const overLimitPaise = Math.max(0, a.outstandingPaise - a.creditLimitPaise);
      const isOverLimit = overLimitPaise > 0;
      const utilizationPct =
        a.creditLimitPaise > 0
          ? Math.min(100, Math.round((a.outstandingPaise / a.creditLimitPaise) * 100))
          : a.outstandingPaise > 0
            ? 100
            : 0;

      if (isActiveFacility) {
        totalApprovedLimitPaise += a.creditLimitPaise;
        totalAvailableCreditSumPaise += availableCreditPaise;
      }
      usedCreditPaise += a.outstandingPaise;
      totalOutstandingPaise += a.outstandingPaise;
      overdueAmountPaise += acctOverduePaise;
      upcomingRepaymentPaise += acctUpcomingPaise;

      if (a.outstandingPaise > 0 && a.nextDueDate) {
        const d = new Date(a.nextDueDate);
        if (!earliestNextDueDate || d < earliestNextDueDate) earliestNextDueDate = d;
      }

      const acctRepaid = transactions
        .filter(
          (tx) =>
            String(tx.accountId) === String(a._id) &&
            ['repayment', 'partial_repayment', 'full_repayment'].includes(tx.type) &&
            tx.verificationStatus !== 'rejected' &&
            tx.verificationStatus !== 'pending_verification'
        )
        .reduce((s, tx) => s + tx.amountPaise, 0);
      totalRepaidPaise += Math.max(acctRepaid, a.totalRepaidPaise || 0);

      return {
        ...a,
        facilityStatus,
        usedCreditPaise: a.outstandingPaise,
        availableCreditPaise,
        isOverLimit,
        overLimitPaise,
        utilizationPct,
        overdueAmountPaise: acctOverduePaise,
        upcomingRepaymentPaise: acctUpcomingPaise,
        totalRepaidPaise: Math.max(acctRepaid, a.totalRepaidPaise || 0),
        obligations: acctObs,
      };
    })
  );

  const availableCreditPaise = totalAvailableCreditSumPaise;
  const upcomingDue = retailerCards.filter((a) => a.upcomingRepaymentPaise > 0);
  const overdueAccounts = retailerCards.filter((a) => a.overdueAmountPaise > 0);

  return {
    summary: {
      totalApprovedLimitPaise,
      usedCreditPaise,
      availableCreditPaise,
      totalOutstandingPaise,
      isOverLimit: retailerCards.some((a) => a.isOverLimit),
      overLimitPaise: retailerCards.reduce((s, a) => s + a.overLimitPaise, 0),
      overdueAmountPaise,
      upcomingRepaymentPaise,
      nextDueDate: earliestNextDueDate,
      totalRepaidPaise,
    },
    accounts: retailerCards,
    transactions,
    requests,
    obligations,
    totalOutstandingPaise,
    upcomingDue,
    overdueAccounts,
  };
}

export async function buildRetailerCreditDashboard(shopId: Types.ObjectId) {
  await syncOverdueObligations({ shopId });
  const now = new Date();
  const soonThreshold = new Date(now.getTime() + 7 * 86400000);

  const [accounts, requests, obligations, transactions] = await Promise.all([
    ShopkeeperCreditAccount.find({ shopId })
      .populate('customerId', 'fullName mobile email status')
      .sort({ outstandingPaise: -1, updatedAt: -1 })
      .lean(),
    ShopkeeperCreditRequest.find({ shopId })
      .populate('customerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    ShopkeeperRepaymentObligation.find({ shopId })
      .populate('customerId', 'fullName mobile')
      .sort({ dueDate: 1 })
      .limit(200)
      .lean(),
    ShopkeeperCreditTransaction.find({ shopId })
      .populate('customerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(250)
      .lean(),
  ]);

  const enrichedAccounts = await Promise.all(
    accounts.map(async (a) => {
      const facilityStatus = await getEffectiveAccountFacilityStatus(a);
      const acctObs = obligations.filter((o) => String(o.accountId) === String(a._id));
      const obOverdue = acctObs
        .filter((o) => o.status === 'overdue' && o.remainingPaise > 0)
        .reduce((s, o) => s + o.remainingPaise, 0);
      const legacyOverdue =
        acctObs.length === 0 && a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now
          ? a.outstandingPaise
          : 0;
      const overdueAmountPaise = obOverdue || legacyOverdue;
      const availableCreditPaise = ['active', 'approved'].includes(facilityStatus)
        ? Math.max(0, a.creditLimitPaise - a.outstandingPaise)
        : 0;
      return {
        ...a,
        facilityStatus,
        availableCreditPaise,
        overdueAmountPaise,
        obligations: acctObs,
      };
    })
  );

  // Enrich customer purchase & previous repayment history on pending requests
  const reqCustomerIds = [...new Set(requests.map((r) => String((r.customerId as { _id?: Types.ObjectId })?._id || r.customerId)))];
  const custOrders = reqCustomerIds.length > 0
    ? await Order.find({ buyerId: { $in: reqCustomerIds }, sellerId: shopId })
        .select('buyerId totalPaise status createdAt')
        .lean()
    : [];

  const enrichedRequests = requests.map((r) => {
    const cid = String((r.customerId as { _id?: Types.ObjectId })?._id || r.customerId);
    const pastOrders = custOrders.filter((o) => String(o.buyerId) === cid);
    const pastRepaid = transactions
      .filter((t) => String((t.customerId as { _id?: Types.ObjectId })?._id || t.customerId) === cid && ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) && t.verificationStatus === 'verified')
      .reduce((s, t) => s + t.amountPaise, 0);
    const existingAcct = enrichedAccounts.find((a) => String((a.customerId as { _id?: Types.ObjectId })?._id || a.customerId) === cid);
    return {
      ...r,
      customerHistory: {
        ordersCount: pastOrders.length,
        totalSpentPaise: pastOrders.reduce((s, o) => s + o.totalPaise, 0),
        totalRepaidPaise: pastRepaid,
        existingOutstandingPaise: existingAcct?.outstandingPaise || 0,
      },
    };
  });

  const activeAccts = enrichedAccounts.filter((a) => ['active', 'approved'].includes(a.facilityStatus));
  const totalCreditIssuedPaise = activeAccts.reduce((s, a) => s + a.creditLimitPaise, 0);
  const totalOutstandingPaise = enrichedAccounts.reduce((s, a) => s + a.outstandingPaise, 0);
  const totalAvailableCreditPaise = activeAccts.reduce((s, a) => s + a.availableCreditPaise, 0);
  const overdueAmountPaise = enrichedAccounts.reduce((s, a) => s + a.overdueAmountPaise, 0);
  const overdueCustomersCount = enrichedAccounts.filter((a) => a.overdueAmountPaise > 0).length;
  const pendingRequestsCount = requests.filter((r) => ['pending', 'under_review', 'more_info_required'].includes(r.status)).length;
  const totalRepaymentsCollectedPaise = transactions
    .filter((t) => ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) && t.verificationStatus === 'verified')
    .reduce((s, t) => s + t.amountPaise, 0);
  const upcomingRepaymentsCount = obligations.filter(
    (o) => ['open', 'partial'].includes(o.status) && o.remainingPaise > 0 && new Date(o.dueDate) >= now && new Date(o.dueDate) <= soonThreshold
  ).length;

  return {
    stats: {
      totalCreditIssuedPaise,
      totalOutstandingPaise,
      totalAvailableCreditPaise,
      activeCreditCustomersCount: activeAccts.length,
      pendingRequestsCount,
      totalRepaymentsCollectedPaise,
      overdueAmountPaise,
      overdueCustomersCount,
      upcomingRepaymentsCount,
    },
    accounts: enrichedAccounts,
    requests: enrichedRequests,
    obligations,
    transactions,
    totalOutstandingPaise,
    overdueCount: overdueCustomersCount,
  };
}

export async function generateCreditStatementPayload(params: {
  accountId: Types.ObjectId | string;
  from?: Date;
  to?: Date;
  typeFilter?: string;
}) {
  const acct = await ShopkeeperCreditAccount.findById(params.accountId)
    .populate('shopId', 'name address city pincode mobile gstin')
    .populate('customerId', 'fullName mobile email')
    .lean();
  if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

  const query: Record<string, unknown> = { accountId: acct._id };
  if (params.typeFilter && params.typeFilter !== 'all') {
    query.type = params.typeFilter;
  }
  if (params.from || params.to) {
    const dt: Record<string, Date> = {};
    if (params.from && !Number.isNaN(params.from.getTime())) dt.$gte = params.from;
    if (params.to && !Number.isNaN(params.to.getTime())) dt.$lte = params.to;
    if (Object.keys(dt).length > 0) query.createdAt = dt;
  }

  const allPriorTxns = params.from
    ? await ShopkeeperCreditTransaction.find({ accountId: acct._id, createdAt: { $lt: params.from } })
        .sort({ createdAt: -1 })
        .limit(1)
        .lean()
    : [];
  const openingBalancePaise = allPriorTxns.length > 0 ? allPriorTxns[0].balanceAfterPaise : 0;

  const entries = await ShopkeeperCreditTransaction.find(query).sort({ createdAt: 1 }).lean();
  const closingBalancePaise =
    entries.length > 0 ? entries[entries.length - 1].balanceAfterPaise : acct.outstandingPaise;

  return {
    account: acct,
    customer: acct.customerId,
    retailer: acct.shopId,
    period: {
      from: params.from || null,
      to: params.to || null,
    },
    openingBalancePaise,
    closingBalancePaise,
    totalPurchasesPaise: entries
      .filter((e) => e.type === 'credit_sale')
      .reduce((s, e) => s + e.amountPaise, 0),
    totalRepaymentsPaise: entries
      .filter((e) => ['repayment', 'partial_repayment', 'full_repayment'].includes(e.type) && e.verificationStatus === 'verified')
      .reduce((s, e) => s + e.amountPaise, 0),
    entries,
  };
}
