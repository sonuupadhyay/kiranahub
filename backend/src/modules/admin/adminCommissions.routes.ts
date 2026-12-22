import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { withTransactionOrFallback } from '../../config/db.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Product } from '../../models/Catalog.js';
import {
  COMMISSION_ELIGIBILITY_EVENTS,
  COMMISSION_TYPES,
  CommissionAdjustment,
  CommissionAuditLog,
  CommissionContract,
  CommissionEligibilityEvent,
  CommissionGlobalSettings,
  CommissionHold,
  CommissionReversal,
  CommissionRuleVersion,
  CommissionSettlementItem,
  CommissionTier,
  CommissionTransaction,
} from '../../models/CommissionManagement.js';
import { CommissionRule } from '../../models/Enterprise.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import { FinancialLedgerEntry, Settlement } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import {
  backfillCommissionTransactionsFromLogs,
  evaluateAndRecognizeOrderCommission,
  evaluateCommissionPreview,
  getOrCreateCommissionSettings,
  recordCommissionAudit,
  reverseOrderCommissionForEvent,
  syncCommissionRuleLifecycles,
  validateNonOverlappingCommissionTiers,
} from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveDateRange(q: Record<string, unknown>) {
  const range = String(q.range || 'all');
  let from: Date | undefined;
  let to: Date | undefined;
  const now = new Date();
  if (range === '7d') from = new Date(now.getTime() - 7 * 86400000);
  else if (range === '30d') from = new Date(now.getTime() - 30 * 86400000);
  else if (range === '90d') from = new Date(now.getTime() - 90 * 86400000);
  if (q.from) {
    const d = new Date(String(q.from));
    if (!Number.isNaN(d.getTime())) from = d;
  }
  if (q.to) {
    const d = new Date(String(q.to));
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      to = d;
    }
  }
  return { from, to };
}

async function resolveSellerNames(
  rows: Array<{ sellerType?: string; sellerId?: Types.ObjectId }>
): Promise<Map<string, string>> {
  const shopIds = [...new Set(rows.filter((r) => r.sellerType !== 'wholesaler' && r.sellerId).map((r) => String(r.sellerId)))];
  const wsIds = [...new Set(rows.filter((r) => r.sellerType === 'wholesaler' && r.sellerId).map((r) => String(r.sellerId)))];
  const [shops, wholesalers] = await Promise.all([
    shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('_id name').lean() : Promise.resolve([]),
    wsIds.length ? Wholesaler.find({ _id: { $in: wsIds } }).select('_id companyName').lean() : Promise.resolve([]),
  ]);
  const map = new Map<string, string>();
  for (const s of shops) map.set(String(s._id), s.name);
  for (const w of wholesalers) map.set(String(w._id), w.companyName);
  return map;
}

// ---------------------------------------------------------------------------
// 1. SIDEBAR COUNTS (ALL 18 COMMISSION MANAGEMENT SUBMENUS)
// ---------------------------------------------------------------------------
router.get(
  '/sidebar-counts',
  requirePermission('commissions.view'),
  asyncHandler(async (_req, res) => {
    await Promise.all([syncCommissionRuleLifecycles(), backfillCommissionTransactionsFromLogs()]);
    const [
      totalRules,
      retailerRules,
      wholesalerRules,
      categoryRules,
      productRules,
      cityRules,
      contracts,
      allTx,
      pendingTx,
      eligibleTx,
      earnedTx,
      settledTx,
      reversals,
      adjustments,
      settlements,
      auditHistory,
    ] = await Promise.all([
      CommissionRule.countDocuments({ revenueType: 'order_commission' }),
      CommissionRule.countDocuments({ revenueType: 'order_commission', $or: [{ commissionType: 'retailer' }, { channel: 'b2c', sellerType: 'shop' }] }),
      CommissionRule.countDocuments({ revenueType: 'order_commission', $or: [{ commissionType: 'wholesaler' }, { channel: 'b2b', sellerType: 'wholesaler' }] }),
      CommissionRule.countDocuments({ revenueType: 'order_commission', $or: [{ commissionType: 'category' }, { categoryId: { $exists: true, $ne: null } }] }),
      CommissionRule.countDocuments({ revenueType: 'order_commission', $or: [{ commissionType: 'product' }, { productId: { $exists: true, $ne: null } }] }),
      CommissionRule.countDocuments({ revenueType: 'order_commission', $or: [{ commissionType: 'city' }, { city: { $exists: true, $ne: '' } }] }),
      CommissionContract.countDocuments({}),
      CommissionTransaction.countDocuments({}),
      CommissionTransaction.countDocuments({ status: 'pending' }),
      CommissionTransaction.countDocuments({ status: 'eligible' }),
      CommissionTransaction.countDocuments({ status: 'earned' }),
      CommissionTransaction.countDocuments({ status: 'settled' }),
      CommissionReversal.countDocuments({}),
      CommissionAdjustment.countDocuments({}),
      Settlement.countDocuments({}),
      CommissionAuditLog.countDocuments({}),
    ]);

    return ok(res, {
      'comm-dashboard': allTx,
      'comm-rules': totalRules,
      'comm-retailer': retailerRules,
      'comm-wholesaler': wholesalerRules,
      'comm-category': categoryRules,
      'comm-product': productRules,
      'comm-city': cityRules,
      'comm-contracts': contracts,
      'comm-transactions': allTx,
      'comm-pending': pendingTx,
      'comm-eligible': eligibleTx,
      'comm-earned': earnedTx,
      'comm-settled': settledTx,
      'comm-reversals': reversals,
      'comm-adjustments': adjustments,
      'comm-settlement-reports': settlements,
      'comm-history': auditHistory,
      'comm-settings': 1,
    });
  })
);

// ---------------------------------------------------------------------------
// 2. LOOKUPS FOR RULES, CONTRACTS, & FILTERS
// ---------------------------------------------------------------------------
router.get(
  '/lookups',
  requirePermission('commissions.view'),
  asyncHandler(async (_req, res) => {
    const [shops, wholesalers, categories, products, locCities, pinCities] = await Promise.all([
      Shop.find({ approvalStatus: 'approved' }).select('_id name city pincode').sort({ name: 1 }).limit(120).lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('_id companyName city pincode').sort({ companyName: 1 }).limit(120).lean(),
      Category.find({ isActive: true }).select('_id name parentCategoryId').sort({ displayOrder: 1, name: 1 }).limit(150).lean(),
      Product.find({ isActive: true }).select('_id name sku sellerType sellerId categoryId sellingPricePaise wholesalePricePaise').sort({ createdAt: -1 }).limit(150).lean(),
      LocationNode.find({ level: 'city', isActive: true }).select('name').lean(),
      PincodeServiceArea.distinct('city'),
    ]);

    const citySet = new Set<string>(['Bhopal']);
    for (const lc of locCities) if (lc.name) citySet.add(lc.name.trim());
    for (const pc of pinCities) if (pc) citySet.add(String(pc).trim());
    for (const s of shops) if (s.city) citySet.add(s.city.trim());
    for (const w of wholesalers) if (w.city) citySet.add(w.city.trim());

    return ok(res, {
      retailers: shops,
      wholesalers,
      categories,
      products,
      cities: Array.from(citySet).filter(Boolean).sort(),
    });
  })
);

