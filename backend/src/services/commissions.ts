import { ClientSession, Types } from 'mongoose';
import { Shop, Wholesaler } from '../models/Business.js';
import {
  CommissionAuditLog,
  CommissionContract,
  CommissionEligibilityEvent,
  CommissionEligibilityTrigger,
  CommissionGlobalSettings,
  CommissionReversal,
  CommissionRuleCategoryType,
  CommissionSettlementItem,
  CommissionTransaction,
} from '../models/CommissionManagement.js';
import { CommissionCalculationLog, CommissionRule, ICommissionRule } from '../models/Enterprise.js';
import { Payment, Settlement } from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { SystemSetting } from '../models/Platform.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';

export interface CommissionLineInput {
  productId?: Types.ObjectId | string;
  categoryId?: Types.ObjectId | string;
  subcategoryId?: Types.ObjectId | string;
  quantity: number;
  lineSubtotalPaise: number;
  gstPaise?: number;
}

export interface CommissionPreviewInput {
  channel: 'b2c' | 'b2b';
  sellerType?: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId | string;
  city?: string;
  items?: CommissionLineInput[];
  grossOrderPaise: number;
  discountPaise: number;
  taxPaise: number;
  deliveryChargesPaise: number;
  commissionDiscountBps?: number;
}

export interface TierDefinition {
  label?: string;
  minThreshold: number;
  maxThreshold?: number;
  calculationMethod?: 'percentage' | 'fixed';
  rateBps: number;
  fixedPaise?: number;
}

export function applyRateInteger(
  basePaise: number,
  rateBps: number,
  roundingPolicy: 'round' | 'floor' | 'ceil' = 'round'
): number {
  if (basePaise <= 0 || rateBps <= 0) return 0;
  const num = BigInt(Math.round(basePaise)) * BigInt(Math.round(rateBps));
  const denom = 10000n;
  const quotient = num / denom;
  const remainder = num % denom;
  if (roundingPolicy === 'floor') return Number(quotient);
  if (roundingPolicy === 'ceil') return Number(remainder > 0n ? quotient + 1n : quotient);
  return Number(remainder * 2n >= denom ? quotient + 1n : quotient);
}

export function validateNonOverlappingCommissionTiers(tiers: TierDefinition[]): void {
  if (!tiers || tiers.length === 0) return;
  const sorted = [...tiers].sort((a, b) => a.minThreshold - b.minThreshold);
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur.maxThreshold !== undefined && cur.maxThreshold !== null && cur.maxThreshold < cur.minThreshold) {
      throw new AppError(
        400,
        `Tier "${cur.label || i + 1}" maxThreshold (${cur.maxThreshold}) cannot be less than minThreshold (${cur.minThreshold}).`,
        'OVERLAPPING_COMMISSION_TIERS'
      );
    }
    if (i < sorted.length - 1) {
      const next = sorted[i + 1];
      if (cur.maxThreshold === undefined || cur.maxThreshold === null || cur.maxThreshold >= next.minThreshold) {
        throw new AppError(
          400,
          `Overlapping or unbounded commission tier detected near threshold ${next.minThreshold}.`,
          'OVERLAPPING_COMMISSION_TIERS'
        );
      }
    }
  }
}

export async function getOrCreateCommissionSettings() {
  const existing = await CommissionGlobalSettings.findOne({ key: 'default' }).lean();
  if (existing) return existing;
  try {
    const doc = await CommissionGlobalSettings.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: { key: 'default' } },
      { upsert: true, new: true }
    ).lean();
    if (doc) return doc;
  } catch {
    const retry = await CommissionGlobalSettings.findOne({ key: 'default' }).lean();
    if (retry) return retry;
  }
  const created = await CommissionGlobalSettings.create({ key: 'default' });
  return created.toObject();
}

export async function syncCommissionRuleLifecycles(): Promise<void> {
  const now = new Date();
  await Promise.all([
    CommissionRule.updateMany(
      {
        status: 'scheduled',
        effectiveFrom: { $lte: now },
        $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }],
      },
      { $set: { status: 'active', isActive: true } }
    ),
    CommissionRule.updateMany(
      { status: { $in: ['active', 'scheduled'] }, effectiveTo: { $lte: now } },
      { $set: { status: 'expired', isActive: false } }
    ),
    CommissionContract.updateMany(
      { contractStatus: { $in: ['active', 'draft'] }, effectiveTo: { $lte: now } },
      { $set: { contractStatus: 'expired' } }
    ),
  ]);
}

export async function recordCommissionAudit(params: {
  entityType: string;
  entityId: string;
  entityCode?: string;
  action: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  actorId?: Types.ObjectId;
  actorName?: string;
  actorRole?: string;
  reason?: string;
}) {
  await CommissionAuditLog.create({
    entityType: params.entityType,
    entityId: params.entityId,
    entityCode: params.entityCode,
    action: params.action,
    previousState: params.previousState,
    newState: params.newState,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    reason: params.reason,
    timestamp: new Date(),
  });
}

async function resolveSellerCity(
  sellerType: 'shop' | 'wholesaler',
  sellerId: Types.ObjectId | string,
  explicitCity?: string
): Promise<string> {
  if (explicitCity?.trim()) return explicitCity.trim();
  if (sellerType === 'shop') {
    const shop = await Shop.findById(sellerId).select('city').lean();
    return shop?.city?.trim() || '';
  }
  const ws = await Wholesaler.findById(sellerId).select('city').lean();
  return ws?.city?.trim() || '';
}

function ruleCategoryOf(
  rule: Pick<
    ICommissionRule,
    'commissionType' | 'contractId' | 'productId' | 'sellerId' | 'sellerType' | 'channel' | 'categoryId' | 'city'
  >
): CommissionRuleCategoryType | 'general' {
  if (rule.commissionType) return rule.commissionType;
  if (rule.contractId) return 'contract';
  if (rule.productId) return 'product';
  if (rule.sellerId) return rule.sellerType === 'wholesaler' || rule.channel === 'b2b' ? 'wholesaler' : 'retailer';
  if (rule.categoryId) return 'category';
  if (rule.city) return 'city';
  return 'general';
}

