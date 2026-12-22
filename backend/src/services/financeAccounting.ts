import { ClientSession, Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { BusinessProfile, Shop, Wholesaler } from '../models/Business.js';
import { CommissionTransaction } from '../models/CommissionManagement.js';
import {
  LenderApplication,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
  WalletTransaction,
} from '../models/Finance.js';
import {
  ChartOfAccount,
  CodCollectionRecord,
  FinanceAuditLog,
  FinanceGlobalSettings,
  JournalEntry,
  JournalLineInput,
  PayableRecord,
  ReceivableRecord,
  TaxRecord,
} from '../models/FinanceAccounting.js';
import { Order } from '../models/Orders.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';

export const DEFAULT_CHART_OF_ACCOUNTS: Array<{
  accountCode: string;
  name: string;
  nameHi: string;
  category: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  subType: string;
  normalBalance: 'debit' | 'credit';
  description: string;
}> = [
  {
    accountCode: '1010',
    name: 'Payment Gateway Clearing',
    nameHi: 'पेमेंट गेटवे क्लियरिंग',
    category: 'asset',
    subType: 'cash_and_clearing',
    normalBalance: 'debit',
    description: 'Verified UPI, Card, and Netbanking funds held in gateway settlement transit',
  },
  {
    accountCode: '1020',
    name: 'Platform Operating Bank',
    nameHi: 'प्लेटफ़ॉर्म ऑपरेटिंग बैंक',
    category: 'asset',
    subType: 'bank',
    normalBalance: 'debit',
    description: 'Primary platform settlement & payout disbursement bank account',
  },
  {
    accountCode: '1030',
    name: 'Cash / COD Clearing',
    nameHi: 'कैश / COD क्लियरिंग',
    category: 'asset',
    subType: 'cash_and_clearing',
    normalBalance: 'debit',
    description: 'Verified Cash on Delivery collections awaiting remittance',
  },
  {
    accountCode: '1110',
    name: 'B2C Khata & Customer Receivables',
    nameHi: 'B2C खाता व ग्राहक प्राप्य',
    category: 'asset',
    subType: 'receivable',
    normalBalance: 'debit',
    description: 'Outstanding B2C shopkeeper khata and customer credit dues',
  },
  {
    accountCode: '1120',
    name: 'B2B Trade & Supplier Credit Receivables',
    nameHi: 'B2B व्यापार व सप्लायर क्रेडिट प्राप्य',
    category: 'asset',
    subType: 'receivable',
    normalBalance: 'debit',
    description: 'Outstanding B2B wholesaler credit and corporate purchase receivables',
  },
  {
    accountCode: '2010',
    name: 'Customer Wallet Liability',
    nameHi: 'ग्राहक वॉलेट देयता',
    category: 'liability',
    subType: 'wallet',
    normalBalance: 'credit',
    description: 'Prepaid balances and cashback stored in customer wallets',
  },
  {
    accountCode: '2110',
    name: 'Retailer Payables',
    nameHi: 'रिटेलर देय राशि',
    category: 'liability',
    subType: 'seller_payable',
    normalBalance: 'credit',
    description: 'Net payable earnings owed to retail kirana shopkeepers',
  },
  {
    accountCode: '2120',
    name: 'Wholesaler Payables',
    nameHi: 'होलसेलर देय राशि',
    category: 'liability',
    subType: 'seller_payable',
    normalBalance: 'credit',
    description: 'Net payable earnings owed to B2B wholesalers and distributors',
  },
  {
    accountCode: '2210',
    name: 'GST Output Tax Payable',
    nameHi: 'GST आउटपुट टैक्स देय',
    category: 'liability',
    subType: 'tax_payable',
    normalBalance: 'credit',
    description: 'CGST, SGST, and IGST liabilities collected pending tax settlement',
  },
  {
    accountCode: '2310',
    name: 'Customer Refund Liability',
    nameHi: 'ग्राहक रिफंड देयता',
    category: 'liability',
    subType: 'refund_liability',
    normalBalance: 'credit',
    description: 'Approved customer and B2B buyer refunds awaiting payout completion',
  },
  {
    accountCode: '3010',
    name: 'Platform Capital & Opening Reserve',
    nameHi: 'प्लेटफ़ॉर्म पूंजी व आरक्षित निधि',
    category: 'equity',
    subType: 'equity',
    normalBalance: 'credit',
    description: 'Equity and historical ledger opening offset',
  },
  {
    accountCode: '4010',
    name: 'B2C Commission Revenue',
    nameHi: 'B2C कमीशन राजस्व',
    category: 'revenue',
    subType: 'commission_revenue',
    normalBalance: 'credit',
    description: 'Platform commission earned on eligible B2C retail orders',
  },
  {
    accountCode: '4020',
    name: 'B2B Commission Revenue',
    nameHi: 'B2B कमीशन राजस्व',
    category: 'revenue',
    subType: 'commission_revenue',
    normalBalance: 'credit',
    description: 'Platform commission earned on eligible B2B wholesale orders',
  },
  {
    accountCode: '4030',
    name: 'Delivery & Platform Fee Revenue',
    nameHi: 'डिलीवरी व प्लेटफ़ॉर्म शुल्क राजस्व',
    category: 'revenue',
    subType: 'fee_revenue',
    normalBalance: 'credit',
    description: 'Platform handling fees and delivery convenience charges',
  },
  {
    accountCode: '5010',
    name: 'Payment Gateway Charges',
    nameHi: 'पेमेंट गेटवे शुल्क व्यय',
    category: 'expense',
    subType: 'gateway_expense',
    normalBalance: 'debit',
    description: 'Transaction processing charges paid to payment gateways',
  },
  {
    accountCode: '5020',
    name: 'Promotional & Coupon Subsidies',
    nameHi: 'प्रमोशनल व कूपन सब्सिडी व्यय',
    category: 'expense',
    subType: 'marketing_expense',
    normalBalance: 'debit',
    description: 'Platform-funded coupon, flash sale, and referral discounts',
  },
  {
    accountCode: '5030',
    name: 'Refund & Reversal Adjustments',
    nameHi: 'रिफंड व रिवर्सल समायोजन',
    category: 'expense',
    subType: 'refund_expense',
    normalBalance: 'debit',
    description: 'Net platform cost and commission reversals on processed refunds',
  },
];

export function formatPeriodKey(dateInput: Date | string = new Date()): string {
  const d = new Date(dateInput);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export async function ensureDefaultChartOfAccounts() {
  const existing = await ChartOfAccount.find({
    accountCode: { $in: DEFAULT_CHART_OF_ACCOUNTS.map((a) => a.accountCode) },
  })
    .select('accountCode')
    .lean();
  const existingCodes = new Set(existing.map((e) => e.accountCode));
  const missing = DEFAULT_CHART_OF_ACCOUNTS.filter((a) => !existingCodes.has(a.accountCode));
  if (missing.length > 0) {
    try {
      await ChartOfAccount.insertMany(
        missing.map((m) => ({
          ...m,
          balancePaise: 0,
          isSystem: true,
          isActive: true,
        })),
        { ordered: false }
      );
    } catch {
      // Concurrent seed safety
    }
  }
}

export async function getOrCreateFinanceSettings() {
  await ensureDefaultChartOfAccounts();
  let settings = await FinanceGlobalSettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await FinanceGlobalSettings.create({ key: 'default' });
    } catch {
      settings = await FinanceGlobalSettings.findOne({ key: 'default' });
    }
  }
  return settings!;
}

