import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { B2BProductPromotion, BulkDiscountRule } from '../../models/B2BPromotions.js';
import {
  ContractPrice,
  Inventory,
  Product,
  QuantityPriceSlab,
  WholesalePriceHistory,
  WholesalePriceSchedule,
} from '../../models/Catalog.js';
import { SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { Order } from '../../models/Orders.js';
import {
  RetailerRelationship,
  WholesalerPricingSettings,
  WholesalerRetailerPrice,
} from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import {
  syncScheduledPricingLifecycles,
  validateQuantitySlabs,
} from '../../services/wholesalePricingEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

async function getPricingSettingsDoc(wholesalerId: Types.ObjectId) {
  return WholesalerPricingSettings.findOneAndUpdate(
    { wholesalerId },
    { $setOnInsert: { wholesalerId } },
    { upsert: true, new: true }
  );
}

// 1. Pricing Dashboard + All Product Prices Overview
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await syncScheduledPricingLifecycles();

    const search = req.query.search ? String(req.query.search).trim() : '';
    const pricingTypeFilter = req.query.pricingType ? String(req.query.pricingType).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId).trim() : '';
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const prodFilter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: wId };
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      prodFilter.$or = [{ name: rx }, { sku: rx }, { brand: rx }];
    }
    if (categoryId && Types.ObjectId.isValid(categoryId)) {
      prodFilter.categoryId = new Types.ObjectId(categoryId);
    }

    const now = new Date();
    const recentCutoff = new Date(Date.now() - 7 * 86400000);

    const [
      products,
      slabsAll,
      retailerPricesAll,
      contractsAll,
      promosAll,
      schedulesAll,
      bulkRulesAll,
      recentHistories,
      connectedRetailers,
      settings,
    ] = await Promise.all([
      Product.find(prodFilter).populate('categoryId', 'name').sort({ updatedAt: -1 }).lean(),
      QuantityPriceSlab.find({ wholesalerId: wId }).sort({ minQty: 1 }).lean(),
      WholesalerRetailerPrice.find({ wholesalerId: wId }).populate('buyerId', 'fullName mobile').lean(),
      ContractPrice.find({ wholesalerId: wId }).populate('buyerId', 'fullName mobile').lean(),
      B2BProductPromotion.find({ wholesalerId: wId }).lean(),
      WholesalePriceSchedule.find({ wholesalerId: wId }).lean(),
      BulkDiscountRule.find({ eligibleWholesalerIds: wId }).lean(),
      WholesalePriceHistory.find({
        wholesalerId: wId,
        createdAt: {
          $gte: fromDate && !Number.isNaN(fromDate.getTime()) ? fromDate : recentCutoff,
          ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}),
        },
      })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(40)
        .lean(),
      RetailerRelationship.find({ wholesalerId: wId, status: { $in: ['approved', 'active'] } })
        .select('buyerId businessName ownerName mobile city pincode priceListName')
        .lean(),
      getPricingSettingsDoc(wId),
    ]);

    const rows = products.map((p) => {
      const pId = String(p._id);
      const pSlabs = slabsAll.filter((s) => String(s.productId) === pId && s.isActive !== false && s.status !== 'expired');
      const pRetailer = retailerPricesAll.filter((r) => String(r.productId) === pId && r.status === 'active' && r.isActive);
      const pContracts = contractsAll.filter((c) => String(c.productId) === pId && c.status === 'active' && c.isActive);
      const pPromos = promosAll.filter((pr) => String(pr.productId) === pId && pr.lifecycleStatus === 'active' && pr.isActive);
      const pSched = schedulesAll.filter((sc) => String(sc.productId) === pId && ['scheduled', 'active'].includes(sc.status || 'scheduled') && sc.endsAt > now);
      const pExpired =
        promosAll.filter((pr) => String(pr.productId) === pId && pr.lifecycleStatus === 'expired').length +
        schedulesAll.filter((sc) => String(sc.productId) === pId && sc.status === 'expired').length +
        contractsAll.filter((c) => String(c.productId) === pId && c.status === 'expired').length +
        retailerPricesAll.filter((r) => String(r.productId) === pId && r.status === 'expired').length;
      const hasDefaultPrice = Boolean((p.wholesalePricePaise ?? p.sellingPricePaise) > 0);
      const effectiveBasePricePaise = p.wholesalePricePaise ?? p.sellingPricePaise ?? 0;

      return {
        _id: p._id,
        name: p.name,
        sku: p.sku,
        brand: p.brand,
        category: (p.categoryId as { name?: string } | undefined)?.name || 'General',
        unit: p.unit,
        packSize: p.packSize,
        mrpPaise: p.mrpPaise,
        wholesalePricePaise: effectiveBasePricePaise,
        bulkPricePaise: p.bulkPricePaise || null,
        moq: p.moq,
        maxOrderQty: p.maxOrderQty,
        gstBps: p.gstBps || 0,
        status: p.status,
        slabsCount: pSlabs.length,
        retailerPricesCount: pRetailer.length,
        contractsCount: pContracts.length,
        activePromosCount: pPromos.length,
        scheduledCount: pSched.length,
        expiredRulesCount: pExpired,
        hasDefaultPrice,
        updatedAt: (p as { updatedAt?: Date }).updatedAt,
      };
    });

    const summary = {
      totalProductsWithPricing: rows.filter((r) => r.hasDefaultPrice).length,
      productsWithQuantityPricing: rows.filter((r) => r.slabsCount > 0).length,
      productsWithRetailerPricing: rows.filter((r) => r.retailerPricesCount > 0).length,
      productsWithContractPricing: rows.filter((r) => r.contractsCount > 0).length,
      productsWithActivePromotions: rows.filter((r) => r.activePromosCount > 0).length,
      productsWithScheduledChanges: rows.filter((r) => r.scheduledCount > 0).length,
      productsWithExpiredRules: rows.filter((r) => r.expiredRulesCount > 0).length,
      productsWithMissingPricing: rows.filter((r) => !r.hasDefaultPrice || (r.slabsCount === 0 && r.mrpPaise <= 0)).length,
      activePricingRules:
        slabsAll.filter((s) => s.isActive !== false && s.status !== 'expired').length +
        retailerPricesAll.filter((r) => r.status === 'active' && r.isActive).length +
        contractsAll.filter((c) => c.status === 'active' && c.isActive).length +
        promosAll.filter((pr) => pr.lifecycleStatus === 'active' && pr.isActive).length +
        bulkRulesAll.filter((b) => b.lifecycleStatus === 'active' && b.isActive).length +
        schedulesAll.filter((sc) => ['scheduled', 'active'].includes(sc.status || 'scheduled') && sc.isActive).length,
      recentlyUpdatedPrices: recentHistories.length,
    };

    let filtered = rows;
    if (pricingTypeFilter === 'quantity_slab') filtered = filtered.filter((r) => r.slabsCount > 0);
    else if (pricingTypeFilter === 'retailer_specific') filtered = filtered.filter((r) => r.retailerPricesCount > 0);
    else if (pricingTypeFilter === 'contract') filtered = filtered.filter((r) => r.contractsCount > 0);
    else if (pricingTypeFilter === 'promotional') filtered = filtered.filter((r) => r.activePromosCount > 0);
    else if (pricingTypeFilter === 'scheduled') filtered = filtered.filter((r) => r.scheduledCount > 0);
    else if (pricingTypeFilter === 'expired') filtered = filtered.filter((r) => r.expiredRulesCount > 0);
    else if (pricingTypeFilter === 'missing') filtered = filtered.filter((r) => !r.hasDefaultPrice);

    if (statusFilter === 'active') filtered = filtered.filter((r) => r.status === 'active');
    else if (statusFilter === 'inactive') filtered = filtered.filter((r) => r.status !== 'active');

    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);

    return ok(res, {
      summary,
      items,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      recentlyUpdated: recentHistories,
      connectedRetailers,
      settings,
    });
  })
);