export async function evaluateCommissionPreview(input: CommissionPreviewInput) {
  await syncCommissionRuleLifecycles();
  const settings = await getOrCreateCommissionSettings();
  const now = new Date();
  const sellerType: 'shop' | 'wholesaler' = input.sellerType || (input.channel === 'b2b' ? 'wholesaler' : 'shop');
  const sellerObjId = new Types.ObjectId(String(input.sellerId));
  const city = await resolveSellerCity(sellerType, sellerObjId, input.city);
  const cityLower = city.toLowerCase();

  const items = input.items || [];
  const itemProdIds = new Set(items.map((i) => String(i.productId || '')).filter(Boolean));
  const itemCatIds = new Set(
    items.flatMap((i) => [i.categoryId ? String(i.categoryId) : '', i.subcategoryId ? String(i.subcategoryId) : '']).filter(Boolean)
  );

  const productSubtotal = Math.max(0, input.grossOrderPaise - input.discountPaise);

  const [contracts, rules] = await Promise.all([
    CommissionContract.find({
      sellerId: sellerObjId,
      sellerType,
      contractStatus: 'active',
      approvalStatus: 'approved',
      transactionType: { $in: [input.channel, 'both'] },
      effectiveFrom: { $lte: now },
      $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: now } }],
    })
      .sort({ priority: 1, version: -1 })
      .lean(),
    CommissionRule.find({
      channel: { $in: [input.channel, 'both'] },
      revenueType: 'order_commission',
      isActive: true,
      $and: [
        { $or: [{ approvalStatus: { $exists: false } }, { approvalStatus: 'approved' }] },
        { $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: now } }] },
      ],
      effectiveFrom: { $lte: now },
    })
      .sort({ priority: 1, version: -1 })
      .lean(),
  ]);

  type Candidate = {
    source: 'contract' | 'rule';
    ruleType: CommissionRuleCategoryType | 'general';
    priorityRank: number;
    rulePriority: number;
    id: string;
    code: string;
    version: number;
    calculationMethod: 'percentage' | 'fixed' | 'tier';
    rateBps: number;
    fixedPaise: number;
    fixedApplyScope: 'per_transaction' | 'per_line_item' | 'per_unit';
    tierMetric: 'transaction_amount' | 'product_quantity' | 'monthly_sales_volume' | 'transaction_count';
    tiers: TierDefinition[];
    baseType: 'product_subtotal' | 'line_item_value' | 'net_order_value';
    includeGst: boolean;
    includeDelivery: boolean;
    minFeePaise: number;
    maxFeePaise?: number;
    minTransactionPaise: number;
    beneficiary: 'platform' | 'retailer' | 'wholesaler';
    payer: 'retailer' | 'wholesaler';
    eligibilityTrigger: CommissionEligibilityTrigger;
    combineMode: 'replace' | 'stack';
    matchedProductId?: string;
    matchedCategoryId?: string;
  };

  const priorityOrder = settings.priorityOrder || ['contract', 'product', 'retailer', 'wholesaler', 'category', 'city'];
  const rankOf = (t: CommissionRuleCategoryType | 'general') => {
    const idx = priorityOrder.indexOf(t as CommissionRuleCategoryType);
    return idx >= 0 ? idx : 99;
  };

  const candidates: Candidate[] = [];

  for (const c of contracts) {
    if (c.cities?.length && (!cityLower || !c.cities.map((x) => x.trim().toLowerCase()).includes(cityLower))) continue;
    if (c.productIds?.length && itemProdIds.size > 0 && !c.productIds.some((pid) => itemProdIds.has(String(pid)))) continue;
    if (c.categoryIds?.length && itemCatIds.size > 0 && !c.categoryIds.some((cid) => itemCatIds.has(String(cid)))) continue;
    candidates.push({
      source: 'contract',
      ruleType: 'contract',
      priorityRank: rankOf('contract'),
      rulePriority: c.priority ?? 10,
      id: String(c._id),
      code: c.contractCode,
      version: c.version || 1,
      calculationMethod: c.calculationMethod,
      rateBps: c.rateBps || 0,
      fixedPaise: c.fixedPaise || 0,
      fixedApplyScope: c.fixedApplyScope || 'per_transaction',
      tierMetric: (c.tiers?.[0]?.metric as Candidate['tierMetric']) || 'transaction_amount',
      tiers: (c.tiers || []) as TierDefinition[],
      baseType: c.baseType || 'product_subtotal',
      includeGst: Boolean(settings.includeGstInCommissionBase),
      includeDelivery: Boolean(settings.includeDeliveryInCommissionBase),
      minFeePaise: 0,
      minTransactionPaise: 0,
      beneficiary: 'platform',
      payer: sellerType === 'wholesaler' ? 'wholesaler' : 'retailer',
      eligibilityTrigger:
        c.eligibilityTrigger ||
        (input.channel === 'b2b' ? settings.defaultB2BEligibilityEvent : settings.defaultB2CEligibilityEvent),
      combineMode: 'replace',
    });
  }

  for (const r of rules) {
    if (r.sellerType && r.sellerType !== 'all' && r.sellerType !== sellerType) continue;
    if (r.sellerId && String(r.sellerId) !== String(sellerObjId)) continue;
    if (r.city && r.city.trim().toLowerCase() !== cityLower) continue;
    if (r.productId && itemProdIds.size > 0 && !itemProdIds.has(String(r.productId))) continue;
    if (r.productId && itemProdIds.size === 0) continue;
    if (r.categoryId && itemCatIds.size > 0 && !itemCatIds.has(String(r.categoryId))) continue;
    if (r.categoryId && itemCatIds.size === 0) continue;
    if (r.subcategoryId && itemCatIds.size > 0 && !itemCatIds.has(String(r.subcategoryId))) continue;
    if (r.minTransactionPaise && productSubtotal < r.minTransactionPaise) continue;

    const rType = ruleCategoryOf(r);
    candidates.push({
      source: 'rule',
      ruleType: rType,
      priorityRank: rankOf(rType),
      rulePriority: r.priority ?? 100,
      id: String(r._id),
      code: r.code,
      version: r.version || 1,
      calculationMethod: (r.feeMode as Candidate['calculationMethod']) || 'percentage',
      rateBps: r.rateBps || 0,
      fixedPaise: r.fixedPaise || 0,
      fixedApplyScope: r.fixedApplyScope || 'per_transaction',
      tierMetric: r.tierMetric || 'transaction_amount',
      tiers: (r.tiers || []) as TierDefinition[],
      baseType: r.baseType || 'product_subtotal',
      includeGst: r.includeGst ?? Boolean(settings.includeGstInCommissionBase),
      includeDelivery: r.includeDelivery ?? Boolean(settings.includeDeliveryInCommissionBase),
      minFeePaise: r.minFeePaise || 0,
      maxFeePaise: r.maxFeePaise,
      minTransactionPaise: r.minTransactionPaise || 0,
      beneficiary: r.beneficiary || 'platform',
      payer: r.payer || (sellerType === 'wholesaler' ? 'wholesaler' : 'retailer'),
      eligibilityTrigger:
        r.eligibilityEvent || (input.channel === 'b2b' ? settings.defaultB2BEligibilityEvent : settings.defaultB2CEligibilityEvent),
      combineMode: r.combineMode || 'replace',
      matchedProductId: r.productId ? String(r.productId) : undefined,
      matchedCategoryId: r.categoryId ? String(r.categoryId) : undefined,
    });
  }

  candidates.sort((a, b) => a.priorityRank - b.priorityRank || a.rulePriority - b.rulePriority || b.version - a.version);

  const selectedCandidates: Candidate[] = [];
  if (candidates.length > 0) {
    selectedCandidates.push(candidates[0]);
    if (settings.allowCombinedRules) {
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].combineMode === 'stack') selectedCandidates.push(candidates[i]);
      }
    }
  }

  const matchingRulesSnapshot = candidates.map((c) => {
    const isSel = selectedCandidates.some((s) => s.id === c.id);
    return {
      ruleType: c.ruleType,
      code: c.code,
      version: c.version,
      priority: c.rulePriority,
      selected: isSel,
      reason: isSel ? 'Highest priority matching rule' : 'Superseded by higher priority rule',
    };
  });

  const computeCandidateCommission = async (cand: Candidate) => {
    const matchingItems = items.filter((it) => {
      if (cand.matchedProductId && String(it.productId || '') !== cand.matchedProductId) return false;
      if (
        cand.matchedCategoryId &&
        String(it.categoryId || '') !== cand.matchedCategoryId &&
        String(it.subcategoryId || '') !== cand.matchedCategoryId
      ) {
        return false;
      }
      return true;
    });

    let basePaise = productSubtotal;
    if ((cand.matchedProductId || cand.matchedCategoryId) && matchingItems.length > 0) {
      basePaise = matchingItems.reduce((s, it) => s + Math.max(0, it.lineSubtotalPaise), 0);
    }
    const excludedNonComm =
      (cand.includeGst ? 0 : input.taxPaise || 0) + (cand.includeDelivery ? 0 : input.deliveryChargesPaise || 0);
    if (cand.includeGst) basePaise += input.taxPaise || 0;
    if (cand.includeDelivery) basePaise += input.deliveryChargesPaise || 0;

    let calcFee = 0;
    let appliedTierLabel: string | undefined;
    let effectiveRateBps = Math.max(0, cand.rateBps - (input.commissionDiscountBps || 0));
    let fixedUsed = cand.fixedPaise;
    let formula = '';

    if (cand.calculationMethod === 'fixed') {
      const unitCount =
        matchingItems.length > 0 ? matchingItems.reduce((s, it) => s + Math.max(1, it.quantity), 0) : 1;
      const lineCount = matchingItems.length > 0 ? matchingItems.length : 1;
      const mult =
        cand.fixedApplyScope === 'per_unit'
          ? unitCount
          : cand.fixedApplyScope === 'per_line_item'
            ? lineCount
            : 1;
      calcFee = cand.fixedPaise * mult;
      formula = `Fixed ₹${(cand.fixedPaise / 100).toFixed(2)} × ${mult} (${cand.fixedApplyScope})`;
    } else if (cand.calculationMethod === 'tier' && cand.tiers.length > 0) {
      let metricVal = basePaise;
      if (cand.tierMetric === 'product_quantity') {
        metricVal = (matchingItems.length > 0 ? matchingItems : items).reduce((s, it) => s + it.quantity, 0) || 1;
      } else if (cand.tierMetric === 'monthly_sales_volume' || cand.tierMetric === 'transaction_count') {
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthlyAgg = await Order.aggregate([
          {
            $match: {
              sellerId: sellerObjId,
              orderType: input.channel,
              status: { $nin: ['cancelled', 'rejected', 'refunded'] },
              createdAt: { $gte: monthStart },
            },
          },
          { $group: { _id: null, totalVol: { $sum: '$subtotalPaise' }, cnt: { $sum: 1 } } },
        ]);
        const priorVol = Number(monthlyAgg[0]?.totalVol || 0);
        const priorCnt = Number(monthlyAgg[0]?.cnt || 0);
        metricVal = cand.tierMetric === 'monthly_sales_volume' ? priorVol + basePaise : priorCnt + 1;
      }
      const matchedTier = cand.tiers.find(
        (t) => metricVal >= t.minThreshold && (t.maxThreshold === undefined || t.maxThreshold === null || metricVal <= t.maxThreshold)
      );
      if (matchedTier) {
        appliedTierLabel = matchedTier.label || `${matchedTier.minThreshold}-${matchedTier.maxThreshold ?? '∞'}`;
        if (matchedTier.calculationMethod === 'fixed' && (matchedTier.fixedPaise || 0) > 0) {
          calcFee = matchedTier.fixedPaise || 0;
          fixedUsed = calcFee;
          effectiveRateBps = 0;
          formula = `Tier [${appliedTierLabel}] fixed ₹${(calcFee / 100).toFixed(2)}`;
        } else {
          effectiveRateBps = Math.max(0, (matchedTier.rateBps || 0) - (input.commissionDiscountBps || 0));
          calcFee = applyRateInteger(basePaise, effectiveRateBps, settings.roundingPolicy);
          formula = `Tier [${appliedTierLabel}] ₹${(basePaise / 100).toFixed(2)} × ${(effectiveRateBps / 100).toFixed(2)}%`;
        }
      }
    } else {
      calcFee = applyRateInteger(basePaise, effectiveRateBps, settings.roundingPolicy);
      formula = `₹${(basePaise / 100).toFixed(2)} × ${(effectiveRateBps / 100).toFixed(2)}% (${settings.roundingPolicy || 'round'})`;
    }

    if (cand.minFeePaise && calcFee < cand.minFeePaise) calcFee = cand.minFeePaise;
    if (cand.maxFeePaise && calcFee > cand.maxFeePaise) calcFee = cand.maxFeePaise;

    return {
      calcFee,
      basePaise,
      excludedNonComm,
      appliedTierLabel,
      effectiveRateBps,
      fixedUsed,
      formula,
    };
  };

  let platformFeePaise = 0;
  let ruleCode = input.channel === 'b2b' ? 'DEFAULT_B2B' : 'DEFAULT_B2C';
  let ruleVersion = 1;
  let ruleId: Types.ObjectId | undefined;
  let contractId: Types.ObjectId | undefined;
  let contractCode: string | undefined;
  let commissionType: CommissionRuleCategoryType | 'general' = 'general';
  let calculationMethod: 'percentage' | 'fixed' | 'tier' = 'percentage';
  let baseType: 'product_subtotal' | 'line_item_value' | 'net_order_value' = 'product_subtotal';
  let rateBps = 0;
  let fixedPaise = 0;
  let appliedTierLabel: string | undefined;
  let eligibleBasePaise = productSubtotal;
  let nonCommissionableExcludedPaise = (input.taxPaise || 0) + (input.deliveryChargesPaise || 0);
  let beneficiary: 'platform' | 'retailer' | 'wholesaler' = 'platform';
  let payer: 'retailer' | 'wholesaler' = sellerType === 'wholesaler' ? 'wholesaler' : 'retailer';
  let eligibilityTrigger: CommissionEligibilityTrigger =
    input.channel === 'b2b' ? settings.defaultB2BEligibilityEvent : settings.defaultB2CEligibilityEvent;
  let formulaSnapshot = '';

  if (selectedCandidates.length > 0) {
    const primary = selectedCandidates[0];
    const primaryCalc = await computeCandidateCommission(primary);
    platformFeePaise = primaryCalc.calcFee;
    for (let i = 1; i < selectedCandidates.length; i++) {
      const extraCalc = await computeCandidateCommission(selectedCandidates[i]);
      platformFeePaise += extraCalc.calcFee;
    }

    ruleCode = primary.code;
    ruleVersion = primary.version;
    if (primary.source === 'contract') {
      contractId = new Types.ObjectId(primary.id);
      contractCode = primary.code;
    } else {
      ruleId = new Types.ObjectId(primary.id);
    }
    commissionType = primary.ruleType;
    calculationMethod = primary.calculationMethod;
    baseType = primary.baseType;
    rateBps = primaryCalc.effectiveRateBps;
    fixedPaise = primaryCalc.fixedUsed;
    appliedTierLabel = primaryCalc.appliedTierLabel;
    eligibleBasePaise = primaryCalc.basePaise;
    nonCommissionableExcludedPaise = primaryCalc.excludedNonComm;
    beneficiary = primary.beneficiary;
    payer = primary.payer;
    eligibilityTrigger = primary.eligibilityTrigger;
    formulaSnapshot = primaryCalc.formula;
  } else {
    const settingKey = input.channel === 'b2b' ? 'b2b_commission_bps' : 'b2c_commission_bps';
    const fallbackSetting = await SystemSetting.findOne({ key: settingKey }).lean();
    const defaultBps =
      typeof fallbackSetting?.value === 'number'
        ? fallbackSetting.value
        : input.channel === 'b2b'
          ? 150
          : 300;
    rateBps = Math.max(0, defaultBps - (input.commissionDiscountBps || 0));
    platformFeePaise = applyRateInteger(productSubtotal, rateBps, settings.roundingPolicy);
    formulaSnapshot = `Default ${input.channel.toUpperCase()}: ₹${(productSubtotal / 100).toFixed(2)} × ${(rateBps / 100).toFixed(2)}%`;
  }

  const totalOrderPaise = productSubtotal + (input.taxPaise || 0) + (input.deliveryChargesPaise || 0);
  const sellerPayablePaise = Math.max(0, totalOrderPaise - platformFeePaise);

  return {
    platformFeePaise,
    sellerPayablePaise,
    ruleId,
    ruleCode,
    ruleVersion,
    contractId,
    contractCode,
    commissionType,
    calculationMethod,
    baseType,
    rateBps,
    fixedPaise,
    appliedTierLabel,
    eligibleBasePaise,
    nonCommissionableExcludedPaise,
    beneficiary,
    payer,
    eligibilityTrigger,
    requiresPaymentVerification: Boolean(settings.requirePaymentVerificationForRecognition),
    roundingPolicy: settings.roundingPolicy || 'round',
    formulaSnapshot,
    matchingRulesSnapshot,
    city,
  };
}