async function applyJournalLinesToAccountBalances(
  lines: Array<{ accountCode: string; debitPaise: number; creditPaise: number }>,
  session: ClientSession | null
) {
  const codes = Array.from(new Set(lines.map((l) => l.accountCode)));
  const accounts = await ChartOfAccount.find({ accountCode: { $in: codes } }).session(session);
  const accountMap = new Map(accounts.map((a) => [a.accountCode, a]));

  for (const line of lines) {
    const acct = accountMap.get(line.accountCode);
    if (!acct) {
      throw new AppError(400, `Chart of account "${line.accountCode}" does not exist`, 'UNKNOWN_ACCOUNT_CODE');
    }
    const delta =
      acct.normalBalance === 'debit'
        ? (line.debitPaise || 0) - (line.creditPaise || 0)
        : (line.creditPaise || 0) - (line.debitPaise || 0);
    await ChartOfAccount.updateOne(
      { _id: acct._id },
      { $inc: { balancePaise: delta } },
      { session: session ?? undefined }
    );
  }
}

export async function postBalancedJournalEntry(params: {
  idempotencyKey?: string;
  sourceEvent: string;
  sourceType:
    | 'payment'
    | 'refund'
    | 'settlement'
    | 'payout'
    | 'cod'
    | 'wallet'
    | 'commission'
    | 'tax'
    | 'receivable'
    | 'payable'
    | 'manual';
  sourceId?: string;
  reference?: string;
  channel?: 'b2c' | 'b2b' | 'platform';
  entryDate?: Date;
  description: string;
  lines: JournalLineInput[];
  actorId?: Types.ObjectId | string;
  actorName?: string;
  requireApproval?: boolean;
  isReversal?: boolean;
  reversedEntryId?: Types.ObjectId | string;
  reversalReason?: string;
  metadata?: Record<string, unknown>;
}) {
  await ensureDefaultChartOfAccounts();

  if (params.idempotencyKey) {
    const existing = await JournalEntry.findOne({ idempotencyKey: params.idempotencyKey }).lean();
    if (existing) {
      return { entry: existing, idempotent: true };
    }
  }

  if (!Array.isArray(params.lines) || params.lines.length < 2) {
    throw new AppError(400, 'Double-entry journal requires at least 2 lines (debit and credit).', 'INVALID_JOURNAL_LINES');
  }

  let debitSum = 0n;
  let creditSum = 0n;
  const codes = Array.from(new Set(params.lines.map((l) => String(l.accountCode || '').trim())));
  const accounts = await ChartOfAccount.find({ accountCode: { $in: codes }, isActive: true }).lean();
  const accountMap = new Map(accounts.map((a) => [a.accountCode, a]));

  const normalizedLines = params.lines.map((l, idx) => {
    const accountCode = String(l.accountCode || '').trim();
    const acct = accountMap.get(accountCode);
    if (!acct) {
      throw new AppError(400, `Account code "${accountCode}" not found or inactive on line ${idx + 1}.`, 'INVALID_ACCOUNT_CODE');
    }
    const debitPaise = Math.round(Number(l.debitPaise || 0));
    const creditPaise = Math.round(Number(l.creditPaise || 0));
    if (debitPaise < 0 || creditPaise < 0) {
      throw new AppError(400, 'Journal line amounts cannot be negative.', 'NEGATIVE_JOURNAL_AMOUNT');
    }
    if ((debitPaise > 0 && creditPaise > 0) || (debitPaise === 0 && creditPaise === 0)) {
      throw new AppError(
        400,
        `Journal line ${idx + 1} (${accountCode}) must carry either a positive debit or a positive credit.`,
        'INVALID_JOURNAL_LINE_SIDE'
      );
    }
    debitSum += BigInt(debitPaise);
    creditSum += BigInt(creditPaise);
    return {
      accountCode,
      accountName: l.accountName || acct.name,
      debitPaise,
      creditPaise,
      memo: l.memo || '',
      sellerType: l.sellerType || '',
      ...(l.sellerId && Types.ObjectId.isValid(String(l.sellerId)) ? { sellerId: new Types.ObjectId(String(l.sellerId)) } : {}),
    };
  });

  if (debitSum <= 0n || creditSum <= 0n || debitSum !== creditSum) {
    throw new AppError(
      400,
      `Unbalanced journal entry rejected: debits (${debitSum.toString()} paise) != credits (${creditSum.toString()} paise).`,
      'UNBALANCED_JOURNAL_ENTRY'
    );
  }

  const totalPaise = Number(debitSum);
  const entryDate = params.entryDate ? new Date(params.entryDate) : new Date();
  const shouldStageDraft = Boolean(params.requireApproval);

  let created;
  try {
    created = await withTransactionOrFallback(async (session) => {
      const [doc] = await JournalEntry.create(
        [
          {
            entryNumber: generateRef('JRN'),
            ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
            sourceEvent: params.sourceEvent,
            sourceType: params.sourceType,
            sourceId: params.sourceId || '',
            reference: params.reference || '',
            channel: params.channel || 'platform',
            entryDate,
            periodKey: formatPeriodKey(entryDate),
            description: params.description,
            currency: 'INR',
            totalDebitPaise: totalPaise,
            totalCreditPaise: totalPaise,
            lines: normalizedLines,
            status: shouldStageDraft ? 'draft' : 'posted',
            approvalStatus: shouldStageDraft ? 'pending_approval' : 'approved',
            isReversal: Boolean(params.isReversal),
            ...(params.reversedEntryId && Types.ObjectId.isValid(String(params.reversedEntryId))
              ? { reversedEntryId: new Types.ObjectId(String(params.reversedEntryId)) }
              : {}),
            reversalReason: params.reversalReason || '',
            isImmutable: true,
            ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { createdBy: new Types.ObjectId(String(params.actorId)) } : {}),
            createdByName: params.actorName || 'System',
            ...(!shouldStageDraft && params.actorId && Types.ObjectId.isValid(String(params.actorId))
              ? { approvedBy: new Types.ObjectId(String(params.actorId)), approvedByName: params.actorName || 'System', approvedAt: new Date() }
              : {}),
            appliedToBalances: !shouldStageDraft,
            metadata: params.metadata || {},
          },
        ],
        { session: session ?? undefined }
      );

      if (!shouldStageDraft) {
        await applyJournalLinesToAccountBalances(normalizedLines, session);
      }

      await FinanceAuditLog.create(
        [
          {
            action: shouldStageDraft ? 'JOURNAL_STAGED' : 'JOURNAL_POSTED',
            entityType: 'JournalEntry',
            entityId: String(doc._id),
            ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
            actorName: params.actorName || 'System',
            summary: `${doc.entryNumber}: ${doc.description} (${totalPaise} paise)`,
            afterState: { entryNumber: doc.entryNumber, status: doc.status, totalDebitPaise: totalPaise, totalCreditPaise: totalPaise },
          },
        ],
        { session: session ?? undefined }
      );

      return doc;
    });
  } catch (err: unknown) {
    const e = err as { code?: number };
    if (e?.code === 11000 && params.idempotencyKey) {
      const existing = await JournalEntry.findOne({ idempotencyKey: params.idempotencyKey }).lean();
      if (existing) return { entry: existing, idempotent: true };
    }
    throw err;
  }

  await publishDomainEvent({
    eventType: 'FINANCE_JOURNAL_POSTED',
    aggregateType: 'JournalEntry',
    aggregateId: String(created._id),
    payload: { entryNumber: created.entryNumber, status: created.status, totalDebitPaise: totalPaise },
    targetRoles: ['super_admin', 'finance_manager', 'analyst'],
  });

  return { entry: created.toObject(), idempotent: false };
}