// 2. Pricing Rules & Precedence Policy Overview + Settings
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getPricingSettingsDoc(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.put(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      enforceSlabContinuity: z.boolean().optional(),
      allowPromotionStacking: z.boolean().optional(),
      allowBulkDiscountWithSlab: z.boolean().optional(),
      contractRequiresLegalApproval: z.boolean().optional(),
      autoActivateScheduled: z.boolean().optional(),
      timezone: z.string().optional(),
      minMarginFloorPct: z.number().min(0).max(80).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const settings = await WholesalerPricingSettings.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      { $set: { ...req.body, updatedBy: actor.actorId } },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_PRICING_SETTINGS_UPDATED',
      resourceType: 'WholesalerPricingSettings',
      resourceId: String(settings._id),
      details: req.body,
      req,
    });
    return ok(res, settings, 'Pricing policy settings saved');
  })
);

router.get(
  '/rules',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const wId = actor.wholesaler._id;
    const [settings, slabs, retailerPrices, contracts, promos, bulkRules, schedules] = await Promise.all([
      getPricingSettingsDoc(wId),
      QuantityPriceSlab.find({ wholesalerId: wId }).populate('productId', 'name sku').sort({ productId: 1, minQty: 1 }).lean(),
      WholesalerRetailerPrice.find({ wholesalerId: wId }).populate('productId', 'name sku').populate('buyerId', 'fullName mobile').lean(),
      ContractPrice.find({ wholesalerId: wId }).populate('productId', 'name sku').populate('buyerId', 'fullName mobile').lean(),
      B2BProductPromotion.find({ wholesalerId: wId }).populate('productId', 'name sku').lean(),
      BulkDiscountRule.find({ eligibleWholesalerIds: wId }).populate('productId', 'name sku').lean(),
      WholesalePriceSchedule.find({ wholesalerId: wId }).populate('productId', 'name sku').lean(),
    ]);
    return ok(res, {
      precedenceOrder: settings.precedenceOrder,
      settings,
      counts: {
        contracts: contracts.length,
        retailerSpecific: retailerPrices.length,
        promotions: promos.length,
        quantitySlabs: slabs.length,
        bulkDiscounts: bulkRules.length,
        scheduled: schedules.length,
      },
      contracts,
      retailerPrices,
      promos,
      slabs,
      bulkRules,
      schedules,
    });
  })
);