// ---------------------------------------------------------------------------
// 3. COMMISSION DASHBOARD (ALL 14 KPIs + MULTI-DIMENSIONAL FILTERS)
// ---------------------------------------------------------------------------
router.get(
  '/dashboard',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    await Promise.all([syncCommissionRuleLifecycles(), backfillCommissionTransactionsFromLogs()]);
    const { from, to } = resolveDateRange(req.query);
    const match: Record<string, unknown> = {};
    if (from || to) {
      match.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    }
    if (req.query.commissionType && req.query.commissionType !== 'all') match.commissionType = String(req.query.commissionType);
    if (req.query.transactionType && req.query.transactionType !== 'all') match.transactionType = String(req.query.transactionType);
    if (req.query.retailerId) match.sellerId = new Types.ObjectId(String(req.query.retailerId));
    if (req.query.wholesalerId) match.sellerId = new Types.ObjectId(String(req.query.wholesalerId));
    if (req.query.productId) match.productId = new Types.ObjectId(String(req.query.productId));
    if (req.query.categoryId) match.categoryId = new Types.ObjectId(String(req.query.categoryId));
    if (req.query.city) match.city = new RegExp(`^${escapeRegex(String(req.query.city).trim())}$`, 'i');
    if (req.query.status && req.query.status !== 'all') match.status = String(req.query.status);

    const [txs, adjustments, pendingSettlements] = await Promise.all([
      CommissionTransaction.find(match).sort({ createdAt: -1 }).lean(),
      CommissionAdjustment.find({ approvalStatus: 'approved' }).lean(),
      CommissionSettlementItem.find({ status: { $in: ['pending', 'under_review', 'approved', 'processing'] } }).lean(),
    ]);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);

    // Non-overlapping financial bucket totals
    let totalCommissionPaise = 0;
    let pendingCommissionPaise = 0;
    let eligibleCommissionPaise = 0;
    let earnedCommissionPaise = 0;
    let settledCommissionPaise = 0;
    let reversedCommissionPaise = 0;
    let retailerCommissionPaise = 0;
    let wholesalerCommissionPaise = 0;
    let b2cCommissionPaise = 0;
    let b2bCommissionPaise = 0;
    let commissionThisMonthPaise = 0;
    let commissionThisYearPaise = 0;
    let outstandingSettlementsPaise = 0;

    const statusCounts: Record<string, { count: number; amountPaise: number }> = {};

    for (const tx of txs) {
      const calc = Number(tx.calculatedCommissionPaise || 0);
      const rev = Number(tx.reversedAmountPaise || 0);
      const net = Number(tx.netCommissionPaise || 0);
      if (tx.status !== 'not_eligible') totalCommissionPaise += calc;
      reversedCommissionPaise += rev;

      const bucket = statusCounts[tx.status] || { count: 0, amountPaise: 0 };
      bucket.count += 1;
      bucket.amountPaise += tx.status === 'reversed' ? rev : net;
      statusCounts[tx.status] = bucket;

      if (tx.status === 'pending') pendingCommissionPaise += net;
      else if (tx.status === 'eligible') eligibleCommissionPaise += net;
      else if (tx.status === 'earned') {
        earnedCommissionPaise += net;
        outstandingSettlementsPaise += net;
      } else if (tx.status === 'settled') {
        settledCommissionPaise += net;
      }

      if (tx.status !== 'not_eligible') {
        if (tx.sellerType === 'wholesaler') wholesalerCommissionPaise += net;
        else retailerCommissionPaise += net;

        if (tx.transactionType === 'b2b') b2bCommissionPaise += net;
        else b2cCommissionPaise += net;
      }

      const refDate = tx.recognitionDate || tx.createdAt || now;
      if (['earned', 'settled', 'partially_reversed'].includes(tx.status)) {
        if (refDate >= monthStart) commissionThisMonthPaise += net;
        if (refDate >= yearStart) commissionThisYearPaise += net;
      }
    }

    const commissionAdjustmentsPaise = adjustments.reduce(
      (s, a) => s + (a.adjustmentType === 'debit' ? -a.amountPaise : a.amountPaise),
      0
    );

    const sellerNames = await resolveSellerNames(txs.slice(0, 15));

    return ok(res, {
      kpis: {
        totalCommissionPaise,
        pendingCommissionPaise,
        eligibleCommissionPaise,
        earnedCommissionPaise,
        settledCommissionPaise,
        reversedCommissionPaise,
        commissionAdjustmentsPaise,
        retailerCommissionPaise,
        wholesalerCommissionPaise,
        b2cCommissionPaise,
        b2bCommissionPaise,
        commissionThisMonthPaise,
        commissionThisYearPaise,
        outstandingSettlementsPaise:
          outstandingSettlementsPaise + pendingSettlements.reduce((s, x) => s + x.netCommissionSettledPaise, 0),
      },
      statusBreakdown: Object.entries(statusCounts).map(([status, v]) => ({ status, ...v })),
      recentTransactions: txs.slice(0, 12).map((tx) => ({
        ...tx,
        sellerName: sellerNames.get(String(tx.sellerId)) || (tx.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'),
      })),
    });
  })
);

// ---------------------------------------------------------------------------
// 4. COMMISSION RULES MANAGEMENT + VERSIONING + CONFLICT CHECK + PREVIEW
// ---------------------------------------------------------------------------
const ruleSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(140),
  description: z.string().max(500).optional(),
  commissionType: z.enum(COMMISSION_TYPES).default('retailer'),
  channel: z.enum(['b2c', 'b2b', 'both']).default('b2c'),
  sellerType: z.enum(['all', 'shop', 'wholesaler']).default('all'),
  sellerId: z.string().optional(),
  productId: z.string().optional(),
  categoryId: z.string().optional(),
  subcategoryId: z.string().optional(),
  city: z.string().max(80).optional(),
  feeMode: z.enum(['percentage', 'fixed', 'tier']).default('percentage'),
  rateBps: z.number().int().min(0).max(5000).default(0),
  fixedPaise: z.number().int().min(0).default(0),
  fixedApplyScope: z.enum(['per_transaction', 'per_line_item', 'per_unit']).default('per_transaction'),
  tierMetric: z.enum(['transaction_amount', 'product_quantity', 'monthly_sales_volume', 'transaction_count']).default('transaction_amount'),
  tiers: z
    .array(
      z.object({
        label: z.string().min(1),
        minThreshold: z.number().int().min(0),
        maxThreshold: z.number().int().min(0).optional(),
        calculationMethod: z.enum(['percentage', 'fixed']).default('percentage'),
        rateBps: z.number().int().min(0).max(5000).default(0),
        fixedPaise: z.number().int().min(0).default(0),
      })
    )
    .default([]),
  baseType: z.enum(['product_subtotal', 'line_item_value', 'net_order_value']).default('product_subtotal'),
  includeGst: z.boolean().default(false),
  includeDelivery: z.boolean().default(false),
  minTransactionPaise: z.number().int().min(0).default(0),
  minFeePaise: z.number().int().min(0).default(0),
  maxFeePaise: z.number().int().min(0).optional(),
  beneficiary: z.enum(['platform', 'retailer', 'wholesaler']).default('platform'),
  payer: z.enum(['retailer', 'wholesaler']).default('retailer'),
  eligibilityEvent: z.enum(COMMISSION_ELIGIBILITY_EVENTS).default('order_delivered'),
  combineMode: z.enum(['replace', 'stack']).default('replace'),
  priority: z.number().int().min(1).max(10000).default(50),
  effectiveFrom: z.string().optional(),
  effectiveTo: z.string().optional(),
  status: z.enum(['draft', 'scheduled', 'active', 'paused']).optional(),
  changeReason: z.string().max(300).optional(),
});

