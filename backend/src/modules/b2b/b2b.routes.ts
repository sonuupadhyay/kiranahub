import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, optionalAuth, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { BUSINESS_CATEGORIES, BusinessProfile, Wholesaler } from '../../models/Business.js';
import { User, UserRole } from '../../models/User.js';
import { Category, ContractPrice, Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { Delivery, Order, PurchaseOrder, Quotation, RFQ } from '../../models/Orders.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  Payment,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { SystemSetting } from '../../models/Platform.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { applyBps, calculateGstPaise } from '../../utils/money.js';
import { generateRef } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { calculateOrderCommission } from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { assertRetailerEligibleForWholesaler } from '../../services/retailerCrmService.js';
import { resolveAuthoritativeWholesaleQuote } from '../../services/wholesalePricingEngine.js';
import { commitReservedStockAtomic, releaseInventoryAtomic, reserveInventoryAtomic } from '../orders/b2c.routes.js';
import { Types } from 'mongoose';

const router = Router();

/**
 * Resolves the exact unit price for a B2B buyer and quantity, checking:
 * 1. Authorized buyer-specific ContractPrice (highest priority if active & valid)
 * 2. QuantityPriceSlab matching quantity
 * 3. BulkPrice (if qty >= 2 * moq and bulkPricePaise exists)
 * 4. WholesalePrice
 */
export async function resolveWholesaleUnitPrice(params: {
  product: {
    _id: Types.ObjectId;
    categoryId?: Types.ObjectId;
    sellerId: Types.ObjectId;
    wholesalePricePaise?: number;
    bulkPricePaise?: number;
    sellingPricePaise: number;
    mrpPaise?: number;
    moq: number;
  };
  buyerId?: Types.ObjectId;
  quantity: number;
}) {
  const quote = await resolveAuthoritativeWholesaleQuote({
    product: {
      _id: params.product._id,
      categoryId: params.product.categoryId || params.product.sellerId,
      sellerId: params.product.sellerId,
      wholesalePricePaise: params.product.wholesalePricePaise,
      bulkPricePaise: params.product.bulkPricePaise,
      sellingPricePaise: params.product.sellingPricePaise,
      mrpPaise: params.product.mrpPaise ?? params.product.sellingPricePaise,
      moq: params.product.moq,
      gstBps: 0,
    },
    buyerId: params.buyerId,
    quantity: params.quantity,
    includePromoAndBulkRules: true,
  });

  const tier =
    quote.appliedPricingTier === 'contract'
      ? 'contract_price'
      : quote.currentSlab
      ? `slab_${quote.currentSlab.minQty}+`
      : quote.appliedPricingTier;

  return {
    unitPricePaise: quote.finalUnitPricePaise,
    tier,
  };
}

// ---------- PUBLIC B2B DISCOVERY ----------
router.get(
  '/wholesalers',
  asyncHandler(async (req, res) => {
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;
    const category = req.query.category ? String(req.query.category).trim() : undefined;
    const filter: Record<string, unknown> = {
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (pincode) filter.serviceablePincodes = pincode;
    if (category) filter.category = category;
    const list = await Wholesaler.find(filter).sort({ isFeatured: -1, ratingAvg: -1 }).lean();
    return ok(res, list);
  })
);

router.get(
  '/wholesalers/:idOrSlug',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const key = String(req.params.idOrSlug);
    const isId = /^[0-9a-fA-F]{24}$/.test(key);
    const wholesaler = await Wholesaler.findOne(isId ? { _id: key } : { slug: key }).lean();
    if (!wholesaler) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const products = await Product.find({ sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true })
      .populate('categoryId', 'name slug')
      .lean();
    const productIds = products.map((p) => p._id);
    const [slabs, inventories, contracts] = await Promise.all([
      QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean(),
      Inventory.find({ sellerId: wholesaler._id }).lean(),
      req.user
        ? ContractPrice.find({ wholesalerId: wholesaler._id, buyerId: req.user._id, isActive: true }).lean()
        : Promise.resolve([]),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const contractMap = new Map(contracts.map((c) => [String(c.productId), c]));

    const enriched = products.map((p) => ({
      ...p,
      availableStock: invMap.get(String(p._id))?.availableStock ?? 0,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      // Only expose contract price to that exact authorized buyer
      myContractPricePaise: contractMap.get(String(p._id))?.contractPricePaise ?? null,
    }));

    return ok(res, { wholesaler, products: enriched });
  })
);

router.get(
  '/compare',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const qty = Math.max(1, Number(req.query.qty) || 10);
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : undefined;

    const prodFilter: Record<string, unknown> = {
      sellerType: 'wholesaler',
      isActive: true,
    };
    if (q) prodFilter.name = { $regex: q, $options: 'i' };

    const products = await Product.find(prodFilter).sort({ createdAt: -1 }).limit(q ? 40 : 16).lean();

    const wholesalerIds = [...new Set(products.map((p) => String(p.sellerId)))];
    const wsQuery: Record<string, unknown> = {
      _id: { $in: wholesalerIds },
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (pincode) {
      wsQuery.serviceablePincodes = pincode;
    }
    const wholesalers = await Wholesaler.find(wsQuery).lean();
    const wMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    const comparisons = [];
    for (const p of products) {
      const w = wMap.get(String(p.sellerId));
      if (!w) continue;
      const resolved = await resolveWholesaleUnitPrice({ product: p, buyerId: req.user?._id, quantity: qty });
      const slabs = await QuantityPriceSlab.find({ productId: p._id }).sort({ minQty: 1 }).lean();
      comparisons.push({
        productId: p._id,
        productName: p.name,
        brand: p.brand,
        packSize: p.packSize,
        moq: p.moq,
        wholesalerId: w._id,
        wholesalerName: w.companyName,
        wholesalerCategory: w.category,
        ratingAvg: w.ratingAvg,
        deliveryChargePaise: w.deliveryChargePaise,
        dispatchTimeHours: w.dispatchTimeHours,
        supplierCreditEnabled: w.supplierCreditEnabled,
        unitPriceForQtyPaise: resolved.unitPricePaise,
        appliedTier: resolved.tier,
        slabs,
      });
    }
    comparisons.sort((a, b) => a.unitPriceForQtyPaise - b.unitPriceForQtyPaise);
    return ok(res, comparisons);
  })
);

// ---------- BUSINESS BUYER REGISTRATION & PROFILE ----------
router.post(
  '/business-buyer/register',
  authenticate,
  validate(
    z.object({
      businessName: z.string().min(2).max(150),
      ownerName: z.string().min(2).max(120),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      businessType: z.enum(BUSINESS_CATEGORIES),
      businessAddress: z.string().min(5),
      pincode: z.string().regex(/^\d{6}$/),
      city: z.string().default('Bhopal'),
      state: z.string().default('Madhya Pradesh'),
      gstin: z.string().optional(),
      registrationNumber: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const profile = await BusinessProfile.findOneAndUpdate(
      { userId: req.user!._id },
      { userId: req.user!._id, ...req.body, verificationStatus: 'pending' },
      { upsert: true, new: true }
    );
    if (!req.user!.roles.includes('business_buyer')) {
      req.user!.roles.push('business_buyer');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'business_buyer' },
      { userId: req.user!._id, role: 'business_buyer', approvalStatus: 'pending' },
      { upsert: true }
    );
    return ok(res, profile, 'Business buyer profile submitted for verification', 201);
  })
);

router.get(
  '/business-buyer/profile',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const profile = await BusinessProfile.findOne({ userId: req.user!._id });
    return ok(res, profile);
  })
);