export async function calculateOrderCommission(params: {
  channel: 'b2c' | 'b2b';
  sellerType?: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  orderNumber: string;
  orderId?: Types.ObjectId;
  city?: string;
  items?: CommissionLineInput[];
  grossOrderPaise: number;
  discountPaise: number;
  taxPaise: number;
  deliveryChargesPaise: number;
  commissionDiscountBps?: number;
}) {
  const evaluated = await evaluateCommissionPreview(params);
  const sellerType: 'shop' | 'wholesaler' = params.sellerType || (params.channel === 'b2b' ? 'wholesaler' : 'shop');

  await CommissionCalculationLog.create({
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    ruleId: evaluated.ruleId,
    ruleCode: evaluated.ruleCode,
    ruleVersion: evaluated.ruleVersion,
    channel: params.channel,
    sellerId: params.sellerId,
    grossOrderPaise: params.grossOrderPaise,
    discountPaise: params.discountPaise,
    taxPaise: params.taxPaise,
    deliveryChargesPaise: params.deliveryChargesPaise,
    platformFeePaise: evaluated.platformFeePaise,
    sellerPayablePaise: evaluated.sellerPayablePaise,
    refundPaise: 0,
    netSettlementPaise: evaluated.sellerPayablePaise,
  });

  const firstProd = params.items?.[0]?.productId ? new Types.ObjectId(String(params.items[0].productId)) : undefined;
  const firstCat = params.items?.[0]?.categoryId ? new Types.ObjectId(String(params.items[0].categoryId)) : undefined;

  const existingTx = await CommissionTransaction.findOne({ sourceOrderNumber: params.orderNumber, sellerId: params.sellerId });
  if (!existingTx) {
    await CommissionTransaction.create({
      commissionRef: generateRef('COMM'),
      sourceOrderId: params.orderId,
      sourceOrderNumber: params.orderNumber,
      transactionType: params.channel,
      sellerType,
      sellerId: params.sellerId,
      retailerId: sellerType === 'shop' ? params.sellerId : undefined,
      wholesalerId: sellerType === 'wholesaler' ? params.sellerId : undefined,
      beneficiary: evaluated.beneficiary,
      payer: evaluated.payer,
      productId: firstProd,
      categoryId: firstCat,
      city: evaluated.city || undefined,
      commissionType: evaluated.commissionType,
      ruleId: evaluated.ruleId,
      ruleCode: evaluated.ruleCode,
      ruleVersion: evaluated.ruleVersion,
      contractId: evaluated.contractId,
      contractCode: evaluated.contractCode,
      calculationMethod: evaluated.calculationMethod,
      baseType: evaluated.baseType,
      rateBps: evaluated.rateBps,
      fixedPaise: evaluated.fixedPaise,
      appliedTierLabel: evaluated.appliedTierLabel,
      eligibleBasePaise: evaluated.eligibleBasePaise,
      nonCommissionableExcludedPaise: evaluated.nonCommissionableExcludedPaise,
      calculatedCommissionPaise: evaluated.platformFeePaise,
      reversedAmountPaise: 0,
      adjustmentDeltaPaise: 0,
      netCommissionPaise: evaluated.platformFeePaise,
      status: 'pending',
      eligibilityTrigger: evaluated.eligibilityTrigger,
      requiresPaymentVerification: evaluated.requiresPaymentVerification,
      formulaSnapshot: evaluated.formulaSnapshot,
      roundingPolicy: evaluated.roundingPolicy,
      matchingRulesSnapshot: evaluated.matchingRulesSnapshot,
      history: [
        {
          status: 'pending',
          event: 'order_created',
          note: `Calculated ${evaluated.ruleCode} v${evaluated.ruleVersion} (${evaluated.formulaSnapshot}); awaiting ${evaluated.eligibilityTrigger}`,
          timestamp: new Date(),
        },
      ],
    });
  }

  return {
    platformFeePaise: evaluated.platformFeePaise,
    sellerPayablePaise: evaluated.sellerPayablePaise,
    ruleCode: evaluated.ruleCode,
    ruleVersion: evaluated.ruleVersion,
  };
}