// 3. Append-only Price History (+ CSV export)
router.get(
  '/history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.productId && Types.ObjectId.isValid(String(req.query.productId))) {
      filter.productId = new Types.ObjectId(String(req.query.productId));
    }
    if (req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId))) {
      filter.buyerId = new Types.ObjectId(String(req.query.buyerId));
    }
    if (req.query.pricingType && req.query.pricingType !== 'all') {
      filter.priceType = String(req.query.pricingType);
    }
    if (req.query.from || req.query.to) {
      const dt: Record<string, Date> = {};
      if (req.query.from) dt.$gte = new Date(String(req.query.from));
      if (req.query.to) dt.$lte = new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`);
      filter.createdAt = dt;
    }

    let items = await WholesalePriceHistory.find(filter)
      .populate('productId', 'name sku')
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    if (req.query.search) {
      const q = String(req.query.search).trim().toLowerCase();
      items = items.filter((h) => {
        const prod = h.productId as { name?: string; sku?: string } | undefined;
        return (
          (prod?.name || '').toLowerCase().includes(q) ||
          (prod?.sku || '').toLowerCase().includes(q) ||
          (h.reason || '').toLowerCase().includes(q) ||
          (h.contractRef || '').toLowerCase().includes(q)
        );
      });
    }

    if (req.query.export === 'csv') {
      const headers = ['Timestamp', 'Product', 'SKU', 'Type', 'Previous Price (INR)', 'New Price (INR)', 'Slab/Ref', 'Retailer', 'Changed By', 'Reason'];
      const lines = [
        headers.map(csvCell).join(','),
        ...items.map((h) => {
          const prod = h.productId as { name?: string; sku?: string } | undefined;
          const buyer = h.buyerId as { fullName?: string } | undefined;
          return [
            new Date((h as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
            prod?.name || '',
            prod?.sku || '',
            h.priceType,
            ((h.previousPricePaise || 0) / 100).toFixed(2),
            ((h.newPricePaise || 0) / 100).toFixed(2),
            h.contractRef || h.promotionRef || h.slabLabel || '',
            h.retailerName || buyer?.fullName || '',
            h.changedByName || '',
            h.reason || '',
          ]
            .map(csvCell)
            .join(',');
        }),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-price-history.csv"');
      return res.status(200).send(lines.join('\r\n'));
    }

    return ok(res, items);
  })
);

// 4. Dynamic Database-Driven Pricing Analytics
router.get(
  '/analytics',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const wId = actor.wholesaler._id;

    const [products, schedules, promos, tierUsageAgg, priceChangeTimelineAgg] = await Promise.all([
      Product.find({ sellerType: 'wholesaler', sellerId: wId }).select('name wholesalePricePaise sellingPricePaise status').lean(),
      WholesalePriceSchedule.countDocuments({ wholesalerId: wId, status: 'scheduled', isActive: true }),
      B2BProductPromotion.countDocuments({ wholesalerId: wId, lifecycleStatus: 'active', isActive: true }),
      Order.aggregate([
        { $match: { sellerType: 'wholesaler', sellerId: wId, orderType: 'b2b', status: { $nin: ['cancelled', 'rejected'] } } },
        { $unwind: '$items' },
        {
          $group: {
            _id: { $ifNull: ['$items.pricingSnapshot.pricingType', { $ifNull: ['$items.appliedPricingTier', 'wholesale_base'] }] },
            ordersCount: { $addToSet: '$_id' },
            unitsSold: { $sum: '$items.quantity' },
            revenuePaise: { $sum: '$items.lineTotalPaise' },
            discountImpactPaise: { $sum: { $ifNull: ['$items.pricingSnapshot.discountPaise', { $ifNull: ['$items.discountPaise', 0] }] } },
          },
        },
        {
          $project: {
            pricingType: '$_id',
            ordersCount: { $size: '$ordersCount' },
            unitsSold: 1,
            revenuePaise: 1,
            discountImpactPaise: 1,
          },
        },
      ]),
      WholesalePriceHistory.aggregate([
        { $match: { wholesalerId: wId } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } },
            changesCount: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 30 },
      ]),
    ]);

    const activePrices = products
      .filter((p) => (p.wholesalePricePaise ?? p.sellingPricePaise) > 0)
      .map((p) => p.wholesalePricePaise ?? p.sellingPricePaise);
    const avgWholesalePricePaise = activePrices.length
      ? Math.round(activePrices.reduce((a, b) => a + b, 0) / activePrices.length)
      : 0;

    return ok(res, {
      productsWithActivePricing: activePrices.length,
      productsWithScheduledPrices: schedules,
      productsWithPromotionalPricing: promos,
      avgWholesalePricePaise,
      tierUsage: tierUsageAgg,
      priceChangesOverTime: priceChangeTimelineAgg.map((d) => ({ date: d._id, changesCount: d.changesCount })),
    });
  })
);

// 5. Quantity-Based Wholesale Pricing Slabs (Create/Replace Batch, Edit Single, Delete, Copy)
router.post(
  '/quantity-slabs',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string(),
      variantId: z.string().optional(),
      slabs: z
        .array(
          z.object({
            minQty: z.number().int().min(1),
            maxQty: z.number().int().positive().nullable().optional(),
            pricePaise: z.number().int().positive(),
            effectiveFrom: z.string().optional(),
            effectiveTo: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'NOT_FOUND');

    const settings = await getPricingSettingsDoc(w._id);
    const validated = validateQuantitySlabs(req.body.slabs, settings.enforceSlabContinuity);
    for (const s of validated) {
      if (s.pricePaise > product.mrpPaise) {
        throw new AppError(400, `Slab price ₹${(s.pricePaise / 100).toFixed(2)} cannot exceed MRP ₹${(product.mrpPaise / 100).toFixed(2)}`, 'SLAB_EXCEEDS_MRP');
      }
    }

    const vId = req.body.variantId || '';
    await QuantityPriceSlab.deleteMany({ productId: product._id, wholesalerId: w._id, ...(vId ? { variantId: vId } : { $or: [{ variantId: { $exists: false } }, { variantId: '' }] }) });
    const created = await QuantityPriceSlab.insertMany(
      validated.map((s, idx) => ({
        productId: product._id,
        wholesalerId: w._id,
        ...(vId ? { variantId: vId } : {}),
        minQty: s.minQty,
        maxQty: s.maxQty,
        pricePaise: s.pricePaise,
        displayOrder: idx + 1,
        status: 'active',
        isActive: true,
      }))
    );

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      variantId: vId || undefined,
      priceType: 'slab',
      previousPricePaise: product.wholesalePricePaise ?? product.sellingPricePaise,
      newPricePaise: validated[0].pricePaise,
      slabLabel: validated.map((s) => `${s.minQty}-${s.maxQty ?? '+'}`).join(', '),
      reason: `Configured ${validated.length} quantity price slab(s)`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'QUANTITY_SLAB_UPDATED',
      aggregateType: 'QuantityPriceSlab',
      aggregateId: String(product._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(w._id), productId: String(product._id) },
    });

    return ok(res, created, 'Quantity pricing slabs validated and saved', 201);
  })
);

router.put(
  '/quantity-slabs/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      minQty: z.number().int().min(1).optional(),
      maxQty: z.number().int().positive().nullable().optional(),
      pricePaise: z.number().int().positive().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const slab = await QuantityPriceSlab.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!slab) throw new AppError(404, 'Quantity slab not found', 'NOT_FOUND');

    const siblings = await QuantityPriceSlab.find({
      productId: slab.productId,
      wholesalerId: actor.wholesaler._id,
      _id: { $ne: slab._id },
      isActive: { $ne: false },
    }).lean();

    const nextCandidate = {
      minQty: req.body.minQty ?? slab.minQty,
      maxQty: req.body.maxQty === null ? undefined : req.body.maxQty ?? slab.maxQty,
      pricePaise: req.body.pricePaise ?? slab.pricePaise,
    };
    const settings = await getPricingSettingsDoc(actor.wholesaler._id);
    if (req.body.isActive !== false) {
      validateQuantitySlabs([...siblings, nextCandidate], settings.enforceSlabContinuity);
    }

    slab.minQty = nextCandidate.minQty;
    slab.maxQty = nextCandidate.maxQty;
    slab.pricePaise = nextCandidate.pricePaise;
    if (typeof req.body.isActive === 'boolean') {
      slab.isActive = req.body.isActive;
      slab.status = req.body.isActive ? 'active' : 'inactive';
    }
    await slab.save();

    await publishDomainEvent({
      eventType: 'QUANTITY_SLAB_UPDATED',
      aggregateType: 'QuantityPriceSlab',
      aggregateId: String(slab.productId),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(actor.wholesaler._id), productId: String(slab.productId) },
    });

    return ok(res, slab, 'Quantity slab updated');
  })
);

router.delete(
  '/quantity-slabs/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    const deleted = await QuantityPriceSlab.findOneAndDelete({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!deleted) throw new AppError(404, 'Quantity slab not found', 'NOT_FOUND');
    await publishDomainEvent({
      eventType: 'QUANTITY_SLAB_UPDATED',
      aggregateType: 'QuantityPriceSlab',
      aggregateId: String(deleted.productId),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper'],
      payload: { wholesalerId: String(actor.wholesaler._id), productId: String(deleted.productId) },
    });
    return ok(res, { deleted: true }, 'Quantity slab removed');
  })
);

router.post(
  '/quantity-slabs/copy',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ sourceProductId: z.string(), targetProductId: z.string() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const [srcProd, dstProd, srcSlabs] = await Promise.all([
      Product.findOne({ _id: req.body.sourceProductId, sellerId: actor.wholesaler._id }).lean(),
      Product.findOne({ _id: req.body.targetProductId, sellerId: actor.wholesaler._id }).lean(),
      QuantityPriceSlab.find({ productId: req.body.sourceProductId, wholesalerId: actor.wholesaler._id, isActive: { $ne: false } }).lean(),
    ]);
    if (!srcProd || !dstProd) throw new AppError(404, 'Source or target product not found', 'NOT_FOUND');
    if (!srcSlabs.length) throw new AppError(400, 'Source product has no active quantity slabs to copy', 'NO_SLABS');

    await QuantityPriceSlab.deleteMany({ productId: dstProd._id, wholesalerId: actor.wholesaler._id });
    const copied = await QuantityPriceSlab.insertMany(
      srcSlabs.map((s) => ({
        productId: dstProd._id,
        wholesalerId: actor.wholesaler._id,
        minQty: s.minQty,
        maxQty: s.maxQty,
        pricePaise: Math.min(dstProd.mrpPaise, s.pricePaise),
        status: 'active',
        isActive: true,
      }))
    );
    return ok(res, copied, `Copied ${copied.length} quantity slabs to ${dstProd.name}`, 201);
  })
);

// 6. Retailer-Specific Pricing (Strictly connected retailers, private & isolated)
router.get(
  '/retailer-specific',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const items = await WholesalerRetailerPrice.find({ wholesalerId: actor.wholesaler._id })
      .populate('productId', 'name sku mrpPaise wholesalePricePaise')
      .populate('buyerId', 'fullName mobile')
      .sort({ updatedAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/retailer-specific',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      buyerId: z.string(),
      productId: z.string(),
      variantId: z.string().optional(),
      unitPricePaise: z.number().int().positive(),
      minOrderQty: z.number().int().min(1).default(1),
      maxOrderQty: z.number().int().positive().nullable().optional(),
      effectiveFrom: z.string().optional(),
      effectiveTo: z.string().optional(),
      slabs: z
        .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().positive().nullable().optional(), pricePaise: z.number().int().positive() }))
        .default([]),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;

    const [rel, product] = await Promise.all([
      RetailerRelationship.findOne({
        wholesalerId: w._id,
        buyerId: req.body.buyerId,
        status: { $in: ['approved', 'active'] },
      }).lean(),
      Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id }).lean(),
    ]);
    if (!rel) throw new AppError(403, 'Selected retailer is not actively connected to your wholesaler account', 'RETAILER_NOT_CONNECTED');
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');
    if (req.body.unitPricePaise > product.mrpPaise) {
      throw new AppError(400, 'Retailer-specific price cannot exceed product MRP', 'PRICE_EXCEEDS_MRP');
    }
    if (typeof req.body.maxOrderQty === 'number' && req.body.maxOrderQty < req.body.minOrderQty) {
      throw new AppError(400, 'Maximum order quantity cannot be lower than MOQ', 'MAX_LT_MOQ');
    }

    const effFrom = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date();
    const effTo = req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined;
    if (effTo && effTo.getTime() <= effFrom.getTime()) {
      throw new AppError(400, 'Effective end date must be after start date', 'INVALID_DATE_RANGE');
    }
    const validatedSlabs = req.body.slabs.length ? validateQuantitySlabs(req.body.slabs) : [];
    const now = new Date();
    const status = effFrom > now ? 'scheduled' : 'active';

    const doc = await WholesalerRetailerPrice.findOneAndUpdate(
      { wholesalerId: w._id, buyerId: rel.buyerId, productId: product._id, variantId: req.body.variantId || '' },
      {
        wholesalerId: w._id,
        buyerId: rel.buyerId,
        productId: product._id,
        variantId: req.body.variantId || '',
        unitPricePaise: req.body.unitPricePaise,
        slabs: validatedSlabs,
        minOrderQty: req.body.minOrderQty,
        maxOrderQty: req.body.maxOrderQty ?? null,
        effectiveFrom: effFrom,
        effectiveTo: effTo,
        status,
        isActive: status === 'active',
        notes: req.body.notes,
        updatedBy: actor.actorId,
      },
      { upsert: true, new: true }
    );

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      variantId: req.body.variantId || undefined,
      priceType: 'retailer_specific',
      previousPricePaise: product.wholesalePricePaise ?? product.sellingPricePaise,
      newPricePaise: req.body.unitPricePaise,
      buyerId: rel.buyerId,
      retailerName: rel.businessName,
      effectiveFrom: effFrom,
      effectiveTo: effTo,
      reason: req.body.notes || `Retailer-specific pricing updated for ${rel.businessName}`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    // Private WS event strictly scoped to [retailer buyerId, wholesaler ownerId] — never broadcast publicly!
    await publishDomainEvent({
      eventType: 'RETAILER_PRICE_UPDATED',
      aggregateType: 'WholesalerRetailerPrice',
      aggregateId: String(doc._id),
      targetUserIds: [String(rel.buyerId), String(w.ownerId)],
      payload: { wholesalerId: String(w._id), productId: String(product._id), ruleId: String(doc._id) },
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_PRICE_UPDATED',
        title: `Special Wholesale Price Updated: ${product.name}`,
        message: `${w.companyName} updated your negotiated price for ${product.name}.`,
        channels: ['in_app'],
        metadata: { productId: String(product._id), wholesalerId: String(w._id) },
      })
      .catch(() => {});

    return ok(res, doc, 'Retailer-specific pricing saved', 201);
  })
);

router.delete(
  '/retailer-specific/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    const doc = await WholesalerRetailerPrice.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      { $set: { status: 'inactive', isActive: false } },
      { new: true }
    );
    if (!doc) throw new AppError(404, 'Retailer pricing record not found', 'NOT_FOUND');
    return ok(res, doc, 'Retailer-specific pricing deactivated');
  })
);

// 7. Contract Pricing (Draft -> Submitted -> Active -> Expired / Terminated)
router.get(
  '/contracts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const items = await ContractPrice.find({ wholesalerId: actor.wholesaler._id })
      .populate('productId', 'name sku mrpPaise wholesalePricePaise')
      .populate('buyerId', 'fullName mobile')
      .sort({ updatedAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/contracts',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      buyerId: z.string(),
      productId: z.string(),
      variantId: z.string().optional(),
      contractPricePaise: z.number().int().positive(),
      minPurchaseQty: z.number().int().min(1).default(1),
      maxPurchaseQty: z.number().int().positive().nullable().optional(),
      effectiveFrom: z.string().optional(),
      effectiveTo: z.string(),
      terms: z.string().max(1500).optional(),
      signedAgreementId: z.string().optional(),
      slabs: z
        .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().positive().nullable().optional(), pricePaise: z.number().int().positive() }))
        .default([]),
      action: z.enum(['draft', 'submit', 'activate']).default('activate'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const settings = await getPricingSettingsDoc(w._id);

    const [rel, product] = await Promise.all([
      RetailerRelationship.findOne({
        wholesalerId: w._id,
        buyerId: req.body.buyerId,
        status: { $in: ['approved', 'active'] },
      }).lean(),
      Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id }).lean(),
    ]);
    if (!rel) throw new AppError(403, 'Contract requires an approved retailer relationship', 'RETAILER_NOT_CONNECTED');
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

    const effFrom = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date();
    const effTo = new Date(req.body.effectiveTo);
    if (Number.isNaN(effTo.getTime()) || effTo.getTime() <= effFrom.getTime()) {
      throw new AppError(400, 'Contract end date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (typeof req.body.maxPurchaseQty === 'number' && req.body.maxPurchaseQty < req.body.minPurchaseQty) {
      throw new AppError(400, 'Maximum purchase quantity cannot be lower than minimum purchase quantity', 'MAX_LT_MIN');
    }
    if (req.body.contractPricePaise > product.mrpPaise) {
      throw new AppError(400, 'Contract unit price cannot exceed product MRP', 'PRICE_EXCEEDS_MRP');
    }

    if (req.body.action === 'activate' && settings.contractRequiresLegalApproval) {
      if (!req.body.signedAgreementId || !Types.ObjectId.isValid(req.body.signedAgreementId)) {
        throw new AppError(
          403,
          'Pricing policy requires an approved Legal Agreement before activating contract pricing; submit contract instead.',
          'LEGAL_APPROVAL_REQUIRED'
        );
      }
      const sa = await SignedAgreement.findOne({ _id: req.body.signedAgreementId, status: 'signed' }).lean();
      if (!sa) throw new AppError(403, 'Valid signed Legal Agreement required before activation', 'LEGAL_APPROVAL_REQUIRED');
    }

    const existing = await ContractPrice.findOne({
      wholesalerId: w._id,
      buyerId: rel.buyerId,
      productId: product._id,
    });
    if (existing && existing.status === 'active' && existing.isActive && (existing.effectiveTo || existing.validUntil || new Date(0)) > new Date() && req.body.action === 'activate') {
      // Check if trying to double-activate overlapping contract without replacing via status
      // Allow explicit update cleanly via PUT or overwrite only if same contract
    }

    const validatedSlabs = req.body.slabs.length ? validateQuantitySlabs(req.body.slabs) : [];
    const targetStatus: 'draft' | 'submitted' | 'active' =
      req.body.action === 'draft' ? 'draft' : req.body.action === 'submit' ? 'submitted' : 'active';
    const contractNumber = existing?.contractNumber || generateRef('CTR');

    const doc = await ContractPrice.findOneAndUpdate(
      { wholesalerId: w._id, buyerId: rel.buyerId, productId: product._id },
      {
        contractNumber,
        wholesalerId: w._id,
        buyerId: rel.buyerId,
        productId: product._id,
        variantId: req.body.variantId || undefined,
        contractPricePaise: req.body.contractPricePaise,
        slabs: validatedSlabs,
        minPurchaseQty: req.body.minPurchaseQty,
        maxPurchaseQty: req.body.maxPurchaseQty ?? null,
        effectiveFrom: effFrom,
        effectiveTo: effTo,
        validUntil: effTo,
        terms: req.body.terms,
        requiresLegalApproval: settings.contractRequiresLegalApproval,
        signedAgreementId: req.body.signedAgreementId || undefined,
        status: targetStatus,
        submittedAt: targetStatus !== 'draft' ? new Date() : undefined,
        activatedAt: targetStatus === 'active' ? new Date() : undefined,
        isActive: targetStatus === 'active',
      },
      { upsert: true, new: true }
    );

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'contract',
      previousPricePaise: existing?.contractPricePaise ?? (product.wholesalePricePaise ?? product.sellingPricePaise),
      newPricePaise: req.body.contractPricePaise,
      buyerId: rel.buyerId,
      retailerName: rel.businessName,
      contractRef: contractNumber,
      effectiveFrom: effFrom,
      effectiveTo: effTo,
      approvalStatus: targetStatus,
      reason: `Contract ${contractNumber} (${targetStatus}) for ${rel.businessName}`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    if (targetStatus === 'active') {
      await publishDomainEvent({
        eventType: 'CONTRACT_PRICE_ACTIVATED',
        aggregateType: 'ContractPrice',
        aggregateId: String(doc._id),
        targetUserIds: [String(rel.buyerId), String(w.ownerId)],
        payload: { wholesalerId: String(w._id), productId: String(product._id), contractNumber },
      });
    }

    return ok(res, doc, `Contract ${contractNumber} saved (${targetStatus})`, 201);
  })
);

router.patch(
  '/contracts/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ status: z.enum(['submitted', 'active', 'expired', 'terminated']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const c = await ContractPrice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!c) throw new AppError(404, 'Contract not found', 'NOT_FOUND');

    const settings = await getPricingSettingsDoc(actor.wholesaler._id);
    if (req.body.status === 'active' && settings.contractRequiresLegalApproval && !c.signedAgreementId) {
      throw new AppError(403, 'Contract requires linked signed agreement before activation', 'LEGAL_APPROVAL_REQUIRED');
    }

    c.status = req.body.status;
    c.isActive = req.body.status === 'active';
    if (req.body.status === 'active') c.activatedAt = new Date();
    await c.save();

    await publishDomainEvent({
      eventType: c.status === 'active' ? 'CONTRACT_PRICE_ACTIVATED' : 'CONTRACT_PRICE_EXPIRED',
      aggregateType: 'ContractPrice',
      aggregateId: String(c._id),
      targetUserIds: [String(c.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), contractNumber: c.contractNumber, status: c.status },
    });

    return ok(res, c, `Contract status updated to ${c.status}`);
  })
);

// 8. Promotional Pricing (Integrated with Central B2BProductPromotion)
router.get(
  '/promotions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const items = await B2BProductPromotion.find({ wholesalerId: actor.wholesaler._id })
      .populate('productId', 'name sku mrpPaise wholesalePricePaise')
      .sort({ startsAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/promotions',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(120),
      productId: z.string(),
      discountType: z.enum(['fixed_price', 'flat', 'percentage']),
      promotionalPricePaise: z.number().int().positive().optional(),
      discountValue: z.number().int().min(0).default(0),
      minPurchaseQty: z.number().int().min(1).default(1),
      maxPurchaseQty: z.number().int().min(1).default(5000),
      totalPromoStock: z.number().int().min(1).default(500),
      eligibleRetailerIds: z.array(z.string()).default([]),
      startsAt: z.string(),
      endsAt: z.string(),
      saveAsDraft: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id }).lean();
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

    const startsAt = new Date(req.body.startsAt);
    const endsAt = new Date(req.body.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'Promotion end date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (req.body.maxPurchaseQty < req.body.minPurchaseQty) {
      throw new AppError(400, 'Maximum purchase quantity cannot be lower than minimum purchase quantity', 'MAX_LT_MIN');
    }

    const baseWsPrice = product.wholesalePricePaise ?? product.sellingPricePaise;
    let promoPrice = req.body.promotionalPricePaise ?? baseWsPrice;
    if (req.body.discountType === 'flat') {
      promoPrice = Math.max(100, baseWsPrice - req.body.discountValue);
    } else if (req.body.discountType === 'percentage') {
      if (req.body.discountValue > 9000) throw new AppError(400, 'Percentage discount cannot exceed 90%', 'INVALID_DISCOUNT');
      promoPrice = Math.max(100, Math.round(baseWsPrice * (1 - req.body.discountValue / 10000)));
    }
    if (promoPrice > product.mrpPaise) {
      throw new AppError(400, 'Promotional price cannot exceed MRP', 'PROMO_EXCEEDS_MRP');
    }

    const validRetailers = req.body.eligibleRetailerIds.filter((id: string) => Types.ObjectId.isValid(id));
    const now = new Date();
    const lifecycle = req.body.saveAsDraft ? 'draft' : startsAt > now ? 'scheduled' : 'active';
    const code = generateRef('WSP');

    const promo = await B2BProductPromotion.create({
      code,
      name: req.body.name,
      productId: product._id,
      masterProductId: product.masterProductId,
      wholesalerId: w._id,
      eligibleRetailerIds: validRetailers,
      originalWholesalePricePaise: baseWsPrice,
      promotionalPricePaise: promoPrice,
      discountType: req.body.discountType,
      discountValue: req.body.discountValue,
      minPurchaseQty: req.body.minPurchaseQty,
      maxPurchaseQty: req.body.maxPurchaseQty,
      totalPromoStock: req.body.totalPromoStock,
      remainingPromoStock: req.body.totalPromoStock,
      startsAt,
      endsAt,
      lifecycleStatus: lifecycle,
      isActive: lifecycle === 'active',
      createdBy: actor.actorId,
    });

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'promotional',
      previousPricePaise: baseWsPrice,
      newPricePaise: promoPrice,
      promotionRef: code,
      effectiveFrom: startsAt,
      effectiveTo: endsAt,
      approvalStatus: lifecycle,
      reason: `Promotion "${req.body.name}" (${lifecycle})`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    if (lifecycle === 'active') {
      await publishDomainEvent({
        eventType: 'PROMOTION_PRICE_ACTIVATED',
        aggregateType: 'B2BProductPromotion',
        aggregateId: String(promo._id),
        targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
        payload: { wholesalerId: String(w._id), productId: String(product._id), promotionCode: code },
      });
    }

    return ok(res, promo, `Promotional pricing saved (${lifecycle})`, 201);
  })
);

router.patch(
  '/promotions/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ status: z.enum(['active', 'paused', 'cancelled']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const p = await B2BProductPromotion.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!p) throw new AppError(404, 'Promotion not found', 'NOT_FOUND');

    p.lifecycleStatus = req.body.status;
    p.isActive = req.body.status === 'active';
    await p.save();

    await publishDomainEvent({
      eventType: p.isActive ? 'PROMOTION_PRICE_ACTIVATED' : 'PROMOTION_PRICE_EXPIRED',
      aggregateType: 'B2BProductPromotion',
      aggregateId: String(p._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper'],
      payload: { wholesalerId: String(actor.wholesaler._id), productId: String(p.productId), status: p.lifecycleStatus },
    });

    return ok(res, p, `Promotion ${req.body.status}`);
  })
);

// 9. Bulk Discount Rules (Integrated with Central BulkDiscountRule)
router.get(
  '/bulk-discounts',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles();
    const items = await BulkDiscountRule.find({ eligibleWholesalerIds: actor.wholesaler._id })
      .populate('productId', 'name sku wholesalePricePaise')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/bulk-discounts',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(120),
      scope: z.enum(['product', 'all_wholesale']).default('product'),
      productId: z.string().optional(),
      eligibleRetailerIds: z.array(z.string()).default([]),
      slabs: z
        .array(
          z.object({
            minQty: z.number().int().min(1),
            maxQty: z.number().int().positive().nullable().optional(),
            discountType: z.enum(['percentage', 'flat']),
            discountValue: z.number().int().min(1),
            maxDiscountPaise: z.number().int().positive().optional(),
          })
        )
        .min(1),
      startsAt: z.string(),
      endsAt: z.string(),
      stackable: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const startsAt = new Date(req.body.startsAt);
    const endsAt = new Date(req.body.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'Bulk discount end date must be after start date', 'INVALID_DATE_RANGE');
    }

    if (req.body.scope === 'product' && req.body.productId) {
      const owned = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id }).lean();
      if (!owned) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');
    }

    // Validate threshold ranges do not overlap & percentages <= 80%
    validateQuantitySlabs(
      req.body.slabs.map((s: { minQty: number; maxQty?: number | null; discountValue: number }) => ({
        minQty: s.minQty,
        maxQty: s.maxQty,
        pricePaise: s.discountValue,
      }))
    );
    for (const s of req.body.slabs as Array<{ discountType: string; discountValue: number }>) {
      if (s.discountType === 'percentage' && s.discountValue > 8000) {
        throw new AppError(400, 'Percentage bulk discount cannot exceed 80%', 'INVALID_DISCOUNT');
      }
    }

    const now = new Date();
    const lifecycle = startsAt > now ? 'scheduled' : 'active';
    const validRetailers = req.body.eligibleRetailerIds.filter((id: string) => Types.ObjectId.isValid(id));
    const rule = await BulkDiscountRule.create({
      code: generateRef('BLK'),
      name: req.body.name,
      scope: req.body.scope,
      productId: req.body.productId || undefined,
      eligibleWholesalerIds: [w._id],
      eligibleRetailerIds: validRetailers,
      slabs: req.body.slabs.map((s: { minQty: number; maxQty?: number | null; discountType: 'percentage' | 'flat'; discountValue: number; maxDiscountPaise?: number }) => ({
        minQty: s.minQty,
        maxQty: s.maxQty ?? undefined,
        discountType: s.discountType,
        discountValue: s.discountValue,
        maxDiscountPaise: s.maxDiscountPaise,
      })),
      startsAt,
      endsAt,
      stackable: req.body.stackable,
      lifecycleStatus: lifecycle,
      isActive: lifecycle === 'active',
      createdBy: actor.actorId,
    });

    await publishDomainEvent({
      eventType: 'BULK_DISCOUNT_UPDATED',
      aggregateType: 'BulkDiscountRule',
      aggregateId: String(rule._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(w._id), ruleId: String(rule._id), code: rule.code },
    });

    return ok(res, rule, `Bulk discount rule created (${lifecycle})`, 201);
  })
);

router.patch(
  '/bulk-discounts/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ isActive: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const rule = await BulkDiscountRule.findOneAndUpdate(
      { _id: req.params.id, eligibleWholesalerIds: actor.wholesaler._id },
      { $set: { isActive: req.body.isActive, lifecycleStatus: req.body.isActive ? 'active' : 'paused' } },
      { new: true }
    );
    if (!rule) throw new AppError(404, 'Bulk discount rule not found', 'NOT_FOUND');
    await publishDomainEvent({
      eventType: 'BULK_DISCOUNT_UPDATED',
      aggregateType: 'BulkDiscountRule',
      aggregateId: String(rule._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper'],
      payload: { wholesalerId: String(actor.wholesaler._id), ruleId: String(rule._id), isActive: rule.isActive },
    });
    return ok(res, rule, 'Bulk discount status updated');
  })
);

// 10. Scheduled Prices (List, Schedule Future Rule, Explicit Sync, Cancel)
router.get(
  '/scheduled',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncScheduledPricingLifecycles(true);
    const items = await WholesalePriceSchedule.find({ wholesalerId: actor.wholesaler._id })
      .populate('productId', 'name sku mrpPaise wholesalePricePaise')
      .populate('retailerId', 'fullName mobile')
      .sort({ startsAt: 1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/scheduled',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string(),
      variantId: z.string().optional(),
      retailerId: z.string().optional(),
      title: z.string().trim().min(2).max(120),
      scheduleType: z.enum(['scheduled', 'promotional', 'retailer_specific', 'contract']).default('scheduled'),
      pricePaise: z.number().int().positive(),
      minQty: z.number().int().min(1).default(1),
      startsAt: z.string(),
      endsAt: z.string(),
      timezone: z.string().default('Asia/Kolkata'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: w._id }).lean();
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

    const startsAt = new Date(req.body.startsAt);
    const endsAt = new Date(req.body.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError(400, 'Schedule end date must be after start date', 'INVALID_DATE_RANGE');
    }
    if (req.body.pricePaise > product.mrpPaise) {
      throw new AppError(400, 'Scheduled price cannot exceed MRP', 'PRICE_EXCEEDS_MRP');
    }

    const now = new Date();
    const initialStatus = startsAt <= now && endsAt > now ? 'active' : startsAt > now ? 'scheduled' : 'expired';
    const doc = await WholesalePriceSchedule.create({
      wholesalerId: w._id,
      productId: product._id,
      variantId: req.body.variantId || undefined,
      retailerId: req.body.retailerId || undefined,
      title: req.body.title,
      scheduleType: req.body.scheduleType,
      pricePaise: req.body.pricePaise,
      minQty: req.body.minQty,
      timezone: req.body.timezone,
      startsAt,
      endsAt,
      status: initialStatus,
      isActive: initialStatus !== 'expired',
      createdBy: actor.actorId,
    });

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'scheduled',
      previousPricePaise: product.wholesalePricePaise ?? product.sellingPricePaise,
      newPricePaise: req.body.pricePaise,
      effectiveFrom: startsAt,
      effectiveTo: endsAt,
      approvalStatus: initialStatus,
      reason: `Scheduled "${req.body.title}"`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    return ok(res, doc, `Scheduled price saved (${initialStatus})`, 201);
  })
);

router.patch(
  '/scheduled/:id/cancel',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const doc = await WholesalePriceSchedule.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      { $set: { status: 'cancelled', isActive: false } },
      { new: true }
    );
    if (!doc) throw new AppError(404, 'Scheduled price not found', 'NOT_FOUND');
    return ok(res, doc, 'Scheduled price change cancelled');
  })
);

// 11. Single Product Complete Pricing Profile & Default Price Update
router.get(
  '/:productId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const pId = String(req.params.productId || '');
    if (!Types.ObjectId.isValid(pId)) throw new AppError(400, 'Invalid productId', 'INVALID_ID');
    await syncScheduledPricingLifecycles();

    const product = await Product.findOne({ _id: pId, sellerType: 'wholesaler', sellerId: actor.wholesaler._id }).lean();
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'NOT_FOUND');

    const [slabs, retailerPrices, contracts, promos, bulkRules, schedules, history] = await Promise.all([
      QuantityPriceSlab.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ minQty: 1 }).lean(),
      WholesalerRetailerPrice.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).populate('buyerId', 'fullName mobile').lean(),
      ContractPrice.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).populate('buyerId', 'fullName mobile').lean(),
      B2BProductPromotion.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).lean(),
      BulkDiscountRule.find({ eligibleWholesalerIds: actor.wholesaler._id, productId: product._id }).lean(),
      WholesalePriceSchedule.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ startsAt: -1 }).lean(),
      WholesalePriceHistory.find({ wholesalerId: actor.wholesaler._id, productId: product._id }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    return ok(res, { product, slabs, retailerPrices, contracts, promos, bulkRules, schedules, history });
  })
);

router.put(
  '/:productId/default',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      wholesalePricePaise: z.number().int().positive(),
      bulkPricePaise: z.number().int().positive().nullable().optional(),
      mrpPaise: z.number().int().positive().optional(),
      reason: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'NOT_FOUND');

    const prevWs = product.wholesalePricePaise ?? product.sellingPricePaise;
    const nextMrp = req.body.mrpPaise ?? product.mrpPaise;
    if (req.body.wholesalePricePaise > nextMrp) {
      throw new AppError(400, 'Wholesale selling price cannot exceed MRP', 'PRICE_EXCEEDS_MRP');
    }

    product.mrpPaise = nextMrp;
    product.wholesalePricePaise = req.body.wholesalePricePaise;
    product.sellingPricePaise = req.body.wholesalePricePaise;
    if (req.body.bulkPricePaise === null) product.bulkPricePaise = undefined;
    else if (typeof req.body.bulkPricePaise === 'number') product.bulkPricePaise = req.body.bulkPricePaise;
    await product.save();

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'wholesale',
      previousPricePaise: prevWs,
      newPricePaise: req.body.wholesalePricePaise,
      reason: req.body.reason || 'Default wholesale price updated',
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALE_PRICE_UPDATED',
      resourceType: 'Product',
      resourceId: String(product._id),
      details: { previousPricePaise: prevWs, newPricePaise: req.body.wholesalePricePaise },
      req,
    });

    await publishDomainEvent({
      eventType: 'WHOLESALE_PRICE_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(w._id), productId: String(product._id), wholesalePricePaise: req.body.wholesalePricePaise },
    });

    return ok(res, product, 'Default wholesale price updated and synchronized');
  })
);

export default router;