router.get(
  '/rules',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    await syncCommissionRuleLifecycles();
    const filter: Record<string, unknown> = { revenueType: 'order_commission' };
    if (req.query.commissionType && req.query.commissionType !== 'all') {
      const ct = String(req.query.commissionType);
      if (ct === 'retailer') {
        filter.$or = [{ commissionType: 'retailer' }, { commissionType: { $exists: false }, channel: 'b2c', sellerType: { $in: ['shop', 'all'] } }];
      } else if (ct === 'wholesaler') {
        filter.$or = [{ commissionType: 'wholesaler' }, { commissionType: { $exists: false }, channel: 'b2b' }];
      } else {
        filter.commissionType = ct;
      }
    }
    if (req.query.channel && req.query.channel !== 'all') filter.channel = String(req.query.channel);
    if (req.query.status && req.query.status !== 'all') {
      if (req.query.status === 'active') filter.isActive = true;
      else if (req.query.status === 'paused') filter.isActive = false;
      else filter.status = String(req.query.status);
    }
    if (req.query.search) {
      const rx = { $regex: escapeRegex(String(req.query.search).trim()), $options: 'i' };
      filter.$and = [...((filter.$and as unknown[]) || []), { $or: [{ code: rx }, { name: rx }, { city: rx }] }];
    }

    const rules = await CommissionRule.find(filter)
      .populate('categoryId', 'name')
      .populate('productId', 'name sku')
      .sort({ code: 1, version: -1 })
      .lean();

    const sellerNames = await resolveSellerNames(rules);
    return ok(
      res,
      rules.map((r) => ({
        ...r,
        sellerName: r.sellerId ? sellerNames.get(String(r.sellerId)) || 'Selected Seller' : 'All Sellers',
      }))
    );
  })
);

router.post(
  '/rules',
  requirePermission('commissions.create'),
  validate(ruleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const effFrom = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date();
    const effTo = body.effectiveTo ? new Date(body.effectiveTo) : undefined;
    if (effTo && effTo <= effFrom) {
      throw new AppError(400, 'Effective end date must be after effective start date', 'INVALID_DATES');
    }
    if (body.feeMode === 'tier') {
      if (!body.tiers?.length) throw new AppError(400, 'At least one commission tier is required for tier mode', 'TIERS_REQUIRED');
      validateNonOverlappingCommissionTiers(body.tiers);
    }

    const code = body.code.trim().toUpperCase();
    const latest = await CommissionRule.findOne({ code }).sort({ version: -1 }).lean();
    const nextVersion = latest ? latest.version + 1 : 1;

    // Conflict check across distinct active rule codes targeting exact same scope
    const conflictFilter: Record<string, unknown> = {
      code: { $ne: code },
      revenueType: 'order_commission',
      isActive: true,
      commissionType: body.commissionType,
      channel: body.channel,
      priority: body.priority,
    };
    if (body.sellerId) conflictFilter.sellerId = body.sellerId;
    if (body.productId) conflictFilter.productId = body.productId;
    if (body.categoryId) conflictFilter.categoryId = body.categoryId;
    if (body.city) conflictFilter.city = new RegExp(`^${escapeRegex(body.city)}$`, 'i');
    const conflictingRule = await CommissionRule.findOne(conflictFilter).select('code name version').lean();
    if (conflictingRule && body.combineMode === 'replace') {
      throw new AppError(
        409,
        `Ambiguous priority conflict with active rule ${conflictingRule.code} (${conflictingRule.name}) at priority ${body.priority}. Change rule priority or set combineMode to stack.`,
        'CONFLICTING_COMMISSION_RULE',
        { conflictingRule }
      );
    }

    // Retire older active versions of the SAME code without altering historical calculations
    await CommissionRule.updateMany({ code, isActive: true }, { $set: { isActive: false, status: 'expired' } });

    const derivedStatus =
      body.status || (effTo && effTo <= new Date() ? 'expired' : effFrom > new Date() ? 'scheduled' : 'active');
    const rule = await CommissionRule.create({
      ...body,
      code,
      version: nextVersion,
      revenueType: 'order_commission',
      sellerId: body.sellerId || undefined,
      productId: body.productId || undefined,
      categoryId: body.categoryId || undefined,
      subcategoryId: body.subcategoryId || undefined,
      effectiveFrom: effFrom,
      effectiveTo: effTo,
      status: derivedStatus,
      isActive: derivedStatus === 'active',
      approvalStatus: 'approved',
      approvedBy: req.user!._id,
      approvedAt: new Date(),
      createdBy: req.user!._id,
    });

    if (body.feeMode === 'tier' && body.tiers.length > 0) {
      await CommissionTier.insertMany(
        body.tiers.map((t: { label: string; minThreshold: number; maxThreshold?: number; calculationMethod: string; rateBps: number; fixedPaise: number }) => ({
          ruleId: rule._id,
          ruleCode: rule.code,
          label: t.label,
          metric: body.tierMetric,
          minThreshold: t.minThreshold,
          maxThreshold: t.maxThreshold,
          calculationMethod: t.calculationMethod,
          rateBps: t.rateBps,
          fixedPaise: t.fixedPaise,
          effectiveFrom: effFrom,
          effectiveTo: effTo,
          isActive: derivedStatus === 'active',
        }))
      );
    }

    await CommissionRuleVersion.create({
      ruleId: rule._id,
      code: rule.code,
      version: rule.version,
      name: rule.name,
      snapshot: rule.toObject() as unknown as Record<string, unknown>,
      changedBy: req.user!._id,
      changedByName: req.user!.fullName,
      changeReason: body.changeReason || (nextVersion === 1 ? 'Initial rule version' : `Published v${nextVersion}`),
    });

    await recordCommissionAudit({
      entityType: 'CommissionRule',
      entityId: String(rule._id),
      entityCode: `${rule.code}@v${rule.version}`,
      action: nextVersion > 1 ? 'RULE_VERSION_PUBLISHED' : 'RULE_CREATED',
      newState: { commissionType: rule.commissionType, feeMode: rule.feeMode, rateBps: rule.rateBps, fixedPaise: rule.fixedPaise },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: body.changeReason,
    });
    await publishDomainEvent({
      eventType: 'COMMISSION_RULE_UPDATED',
      aggregateType: 'CommissionRule',
      aggregateId: String(rule._id),
      payload: { code: rule.code, version: rule.version, status: derivedStatus },
      targetRoles: ['super_admin', 'admin', 'finance_manager'],
    });
    return ok(res, rule, `Commission rule ${rule.code} v${rule.version} saved`, 201);
  })
);