export async function linkOrderToCommissionRecord(params: {
  orderNumber: string;
  orderId: Types.ObjectId;
  city?: string;
  productId?: Types.ObjectId;
  categoryId?: Types.ObjectId;
}) {
  await Promise.all([
    CommissionCalculationLog.updateMany(
      { orderNumber: params.orderNumber, orderId: { $exists: false } },
      { $set: { orderId: params.orderId } }
    ),
    CommissionTransaction.updateMany(
      { sourceOrderNumber: params.orderNumber },
      {
        $set: {
          sourceOrderId: params.orderId,
          ...(params.city ? { city: params.city } : {}),
          ...(params.productId ? { productId: params.productId } : {}),
          ...(params.categoryId ? { categoryId: params.categoryId } : {}),
        },
      }
    ),
  ]);
}

function triggerSatisfied(eventType: string, requiredTrigger: CommissionEligibilityTrigger): boolean {
  if (eventType === 'return_window_completed') return true;
  if (requiredTrigger === 'order_accepted') {
    return ['order_accepted', 'order_dispatched', 'partially_delivered', 'order_delivered'].includes(eventType);
  }
  if (requiredTrigger === 'order_dispatched') {
    return ['order_dispatched', 'partially_delivered', 'order_delivered'].includes(eventType);
  }
  if (requiredTrigger === 'order_delivered') {
    return ['partially_delivered', 'order_delivered'].includes(eventType);
  }
  if (requiredTrigger === 'payment_captured') {
    return ['payment_captured', 'payment_settled'].includes(eventType);
  }
  if (requiredTrigger === 'payment_settled') {
    return eventType === 'payment_settled';
  }
  return false;
}