// ---------- WHOLESALER REGISTRATION ----------
router.post(
  '/wholesaler/register',
  authenticate,
  validate(
    z.object({
      companyName: z.string().min(2).max(150),
      category: z.string().min(2),
      description: z.string().default(''),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      gstin: z.string().optional(),
      address: z.string().min(5),
      pincode: z.string().regex(/^\d{6}$/),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      minOrderPaise: z.number().int().min(0).default(250000),
      dispatchTimeHours: z.number().int().min(1).default(24),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await Wholesaler.findOne({ ownerId: req.user!._id });
    if (existing) throw new AppError(409, 'Wholesaler profile already exists', 'WHOLESALER_EXISTS');
    const slug = `${req.body.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const wholesaler = await Wholesaler.create({
      ownerId: req.user!._id,
      slug,
      ...req.body,
      approvalStatus: 'pending',
    });
    if (!req.user!.roles.includes('wholesaler')) {
      req.user!.roles.push('wholesaler');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'wholesaler' },
      { userId: req.user!._id, role: 'wholesaler', approvalStatus: 'pending' },
      { upsert: true }
    );
    return ok(res, wholesaler, 'Wholesaler registered and pending Admin approval', 201);
  })
);

// ---------- B2B BULK ORDER CHECKOUT ----------
router.post(
  '/orders/checkout',
  authenticate,
  validate(
    z.object({
      wholesalerId: z.string(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).min(1),
      paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'supplier_credit', 'lender_financing']),
      fulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup']).default('wholesaler_delivery'),
      deliveryAddress: z.object({
        recipientName: z.string().min(2),
        mobile: z.string().regex(/^[6-9]\d{9}$/),
        line1: z.string().min(3),
        pincode: z.string().regex(/^\d{6}$/),
        city: z.string().default('Bhopal'),
        state: z.string().default('Madhya Pradesh'),
      }),
      lenderApplicationId: z.string().optional(),
      idempotencyKey: z.string().min(8),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const existing = await Order.findOne({ idempotencyKey: body.idempotencyKey, buyerId: req.user!._id });
    if (existing) return ok(res, { order: existing, idempotentReplay: true }, 'B2B order already placed');

    const wholesaler = await Wholesaler.findById(body.wholesalerId);
    if (!wholesaler || wholesaler.approvalStatus !== 'approved') {
      throw new AppError(404, 'Wholesaler unavailable', 'WHOLESALER_UNAVAILABLE');
    }
    await assertRetailerEligibleForWholesaler({
      wholesalerId: wholesaler._id,
      buyerId: req.user!._id,
      companyName: wholesaler.companyName,
      requireRetailerApproval: wholesaler.requireRetailerApproval,
    });

    const locSvc = await checkLocationServiceability({
      pincode: body.deliveryAddress.pincode,
      portal: 'b2b',
      fulfillmentType: body.fulfillmentType,
    });
    if (!locSvc.isServiceable) {
      throw new AppError(
        400,
        `B2B delivery is currently unavailable for PIN ${body.deliveryAddress.pincode} (${locSvc.reason || 'UNAVAILABLE'})`,
        locSvc.reason || 'PINCODE_NOT_SERVICEABLE'
      );
    }

    const orderNumber = generateRef('B2B');
    let subtotalPaise = 0;
    let taxPaise = 0;
    const lines = [];
    const reserved: { productId: Types.ObjectId; qty: number }[] = [];

    try {
      for (const item of body.items) {
        const prod = await Product.findOne({ _id: item.productId, sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true });
        if (!prod) throw new AppError(404, 'Wholesale product not found', 'NOT_FOUND');
        if (item.quantity < prod.moq) {
          throw new AppError(400, `Minimum order quantity (MOQ) for ${prod.name} is ${prod.moq}`, 'MOQ_NOT_MET');
        }
        if (typeof prod.maxOrderQty === 'number' && item.quantity > prod.maxOrderQty) {
          throw new AppError(400, `Maximum order quantity for ${prod.name} is ${prod.maxOrderQty}`, 'MAX_QTY_EXCEEDED');
        }
        if (prod.hasExpiry && prod.expiryDate && new Date(prod.expiryDate).getTime() <= Date.now()) {
          throw new AppError(400, `${prod.name} batch has expired and cannot be ordered`, 'PRODUCT_EXPIRED');
        }

        await reserveInventoryAtomic({
          sellerId: wholesaler._id,
          productId: prod._id,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrder',
          referenceId: orderNumber,
        });
        reserved.push({ productId: prod._id, qty: item.quantity });

        const resolved = await resolveWholesaleUnitPrice({
          product: prod,
          buyerId: req.user!._id,
          quantity: item.quantity,
        });
        const base = resolved.unitPricePaise * item.quantity;
        const tax = calculateGstPaise(base, prod.gstBps);
        subtotalPaise += base;
        taxPaise += tax;

        lines.push({
          productId: prod._id,
          name: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          packSize: prod.packSize,
          quantity: item.quantity,
          unitPricePaise: resolved.unitPricePaise,
          gstBps: prod.gstBps,
          taxPaise: tax,
          lineTotalPaise: base + tax,
          appliedPricingTier: resolved.tier,
        });
      }

      if (subtotalPaise < wholesaler.minOrderPaise) {
        throw new AppError(
          400,
          `Wholesaler minimum order is ₹${(wholesaler.minOrderPaise / 100).toFixed(2)}`,
          'MIN_ORDER_NOT_MET'
        );
      }

      const deliveryFeePaise =
        body.fulfillmentType === 'buyer_pickup' || subtotalPaise >= wholesaler.freeDeliveryAbovePaise
          ? 0
          : wholesaler.deliveryChargePaise;
      const comm = await calculateOrderCommission({
        channel: 'b2b',
        sellerId: wholesaler._id,
        orderNumber,
        grossOrderPaise: subtotalPaise,
        discountPaise: 0,
        taxPaise,
        deliveryChargesPaise: deliveryFeePaise,
      });
      const platformFeePaise = comm.platformFeePaise;
      const totalPaise = subtotalPaise + taxPaise + deliveryFeePaise;
      const sellerPayablePaise = comm.sellerPayablePaise;

      let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';

      if (body.paymentMode === 'supplier_credit') {
        const acct = await SupplierCreditAccount.findOne({ wholesalerId: wholesaler._id, buyerId: req.user!._id });
        if (!acct || acct.status !== 'active') {
          throw new AppError(403, 'Approved Supplier Credit account required with this wholesaler', 'SUPPLIER_CREDIT_REQUIRED');
        }
        if (acct.outstandingPaise + totalPaise > acct.creditLimitPaise) {
          throw new AppError(400, 'Supplier credit limit exceeded', 'CREDIT_LIMIT_EXCEEDED');
        }
        const before = acct.outstandingPaise;
        acct.outstandingPaise += totalPaise;
        acct.nextDueDate = new Date(Date.now() + acct.durationDays * 86400000);
        await acct.save();

        const txnRef = generateRef('SUP');
        await SupplierCreditTransaction.create({
          transactionRef: txnRef,
          accountId: acct._id,
          wholesalerId: wholesaler._id,
          buyerId: req.user!._id,
          type: 'credit_sale',
          amountPaise: totalPaise,
          balanceBeforePaise: before,
          balanceAfterPaise: acct.outstandingPaise,
          dueDate: acct.nextDueDate,
          notes: `B2B supplier credit order ${orderNumber}`,
          createdBy: req.user!._id,
        });
        await FinancialLedgerEntry.create({
          entryRef: generateRef('LDG'),
          domain: 'supplier_credit',
          accountId: String(acct._id),
          debitPaise: totalPaise,
          creditPaise: 0,
          referenceType: 'B2BOrder',
          referenceId: orderNumber,
          description: `Supplier credit sale ${orderNumber}`,
        });
        paymentStatus = 'authorized';
      } else if (body.paymentMode === 'lender_financing') {
        if (!body.lenderApplicationId) throw new AppError(400, 'Lender application ID required', 'LENDER_APP_REQUIRED');
        const loan = await LenderApplication.findOne({
          _id: body.lenderApplicationId,
          applicantId: req.user!._id,
          lendingType: 'b2b_business',
          status: { $in: ['approved', 'disbursed'] },
        });
        if (!loan || loan.approvedLimitPaise < totalPaise) {
          throw new AppError(400, 'Approved business lender financing insufficient', 'LENDER_NOT_APPROVED');
        }
        paymentStatus = loan.status === 'disbursed' ? 'paid' : 'authorized';
      }

      const order = await Order.create({
        orderNumber,
        orderType: 'b2b',
        buyerId: req.user!._id,
        sellerType: 'wholesaler',
        sellerId: wholesaler._id,
        items: lines,
        status: 'pending',
        statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: 'Bulk B2B order placed' }],
        paymentMode: body.paymentMode,
        paymentStatus,
        fulfillmentType: body.fulfillmentType,
        deliveryAddress: body.deliveryAddress,
        deliveryZoneSnapshot: locSvc.zone
          ? {
              zoneCode: locSvc.zone.code,
              zoneName: locSvc.zone.name,
              deliveryChargePaise: deliveryFeePaise,
              estimatedDeliveryMins: locSvc.zone.estimatedDeliveryMins,
            }
          : undefined,
        subtotalPaise,
        taxPaise,
        deliveryFeePaise,
        platformFeePaise,
        sellerPayablePaise,
        totalPaise,
        idempotencyKey: body.idempotencyKey,
      });

      await Delivery.create({
        deliveryRef: generateRef('DLV-B2B'),
        orderId: order._id,
        orderType: 'b2b',
        sellerId: wholesaler._id,
        buyerId: req.user!._id,
        status: 'unassigned',
        pickupAddress: `${wholesaler.companyName}, ${wholesaler.address}`,
        dropAddress: `${body.deliveryAddress.line1}, ${body.deliveryAddress.city} - ${body.deliveryAddress.pincode}`,
        pincode: body.deliveryAddress.pincode,
        zoneCode: locSvc.zone?.code,
        zoneName: locSvc.zone?.name,
        deliveryChargePaise: deliveryFeePaise,
        partnerEarningPaise: Math.max(10000, Math.round(deliveryFeePaise * 0.7)),
        timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'B2B shipment queued' }],
      });

      let paymentAction = null;
      if (['upi', 'card', 'netbanking', 'gateway'].includes(body.paymentMode)) {
        const paymentRef = generateRef('PAY');
        const gw = await paymentGatewayAdapter.initiateGatewayOrder({ paymentRef, amountPaise: totalPaise, orderNumber });
        await Payment.create({
          paymentRef,
          idempotencyKey: `pay_${body.idempotencyKey}`,
          orderId: order._id,
          payerId: req.user!._id,
          mode: body.paymentMode,
          amountPaise: totalPaise,
          status: 'pending',
          gatewayOrderId: gw.gatewayOrderId,
          isSandbox: gw.isSandbox,
        });
        paymentAction = { paymentRef, gateway: gw };
      }

      await notificationAdapter.notify({
        userId: wholesaler.ownerId,
        event: 'NEW_B2B_ORDER',
        title: `New Bulk Order ${orderNumber}`,
        message: `Received B2B order worth ₹${(totalPaise / 100).toFixed(2)}`,
      });

      await publishDomainEvent({
        eventType: 'ORDER_CREATED',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber, orderType: 'b2b', totalPaise, sellerId: String(wholesaler._id) },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
      });

      await publishDomainEvent({
        eventType: 'b2b_order.created',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber, orderType: 'b2b', totalPaise, wholesalerId: String(wholesaler._id), status: order.status },
        targetRoles: ['super_admin', 'operations_manager'],
        targetUserIds: [String(req.user!._id), String(wholesaler.ownerId)],
      }).catch(() => {});

      return ok(res, { order, paymentAction }, 'Bulk order placed successfully', 201);
    } catch (err) {
      for (const r of reserved) {
        await releaseInventoryAtomic({
          sellerId: wholesaler._id,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'B2BOrderRollback',
          referenceId: orderNumber,
        });
      }
      throw err;
    }
  })
);

// Buyer confirms goods receipt or reports short/damaged items
router.post(
  '/orders/:id/goods-receipt',
  authenticate,
  validate(
    z.object({
      shortQtyNotes: z.string().optional(),
      damagedNotes: z.string().optional(),
      requestReplacement: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');
    const hasIssue = Boolean(req.body.shortQtyNotes || req.body.damagedNotes);
    order.goodsReceipt = {
      confirmedAt: new Date(),
      shortQtyNotes: req.body.shortQtyNotes,
      damagedNotes: req.body.damagedNotes,
      claimStatus: hasIssue ? 'reported' : 'none',
    };
    await order.save();
    return ok(res, order, hasIssue ? 'Goods receipt & claim recorded' : 'Goods receipt confirmed');
  })
);

// Buyer approves/rejects wholesaler-proposed order modification (never silently modified!)
router.post(
  '/orders/:id/approve-modification',
  authenticate,
  validate(z.object({ approve: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id, orderType: 'b2b' });
    if (!order || !order.pendingModification) {
      throw new AppError(404, 'No pending modification found', 'NOT_FOUND');
    }
    order.pendingModification.buyerApproved = req.body.approve;
    if (req.body.approve) {
      let subtotal = 0;
      let tax = 0;
      for (const modItem of order.pendingModification.proposedItems) {
        const existing = order.items.find((i) => String(i.productId) === String(modItem.productId));
        if (existing) {
          existing.quantity = modItem.quantity;
          existing.unitPricePaise = modItem.unitPricePaise;
          const base = modItem.quantity * modItem.unitPricePaise;
          existing.taxPaise = calculateGstPaise(base, existing.gstBps);
          existing.lineTotalPaise = base + existing.taxPaise;
          subtotal += base;
          tax += existing.taxPaise;
        }
      }
      order.subtotalPaise = subtotal;
      order.taxPaise = tax;
      order.totalPaise = subtotal + tax + order.deliveryFeePaise;
      order.sellerPayablePaise = order.totalPaise - order.platformFeePaise;
    }
    await order.save();
    return ok(res, order, req.body.approve ? 'Modification approved by buyer' : 'Modification declined');
  })
);

// ---------- RFQ & NEGOTIATION MODULE ----------
router.get(
  '/rfqs',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const scope = String(req.query.scope || 'buyer');
    const filter = scope === 'marketplace' ? { status: { $in: ['open', 'quoted'] } } : { buyerId: req.user!._id };
    const rfqs = await RFQ.find(filter).sort({ createdAt: -1 }).lean();
    const rfqIds = rfqs.map((r) => r._id);
    const quotations = await Quotation.find({ rfqId: { $in: rfqIds } })
      .populate('wholesalerId', 'companyName ratingAvg city')
      .sort({ offeredPricePerUnitPaise: 1 })
      .lean();

    const enriched = rfqs.map((r) => ({
      ...r,
      quotations: quotations.filter((q) => String(q.rfqId) === String(r._id)),
    }));
    return ok(res, enriched);
  })
);

router.post(
  '/rfqs',
  authenticate,
  validate(
    z.object({
      productName: z.string().min(2),
      productId: z.string().optional(),
      requiredQuantity: z.number().int().min(1),
      unit: z.string().default('bag'),
      requiredDeliveryDate: z.string(),
      deliveryPincode: z.string().regex(/^\d{6}$/),
      deliveryLocation: z.string().min(3),
      expectedPricePaise: z.number().int().positive(),
      specialInstructions: z.string().optional(),
      specification: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rfq = await RFQ.create({
      rfqNumber: generateRef('RFQ'),
      buyerId: req.user!._id,
      ...req.body,
      requiredDeliveryDate: new Date(req.body.requiredDeliveryDate),
    });

    await publishDomainEvent({
      eventType: 'RFQ_CREATED',
      aggregateType: 'RFQ',
      aggregateId: String(rfq._id),
      targetRoles: ['wholesaler', 'super_admin', 'admin', 'operations_manager'],
      payload: { rfqId: String(rfq._id), rfqNumber: rfq.rfqNumber, productName: rfq.productName },
    });

    return ok(res, rfq, 'RFQ published to wholesalers', 201);
  })
);

router.post(
  '/quotations/:id/respond',
  authenticate,
  validate(
    z.object({
      action: z.enum(['accept', 'reject', 'request_revision']),
      message: z.string().optional(),
      targetPricePaise: z.number().int().positive().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) throw new AppError(404, 'Quotation not found', 'NOT_FOUND');
    const rfq = await RFQ.findOne({ _id: quotation.rfqId, buyerId: req.user!._id });
    if (!rfq) throw new AppError(403, 'Only the RFQ owner can respond', 'FORBIDDEN');

    quotation.negotiationHistory.push({
      actorId: req.user!._id,
      actorRole: 'buyer',
      message: req.body.message || `Buyer chose: ${req.body.action}`,
      proposedPricePaise: req.body.targetPricePaise,
      timestamp: new Date(),
    });

    if (req.body.action === 'accept') {
      quotation.status = 'accepted';
      rfq.status = 'accepted';
      await rfq.save();
      await quotation.save();

      const po = await PurchaseOrder.create({
        poNumber: generateRef('PO'),
        buyerId: req.user!._id,
        wholesalerId: quotation.wholesalerId,
        rfqId: rfq._id,
        quotationId: quotation._id,
        items: [
          {
            productId: rfq.productId,
            productName: rfq.productName,
            quantity: rfq.requiredQuantity,
            unit: rfq.unit,
            unitPricePaise: quotation.offeredPricePerUnitPaise,
            lineTotalPaise: quotation.totalOfferedPaise,
          },
        ],
        deliveryChargePaise: quotation.deliveryChargePaise,
        totalPaise: quotation.totalOfferedPaise + quotation.deliveryChargePaise,
        paymentTerms: quotation.paymentTerms,
        status: 'draft',
      });

      await publishDomainEvent({
        eventType: 'QUOTATION_ACCEPTED',
        aggregateType: 'PurchaseOrder',
        aggregateId: String(po._id),
        targetRoles: ['wholesaler', 'super_admin', 'admin', 'operations_manager'],
        payload: { poNumber: po.poNumber, rfqId: String(rfq._id), quotationId: String(quotation._id) },
      });

      return ok(res, { quotation, purchaseOrder: po }, 'Quotation accepted and draft Purchase Order created');
    }

    quotation.status = req.body.action === 'reject' ? 'rejected' : 'revision_requested';
    await quotation.save();
    return ok(res, quotation, 'Quotation response recorded');
  })
);

router.get(
  '/purchase-orders',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pos = await PurchaseOrder.find({ buyerId: req.user!._id })
      .populate('wholesalerId', 'companyName city mobile')
      .sort({ createdAt: -1 });
    return ok(res, pos);
  })
);

// ---------- BUYER SUPPLIER CREDIT ENDPOINTS ----------
router.get(
  '/supplier-credit/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const accounts = await SupplierCreditAccount.find({ buyerId: req.user!._id })
      .populate('wholesalerId', 'companyName city mobile')
      .lean();
    const txns = await SupplierCreditTransaction.find({ buyerId: req.user!._id }).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { accounts, transactions: txns });
  })
);

router.post(
  '/supplier-credit/apply',
  authenticate,
  validate(z.object({ wholesalerId: z.string(), requestedLimitPaise: z.number().int().positive(), durationDays: z.number().int().default(30) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await SupplierCreditAccount.findOne({ wholesalerId: req.body.wholesalerId, buyerId: req.user!._id });
    if (existing) return ok(res, existing, 'Supplier credit application already exists');
    const acct = await SupplierCreditAccount.create({
      wholesalerId: req.body.wholesalerId,
      buyerId: req.user!._id,
      creditLimitPaise: req.body.requestedLimitPaise,
      durationDays: req.body.durationDays,
      status: 'pending',
    });
    return ok(res, acct, 'Supplier credit application submitted to wholesaler', 201);
  })
);

router.post(
  '/supplier-credit/:accountId/repay',
  authenticate,
  validate(z.object({ amountPaise: z.number().int().positive(), paymentMethod: z.string().default('upi'), paymentReference: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, buyerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding amount', 'OVERPAYMENT');
    }
    const before = acct.outstandingPaise;
    acct.outstandingPaise -= req.body.amountPaise;
    await acct.save();
    const txnRef = generateRef('SUP-RPY');
    const txn = await SupplierCreditTransaction.create({
      transactionRef: txnRef,
      accountId: acct._id,
      wholesalerId: acct.wholesalerId,
      buyerId: acct.buyerId,
      type: 'repayment',
      amountPaise: req.body.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('NEFT'),
      notes: 'Business buyer supplier credit repayment',
      createdBy: req.user!._id,
    });
    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.buyerId)],
      targetRoles: ['wholesaler', 'super_admin', 'admin', 'finance_manager'],
      payload: { accountId: String(acct._id), txnRef, amountPaise: req.body.amountPaise, outstandingPaise: acct.outstandingPaise },
    });
    return ok(res, { account: acct, transaction: txn }, 'Supplier credit repayment recorded');
  })
);

// ---------- WHOLESALER DASHBOARD PROTECTED ROUTES ----------
async function getMyWholesaler(userId: unknown) {
  const w = await Wholesaler.findOne({ $or: [{ ownerId: userId }, { staffIds: userId }] });
  if (!w) throw new AppError(404, 'Wholesaler profile not found', 'WHOLESALER_NOT_FOUND');
  if (w.approvalStatus !== 'approved') {
    throw new AppError(
      403,
      `Wholesaler account is ${w.approvalStatus.replace(/_/g, ' ')} and pending verification.`,
      'WHOLESALER_ACCOUNT_NOT_APPROVED'
    );
  }
  return w;
}

router.get(
  '/wholesaler/profile',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    return ok(res, w);
  })
);

router.get(
  '/wholesaler/products',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const products = await Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').lean();
    const productIds = products.map((p) => p._id);
    const [slabs, invs] = await Promise.all([
      QuantityPriceSlab.find({ productId: { $in: productIds } }).sort({ minQty: 1 }).lean(),
      Inventory.find({ sellerId: w._id }).lean(),
    ]);
    const invMap = new Map(invs.map((i) => [String(i.productId), i]));
    return ok(
      res,
      products.map((p) => ({
        ...p,
        inventory: invMap.get(String(p._id)) || null,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      }))
    );
  })
);

router.post(
  '/wholesaler/products',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      categoryId: z.string(),
      name: z.string().min(2),
      description: z.string().default(''),
      brand: z.string().min(1),
      sku: z.string().min(2),
      images: z.array(z.string()).default([]),
      unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton']).default('carton'),
      packSize: z.string().default('10 KG Bag'),
      cartonQuantity: z.number().int().min(1).default(10),
      mrpPaise: z.number().int().positive(),
      wholesalePricePaise: z.number().int().positive(),
      bulkPricePaise: z.number().int().positive().optional(),
      gstBps: z.number().int().min(0).default(500),
      moq: z.number().int().min(1).default(5),
      maxOrderQty: z.number().int().min(1).default(1000),
      initialStock: z.number().int().min(0).default(200),
      slabs: z
        .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().optional(), pricePaise: z.number().int().positive() }))
        .default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const cat = await Category.findById(req.body.categoryId);
    if (!cat) throw new AppError(404, 'Category not found');

    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const product = await Product.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      slug,
      ...req.body,
      sellingPricePaise: req.body.wholesalePricePaise,
    });

    await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      productId: product._id,
      totalStock: req.body.initialStock,
      reservedStock: 0,
      availableStock: req.body.initialStock,
      lowStockThreshold: 20,
    });

    if (req.body.slabs?.length) {
      await QuantityPriceSlab.insertMany(
        req.body.slabs.map((s: { minQty: number; maxQty?: number; pricePaise: number }) => ({
          productId: product._id,
          wholesalerId: w._id,
          ...s,
        }))
      );
    }
    return ok(res, product, 'Wholesale product created', 201);
  })
);

router.post(
  '/wholesaler/contract-prices',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      buyerMobile: z.string().regex(/^[6-9]\d{9}$/),
      productId: z.string(),
      contractPricePaise: z.number().int().positive(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const buyer = await User.findOne({ mobile: req.body.buyerMobile });
    if (!buyer) throw new AppError(404, 'Business buyer not found', 'NOT_FOUND');

    const cp = await ContractPrice.findOneAndUpdate(
      { wholesalerId: w._id, buyerId: buyer._id, productId: req.body.productId },
      { wholesalerId: w._id, buyerId: buyer._id, productId: req.body.productId, contractPricePaise: req.body.contractPricePaise, isActive: true },
      { upsert: true, new: true }
    );
    return ok(res, cp, 'Buyer-specific contract price saved', 201);
  })
);

router.get(
  '/wholesaler/orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id })
      .populate('buyerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, orders);
  })
);

router.patch(
  '/wholesaler/orders/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['accepted', 'rejected', 'confirmed', 'processing', 'packed', 'dispatched', 'delivered']),
      note: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const order = await Order.findOne({ _id: req.params.id, sellerId: w._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B Order not found', 'NOT_FOUND');

    if (req.body.status === 'rejected') {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrderRejection',
          referenceId: order.orderNumber,
        });
      }
      order.rejectionReason = req.body.note || 'Rejected by wholesaler';
    } else if (req.body.status === 'delivered' && order.status !== 'delivered') {
      for (const item of order.items) {
        await commitReservedStockAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrderDelivered',
          referenceId: order.orderNumber,
        });
      }
      await Delivery.updateOne({ orderId: order._id }, { status: 'delivered' });
    }

    order.status = req.body.status;
    order.statusHistory.push({
      status: req.body.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: req.body.note,
    });
    await order.save();
    return ok(res, order, 'B2B order updated');
  })
);

// Wholesaler submits quotation or revises quotation for an RFQ
router.post(
  '/wholesaler/rfqs/:rfqId/quote',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      offeredPricePerUnitPaise: z.number().int().positive(),
      deliveryChargePaise: z.number().int().min(0).default(0),
      paymentTerms: z.string().default('Advance or Approved Supplier Credit (30 days)'),
      validDays: z.number().int().min(1).max(60).default(7),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const rfq = await RFQ.findById(req.params.rfqId);
    if (!rfq) throw new AppError(404, 'RFQ not found', 'NOT_FOUND');

    const totalOfferedPaise = req.body.offeredPricePerUnitPaise * rfq.requiredQuantity;
    let quotation = await Quotation.findOne({ rfqId: rfq._id, wholesalerId: w._id });

    if (quotation) {
      if (quotation.status === 'accepted') throw new AppError(400, 'Quotation already accepted');
      quotation.offeredPricePerUnitPaise = req.body.offeredPricePerUnitPaise;
      quotation.totalOfferedPaise = totalOfferedPaise;
      quotation.deliveryChargePaise = req.body.deliveryChargePaise;
      quotation.paymentTerms = req.body.paymentTerms;
      quotation.status = 'revised';
      quotation.negotiationHistory.push({
        actorId: req.user!._id,
        actorRole: 'wholesaler',
        message: req.body.notes || `Revised quote to ₹${(req.body.offeredPricePerUnitPaise / 100).toFixed(2)}/unit`,
        proposedPricePaise: req.body.offeredPricePerUnitPaise,
        timestamp: new Date(),
      });
      await quotation.save();
    } else {
      quotation = await Quotation.create({
        quotationNumber: generateRef('QTN'),
        rfqId: rfq._id,
        wholesalerId: w._id,
        offeredPricePerUnitPaise: req.body.offeredPricePerUnitPaise,
        totalOfferedPaise,
        deliveryChargePaise: req.body.deliveryChargePaise,
        paymentTerms: req.body.paymentTerms,
        validUntil: new Date(Date.now() + req.body.validDays * 86400000),
        notes: req.body.notes,
        negotiationHistory: [
          {
            actorId: req.user!._id,
            actorRole: 'wholesaler',
            message: req.body.notes || `Initial quotation submitted at ₹${(req.body.offeredPricePerUnitPaise / 100).toFixed(2)}/unit`,
            proposedPricePaise: req.body.offeredPricePerUnitPaise,
            timestamp: new Date(),
          },
        ],
      });
      rfq.status = 'quoted';
      await rfq.save();
    }

    await publishDomainEvent({
      eventType: 'QUOTATION_SUBMITTED',
      aggregateType: 'Quotation',
      aggregateId: String(quotation._id),
      targetUserIds: [String(rfq.buyerId)],
      targetRoles: ['super_admin', 'admin'],
      payload: { rfqId: String(rfq._id), quotationNumber: quotation.quotationNumber, totalOfferedPaise },
    });

    return ok(res, quotation, 'Quotation submitted', 201);
  })
);

router.get(
  '/wholesaler/purchase-orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const pos = await PurchaseOrder.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 });
    return ok(res, pos);
  })
);

// Wholesaler Supplier Credit Management
router.get(
  '/wholesaler/supplier-credit',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const accounts = await SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').lean();
    const txns = await SupplierCreditTransaction.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { accounts, transactions: txns });
  })
);

router.patch(
  '/wholesaler/supplier-credit/:accountId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['active', 'rejected', 'blocked']),
      creditLimitPaise: z.number().int().min(0).optional(),
      durationDays: z.number().int().min(1).max(180).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await getMyWholesaler(req.user!._id);
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: w._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');

    acct.status = req.body.status;
    if (req.body.creditLimitPaise !== undefined) acct.creditLimitPaise = req.body.creditLimitPaise;
    if (req.body.durationDays !== undefined) acct.durationDays = req.body.durationDays;
    if (req.body.status === 'active') {
      acct.approvedBy = req.user!._id;
      acct.approvedAt = new Date();
    }
    await acct.save();
    return ok(res, acct, `Supplier credit ${req.body.status}`);
  })
);

export default router;