router.post(
  '/rules/:id/duplicate',
  requirePermission('commissions.create'),
  validate(z.object({ newCode: z.string().min(2).max(40).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const src = await CommissionRule.findById(req.params.id).lean();
    if (!src) throw new AppError(404, 'Rule not found', 'NOT_FOUND');
    const newCode = (req.body.newCode || `${src.code}_COPY_${Date.now().toString().slice(-4)}`).toUpperCase();
    const { _id: _omit, __v: _v, createdAt: _c, updatedAt: _u, ...rest } = src as unknown as Record<string, unknown>;
    const copy = await CommissionRule.create({
      ...rest,
      code: newCode,
      name: `${src.name} (Copy)`,
      version: 1,
      status: 'draft',
      isActive: false,
      createdBy: req.user!._id,
    });
    await CommissionRuleVersion.create({
      ruleId: copy._id,
      code: copy.code,
      version: 1,
      name: copy.name,
      snapshot: copy.toObject() as unknown as Record<string, unknown>,
      changedBy: req.user!._id,
      changedByName: req.user!.fullName,
      changeReason: `Duplicated from ${src.code}@v${src.version}`,
    });
    return ok(res, copy, 'Commission rule duplicated as draft', 201);
  })
);

router.post(
  '/rules/:id/status',
  requirePermission('commissions.create'),
  validate(z.object({ action: z.enum(['activate', 'pause', 'expire']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rule = await CommissionRule.findById(req.params.id);
    if (!rule) throw new AppError(404, 'Rule not found', 'NOT_FOUND');
    const act = req.body.action;
    if (act === 'activate') {
      if (rule.effectiveTo && rule.effectiveTo <= new Date()) throw new AppError(400, 'Extend effectiveTo before activating expired rule', 'EXPIRED');
      rule.status = rule.effectiveFrom > new Date() ? 'scheduled' : 'active';
      rule.isActive = rule.status === 'active';
    } else if (act === 'pause') {
      rule.status = 'paused';
      rule.isActive = false;
    } else {
      rule.status = 'expired';
      rule.isActive = false;
    }
    await rule.save();
    await recordCommissionAudit({
      entityType: 'CommissionRule',
      entityId: String(rule._id),
      entityCode: `${rule.code}@v${rule.version}`,
      action: `RULE_${act.toUpperCase()}`,
      newState: { status: rule.status, isActive: rule.isActive },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await publishDomainEvent({ eventType: 'COMMISSION_RULE_UPDATED', aggregateType: 'CommissionRule', aggregateId: String(rule._id), payload: { code: rule.code, status: rule.status } });
    return ok(res, rule, 'Commission rule status updated');
  })
);

router.get(
  '/rules/:code/versions',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const [versions, liveRules] = await Promise.all([
      CommissionRuleVersion.find({ code }).sort({ version: -1 }).lean(),
      CommissionRule.find({ code }).sort({ version: -1 }).lean(),
    ]);
    return ok(res, { code, versions, liveRules });
  })
);

router.post(
  '/preview',
  requirePermission('commissions.view'),
  validate(
    z.object({
      channel: z.enum(['b2c', 'b2b']).default('b2c'),
      sellerType: z.enum(['shop', 'wholesaler']).optional(),
      sellerId: z.string().min(12),
      city: z.string().optional(),
      productId: z.string().optional(),
      categoryId: z.string().optional(),
      quantity: z.number().int().min(1).default(1),
      grossOrderPaise: z.number().int().min(0),
      discountPaise: z.number().int().min(0).default(0),
      taxPaise: z.number().int().min(0).default(0),
      deliveryChargesPaise: z.number().int().min(0).default(0),
    })
  ),
  asyncHandler(async (req, res) => {
    const b = req.body;
    const subtotal = Math.max(0, b.grossOrderPaise - b.discountPaise);
    const preview = await evaluateCommissionPreview({
      channel: b.channel,
      sellerType: b.sellerType,
      sellerId: b.sellerId,
      city: b.city,
      items:
        b.productId || b.categoryId
          ? [{ productId: b.productId, categoryId: b.categoryId, quantity: b.quantity, lineSubtotalPaise: subtotal }]
          : [],
      grossOrderPaise: b.grossOrderPaise,
      discountPaise: b.discountPaise,
      taxPaise: b.taxPaise,
      deliveryChargesPaise: b.deliveryChargesPaise,
    });
    return ok(res, preview);
  })
);

// ---------------------------------------------------------------------------
// 5. CUSTOM COMMISSION CONTRACTS (MAKER-CHECKER APPROVALS)
// ---------------------------------------------------------------------------
router.get(
  '/contracts',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    await syncCommissionRuleLifecycles();
    const filter: Record<string, unknown> = {};
    if (req.query.sellerType && req.query.sellerType !== 'all') filter.sellerType = String(req.query.sellerType);
    if (req.query.approvalStatus && req.query.approvalStatus !== 'all') filter.approvalStatus = String(req.query.approvalStatus);
    const rows = await CommissionContract.find(filter)
      .populate('createdBy', 'fullName')
      .populate('approvedBy', 'fullName')
      .sort({ createdAt: -1 })
      .lean();
    const names = await resolveSellerNames(rows);
    return ok(res, rows.map((c) => ({ ...c, sellerName: names.get(String(c.sellerId)) || 'Seller' })));
  })
);

router.post(
  '/contracts',
  requirePermission('commissions.create'),
  validate(
    z.object({
      contractCode: z.string().min(2).max(40),
      contractName: z.string().min(2).max(140),
      sellerType: z.enum(['shop', 'wholesaler']),
      sellerId: z.string().min(12),
      contractType: z.enum(['retailer_custom', 'wholesaler_custom', 'strategic_partner', 'volume_commitment']).default('retailer_custom'),
      calculationMethod: z.enum(['percentage', 'fixed', 'tier']).default('percentage'),
      rateBps: z.number().int().min(0).max(5000).default(0),
      fixedPaise: z.number().int().min(0).default(0),
      fixedApplyScope: z.enum(['per_transaction', 'per_line_item', 'per_unit']).default('per_transaction'),
      tiers: z.array(z.object({ label: z.string(), metric: z.string(), minThreshold: z.number().int().min(0), maxThreshold: z.number().int().optional(), rateBps: z.number().int().min(0), fixedPaise: z.number().int().min(0).default(0) })).default([]),
      productIds: z.array(z.string()).default([]),
      categoryIds: z.array(z.string()).default([]),
      cities: z.array(z.string()).default([]),
      transactionType: z.enum(['b2c', 'b2b', 'both']).default('both'),
      baseType: z.enum(['product_subtotal', 'line_item_value', 'net_order_value']).default('product_subtotal'),
      eligibilityTrigger: z.enum(COMMISSION_ELIGIBILITY_EVENTS).default('order_delivered'),
      effectiveFrom: z.string(),
      effectiveTo: z.string().optional(),
      contractDocumentUrl: z.string().optional(),
      priority: z.number().int().min(1).max(1000).default(10),
      notes: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = req.body;
    const effFrom = new Date(b.effectiveFrom);
    const effTo = b.effectiveTo ? new Date(b.effectiveTo) : undefined;
    if (effTo && effTo <= effFrom) throw new AppError(400, 'Effective end date must be after start date', 'INVALID_DATES');
    if (b.calculationMethod === 'tier' && b.tiers?.length) validateNonOverlappingCommissionTiers(b.tiers);
    const code = b.contractCode.trim().toUpperCase();
    if (await CommissionContract.findOne({ contractCode: code }).lean()) {
      throw new AppError(409, `Contract ${code} already exists`, 'CONTRACT_EXISTS');
    }
    const contract = await CommissionContract.create({
      ...b,
      contractCode: code,
      effectiveFrom: effFrom,
      effectiveTo: effTo,
      contractStatus: 'draft',
      approvalStatus: 'pending_approval',
      createdBy: req.user!._id,
    });
    await recordCommissionAudit({
      entityType: 'CommissionContract',
      entityId: String(contract._id),
      entityCode: contract.contractCode,
      action: 'CONTRACT_SUBMITTED_FOR_APPROVAL',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    return ok(res, contract, 'Custom contract submitted for maker-checker approval', 201);
  })
);

router.post(
  '/contracts/:id/approve',
  requirePermission('commissions.approve'),
  validate(z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const c = await CommissionContract.findById(req.params.id);
    if (!c) throw new AppError(404, 'Contract not found', 'NOT_FOUND');
    const settings = await getOrCreateCommissionSettings();
    if (settings.requireMakerCheckerForContracts && String(c.createdBy) === String(req.user!._id) && req.adminStaffRoleCode !== 'super_admin') {
      throw new AppError(403, 'Maker-checker policy forbids self-approving a commission contract', 'MAKER_CHECKER_VIOLATION');
    }
    if (req.body.decision === 'approve') {
      c.approvalStatus = 'approved';
      c.approvedBy = req.user!._id;
      c.approvedAt = new Date();
      c.contractStatus = c.effectiveTo && c.effectiveTo <= new Date() ? 'expired' : 'active';
    } else {
      c.approvalStatus = 'rejected';
      c.contractStatus = 'terminated';
      c.rejectedReason = req.body.reason || 'Rejected by approver';
    }
    await c.save();
    await recordCommissionAudit({
      entityType: 'CommissionContract',
      entityId: String(c._id),
      entityCode: c.contractCode,
      action: `CONTRACT_${req.body.decision.toUpperCase()}`,
      newState: { approvalStatus: c.approvalStatus, contractStatus: c.contractStatus },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    await publishDomainEvent({ eventType: 'COMMISSION_RULE_UPDATED', aggregateType: 'CommissionContract', aggregateId: String(c._id), payload: { code: c.contractCode, contractStatus: c.contractStatus } });
    return ok(res, c, `Contract ${req.body.decision}d`);
  })
);

// ---------------------------------------------------------------------------
// 6. COMMISSION TRANSACTIONS, ELIGIBILITY VERIFICATION & EXPORTS
// ---------------------------------------------------------------------------
async function queryTransactions(q: Record<string, unknown>, paginate = true) {
  await backfillCommissionTransactionsFromLogs();
  const { page, limit, skip } = parsePagination(q);
  const { from, to } = resolveDateRange(q);
  const filter: Record<string, unknown> = {};
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (q.status && q.status !== 'all') filter.status = String(q.status);
  if (q.transactionType && q.transactionType !== 'all') filter.transactionType = String(q.transactionType);
  if (q.commissionType && q.commissionType !== 'all') filter.commissionType = String(q.commissionType);
  if (q.sellerId) filter.sellerId = new Types.ObjectId(String(q.sellerId));
  if (q.productId) filter.productId = new Types.ObjectId(String(q.productId));
  if (q.categoryId) filter.categoryId = new Types.ObjectId(String(q.categoryId));
  if (q.city) filter.city = new RegExp(`^${escapeRegex(String(q.city).trim())}$`, 'i');
  if (q.search) {
    const rx = { $regex: escapeRegex(String(q.search).trim()), $options: 'i' };
    filter.$or = [{ commissionRef: rx }, { sourceOrderNumber: rx }, { ruleCode: rx }, { city: rx }];
  }

  const sortField = q.sortBy === 'netCommissionPaise' ? 'netCommissionPaise' : 'createdAt';
  const sortOrder = q.sortDir === 'asc' ? 1 : -1;

  const query = CommissionTransaction.find(filter)
    .populate('productId', 'name sku')
    .populate('categoryId', 'name')
    .sort({ [sortField]: sortOrder });
  const [rows, total] = await Promise.all([
    paginate ? query.skip(skip).limit(limit).lean() : query.limit(500).lean(),
    CommissionTransaction.countDocuments(filter),
  ]);
  const names = await resolveSellerNames(rows);
  return {
    items: rows.map((r) => ({
      ...r,
      sellerName: names.get(String(r.sellerId)) || (r.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'),
    })),
    total,
    page,
    limit,
  };
}

router.get(
  '/transactions',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => ok(res, await queryTransactions(req.query, true)))
);

router.get(
  '/transactions/export',
  requirePermission('commissions.export'),
  asyncHandler(async (req, res) => {
    const { items } = await queryTransactions(req.query, false);
    const format = req.query.format === 'excel' ? 'excel' : 'csv';
    const headers = [
      'Commission Ref',
      'Order Number',
      'Channel',
      'Seller',
      'City',
      'Rule',
      'Method',
      'Eligible Base (INR)',
      'Calculated (INR)',
      'Reversed (INR)',
      'Adjustments (INR)',
      'Net Commission (INR)',
      'Status',
    ];
    const lines = items.map((r) => [
      r.commissionRef,
      r.sourceOrderNumber,
      r.transactionType.toUpperCase(),
      `"${String(r.sellerName).replace(/"/g, '""')}"`,
      r.city || '—',
      `${r.ruleCode}@v${r.ruleVersion}`,
      r.calculationMethod,
      (r.eligibleBasePaise / 100).toFixed(2),
      (r.calculatedCommissionPaise / 100).toFixed(2),
      (r.reversedAmountPaise / 100).toFixed(2),
      (r.adjustmentDeltaPaise / 100).toFixed(2),
      (r.netCommissionPaise / 100).toFixed(2),
      r.status,
    ]);
    const csv = [headers.join(','), ...lines.map((l) => l.join(','))].join('\n');
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="commission-transactions.${format === 'excel' ? 'xls' : 'csv'}"`);
    return res.status(200).send(csv);
  })
);

router.get(
  '/transactions/:id',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    const tx = await CommissionTransaction.findById(req.params.id).populate('productId', 'name sku').populate('categoryId', 'name').lean();
    if (!tx) throw new AppError(404, 'Commission transaction not found', 'NOT_FOUND');
    const [order, reversals, adjustments, holds, events, settleItem, auditLogs] = await Promise.all([
      tx.sourceOrderId ? Order.findById(tx.sourceOrderId).select('orderNumber status paymentStatus paymentMode totalPaise subtotalPaise taxPaise deliveryFeePaise createdAt').lean() : Promise.resolve(null),
      CommissionReversal.find({ commissionTransactionId: tx._id }).sort({ createdAt: -1 }).lean(),
      CommissionAdjustment.find({ commissionTransactionId: tx._id }).sort({ createdAt: -1 }).lean(),
      CommissionHold.find({ commissionTransactionId: tx._id }).sort({ createdAt: -1 }).lean(),
      CommissionEligibilityEvent.find({ commissionTransactionId: tx._id }).sort({ createdAt: -1 }).lean(),
      CommissionSettlementItem.findOne({ commissionTransactionId: tx._id }).lean(),
      CommissionAuditLog.find({ entityId: String(tx._id) }).sort({ timestamp: -1 }).lean(),
    ]);
    const names = await resolveSellerNames([tx]);
    return ok(res, {
      transaction: { ...tx, sellerName: names.get(String(tx.sellerId)) || 'Seller' },
      order,
      reversals,
      adjustments,
      holds,
      events,
      settlementItem: settleItem,
      auditLogs,
    });
  })
);

router.post(
  '/transactions/:id/evaluate-eligibility',
  requirePermission('commissions.approve'),
  validate(
    z.object({
      eventType: z.enum(['order_accepted', 'order_dispatched', 'partially_delivered', 'order_delivered', 'payment_captured', 'payment_settled', 'return_window_completed']),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tx = await CommissionTransaction.findById(req.params.id);
    if (!tx || !tx.sourceOrderId) throw new AppError(404, 'Commission transaction / linked order not found', 'NOT_FOUND');
    const out = await evaluateAndRecognizeOrderCommission({
      orderId: tx.sourceOrderId,
      eventType: req.body.eventType,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      idempotencyKey: `${String(tx.sourceOrderId)}:${req.body.eventType}:admin_${Date.now()}`,
    });
    return ok(res, out, 'Eligibility re-evaluated');
  })
);

// ---------------------------------------------------------------------------
// 7. COMMISSION REVERSALS
// ---------------------------------------------------------------------------
router.get(
  '/reversals',
  requirePermission('commissions.view'),
  asyncHandler(async (_req, res) => {
    const rows = await CommissionReversal.find({}).sort({ createdAt: -1 }).limit(200).lean();
    const names = await resolveSellerNames(rows);
    return ok(res, rows.map((r) => ({ ...r, sellerName: names.get(String(r.sellerId)) || 'Seller' })));
  })
);

router.post(
  '/reversals',
  requirePermission('commissions.reverse'),
  validate(
    z.object({
      orderNumber: z.string().min(3),
      triggerEvent: z
        .enum(['order_cancelled', 'partial_cancellation', 'full_refund', 'partial_refund', 'return_approved', 'failed_payment', 'payment_chargeback', 'calculation_correction', 'authorized_adjustment'])
        .default('calculation_correction'),
      affectedOrderAmountPaise: z.number().int().min(1).optional(),
      reason: z.string().min(4).max(500),
      idempotencyKey: z.string().min(4).max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ orderNumber: req.body.orderNumber.trim() }).lean();
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    const result = await reverseOrderCommissionForEvent({
      orderId: order._id,
      triggerEvent: req.body.triggerEvent,
      affectedOrderAmountPaise: req.body.affectedOrderAmountPaise,
      reason: req.body.reason,
      idempotencyKey: req.body.idempotencyKey || `adm_rev_${String(order._id)}_${Date.now()}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    if (!result.reversed && !result.duplicate) {
      throw new AppError(400, `Commission cannot be reversed (${result.reason})`, 'REVERSAL_REJECTED');
    }
    await recordCommissionAudit({
      entityType: 'CommissionReversal',
      entityId: String(order._id),
      entityCode: order.orderNumber,
      action: 'MANUAL_COMMISSION_REVERSAL',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: req.body.reason,
    });
    return ok(res, result, 'Commission reversal recorded', 201);
  })
);

// ---------------------------------------------------------------------------
// 8. COMMISSION ADJUSTMENTS (MAKER-CHECKER) & HOLDS
// ---------------------------------------------------------------------------
router.get(
  '/adjustments',
  requirePermission('commissions.view'),
  asyncHandler(async (_req, res) => {
    const [adjustments, holds] = await Promise.all([
      CommissionAdjustment.find({}).sort({ createdAt: -1 }).limit(150).lean(),
      CommissionHold.find({}).populate('commissionTransactionId', 'commissionRef sourceOrderNumber netCommissionPaise status').sort({ createdAt: -1 }).limit(150).lean(),
    ]);
    const names = await resolveSellerNames(adjustments);
    return ok(res, {
      adjustments: adjustments.map((a) => ({ ...a, sellerName: names.get(String(a.sellerId)) || 'Seller' })),
      holds,
    });
  })
);

router.post(
  '/adjustments',
  requirePermission('commissions.adjust'),
  validate(
    z.object({
      commissionTransactionId: z.string().optional(),
      sellerType: z.enum(['shop', 'wholesaler']),
      sellerId: z.string().min(12),
      transactionType: z.enum(['b2c', 'b2b']).default('b2c'),
      adjustmentType: z.enum(['credit', 'debit', 'correction']),
      amountPaise: z.number().int().min(1),
      reason: z.string().min(4).max(500),
      evidenceUrl: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let orderNumber: string | undefined;
    if (req.body.commissionTransactionId) {
      const tx = await CommissionTransaction.findById(req.body.commissionTransactionId).select('sourceOrderNumber').lean();
      if (!tx) throw new AppError(404, 'Linked commission transaction not found', 'NOT_FOUND');
      orderNumber = tx.sourceOrderNumber;
    }
    const adj = await CommissionAdjustment.create({
      adjustmentRef: generateRef('CADJ'),
      commissionTransactionId: req.body.commissionTransactionId || undefined,
      orderNumber,
      sellerType: req.body.sellerType,
      sellerId: req.body.sellerId,
      transactionType: req.body.transactionType,
      adjustmentType: req.body.adjustmentType,
      amountPaise: req.body.amountPaise,
      reason: req.body.reason,
      evidenceUrl: req.body.evidenceUrl,
      approvalStatus: 'pending_approval',
      requestedBy: req.user!._id,
      requestedByName: req.user!.fullName,
    });
    await recordCommissionAudit({
      entityType: 'CommissionAdjustment',
      entityId: String(adj._id),
      entityCode: adj.adjustmentRef,
      action: 'ADJUSTMENT_REQUESTED',
      newState: { adjustmentType: adj.adjustmentType, amountPaise: adj.amountPaise },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: adj.reason,
    });
    return ok(res, adj, 'Commission adjustment submitted for approval', 201);
  })
);

router.post(
  '/adjustments/:id/approve',
  requirePermission('commissions.approve'),
  validate(z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const adj = await CommissionAdjustment.findById(req.params.id);
    if (!adj) throw new AppError(404, 'Adjustment not found', 'NOT_FOUND');
    if (adj.approvalStatus !== 'pending_approval') throw new AppError(409, 'Adjustment already reviewed', 'ALREADY_REVIEWED');

    const settings = await getOrCreateCommissionSettings();
    if (settings.requireMakerCheckerForAdjustments && String(adj.requestedBy) === String(req.user!._id)) {
      throw new AppError(
        403,
        'Maker-checker policy requires a different administrator to approve this adjustment',
        'MAKER_CHECKER_VIOLATION'
      );
    }

    if (req.body.decision === 'reject') {
      adj.approvalStatus = 'rejected';
      adj.rejectedReason = req.body.reason || 'Rejected by approver';
      adj.approvedBy = req.user!._id;
      adj.approvedByName = req.user!.fullName;
      adj.approvedAt = new Date();
      await adj.save();
      return ok(res, adj, 'Adjustment rejected');
    }

    adj.approvalStatus = 'approved';
    adj.approvedBy = req.user!._id;
    adj.approvedByName = req.user!.fullName;
    adj.approvedAt = new Date();
    await adj.save();

    if (adj.commissionTransactionId) {
      const tx = await CommissionTransaction.findById(adj.commissionTransactionId);
      if (tx) {
        const signed = adj.adjustmentType === 'debit' ? -adj.amountPaise : adj.amountPaise;
        tx.adjustmentDeltaPaise += signed;
        tx.netCommissionPaise = Math.max(0, tx.calculatedCommissionPaise + tx.adjustmentDeltaPaise - tx.reversedAmountPaise);
        tx.history.push({
          previousStatus: tx.status,
          status: tx.status,
          event: `adjustment_${adj.adjustmentType}`,
          note: `${adj.adjustmentRef}: ${signed >= 0 ? '+' : '-'}₹${(adj.amountPaise / 100).toFixed(2)} (${adj.reason})`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          timestamp: new Date(),
        });
        await tx.save();
      }
    }

    await recordCommissionAudit({
      entityType: 'CommissionAdjustment',
      entityId: String(adj._id),
      entityCode: adj.adjustmentRef,
      action: 'ADJUSTMENT_APPROVED',
      newState: { amountPaise: adj.amountPaise, adjustmentType: adj.adjustmentType },
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
      reason: adj.reason,
    });
    await publishDomainEvent({ eventType: 'COMMISSION_ADJUSTED', aggregateType: 'CommissionAdjustment', aggregateId: String(adj._id), payload: { adjustmentRef: adj.adjustmentRef, amountPaise: adj.amountPaise } });
    return ok(res, adj, 'Adjustment approved & applied');
  })
);

router.post(
  '/holds',
  requirePermission('commissions.adjust'),
  validate(z.object({ commissionTransactionId: z.string().min(12), reason: z.string().min(4).max(500), evidenceUrl: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tx = await CommissionTransaction.findById(req.body.commissionTransactionId);
    if (!tx) throw new AppError(404, 'Commission transaction not found', 'NOT_FOUND');
    if (tx.status === 'settled' || tx.status === 'reversed') {
      throw new AppError(400, `Cannot place hold on ${tx.status} commission`, 'INVALID_STATE');
    }
    const prev = tx.status;
    const hold = await CommissionHold.create({
      holdRef: generateRef('CHLD'),
      commissionTransactionId: tx._id,
      sellerId: tx.sellerId,
      reason: req.body.reason,
      evidenceUrl: req.body.evidenceUrl,
      status: 'active',
      placedBy: req.user!._id,
      placedByName: req.user!.fullName,
    });
    tx.status = 'on_hold';
    tx.onHoldReason = req.body.reason;
    tx.history.push({ previousStatus: prev, status: 'on_hold', event: 'hold_placed', note: req.body.reason, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: new Date() });
    await tx.save();
    return ok(res, hold, 'Commission hold placed', 201);
  })
);

router.post(
  '/holds/:id/release',
  requirePermission('commissions.approve'),
  validate(z.object({ releaseNote: z.string().min(3).max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const hold = await CommissionHold.findById(req.params.id);
    if (!hold || hold.status !== 'active') throw new AppError(404, 'Active commission hold not found', 'NOT_FOUND');
    hold.status = 'released';
    hold.releasedBy = req.user!._id;
    hold.releasedAt = new Date();
    hold.releaseNote = req.body.releaseNote || 'Hold released by administrator';
    await hold.save();

    const tx = await CommissionTransaction.findById(hold.commissionTransactionId);
    if (tx && tx.status === 'on_hold') {
      const nextStatus = tx.recognitionDate ? 'earned' : tx.eligibilityDate ? 'eligible' : 'pending';
      tx.status = nextStatus;
      tx.onHoldReason = undefined;
      tx.history.push({ previousStatus: 'on_hold', status: nextStatus, event: 'hold_released', note: hold.releaseNote, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: new Date() });
      await tx.save();
    }
    return ok(res, hold, 'Commission hold released');
  })
);

// ---------------------------------------------------------------------------
// 9. SETTLEMENT REPORTS & COMMISSION-TO-SETTLEMENT GENERATION/RECONCILIATION
// ---------------------------------------------------------------------------
router.get(
  '/settlement-reports',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    await backfillCommissionTransactionsFromLogs();
    const { from, to } = resolveDateRange(req.query);
    const periodType = String(req.query.periodType || 'monthly');
    let effFrom = from;
    if (!effFrom) {
      const now = new Date();
      if (periodType === 'daily') effFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      else if (periodType === 'weekly') effFrom = new Date(now.getTime() - 7 * 86400000);
      else if (periodType === 'monthly') effFrom = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    const filter: Record<string, unknown> = {};
    if (effFrom || to) filter.createdAt = { ...(effFrom ? { $gte: effFrom } : {}), ...(to ? { $lte: to } : {}) };
    if (req.query.sellerType && req.query.sellerType !== 'all') {
      filter.sellerType = req.query.sellerType === 'retailer' ? 'shop' : String(req.query.sellerType);
    }
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);

    const [settlements, items, earnedReadyCount] = await Promise.all([
      Settlement.find(filter).sort({ createdAt: -1 }).limit(150).lean(),
      CommissionSettlementItem.find({}).lean(),
      CommissionTransaction.countDocuments({ status: 'earned', settlementId: { $exists: false } }),
    ]);

    const names = await resolveSellerNames(settlements);
    const itemsBySettlement = new Map<string, typeof items>();
    for (const it of items) {
      const k = String(it.settlementId);
      const list = itemsBySettlement.get(k) || [];
      list.push(it);
      itemsBySettlement.set(k, list);
    }

    return ok(res, {
      earnedReadyCount,
      settlements: settlements.map((s) => {
        const linked = itemsBySettlement.get(String(s._id)) || [];
        return {
          ...s,
          sellerName: names.get(String(s.sellerId)) || (s.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'),
          transactionType: s.sellerType === 'wholesaler' ? 'b2b' : 'b2c',
          grossEligibleCommissionPaise: linked.length
            ? linked.reduce((sum, x) => sum + x.grossEligibleCommissionPaise, 0)
            : s.platformFeePaise,
          reversalsPaise: linked.reduce((sum, x) => sum + x.reversedPaise, 0),
          adjustmentsPaise: linked.reduce((sum, x) => sum + x.adjustmentPaise, 0),
          holdsPaise: linked.reduce((sum, x) => sum + x.heldPaise, 0),
          itemCount: linked.length,
        };
      }),
    });
  })
);

router.post(
  '/settlements/generate',
  requirePermission('commissions.settle'),
  validate(z.object({ sellerType: z.enum(['shop', 'wholesaler']).optional(), sellerId: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const query: Record<string, unknown> = { status: 'earned', settlementId: { $exists: false }, netCommissionPaise: { $gt: 0 } };
    if (req.body.sellerType) query.sellerType = req.body.sellerType;
    if (req.body.sellerId) query.sellerId = new Types.ObjectId(req.body.sellerId);

    const eligibleTxs = await CommissionTransaction.find(query).lean();
    if (eligibleTxs.length === 0) {
      throw new AppError(400, 'No unsettled earned commission transactions available', 'NO_ELIGIBLE_COMMISSIONS');
    }

    const grouped = new Map<string, typeof eligibleTxs>();
    for (const tx of eligibleTxs) {
      const k = `${tx.sellerType}:${String(tx.sellerId)}`;
      const list = grouped.get(k) || [];
      list.push(tx);
      grouped.set(k, list);
    }

    const batches: unknown[] = [];
    await withTransactionOrFallback(async (session) => {
      for (const [key, txs] of grouped.entries()) {
        const [sellerType, sellerId] = key.split(':') as ['shop' | 'wholesaler', string];
        const grossEligibleCommissionPaise = txs.reduce((s, t) => s + t.calculatedCommissionPaise, 0);
        const reversalsPaise = txs.reduce((s, t) => s + t.reversedAmountPaise, 0);
        const adjustmentsPaise = txs.reduce((s, t) => s + t.adjustmentDeltaPaise, 0);
        const netCommTotal = txs.reduce((s, t) => s + t.netCommissionPaise, 0);
        const orderIds = txs.map((t) => t.sourceOrderId).filter(Boolean) as Types.ObjectId[];
        const orders = orderIds.length ? await Order.find({ _id: { $in: orderIds } }).select('totalPaise').lean() : [];
        const grossOrderTotal = orders.reduce((s, o) => s + (o.totalPaise || 0), 0) || txs.reduce((s, t) => s + t.eligibleBasePaise, 0);

        const stl = await Settlement.create(
          [
            {
              settlementRef: generateRef('CSTL'),
              sellerType,
              sellerId: new Types.ObjectId(sellerId),
              orderIds,
              grossPaise: grossOrderTotal,
              platformFeePaise: netCommTotal,
              refundDeductionPaise: reversalsPaise,
              netPayablePaise: Math.max(0, grossOrderTotal - netCommTotal),
              status: 'pending',
              periodStart: txs[txs.length - 1]?.createdAt,
              periodEnd: new Date(),
              history: [{ status: 'pending', actorId: req.user!._id, actorName: req.user!.fullName, notes: `Generated from ${txs.length} earned commission tx(s)`, timestamp: new Date() }],
            },
          ],
          { session: session ?? undefined }
        );
        const stlDoc = stl[0];

        for (const tx of txs) {
          await CommissionSettlementItem.create(
            [
              {
                settlementId: stlDoc._id,
                settlementRef: stlDoc.settlementRef,
                commissionTransactionId: tx._id,
                orderId: tx.sourceOrderId,
                orderNumber: tx.sourceOrderNumber,
                sellerType,
                sellerId: tx.sellerId,
                transactionType: tx.transactionType,
                grossEligibleCommissionPaise: tx.calculatedCommissionPaise,
                reversedPaise: tx.reversedAmountPaise,
                adjustmentPaise: tx.adjustmentDeltaPaise,
                heldPaise: 0,
                netCommissionSettledPaise: tx.netCommissionPaise,
                status: 'pending',
              },
            ],
            { session: session ?? undefined }
          );
          await CommissionTransaction.updateOne(
            { _id: tx._id },
            { $set: { settlementId: stlDoc._id } },
            { session: session ?? undefined }
          );
        }
        batches.push({ settlement: stlDoc, grossEligibleCommissionPaise, reversalsPaise, adjustmentsPaise, netCommTotal });
      }
    });

    return ok(res, { createdCount: batches.length, batches }, `${batches.length} commission settlement batch(es) generated`, 201);
  })
);

router.post(
  '/settlements/:id/transition',
  requirePermission('commissions.settle'),
  validate(
    z.object({
      action: z.enum(['under_review', 'approve', 'processing', 'settle', 'fail', 'hold', 'release_hold']),
      utrNumber: z.string().min(4).max(120).optional(),
      reason: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const stl = await Settlement.findById(req.params.id);
    if (!stl) throw new AppError(404, 'Settlement batch not found', 'NOT_FOUND');

    const { action, utrNumber, reason } = req.body;
    if (action === 'settle') {
      if (stl.status === 'settled' || stl.status === 'reconciled') {
        throw new AppError(409, 'Settlement already reconciled (duplicate settlement prevented)', 'ALREADY_SETTLED');
      }
      if (!utrNumber?.trim()) {
        throw new AppError(400, 'Verified payment confirmation / UTR reference is required before marking settled', 'UTR_REQUIRED');
      }
      stl.status = 'settled';
      stl.utrNumber = utrNumber.trim();
      stl.settledAt = new Date();
    } else if (action === 'under_review') {
      stl.status = 'pending';
    } else if (action === 'approve' || action === 'processing') {
      stl.status = 'processing';
    } else if (action === 'hold') {
      stl.status = 'on_hold';
      stl.holdReason = reason || 'Commission settlement held';
    } else if (action === 'release_hold') {
      stl.status = 'pending';
      stl.releasedAt = new Date();
    } else if (action === 'fail') {
      stl.status = 'failed';
      stl.failureReason = reason || 'Payout failed';
    }

    stl.history = stl.history || [];
    stl.history.push({ status: stl.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: reason || utrNumber || action, timestamp: new Date() });
    await stl.save();

    const itemStatus =
      action === 'settle'
        ? 'settled'
        : action === 'under_review'
          ? 'under_review'
          : action === 'approve'
            ? 'approved'
            : action === 'processing'
              ? 'processing'
              : action === 'hold'
                ? 'on_hold'
                : action === 'fail'
                  ? 'failed'
                  : 'pending';
    await CommissionSettlementItem.updateMany({ settlementId: stl._id }, { $set: { status: itemStatus } });

    if (stl.status === 'settled') {
      const settledDate = new Date();
      await CommissionTransaction.updateMany(
        { settlementId: stl._id, status: { $in: ['earned', 'partially_reversed'] } },
        {
          $set: { status: 'settled', settledDate },
          $push: {
            history: {
              previousStatus: 'earned',
              status: 'settled',
              event: 'settlement_confirmed',
              note: `Settled under ${stl.settlementRef} (UTR ${stl.utrNumber})`,
              actorId: req.user!._id,
              actorName: req.user!.fullName,
              timestamp: settledDate,
            },
          },
        }
      );
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG-CSTL'),
        domain: 'settlement',
        accountId: String(stl.sellerId),
        debitPaise: stl.netPayablePaise,
        creditPaise: 0,
        referenceType: 'Settlement',
        referenceId: stl.settlementRef,
        description: `Commission settlement ${stl.settlementRef} reconciled UTR ${stl.utrNumber}`,
      });
      await publishDomainEvent({
        eventType: 'SETTLEMENT_COMPLETED',
        aggregateType: 'Settlement',
        aggregateId: String(stl._id),
        payload: { settlementRef: stl.settlementRef, status: 'settled', utrNumber: stl.utrNumber },
        targetRoles: ['super_admin', 'admin', 'finance_manager'],
      });
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `COMMISSION_SETTLEMENT_${action.toUpperCase()}`,
      resourceType: 'Settlement',
      resourceId: stl.settlementRef,
      details: { status: stl.status, utrNumber, reason },
      req,
    });
    return ok(res, stl, `Settlement updated to ${stl.status}`);
  })
);

// ---------------------------------------------------------------------------
// 10. IMMUTABLE COMMISSION HISTORY & GLOBAL SETTINGS
// ---------------------------------------------------------------------------
router.get(
  '/history',
  requirePermission('commissions.view'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const filter: Record<string, unknown> = {};
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ entityCode: rx }, { action: rx }, { reason: rx }, { actorName: rx }];
    }
    const [logs, eligibilityEvents] = await Promise.all([
      CommissionAuditLog.find(filter).sort({ timestamp: -1 }).limit(120).lean(),
      CommissionEligibilityEvent.find(search ? { orderNumber: { $regex: escapeRegex(search), $options: 'i' } } : {})
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
    ]);
    return ok(res, { auditLogs: logs, eligibilityEvents });
  })
);

router.get(
  '/settings',
  requirePermission('commissions.view'),
  asyncHandler(async (_req, res) => ok(res, await getOrCreateCommissionSettings()))
);

router.put(
  '/settings',
  requirePermission('commissions.settings'),
  validate(
    z.object({
      priorityOrder: z.array(z.enum(COMMISSION_TYPES)).min(1).optional(),
      defaultB2CEligibilityEvent: z.enum(COMMISSION_ELIGIBILITY_EVENTS).optional(),
      defaultB2BEligibilityEvent: z.enum(COMMISSION_ELIGIBILITY_EVENTS).optional(),
      requirePaymentVerificationForRecognition: z.boolean().optional(),
      returnWindowHoursB2C: z.number().int().min(0).max(720).optional(),
      returnWindowHoursB2B: z.number().int().min(0).max(720).optional(),
      includeGstInCommissionBase: z.boolean().optional(),
      includeDeliveryInCommissionBase: z.boolean().optional(),
      requireMakerCheckerForContracts: z.boolean().optional(),
      requireMakerCheckerForAdjustments: z.boolean().optional(),
      requireMakerCheckerForSettlements: z.boolean().optional(),
      allowCombinedRules: z.boolean().optional(),
      roundingPolicy: z.enum(['round', 'floor', 'ceil']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await CommissionGlobalSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: { ...req.body, updatedBy: req.user!._id } },
      { upsert: true, new: true }
    );
    await recordCommissionAudit({
      entityType: 'CommissionGlobalSettings',
      entityId: String(doc._id),
      entityCode: 'DEFAULT',
      action: 'COMMISSION_SETTINGS_UPDATED',
      newState: req.body,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.adminStaffRoleCode,
    });
    await publishDomainEvent({ eventType: 'COMMISSION_RULE_UPDATED', aggregateType: 'CommissionGlobalSettings', aggregateId: String(doc._id), payload: { action: 'SETTINGS_UPDATED' } });
    return ok(res, doc, 'Commission global settings saved (historical transactions unchanged)');
  })
);

export default router;