export async function evaluateAndRecognizeOrderCommission(params: {
  orderId: Types.ObjectId | string;
  eventType:
    | 'order_accepted'
    | 'order_dispatched'
    | 'partially_delivered'
    | 'order_delivered'
    | 'payment_captured'
    | 'payment_settled'
    | 'return_window_completed';
  actorId?: Types.ObjectId;
  actorName?: string;
  idempotencyKey?: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) return { recognized: false, reason: 'ORDER_NOT_FOUND' };

  if (['cancelled', 'rejected', 'refunded'].includes(order.status)) {
    return { recognized: false, reason: 'ORDER_INELIGIBLE' };
  }

  const idemKey =
    params.idempotencyKey || `${String(order._id)}:${params.eventType}:${order.status}:${order.paymentStatus}`;
  const existingEv = await CommissionEligibilityEvent.findOne({ idempotencyKey: idemKey }).lean();
  if (existingEv) {
    return { recognized: false, duplicateEvent: true, reason: 'IDEMPOTENT_SKIP' };
  }

  let tx = await CommissionTransaction.findOne({
    $or: [{ sourceOrderId: order._id }, { sourceOrderNumber: order.orderNumber }],
  });

  if (!tx) {
    await calculateOrderCommission({
      channel: order.orderType,
      sellerType: order.sellerType,
      sellerId: order.sellerId,
      orderNumber: order.orderNumber,
      orderId: order._id,
      city: order.deliveryAddress?.city,
      grossOrderPaise: order.subtotalPaise,
      discountPaise: order.discountPaise || 0,
      taxPaise: order.taxPaise || 0,
      deliveryChargesPaise: order.deliveryFeePaise || 0,
    });
    tx = await CommissionTransaction.findOne({
      $or: [{ sourceOrderId: order._id }, { sourceOrderNumber: order.orderNumber }],
    });
  }
  if (!tx) return { recognized: false, reason: 'NO_TRANSACTION' };

  if (!tx.sourceOrderId) tx.sourceOrderId = order._id;
  if (!tx.city && order.deliveryAddress?.city) tx.city = order.deliveryAddress.city;

  if (['reversed', 'settled', 'on_hold', 'disputed', 'not_eligible'].includes(tx.status)) {
    return { recognized: false, reason: `LOCKED_STATUS_${tx.status.toUpperCase()}` };
  }

  const totalOrderedUnits = (order.items || []).reduce((s, it) => s + Math.max(0, it.quantity || 0), 0);
  const deliveredUnits = (order.items || []).reduce((s, it) => {
    const deliv = it.deliveredQty ?? (order.status === 'delivered' ? (it.acceptedQty ?? it.quantity) : 0);
    return s + Math.max(0, deliv);
  }, 0);

  let effectiveRatioBps = 10000;
  if (params.eventType === 'partially_delivered' && totalOrderedUnits > 0 && deliveredUnits > 0 && deliveredUnits < totalOrderedUnits) {
    effectiveRatioBps = Math.max(1, Math.round((deliveredUnits / totalOrderedUnits) * 10000));
  } else if (order.status === 'accepted' && totalOrderedUnits > 0) {
    const acceptedUnits = (order.items || []).reduce((s, it) => s + (it.acceptedQty ?? it.quantity), 0);
    if (acceptedUnits > 0 && acceptedUnits < totalOrderedUnits) {
      effectiveRatioBps = Math.max(1, Math.round((acceptedUnits / totalOrderedUnits) * 10000));
    }
  }

  const verifiedPayment =
    order.paymentStatus === 'paid' ||
    Boolean(await Payment.exists({ orderId: order._id, status: 'verified' })) ||
    (['supplier_credit', 'shopkeeper_credit'].includes(order.paymentMode) && order.paymentStatus === 'authorized');

  const eventMet =
    Boolean(tx.eligibilityDate) ||
    triggerSatisfied(params.eventType, tx.eligibilityTrigger) ||
    (tx.eligibilityTrigger === 'order_delivered' && order.status === 'delivered');

  if (!eventMet && !['payment_captured', 'payment_settled'].includes(params.eventType)) {
    return { recognized: false, reason: 'TRIGGER_NOT_SATISFIED' };
  }

  const prevStatus = tx.status;
  if (eventMet && !tx.eligibilityDate) {
    tx.eligibilityDate = new Date();
    tx.eligibilityEventName = params.eventType;
    if (tx.status === 'pending') tx.status = 'eligible';
  }

  if (effectiveRatioBps < 10000 && params.eventType === 'partially_delivered') {
    const partialRecognizable = applyRateInteger(tx.calculatedCommissionPaise, effectiveRatioBps, tx.roundingPolicy);
    tx.netCommissionPaise = Math.max(0, partialRecognizable + tx.adjustmentDeltaPaise - tx.reversedAmountPaise);
  }

  const settings = await getOrCreateCommissionSettings();
  const returnWinHrs = order.orderType === 'b2b' ? settings.returnWindowHoursB2B : settings.returnWindowHoursB2C;
  const returnWindowClear =
    params.eventType === 'return_window_completed' ||
    !returnWinHrs ||
    returnWinHrs === 0 ||
    (tx.eligibilityDate && Date.now() - tx.eligibilityDate.getTime() >= returnWinHrs * 3600000);

  const canRecognize =
    Boolean(tx.eligibilityDate) &&
    (!tx.requiresPaymentVerification || verifiedPayment) &&
    Boolean(returnWindowClear);

  if (canRecognize && tx.status !== 'earned') {
    tx.status = 'earned';
    tx.recognitionDate = new Date();
    tx.recognitionEventName = params.eventType;
    if (effectiveRatioBps === 10000) {
      tx.netCommissionPaise = Math.max(0, tx.calculatedCommissionPaise + tx.adjustmentDeltaPaise - tx.reversedAmountPaise);
    }
  } else if (eventMet && tx.requiresPaymentVerification && !verifiedPayment) {
    tx.status = 'eligible';
  }

  tx.history.push({
    previousStatus: prevStatus,
    status: tx.status,
    event: params.eventType,
    note: canRecognize
      ? `Commission recognized on ${params.eventType}${effectiveRatioBps < 10000 ? ` (partial ${deliveredUnits}/${totalOrderedUnits} units)` : ''}`
      : `Eligibility updated on ${params.eventType}; awaiting ${!verifiedPayment ? 'payment verification' : 'return window'}`,
    actorId: params.actorId,
    actorName: params.actorName,
    timestamp: new Date(),
  });
  await tx.save();

  await CommissionEligibilityEvent.create({
    idempotencyKey: idemKey,
    commissionTransactionId: tx._id,
    orderId: order._id,
    orderNumber: order.orderNumber,
    eventType: params.eventType,
    verified: true,
    details: { prevStatus, newStatus: tx.status, verifiedPayment, effectiveRatioBps },
    actorId: params.actorId,
  }).catch(() => undefined);

  if (prevStatus !== tx.status) {
    await publishDomainEvent({
      eventType: tx.status === 'earned' ? 'COMMISSION_RECOGNIZED' : 'COMMISSION_ELIGIBILITY_UPDATED',
      aggregateType: 'CommissionTransaction',
      aggregateId: String(tx._id),
      payload: {
        commissionRef: tx.commissionRef,
        orderNumber: order.orderNumber,
        status: tx.status,
        netCommissionPaise: tx.netCommissionPaise,
      },
      targetRoles: ['super_admin', 'admin', 'finance_manager'],
    });
  }

  return { recognized: tx.status === 'earned', transaction: tx };
}