export async function approveJournalEntry(params: {
  entryId: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const entry = await JournalEntry.findById(params.entryId);
  if (!entry) throw new AppError(404, 'Journal entry not found', 'NOT_FOUND');
  if (entry.status === 'posted' && entry.approvalStatus === 'approved') {
    return entry.toObject();
  }
  if (entry.status === 'reversed') {
    throw new AppError(400, 'Reversed journal entries cannot be approved', 'INVALID_STATE');
  }
  const settings = await getOrCreateFinanceSettings();
  if (
    settings.requireMakerCheckerForJournals &&
    entry.createdBy &&
    String(entry.createdBy) === String(params.actorId)
  ) {
    throw new AppError(
      403,
      'Maker-checker policy prevents the journal creator from approving their own entry.',
      'MAKER_CHECKER_VIOLATION'
    );
  }

  await withTransactionOrFallback(async (session) => {
    const locked = await JournalEntry.findOneAndUpdate(
      { _id: entry._id, appliedToBalances: false, status: 'draft' },
      {
        $set: {
          status: 'posted',
          approvalStatus: 'approved',
          approvedBy: new Types.ObjectId(String(params.actorId)),
          approvedByName: params.actorName,
          approvedAt: new Date(),
          appliedToBalances: true,
        },
      },
      { new: true, session: session ?? undefined }
    );
    if (!locked) {
      throw new AppError(409, 'Journal entry was already processed concurrently', 'CONFLICT');
    }
    await applyJournalLinesToAccountBalances(
      locked.lines.map((l) => ({ accountCode: l.accountCode, debitPaise: l.debitPaise, creditPaise: l.creditPaise })),
      session
    );
    await FinanceAuditLog.create(
      [
        {
          action: 'JOURNAL_APPROVED',
          entityType: 'JournalEntry',
          entityId: String(locked._id),
          actorId: new Types.ObjectId(String(params.actorId)),
          actorName: params.actorName,
          summary: `Approved & posted ${locked.entryNumber}`,
        },
      ],
      { session: session ?? undefined }
    );
  });

  const updated = await JournalEntry.findById(entry._id).lean();
  await publishDomainEvent({
    eventType: 'FINANCE_JOURNAL_POSTED',
    aggregateType: 'JournalEntry',
    aggregateId: String(entry._id),
    payload: { entryNumber: entry.entryNumber, status: 'posted' },
    targetRoles: ['super_admin', 'finance_manager', 'analyst'],
  });
  return updated;
}

export async function reverseJournalEntry(params: {
  entryId: string;
  reason: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const original = await JournalEntry.findById(params.entryId);
  if (!original) throw new AppError(404, 'Journal entry not found', 'NOT_FOUND');
  if (original.status !== 'posted' || !original.appliedToBalances) {
    throw new AppError(400, 'Only posted journal entries can be reversed', 'INVALID_STATE');
  }
  if (original.reversedByEntryId) {
    const existingRev = await JournalEntry.findById(original.reversedByEntryId).lean();
    if (existingRev) return { reversal: existingRev, original: original.toObject(), idempotent: true };
  }

  const mirroredLines: JournalLineInput[] = original.lines.map((l) => ({
    accountCode: l.accountCode,
    accountName: l.accountName,
    debitPaise: l.creditPaise,
    creditPaise: l.debitPaise,
    memo: `Reversal of ${original.entryNumber}: ${l.memo || ''}`.trim(),
    sellerType: (l.sellerType || '') as JournalLineInput['sellerType'],
    ...(l.sellerId ? { sellerId: l.sellerId } : {}),
  }));

  const { entry: reversal } = await postBalancedJournalEntry({
    idempotencyKey: `rev_jrn_${String(original._id)}`,
    sourceEvent: 'JOURNAL_REVERSAL',
    sourceType: original.sourceType as 'manual',
    sourceId: String(original._id),
    reference: `REV-${original.entryNumber}`,
    channel: (original.channel || 'platform') as 'b2c' | 'b2b' | 'platform',
    description: `Reversal of ${original.entryNumber}: ${params.reason}`,
    lines: mirroredLines,
    actorId: params.actorId,
    actorName: params.actorName,
    requireApproval: false,
    isReversal: true,
    reversedEntryId: original._id,
    reversalReason: params.reason,
  });

  await JournalEntry.updateOne(
    { _id: original._id },
    {
      $set: {
        status: 'reversed',
        reversedByEntryId: reversal._id,
        reversalReason: params.reason,
      },
    }
  );

  await FinanceAuditLog.create({
    action: 'JOURNAL_REVERSED',
    entityType: 'JournalEntry',
    entityId: String(original._id),
    actorId: new Types.ObjectId(String(params.actorId)),
    actorName: params.actorName,
    summary: `Reversed immutable journal ${original.entryNumber} via ${(reversal as { entryNumber: string }).entryNumber}`,
  });

  return { reversal, original: await JournalEntry.findById(original._id).lean(), idempotent: false };
}

async function resolveSellerStateAndName(sellerType: 'shop' | 'wholesaler', sellerId: Types.ObjectId) {
  if (sellerType === 'shop') {
    const shop = await Shop.findById(sellerId).select('name state').lean();
    return { name: shop?.name || 'Retail Store', state: shop?.state || 'Madhya Pradesh' };
  }
  const ws = await Wholesaler.findById(sellerId).select('companyName businessName state').lean();
  return {
    name: ws?.companyName || ws?.businessName || 'Wholesaler',
    state: ws?.state || 'Madhya Pradesh',
  };
}

/**
 * Idempotently syncs TaxRecord, PayableRecord, CodCollectionRecord & ReceivableRecord for an order.
 * Never mutates historical settled payouts or completed collections.
 */
export async function syncFinanceForOrder(orderId: Types.ObjectId | string) {
  const order = await Order.findById(orderId).lean();
  if (!order) return null;

  const settings = await getOrCreateFinanceSettings();
  const sellerInfo = await resolveSellerStateAndName(order.sellerType, order.sellerId);
  const buyerState = order.deliveryAddress?.state || settings.platformOriginState || 'Madhya Pradesh';
  const sellerState = sellerInfo.state || settings.platformOriginState || 'Madhya Pradesh';
  const isInterState = buyerState.trim().toLowerCase() !== sellerState.trim().toLowerCase();

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  for (const item of order.items || []) {
    if (isInterState) {
      igstPaise += item.igstPaise && item.igstPaise > 0 ? item.igstPaise : item.taxPaise || 0;
    } else {
      const half = Math.floor((item.taxPaise || 0) / 2);
      cgstPaise += item.cgstPaise && item.cgstPaise > 0 ? item.cgstPaise : half;
      sgstPaise += item.sgstPaise && item.sgstPaise > 0 ? item.sgstPaise : (item.taxPaise || 0) - half;
    }
  }
  const totalTaxPaise = cgstPaise + sgstPaise + igstPaise || order.taxPaise || 0;
  if (totalTaxPaise > 0 && cgstPaise + sgstPaise + igstPaise === 0) {
    if (isInterState) igstPaise = totalTaxPaise;
    else {
      cgstPaise = Math.floor(totalTaxPaise / 2);
      sgstPaise = totalTaxPaise - cgstPaise;
    }
  }

  const taxIdem = `tax_order_${String(order._id)}`;
  const existingTax = await TaxRecord.findOne({ idempotencyKey: taxIdem }).lean();
  if (!existingTax && totalTaxPaise > 0) {
    try {
      await TaxRecord.create({
        taxRef: generateRef('TAX'),
        idempotencyKey: taxIdem,
        sourceType: 'order',
        orderId: order._id,
        orderNumber: order.orderNumber,
        transactionType: order.orderType,
        sellerId: order.sellerId,
        sellerType: order.sellerType,
        sellerName: sellerInfo.name,
        stateFrom: sellerState,
        stateTo: buyerState,
        isInterState,
        gstRatePercent: settings.defaultGstRatePercent || 5,
        taxableValuePaise: Math.max(0, (order.subtotalPaise || 0) - (order.discountPaise || 0)),
        cgstPaise,
        sgstPaise,
        igstPaise,
        totalTaxPaise,
        refundAdjustedTaxPaise: 0,
        netTaxPayablePaise: totalTaxPaise,
        reconciliationStatus: 'pending',
        periodKey: formatPeriodKey(order.createdAt || new Date()),
      });
    } catch {
      // Idempotent race guard
    }
  }

  // Payable record for seller (only for non-cancelled orders)
  if (order.status !== 'cancelled' && order.status !== 'rejected') {
    const payIdem = `payable_order_${String(order._id)}`;
    const existingPayable = await PayableRecord.findOne({ idempotencyKey: payIdem }).lean();
    if (!existingPayable) {
      const commTx = await CommissionTransaction.findOne({ sourceOrderId: order._id }).lean();
      const commissionPaise = commTx?.netCommissionPaise ?? order.platformFeePaise ?? 0;
      const grossPaise = order.totalPaise || 0;
      const netPayablePaise = Math.max(0, order.sellerPayablePaise > 0 ? order.sellerPayablePaise : grossPaise - commissionPaise);
      try {
        await PayableRecord.create({
          payableRef: generateRef('PAYB'),
          idempotencyKey: payIdem,
          payeeType: order.sellerType,
          payeeId: order.sellerId,
          payeeName: sellerInfo.name,
          orderId: order._id,
          orderNumber: order.orderNumber,
          transactionType: order.orderType,
          grossAmountPaise: grossPaise,
          commissionPaise,
          refundAdjustmentPaise: 0,
          taxDeductionPaise: 0,
          otherDeductionPaise: 0,
          netPayablePaise,
          paidAmountPaise: 0,
          dueDate: new Date(Date.now() + (settings.settlementCycleDays || 7) * 86400000),
          status: 'pending',
        });
      } catch {
        // Idempotent race guard
      }
    }
  }

  // COD collection record
  if (order.paymentMode === 'cash') {
    const existingCod = await CodCollectionRecord.findOne({ orderId: order._id }).lean();
    if (!existingCod) {
      const customer = await User.findById(order.buyerId).select('fullName').lean();
      try {
        await CodCollectionRecord.create({
          codRef: generateRef('COD'),
          orderId: order._id,
          orderNumber: order.orderNumber,
          channel: order.orderType,
          customerId: order.buyerId,
          customerName: customer?.fullName || order.deliveryAddress?.recipientName || 'Customer',
          sellerId: order.sellerId,
          sellerName: sellerInfo.name,
          orderAmountPaise: order.totalPaise || 0,
          collectedAmountPaise: order.status === 'delivered' && order.paymentStatus === 'paid' ? order.totalPaise || 0 : 0,
          collectionStatus: order.status === 'delivered' && order.paymentStatus === 'paid' ? 'collected' : 'pending',
          ...(order.status === 'delivered' && order.paymentStatus === 'paid' ? { collectedAt: order.updatedAt || new Date() } : {}),
          remittanceStatus: 'pending',
        });
      } catch {
        // Race safe
      }
    }
  }

  // Credit receivable record
  if (
    order.status !== 'cancelled' &&
    order.status !== 'rejected' &&
    ['shopkeeper_credit', 'supplier_credit', 'lender_financing'].includes(order.paymentMode)
  ) {
    const recIdem = `recv_order_${String(order._id)}`;
    const existingRec = await ReceivableRecord.findOne({ idempotencyKey: recIdem }).lean();
    if (!existingRec) {
      const buyer = await User.findById(order.buyerId).select('fullName mobile').lean();
      const sourceType =
        order.paymentMode === 'shopkeeper_credit'
          ? 'b2c_khata'
          : order.paymentMode === 'supplier_credit'
            ? 'b2b_supplier_credit'
            : 'b2b_order';
      try {
        await ReceivableRecord.create({
          receivableRef: generateRef('RCV'),
          idempotencyKey: recIdem,
          sourceType,
          customerId: order.buyerId,
          sellerId: order.sellerId,
          partyName: buyer?.fullName || order.deliveryAddress?.recipientName || 'Customer',
          partyPhone: buyer?.mobile || order.deliveryAddress?.mobile || '',
          orderId: order._id,
          orderNumber: order.orderNumber,
          originalAmountPaise: order.totalPaise || 0,
          amountReceivedPaise: 0,
          outstandingAmountPaise: order.totalPaise || 0,
          dueDate: new Date(Date.now() + 15 * 86400000),
          status: 'open',
        });
      } catch {
        // Race safe
      }
    }
  }

  return true;
}

/**
 * Posts balanced double-entry journal when a digital/gateway payment is verified server-side.
 */
export async function recordVerifiedPaymentJournal(params: {
  paymentId: Types.ObjectId | string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
}) {
  const payment = await Payment.findById(params.paymentId).lean();
  if (!payment || payment.status !== 'verified' || payment.amountPaise <= 0) return null;

  const order = await Order.findById(payment.orderId).lean();
  if (!order) return null;

  await syncFinanceForOrder(order._id);
  const settings = await getOrCreateFinanceSettings();
  if (!settings.autoPostJournalsOnVerifiedEvents) return null;

  const taxPaise = Math.min(payment.amountPaise, order.taxPaise || 0);
  const commissionPaise = Math.min(payment.amountPaise - taxPaise, order.platformFeePaise || 0);
  const sellerNetPaise = payment.amountPaise - taxPaise - commissionPaise;

  const clearingCode =
    payment.mode === 'cash'
      ? settings.accountMapping?.codClearingCode || '1030'
      : settings.accountMapping?.gatewayClearingCode || '1010';
  const sellerPayableCode =
    order.sellerType === 'wholesaler'
      ? settings.accountMapping?.wholesalerPayableCode || '2120'
      : settings.accountMapping?.retailerPayableCode || '2110';
  const commRevCode =
    order.orderType === 'b2b'
      ? settings.accountMapping?.b2bCommissionRevenueCode || '4020'
      : settings.accountMapping?.b2cCommissionRevenueCode || '4010';
  const taxPayableCode = settings.accountMapping?.taxPayableCode || '2210';

  const lines: JournalLineInput[] = [
    {
      accountCode: clearingCode,
      debitPaise: payment.amountPaise,
      creditPaise: 0,
      memo: `Verified ${payment.mode.toUpperCase()} payment ${payment.paymentRef} (${order.orderNumber})`,
    },
  ];
  if (sellerNetPaise > 0) {
    lines.push({
      accountCode: sellerPayableCode,
      debitPaise: 0,
      creditPaise: sellerNetPaise,
      memo: `Seller net payable for ${order.orderNumber}`,
      sellerType: order.sellerType,
      sellerId: order.sellerId,
    });
  }
  if (commissionPaise > 0) {
    lines.push({
      accountCode: commRevCode,
      debitPaise: 0,
      creditPaise: commissionPaise,
      memo: `Platform commission for ${order.orderNumber}`,
      sellerType: order.sellerType,
      sellerId: order.sellerId,
    });
  }
  if (taxPaise > 0) {
    lines.push({
      accountCode: taxPayableCode,
      debitPaise: 0,
      creditPaise: taxPaise,
      memo: `GST output tax for ${order.orderNumber}`,
    });
  }

  return postBalancedJournalEntry({
    idempotencyKey: `jrn_pay_${String(payment._id)}`,
    sourceEvent: 'PAYMENT_VERIFIED',
    sourceType: 'payment',
    sourceId: String(payment._id),
    reference: payment.paymentRef,
    channel: order.orderType,
    entryDate: (payment as { updatedAt?: Date; createdAt?: Date }).updatedAt || (payment as { createdAt?: Date }).createdAt || new Date(),
    description: `Verified ${order.orderType.toUpperCase()} ${payment.mode.toUpperCase()} payment ${payment.paymentRef} for ${order.orderNumber}`,
    lines,
    actorId: params.actorId,
    actorName: params.actorName || 'Payment Gateway',
  });
}

/**
 * Records COD collection & posts balanced COD clearing journal on verified collection/remittance.
 */
export async function recordCodCollection(params: {
  orderId: Types.ObjectId | string;
  collectedAmountPaise: number;
  deliveryPartnerId?: Types.ObjectId | string;
  deliveryPartnerName?: string;
  remitNow?: boolean;
  referenceNote?: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.paymentMode !== 'cash') {
    throw new AppError(400, 'Order is not Cash on Delivery', 'NOT_COD_ORDER');
  }

  await syncFinanceForOrder(order._id);
  const collected = Math.max(0, Math.round(params.collectedAmountPaise));
  const status =
    collected === 0
      ? 'failed'
      : collected < order.totalPaise
        ? 'short_collected'
        : 'collected';

  const record = await CodCollectionRecord.findOneAndUpdate(
    { orderId: order._id },
    {
      $set: {
        collectedAmountPaise: collected,
        collectionStatus: status,
        collectedAt: new Date(),
        ...(params.deliveryPartnerId && Types.ObjectId.isValid(String(params.deliveryPartnerId))
          ? { deliveryPartnerId: new Types.ObjectId(String(params.deliveryPartnerId)) }
          : {}),
        ...(params.deliveryPartnerName ? { deliveryPartnerName: params.deliveryPartnerName } : {}),
        ...(params.remitNow
          ? {
              remittanceStatus: 'reconciled',
              reconciledBy: params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? new Types.ObjectId(String(params.actorId)) : undefined,
              reconciledAt: new Date(),
            }
          : {}),
        ...(params.referenceNote ? { referenceNote: params.referenceNote } : {}),
      },
    },
    { new: true }
  );

  if (collected > 0 && (status === 'collected' || params.remitNow)) {
    order.paymentStatus = 'paid';
    await order.save();
    const settings = await getOrCreateFinanceSettings();
    if (settings.autoPostJournalsOnVerifiedEvents) {
      const codCode = settings.accountMapping?.codClearingCode || '1030';
      const sellerPayableCode =
        order.sellerType === 'wholesaler'
          ? settings.accountMapping?.wholesalerPayableCode || '2120'
          : settings.accountMapping?.retailerPayableCode || '2110';
      const taxPaise = Math.min(collected, order.taxPaise || 0);
      const commPaise = Math.min(collected - taxPaise, order.platformFeePaise || 0);
      const sellerNet = collected - taxPaise - commPaise;
      const lines: JournalLineInput[] = [
        { accountCode: codCode, debitPaise: collected, creditPaise: 0, memo: `COD collected (${order.orderNumber})` },
      ];
      if (sellerNet > 0) {
        lines.push({ accountCode: sellerPayableCode, debitPaise: 0, creditPaise: sellerNet, memo: `COD seller payable (${order.orderNumber})`, sellerType: order.sellerType, sellerId: order.sellerId });
      }
      if (commPaise > 0) {
        lines.push({ accountCode: order.orderType === 'b2b' ? '4020' : '4010', debitPaise: 0, creditPaise: commPaise, memo: `COD platform commission (${order.orderNumber})` });
      }
      if (taxPaise > 0) {
        lines.push({ accountCode: '2210', debitPaise: 0, creditPaise: taxPaise, memo: `COD GST output (${order.orderNumber})` });
      }
      await postBalancedJournalEntry({
        idempotencyKey: `jrn_cod_${String(order._id)}`,
        sourceEvent: 'COD_COLLECTED',
        sourceType: 'cod',
        sourceId: String(order._id),
        reference: order.orderNumber,
        channel: order.orderType,
        description: `COD collection verified for ${order.orderNumber}`,
        lines,
        actorId: params.actorId,
        actorName: params.actorName || params.deliveryPartnerName || 'Delivery Partner',
      });
    }
  }

  await publishDomainEvent({
    eventType: 'COD_COLLECTION_UPDATED',
    aggregateType: 'CodCollectionRecord',
    aggregateId: String(record?._id || order._id),
    payload: { orderNumber: order.orderNumber, status, collectedAmountPaise: collected },
    targetRoles: ['super_admin', 'finance_manager', 'analyst'],
  });

  return record;
}

/**
 * Posts balanced journal + tax refund adjustment when a refund reaches processed/successful.
 */
export async function recordRefundJournalAndTax(params: {
  refundId: Types.ObjectId | string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
}) {
  const refund = await Refund.findById(params.refundId).lean();
  if (!refund || !['processed', 'successful'].includes(refund.status) || refund.amountPaise <= 0) {
    return null;
  }
  const order = await Order.findById(refund.orderId).lean();
  if (!order) return null;

  const settings = await getOrCreateFinanceSettings();
  const refundExpenseCode = settings.accountMapping?.refundExpenseCode || '5030';
  const clearingCode =
    refund.paymentMethod === 'wallet'
      ? settings.accountMapping?.walletLiabilityCode || '2010'
      : settings.accountMapping?.gatewayClearingCode || '1010';
  const sellerPayableCode =
    order.sellerType === 'wholesaler'
      ? settings.accountMapping?.wholesalerPayableCode || '2120'
      : settings.accountMapping?.retailerPayableCode || '2110';

  // Proportional tax reversal
  const orderTotal = Math.max(1, order.totalPaise || 1);
  const ratioBps = Math.min(10000, Math.round((refund.amountPaise * 10000) / orderTotal));
  const taxReversalPaise = Math.round(((order.taxPaise || 0) * ratioBps) / 10000);
  const sellerReversalPaise = Math.max(0, refund.amountPaise - taxReversalPaise);

  // Update TaxRecord with refund adjustment (idempotency via metadata/ref)
  const existingTax = await TaxRecord.findOne({ orderId: order._id, sourceType: 'order' });
  if (existingTax && existingTax.refundAdjustedTaxPaise === 0 && taxReversalPaise > 0) {
    const newNet = Math.max(0, existingTax.totalTaxPaise - taxReversalPaise);
    existingTax.refundAdjustedTaxPaise = taxReversalPaise;
    existingTax.netTaxPayablePaise = newNet;
    existingTax.reconciliationStatus = 'adjusted';
    await existingTax.save();
  }

  // Update PayableRecord refund deduction once
  const existingPayable = await PayableRecord.findOne({ orderId: order._id });
  if (existingPayable && existingPayable.refundAdjustmentPaise === 0) {
    existingPayable.refundAdjustmentPaise = sellerReversalPaise;
    existingPayable.netPayablePaise = Math.max(0, existingPayable.netPayablePaise - sellerReversalPaise);
    if (existingPayable.netPayablePaise === 0) existingPayable.status = 'reversed';
    await existingPayable.save();
  }

  if (!settings.autoPostJournalsOnVerifiedEvents) return null;

  const lines: JournalLineInput[] = [];
  if (sellerReversalPaise > 0) {
    lines.push({
      accountCode: sellerPayableCode,
      debitPaise: sellerReversalPaise,
      creditPaise: 0,
      memo: `Payable reversal for refund ${refund.refundRef}`,
      sellerType: order.sellerType,
      sellerId: order.sellerId,
    });
  } else {
    lines.push({
      accountCode: refundExpenseCode,
      debitPaise: refund.amountPaise,
      creditPaise: 0,
      memo: `Refund expense ${refund.refundRef}`,
    });
  }
  if (taxReversalPaise > 0) {
    lines.push({
      accountCode: settings.accountMapping?.taxPayableCode || '2210',
      debitPaise: taxReversalPaise,
      creditPaise: 0,
      memo: `GST tax reversal for refund ${refund.refundRef}`,
    });
  }
  lines.push({
    accountCode: clearingCode,
    debitPaise: 0,
    creditPaise: refund.amountPaise,
    memo: `Refund disbursement ${refund.refundRef} (${order.orderNumber})`,
  });

  return postBalancedJournalEntry({
    idempotencyKey: `jrn_rfd_${String(refund._id)}`,
    sourceEvent: 'REFUND_COMPLETED',
    sourceType: 'refund',
    sourceId: String(refund._id),
    reference: refund.refundRef,
    channel: order.orderType,
    entryDate: refund.processedAt || refund.updatedAt || new Date(),
    description: `Refund processed ${refund.refundRef} for ${order.orderNumber}`,
    lines,
    actorId: params.actorId,
    actorName: params.actorName || 'Finance Team',
  });
}

/**
 * Posts balanced journal when a Settlement / Payout reaches settled/reconciled with UTR.
 */
export async function recordPayoutSettlementJournal(params: {
  settlementId: Types.ObjectId | string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
}) {
  const stl = await Settlement.findById(params.settlementId).lean();
  if (!stl || !['settled', 'reconciled'].includes(stl.status) || stl.netPayablePaise <= 0) {
    return null;
  }
  const settings = await getOrCreateFinanceSettings();
  const sellerPayableCode =
    stl.sellerType === 'wholesaler'
      ? settings.accountMapping?.wholesalerPayableCode || '2120'
      : settings.accountMapping?.retailerPayableCode || '2110';
  const bankCode = settings.accountMapping?.bankOperatingCode || '1020';

  if ((stl.orderIds || []).length > 0) {
    await PayableRecord.updateMany(
      { orderId: { $in: stl.orderIds } },
      { $set: { status: 'settled', settlementId: stl._id } }
    );
  }

  if (!settings.autoPostJournalsOnVerifiedEvents) return null;

  return postBalancedJournalEntry({
    idempotencyKey: `jrn_stl_${String(stl._id)}`,
    sourceEvent: 'SETTLEMENT_COMPLETED',
    sourceType: 'payout',
    sourceId: String(stl._id),
    reference: stl.utrNumber || stl.settlementRef,
    channel: stl.sellerType === 'wholesaler' ? 'b2b' : 'b2c',
    entryDate: stl.settledAt || stl.updatedAt || new Date(),
    description: `Seller payout ${stl.settlementRef} (UTR: ${stl.utrNumber || 'N/A'})`,
    lines: [
      {
        accountCode: sellerPayableCode,
        debitPaise: stl.netPayablePaise,
        creditPaise: 0,
        memo: `Settled ${stl.settlementRef}`,
        sellerType: stl.sellerType,
        sellerId: stl.sellerId,
      },
      {
        accountCode: bankCode,
        debitPaise: 0,
        creditPaise: stl.netPayablePaise,
        memo: `Bank UTR ${stl.utrNumber || stl.settlementRef}`,
      },
    ],
    actorId: params.actorId,
    actorName: params.actorName || 'Finance Team',
  });
}

let activeBackfillPromise: Promise<void> | null = null;

/**
 * Safe idempotent backfill so existing historical orders, verified payments, refunds,
 * settlements, khata & supplier credit books appear immediately in Module 13 without duplicates.
 */
export async function backfillFinanceLedgers() {
  if (activeBackfillPromise) {
    return activeBackfillPromise;
  }
  activeBackfillPromise = runBackfillFinanceLedgersImpl().finally(() => {
    activeBackfillPromise = null;
  });
  return activeBackfillPromise;
}

async function runBackfillFinanceLedgersImpl() {
  await ensureDefaultChartOfAccounts();
  await getOrCreateFinanceSettings();

  // Sync recent orders (idempotent per order)
  const orders = await Order.find().select('_id').sort({ createdAt: -1 }).limit(300).lean();
  for (const o of orders) {
    await syncFinanceForOrder(o._id);
  }

  // Sync verified payments missing balanced journal entries
  const payments = await Payment.find({ status: 'verified' }).select('_id').sort({ createdAt: -1 }).limit(200).lean();
  for (const p of payments) {
    const exists = await JournalEntry.findOne({ idempotencyKey: `jrn_pay_${String(p._id)}` }).select('_id').lean();
    if (!exists) {
      await recordVerifiedPaymentJournal({ paymentId: p._id, actorName: 'Historical Sync' });
    }
  }

  // Sync settled/processed refunds missing balanced journal entries
  const refunds = await Refund.find({ status: { $in: ['processed', 'successful'] } }).select('_id').limit(200).lean();
  for (const r of refunds) {
    const exists = await JournalEntry.findOne({ idempotencyKey: `jrn_rfd_${String(r._id)}` }).select('_id').lean();
    if (!exists) {
      await recordRefundJournalAndTax({ refundId: r._id, actorName: 'Historical Sync' });
    }
  }

  // Sync settled payouts missing balanced journal entries
  const settlements = await Settlement.find({ status: { $in: ['settled', 'reconciled'] } }).select('_id').limit(200).lean();
  for (const s of settlements) {
    const exists = await JournalEntry.findOne({ idempotencyKey: `jrn_stl_${String(s._id)}` }).select('_id').lean();
    if (!exists) {
      await recordPayoutSettlementJournal({ settlementId: s._id, actorName: 'Historical Sync' });
    }
  }

  // Sync standalone Shopkeeper Khata credit accounts if any carry balance beyond order-backed receivables
  const khataAccounts = await ShopkeeperCreditAccount.find({ outstandingPaise: { $gt: 0 } })
    .populate('customerId', 'fullName mobile')
    .limit(200)
    .lean();
  for (const k of khataAccounts) {
    const idem = `recv_khata_${String(k._id)}`;
    const existing = await ReceivableRecord.findOne({ idempotencyKey: idem }).lean();
    if (!existing) {
      const cust = k.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      try {
        await ReceivableRecord.create({
          receivableRef: generateRef('RCV'),
          idempotencyKey: idem,
          sourceType: 'b2c_khata',
          customerId: cust?._id || k.customerId,
          sellerId: k.shopId,
          partyName: cust?.fullName || 'Khata Customer',
          partyPhone: cust?.mobile || '',
          originalAmountPaise: k.outstandingPaise,
          amountReceivedPaise: 0,
          outstandingAmountPaise: k.outstandingPaise,
          dueDate: k.nextDueDate || new Date(Date.now() + 30 * 86400000),
          status: 'open',
          notes: 'Synced from Shopkeeper Digital Khata',
        });
      } catch {
        // Race guard
      }
    }
  }

  // Sync active Supplier Credit accounts
  const supplierCredits = await SupplierCreditAccount.find({ outstandingPaise: { $gt: 0 } })
    .populate('buyerId', 'fullName mobile')
    .limit(200)
    .lean();
  for (const sc of supplierCredits) {
    const idem = `recv_supcred_${String(sc._id)}`;
    const existing = await ReceivableRecord.findOne({ idempotencyKey: idem }).lean();
    if (!existing) {
      const buyer = sc.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bp = await BusinessProfile.findOne({ ownerId: buyer?._id || sc.buyerId }).select('businessName').lean();
      try {
        await ReceivableRecord.create({
          receivableRef: generateRef('RCV'),
          idempotencyKey: idem,
          sourceType: 'b2b_supplier_credit',
          customerId: buyer?._id || sc.buyerId,
          sellerId: sc.wholesalerId,
          partyName: bp?.businessName || buyer?.fullName || 'Business Buyer',
          partyPhone: buyer?.mobile || '',
          originalAmountPaise: sc.outstandingPaise,
          amountReceivedPaise: 0,
          outstandingAmountPaise: sc.outstandingPaise,
          dueDate: sc.nextDueDate || new Date(Date.now() + 30 * 86400000),
          status: sc.nextDueDate && sc.nextDueDate < new Date() ? 'overdue' : 'open',
          notes: 'Synced from B2B Supplier Credit Account',
        });
      } catch {
        // Race guard
      }
    }
  }

  // Also include Wallet topups / credits without journal entries
  const walletTxns = await WalletTransaction.find({ status: 'completed', amountPaise: { $gt: 0 } })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  for (const wt of walletTxns) {
    const idem = `jrn_wal_${String(wt._id)}`;
    const exists = await JournalEntry.findOne({ idempotencyKey: idem }).select('_id').lean();
    if (!exists) {
      const isCredit = wt.type === 'credit' || wt.type === 'cashback' || wt.type === 'refund';
      await postBalancedJournalEntry({
        idempotencyKey: idem,
        sourceEvent: 'WALLET_TRANSACTION',
        sourceType: 'wallet',
        sourceId: String(wt._id),
        reference: wt.reference,
        channel: 'b2c',
        entryDate: (wt as unknown as { createdAt?: Date }).createdAt || new Date(),
        description: `Wallet ${wt.type}: ${wt.description || wt.reference}`,
        lines: isCredit
          ? [
              { accountCode: wt.type === 'refund' ? '2310' : '5020', debitPaise: wt.amountPaise, creditPaise: 0, memo: wt.reference },
              { accountCode: '2010', debitPaise: 0, creditPaise: wt.amountPaise, memo: wt.description },
            ]
          : [
              { accountCode: '2010', debitPaise: wt.amountPaise, creditPaise: 0, memo: wt.description },
              { accountCode: '1010', debitPaise: 0, creditPaise: wt.amountPaise, memo: wt.reference },
            ],
      });
    }
  }

  // Count active NBFC lender exposure lazily without creating fake payables
  await LenderApplication.countDocuments({ status: 'active' });
}