export async function reverseOrderCommissionForEvent(params: {
  orderId: Types.ObjectId | string;
  triggerEvent:
    | 'order_cancelled'
    | 'partial_cancellation'
    | 'full_refund'
    | 'partial_refund'
    | 'return_approved'
    | 'failed_payment'
    | 'payment_chargeback'
    | 'calculation_correction'
    | 'authorized_adjustment';
  affectedOrderAmountPaise?: number;
  reason: string;
  idempotencyKey?: string;
  actorId?: Types.ObjectId;
  actorName?: string;
  session?: ClientSession | null;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) return { reversed: false, reason: 'ORDER_NOT_FOUND' };

  if (params.idempotencyKey) {
    const dup = await CommissionReversal.findOne({ idempotencyKey: params.idempotencyKey }).lean();
    if (dup) return { reversed: false, duplicate: true, reversal: dup };
  }

  const tx = await CommissionTransaction.findOne({
    $or: [{ sourceOrderId: order._id }, { sourceOrderNumber: order.orderNumber }],
  });
  if (!tx) return { reversed: false, reason: 'NO_COMMISSION_TRANSACTION' };

  if (
    (params.triggerEvent === 'full_refund' || params.triggerEvent === 'return_approved') &&
    tx.reversedAmountPaise >= tx.calculatedCommissionPaise
  ) {
    return { reversed: false, reason: 'ALREADY_FULLY_REVERSED' };
  }

  const maxReversible = Math.max(0, tx.calculatedCommissionPaise + tx.adjustmentDeltaPaise - tx.reversedAmountPaise);
  if (maxReversible <= 0) {
    if (tx.status === 'pending' && ['order_cancelled', 'failed_payment'].includes(params.triggerEvent)) {
      tx.status = 'not_eligible';
      tx.netCommissionPaise = 0;
      tx.history.push({
        previousStatus: 'pending',
        status: 'not_eligible',
        event: params.triggerEvent,
        note: params.reason,
        actorId: params.actorId,
        actorName: params.actorName,
        timestamp: new Date(),
      });
      await tx.save();
    }
    return { reversed: false, reason: 'ZERO_REVERSIBLE_BALANCE' };
  }

  let reversalAmountPaise = maxReversible;
  let affectedBasePaise = tx.eligibleBasePaise;

  if (
    params.affectedOrderAmountPaise &&
    params.affectedOrderAmountPaise > 0 &&
    order.totalPaise > 0 &&
    params.affectedOrderAmountPaise < order.totalPaise
  ) {
    const ratioBps = Math.min(10000, Math.round((params.affectedOrderAmountPaise / order.totalPaise) * 10000));
    reversalAmountPaise = Math.min(maxReversible, applyRateInteger(tx.calculatedCommissionPaise, ratioBps, tx.roundingPolicy));
    affectedBasePaise = applyRateInteger(tx.eligibleBasePaise, ratioBps, tx.roundingPolicy);
  }
  if (reversalAmountPaise <= 0) return { reversed: false, reason: 'ZERO_AMOUNT' };

  const rev = await CommissionReversal.create({
    reversalRef: generateRef('CREV'),
    idempotencyKey: params.idempotencyKey,
    commissionTransactionId: tx._id,
    orderId: order._id,
    orderNumber: order.orderNumber,
    transactionType: tx.transactionType,
    sellerType: tx.sellerType,
    sellerId: tx.sellerId,
    triggerEvent: params.triggerEvent,
    affectedBasePaise,
    reversalAmountPaise,
    reason: params.reason,
    approvalStatus: 'approved',
    initiatedBy: params.actorId,
    initiatedByName: params.actorName,
    approvedBy: params.actorId,
    approvedAt: new Date(),
  });

  await CommissionCalculationLog.create({
    orderId: order._id,
    orderNumber: order.orderNumber,
    ruleId: tx.ruleId,
    ruleCode: `${tx.ruleCode}-REV`,
    ruleVersion: tx.ruleVersion,
    channel: tx.transactionType,
    sellerId: tx.sellerId,
    grossOrderPaise: 0,
    discountPaise: 0,
    taxPaise: 0,
    deliveryChargesPaise: 0,
    platformFeePaise: -reversalAmountPaise,
    sellerPayablePaise: 0,
    refundPaise: affectedBasePaise,
    netSettlementPaise: -reversalAmountPaise,
    isReversal: true,
    reversalReason: params.reason,
  });

  const prevStatus = tx.status;
  tx.reversedAmountPaise += reversalAmountPaise;
  tx.netCommissionPaise = Math.max(0, tx.calculatedCommissionPaise + tx.adjustmentDeltaPaise - tx.reversedAmountPaise);
  tx.status =
    prevStatus === 'pending' && ['order_cancelled', 'failed_payment'].includes(params.triggerEvent) && tx.netCommissionPaise === 0
      ? 'not_eligible'
      : tx.netCommissionPaise === 0
        ? 'reversed'
        : 'partially_reversed';

  tx.history.push({
    previousStatus: prevStatus,
    status: tx.status,
    event: params.triggerEvent,
    note: `Reversed ₹${(reversalAmountPaise / 100).toFixed(2)}: ${params.reason}`,
    actorId: params.actorId,
    actorName: params.actorName,
    timestamp: new Date(),
  });
  await tx.save();

  const openSetItem = await CommissionSettlementItem.findOne({
    commissionTransactionId: tx._id,
    status: { $in: ['pending', 'under_review'] },
  });
  if (openSetItem) {
    openSetItem.reversedPaise = tx.reversedAmountPaise;
    openSetItem.netCommissionSettledPaise = tx.netCommissionPaise;
    await openSetItem.save();
  }

  await publishDomainEvent({
    eventType: 'COMMISSION_REVERSED',
    aggregateType: 'CommissionReversal',
    aggregateId: String(rev._id),
    payload: {
      reversalRef: rev.reversalRef,
      orderNumber: order.orderNumber,
      reversalAmountPaise,
      netCommissionPaise: tx.netCommissionPaise,
    },
    targetRoles: ['super_admin', 'admin', 'finance_manager'],
  });

  return { reversed: true, reversal: rev, transaction: tx };
}

let backfilledOnce = false;

export async function backfillCommissionTransactionsFromLogs(): Promise<void> {
  if (backfilledOnce) return;
  backfilledOnce = true;

  const logs = await CommissionCalculationLog.find({ isReversal: { $ne: true } }).lean();
  if (logs.length === 0) return;

  const existingOrderNumbers = new Set(
    (await CommissionTransaction.find().select('sourceOrderNumber').lean()).map((t) => t.sourceOrderNumber)
  );
  const missingLogs = logs.filter((l) => !existingOrderNumbers.has(l.orderNumber));
  if (missingLogs.length === 0) return;

  const orderNumbers = missingLogs.map((l) => l.orderNumber);
  const orders = await Order.find({ orderNumber: { $in: orderNumbers } }).lean();
  const orderMap = new Map(orders.map((o) => [o.orderNumber, o]));
  const settledOrderIds = new Set(
    (await Settlement.find({ status: { $in: ['settled', 'reconciled'] } }).select('orderIds').lean()).flatMap((s) =>
      (s.orderIds || []).map((id) => String(id))
    )
  );

  for (const l of missingLogs) {
    const ord = orderMap.get(l.orderNumber);
    const channel: 'b2c' | 'b2b' = l.channel === 'b2b' ? 'b2b' : 'b2c';
    const sellerType: 'shop' | 'wholesaler' = channel === 'b2b' ? 'wholesaler' : 'shop';
    const eligibleBase = Math.max(0, (l.grossOrderPaise || 0) - (l.discountPaise || 0));
    const isCancelledOrRefunded = ord && ['cancelled', 'rejected', 'refunded'].includes(ord.status);
    const isSettled = ord && settledOrderIds.has(String(ord._id));
    const isEarned = ord && ord.status === 'delivered' && ord.paymentStatus === 'paid';

    const status = isSettled
      ? 'settled'
      : isCancelledOrRefunded
        ? 'reversed'
        : isEarned
          ? 'earned'
          : 'pending';

    await CommissionTransaction.create({
      commissionRef: generateRef('COMM-HIST'),
      sourceOrderId: ord?._id || l.orderId,
      sourceOrderNumber: l.orderNumber,
      transactionType: channel,
      sellerType,
      sellerId: l.sellerId || ord?.sellerId || new Types.ObjectId(),
      retailerId: sellerType === 'shop' ? l.sellerId || ord?.sellerId : undefined,
      wholesalerId: sellerType === 'wholesaler' ? l.sellerId || ord?.sellerId : undefined,
      beneficiary: 'platform',
      payer: sellerType === 'wholesaler' ? 'wholesaler' : 'retailer',
      productId: ord?.items?.[0]?.productId,
      city: ord?.deliveryAddress?.city,
      commissionType: sellerType === 'wholesaler' ? 'wholesaler' : 'retailer',
      ruleId: l.ruleId,
      ruleCode: l.ruleCode,
      ruleVersion: l.ruleVersion || 1,
      calculationMethod: 'percentage',
      baseType: 'product_subtotal',
      rateBps: 0,
      fixedPaise: 0,
      eligibleBasePaise: eligibleBase,
      nonCommissionableExcludedPaise: (l.taxPaise || 0) + (l.deliveryChargesPaise || 0),
      calculatedCommissionPaise: l.platformFeePaise || 0,
      reversedAmountPaise: status === 'reversed' ? l.platformFeePaise || 0 : 0,
      adjustmentDeltaPaise: 0,
      netCommissionPaise: status === 'reversed' ? 0 : l.platformFeePaise || 0,
      status,
      eligibilityTrigger: 'order_delivered',
      requiresPaymentVerification: true,
      eligibilityDate: status === 'earned' || status === 'settled' ? (l as { createdAt?: Date }).createdAt || new Date() : undefined,
      recognitionDate: status === 'earned' || status === 'settled' ? (l as { createdAt?: Date }).createdAt || new Date() : undefined,
      settledDate: status === 'settled' ? new Date() : undefined,
      formulaSnapshot: `Historical ${l.ruleCode} v${l.ruleVersion}`,
      roundingPolicy: 'round',
      history: [
        {
          status,
          event: 'historical_migration',
          note: 'Migrated from CommissionCalculationLog',
          timestamp: (l as { createdAt?: Date }).createdAt || new Date(),
        },
      ],
      isHistoricalBackfill: true,
    }).catch(() => undefined);
  }
}
