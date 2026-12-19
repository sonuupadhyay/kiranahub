import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Session, User, UserRole } from '../../models/User.js';
import { BusinessProfile, DeliveryPartner, PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Category, Inventory, Product } from '../../models/Catalog.js';
import { B2BReturn, Delivery, Order } from '../../models/Orders.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderConfig,
  LenderTransaction,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
} from '../../models/Finance.js';
import { AuditLog, FAQ, SupportTicket } from '../../models/Platform.js';
import {
  AdminStaffAssignment,
  CommissionCalculationLog,
  CommissionRule,
  DomainEventOutbox,
} from '../../models/Enterprise.js';
import {
  AgreementTemplate,
  CatalogTaxonomy,
  LocationNode,
  PromotionCampaign,
  SignedAgreement,
} from '../../models/EnterpriseGovernance.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { encryptSensitive, generateRef } from '../../utils/crypto.js';
import { publishDomainEvent } from '../../services/events.js';

const router = Router();

// ─── 1. SECURITY: ACTIVE SESSIONS & STAFF ACTIVITY LOGS ──────────────────────────
router.get(
  '/security/sessions',
  requirePermission('audit.view'),
  asyncHandler(async (_req, res) => {
    const [sessions, recentLogins, failedAttempts] = await Promise.all([
      Session.find().populate('userId', 'fullName mobile activeRole lastLoginAt').sort({ createdAt: -1 }).limit(80).lean(),
      AuditLog.find({ action: { $in: ['USER_LOGIN', 'ADMIN_LOGIN', 'PASSWORD_RESET_OTP_VERIFIED', 'USER_LOGOUT'] } })
        .populate('actorId', 'fullName mobile activeRole')
        .sort({ createdAt: -1 })
        .limit(60)
        .lean(),
      User.find({ $or: [{ failedLoginAttempts: { $gt: 0 } }, { lockedUntil: { $gt: new Date() } }] })
        .select('fullName mobile activeRole failedLoginAttempts lockedUntil lastLoginAt')
        .lean(),
    ]);
    return ok(res, { sessions, recentLogins, failedAttempts });
  })
);

router.delete(
  '/security/sessions/:id',
  requirePermission('staff.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sess = await Session.findByIdAndUpdate(req.params.id, { revokedAt: new Date() }, { new: true });
    if (!sess) throw new AppError(404, 'Session not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'SESSION_REVOKED',
      resourceType: 'Session',
      resourceId: String(sess._id),
      req,
    });
    return ok(res, sess, 'Session revoked');
  })
);

router.get(
  '/staff/activity',
  requirePermission('staff.manage'),
  asyncHandler(async (_req, res) => {
    const logs = await AuditLog.find({ actorId: { $exists: true } })
      .populate('actorId', 'fullName mobile activeRole lastLoginAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, logs);
  })
);

// ─── 2. HIERARCHICAL LOCATION & ZONE MANAGEMENT ─────────────────────────────────
router.get(
  '/locations',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const level = req.query.level ? String(req.query.level) : undefined;
    const filter: Record<string, unknown> = {};
    if (level) filter.level = level;
    const [nodes, pincodes] = await Promise.all([
      LocationNode.find(filter).sort({ level: 1, name: 1 }).lean(),
      PincodeServiceArea.find().sort({ pincode: 1 }).lean(),
    ]);
    return ok(res, { nodes, pincodes });
  })
);

router.post(
  '/locations',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      level: z.enum(['country', 'state', 'city', 'area', 'zone']),
      code: z.string().min(2),
      name: z.string().min(2),
      nameHi: z.string().optional(),
      country: z.string().default('India'),
      state: z.string().optional(),
      city: z.string().optional(),
      areaName: z.string().optional(),
      zoneName: z.string().optional(),
      pincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
      deliveryChargePaise: z.number().int().min(0).default(0),
      minOrderPaise: z.number().int().min(0).default(0),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const node = await LocationNode.findOneAndUpdate(
      { code: req.body.code.toUpperCase() },
      { ...req.body, code: req.body.code.toUpperCase() },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'LOCATION_SAVED',
      resourceType: 'LocationNode',
      resourceId: node.code,
      details: req.body,
      req,
    });
    return ok(res, node, 'Location node saved', 201);
  })
);

router.patch(
  '/locations/assign-seller',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      sellerType: z.enum(['shop', 'wholesaler', 'delivery']),
      sellerId: z.string(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { sellerType, sellerId, serviceablePincodes } = req.body;
    let updated: unknown;
    if (sellerType === 'shop') {
      updated = await Shop.findByIdAndUpdate(sellerId, { serviceablePincodes }, { new: true });
    } else if (sellerType === 'wholesaler') {
      const ws = await Wholesaler.findById(sellerId);
      if (!ws) throw new AppError(404, 'Wholesaler not found');
      ws.serviceablePincodes = serviceablePincodes;
      updated = await ws.save();
    } else {
      updated = await DeliveryPartner.findByIdAndUpdate(sellerId, { serviceablePincodes }, { new: true });
    }
    if (!updated) throw new AppError(404, 'Seller not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'SELLER_PINCODES_MAPPED',
      resourceType: sellerType,
      resourceId: sellerId,
      details: { serviceablePincodes },
      req,
    });
    return ok(res, updated, 'Serviceable pincodes mapped to seller');
  })
);

router.patch(
  '/locations/:id',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      name: z.string().min(2).optional(),
      nameHi: z.string().optional(),
      pincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
      deliveryChargePaise: z.number().int().min(0).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const node = await LocationNode.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!node) throw new AppError(404, 'Location not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'LOCATION_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: req.body,
      req,
    });
    return ok(res, node, 'Location updated');
  })
);

router.delete(
  '/locations/:id',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const node = await LocationNode.findByIdAndDelete(req.params.id);
    if (!node) throw new AppError(404, 'Location not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'LOCATION_DELETED',
      resourceType: 'LocationNode',
      resourceId: String(req.params.id),
      req,
    });
    return ok(res, { deleted: true }, 'Location removed');
  })
);

// ─── 3. CATALOG TAXONOMY (SUBCATEGORIES, BRANDS, ATTRIBUTES, UNITS, PACKAGING) & PRODUCTS ─
router.get(
  '/taxonomy',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const kind = req.query.kind ? String(req.query.kind) : undefined;
    const filter: Record<string, unknown> = {};
    if (kind) filter.kind = kind;
    return ok(res, await CatalogTaxonomy.find(filter).sort({ kind: 1, name: 1 }).lean());
  })
);

router.post(
  '/taxonomy',
  requirePermission('categories.manage'),
  validate(
    z.object({
      kind: z.enum(['brand', 'attribute', 'unit', 'packaging']),
      code: z.string().min(1),
      name: z.string().min(1),
      nameHi: z.string().optional(),
      metadata: z.record(z.any()).optional(),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase().trim();
    const doc = await CatalogTaxonomy.findOneAndUpdate(
      { kind: req.body.kind, code },
      { ...req.body, code },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'TAXONOMY_SAVED',
      resourceType: 'CatalogTaxonomy',
      resourceId: `${req.body.kind}:${code}`,
      req,
    });
    return ok(res, doc, 'Catalog taxonomy saved', 201);
  })
);

router.patch(
  '/taxonomy/:id',
  requirePermission('categories.manage'),
  validate(
    z.object({
      name: z.string().optional(),
      nameHi: z.string().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const doc = await CatalogTaxonomy.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!doc) throw new AppError(404, 'Taxonomy entry not found');
    return ok(res, doc, 'Taxonomy updated');
  })
);

router.delete(
  '/taxonomy/:id',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const doc = await CatalogTaxonomy.findByIdAndDelete(req.params.id);
    if (!doc) throw new AppError(404, 'Taxonomy entry not found');
    return ok(res, { deleted: true }, 'Taxonomy removed');
  })
);

router.post(
  '/products',
  requirePermission('products.moderate'),
  validate(
    z.object({
      sellerType: z.enum(['shop', 'wholesaler']).default('wholesaler'),
      sellerId: z.string().optional(),
      categoryId: z.string(),
      name: z.string().min(2),
      nameHi: z.string().optional(),
      description: z.string().default(''),
      descriptionHi: z.string().optional(),
      brand: z.string().min(1),
      sku: z.string().min(2),
      barcode: z.string().optional(),
      unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton']).default('pack'),
      packSize: z.string().default('1 Unit'),
      packagingType: z.string().default('Standard Pack'),
      hsnCode: z.string().optional(),
      taxClass: z.string().default('GST 5%'),
      mrpPaise: z.number().int().min(100),
      sellingPricePaise: z.number().int().min(100),
      wholesalePricePaise: z.number().int().min(100).optional(),
      gstBps: z.number().int().min(0).default(500),
      moq: z.number().int().min(1).default(1),
      images: z.array(z.string()).default([]),
      initialStock: z.number().int().min(0).default(50),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let targetSellerId = req.body.sellerId;
    if (!targetSellerId) {
      if (req.body.sellerType === 'shop') {
        const s = await Shop.findOne().select('_id').lean();
        targetSellerId = s ? String(s._id) : undefined;
      } else {
        const w = await Wholesaler.findOne().select('_id').lean();
        targetSellerId = w ? String(w._id) : undefined;
      }
    }
    if (!targetSellerId) throw new AppError(400, 'No seller found to attach catalogue product');
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const prod = await Product.create({
      ...req.body,
      sellerId: targetSellerId,
      slug,
      nameI18n: { en: req.body.name, hi: req.body.nameHi || '' },
      descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
      moderationStatus: 'approved',
      isActive: true,
    });
    await Inventory.create({
      sellerType: req.body.sellerType,
      sellerId: targetSellerId,
      productId: prod._id,
      totalStock: req.body.initialStock,
      reservedStock: 0,
      availableStock: req.body.initialStock,
      batches: [{ batchNo: `ADM-${Date.now().toString(36).toUpperCase()}`, qty: req.body.initialStock }],
    });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(prod._id),
      payload: { kind: 'ADMIN_PRODUCT_CREATED', name: prod.name },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ADMIN_PRODUCT_CREATED',
      resourceType: 'Product',
      resourceId: String(prod._id),
      req,
    });
    return ok(res, prod, 'Master catalog product created', 201);
  })
);

router.patch(
  '/products/:id',
  requirePermission('products.moderate'),
  validate(
    z.object({
      name: z.string().min(2).optional(),
      nameHi: z.string().optional(),
      brand: z.string().optional(),
      barcode: z.string().optional(),
      hsnCode: z.string().optional(),
      taxClass: z.string().optional(),
      packagingType: z.string().optional(),
      mrpPaise: z.number().int().min(100).optional(),
      sellingPricePaise: z.number().int().min(100).optional(),
      wholesalePricePaise: z.number().int().min(100).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const prod = await Product.findById(req.params.id);
    if (!prod) throw new AppError(404, 'Product not found');
    const updates: Record<string, unknown> = { ...req.body };
    if (req.body.name || req.body.nameHi !== undefined) {
      updates.nameI18n = {
        en: req.body.name || prod.nameI18n?.en || prod.name,
        hi: req.body.nameHi !== undefined ? req.body.nameHi : prod.nameI18n?.hi || '',
      };
    }
    const saved = await Product.findByIdAndUpdate(req.params.id, updates, { new: true });
    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(prod._id),
      payload: { kind: 'ADMIN_PRODUCT_UPDATED', name: saved?.name || prod.name },
      targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ADMIN_PRODUCT_UPDATED',
      resourceType: 'Product',
      resourceId: String(prod._id),
      details: req.body,
      req,
    });
    return ok(res, saved, 'Product updated');
  })
);

// ─── 4. CUSTOMER VERIFICATION, SHOP/DELIVERY EDIT, ORDERS & RETURNS ─────────────
router.patch(
  '/users/:id/verification',
  requirePermission('customers.manage'),
  validate(
    z.object({
      verificationStatus: z.enum(['pending', 'under_review', 'approved', 'rejected', 'suspended']),
      reason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const status = req.body.verificationStatus === 'suspended' ? 'suspended' : 'active';
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: req.body.verificationStatus,
        status,
        blockedReason: req.body.reason,
      },
      { new: true }
    );
    if (!user) throw new AppError(404, 'Customer not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `CUSTOMER_VERIF_${req.body.verificationStatus.toUpperCase()}`,
      resourceType: 'User',
      resourceId: String(user._id),
      details: req.body,
      req,
    });
    return ok(res, user, 'Customer verification updated');
  })
);

router.patch(
  '/shops/:id',
  requirePermission('shops.manage'),
  validate(
    z.object({
      name: z.string().optional(),
      isOpen: z.boolean().optional(),
      creditEnabled: z.boolean().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!shop) throw new AppError(404, 'Shop not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'SHOP_UPDATED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      req,
    });
    return ok(res, shop, 'Shop updated');
  })
);

router.patch(
  '/delivery-partners/:id',
  requirePermission('delivery.manage'),
  validate(
    z.object({
      vehicleType: z.enum(['bike', 'scooter', 'mini_truck', 'tempo']).optional(),
      vehicleNumber: z.string().optional(),
      isAvailable: z.boolean().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const dp = await DeliveryPartner.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!dp) throw new AppError(404, 'Delivery partner not found');
    return ok(res, dp, 'Delivery partner updated');
  })
);

router.patch(
  '/orders/:id/status',
  requirePermission('orders.manage'),
  validate(
    z.object({
      status: z.enum([
        'pending',
        'accepted',
        'confirmed',
        'processing',
        'packed',
        'ready_for_pickup',
        'dispatched',
        'out_for_delivery',
        'delivered',
        'cancelled',
      ]),
      note: z.string().min(3),
      deliveryPartnerId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    // Only fulfillment status & optional delivery partner assignment may be updated.
    // Approved B2B/B2C line-item quantities and prices are strictly immutable here.
    const order = await Order.findById(req.params.id);
    if (!order) throw new AppError(404, 'Order not found');
    order.status = req.body.status;
    order.statusHistory.push({
      status: req.body.status,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: `Admin: ${req.body.note}`,
    });
    await order.save();

    if (req.body.deliveryPartnerId) {
      await Delivery.findOneAndUpdate(
        { orderId: order._id },
        {
          orderId: order._id,
          deliveryPartnerId: req.body.deliveryPartnerId,
          status: req.body.status === 'delivered' ? 'delivered' : 'assigned',
          pickupAddress: 'Seller Warehouse / Store',
          dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.pincode || ''}`,
          pincode: order.deliveryAddress?.pincode,
          $push: { timeline: { status: 'assigned', note: `Assigned by Admin (${req.body.note})` } },
        },
        { upsert: true, new: true }
      );
    }

    await publishDomainEvent({
      eventType:
        req.body.status === 'delivered'
          ? 'ORDER_DELIVERED'
          : req.body.status === 'dispatched'
          ? 'ORDER_DISPATCHED'
          : req.body.status === 'cancelled' || req.body.status === 'rejected'
          ? 'ORDER_CANCELLED'
          : 'ORDER_ACCEPTED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, status: order.status },
      targetUserIds: [String(order.buyerId), ...(req.body.deliveryPartnerId ? [String(req.body.deliveryPartnerId)] : [])],
      targetRoles: ['super_admin', 'retail_shopkeeper', 'wholesaler', 'delivery_partner'],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `ORDER_STATUS_${req.body.status.toUpperCase()}`,
      resourceType: 'Order',
      resourceId: order.orderNumber,
      details: req.body,
      req,
    });
    return ok(res, order, 'Order status updated');
  })
);

router.get(
  '/returns',
  requirePermission('orders.view'),
  asyncHandler(async (_req, res) => {
    const returns = await B2BReturn.find()
      .populate('buyerId', 'fullName mobile')
      .populate('wholesalerId', 'companyName')
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    return ok(res, returns);
  })
);

router.patch(
  '/returns/:id',
  requirePermission('orders.manage'),
  validate(
    z.object({
      status: z.enum(['requested', 'approved', 'rejected', 'replacement_dispatched', 'resolved']),
      resolutionNotes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ret = await B2BReturn.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!ret) throw new AppError(404, 'Return request not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETURN_${req.body.status.toUpperCase()}`,
      resourceType: 'B2BReturn',
      resourceId: ret.returnNumber,
      req,
    });
    return ok(res, ret, 'Return request updated');
  })
);

// ─── 5. FINANCE SUMMARY, DOUBLE-ENTRY LEDGER & COMMISSION REVERSALS ─────────────
router.get(
  '/finance/summary',
  requirePermission('payments.view'),
  asyncHandler(async (_req, res) => {
    const [orders, payments, refunds, settlements, shopCred, supCred, ledger] = await Promise.all([
      Order.find().select('orderType status totalPaise taxPaise platformFeePaise sellerPayablePaise').lean(),
      Payment.find().select('mode amountPaise status').lean(),
      Refund.find().select('amountPaise status').lean(),
      Settlement.find().select('sellerType grossPaise platformFeePaise netPayablePaise status').lean(),
      ShopkeeperCreditAccount.find().select('outstandingPaise').lean(),
      SupplierCreditAccount.find().select('outstandingPaise').lean(),
      FinancialLedgerEntry.find().sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const activeOrders = orders.filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status));
    const gmvPaise = activeOrders.reduce((s, o) => s + o.totalPaise, 0);
    const commissionPaise = activeOrders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const taxPaise = activeOrders.reduce((s, o) => s + (o.taxPaise || 0), 0);
    const refundsPaise = refunds.filter((r) => r.status === 'processed').reduce((s, r) => s + r.amountPaise, 0);
    const settledPaise = settlements.filter((s) => s.status === 'settled').reduce((a, s) => a + s.netPayablePaise, 0);
    const pendingSettlementsPaise = settlements.filter((s) => s.status !== 'settled').reduce((a, s) => a + s.netPayablePaise, 0);
    const receivablesPaise = shopCred.reduce((s, c) => s + c.outstandingPaise, 0) + supCred.reduce((s, c) => s + c.outstandingPaise, 0);
    const payablesPaise = activeOrders.reduce((s, o) => s + (o.sellerPayablePaise || 0), 0) - settledPaise;

    return ok(res, {
      gmvPaise,
      commissionPaise,
      platformRevenuePaise: commissionPaise,
      taxPaise,
      refundsPaise,
      settledPaise,
      pendingSettlementsPaise,
      receivablesPaise,
      payablesPaise: Math.max(0, payablesPaise),
      paymentCountByMode: payments.reduce<Record<string, number>>((acc, p) => {
        acc[p.mode] = (acc[p.mode] || 0) + 1;
        return acc;
      }, {}),
      ledger,
    });
  })
);

router.post(
  '/commissions/reverse',
  requirePermission('commissions.manage'),
  validate(z.object({ orderNumber: z.string().min(3), reason: z.string().min(4) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const orig = await CommissionCalculationLog.findOne({ orderNumber: req.body.orderNumber, isReversal: { $ne: true } }).lean();
    if (!orig) throw new AppError(404, 'Original commission calculation log not found');

    const revLog = await CommissionCalculationLog.create({
      orderId: orig.orderId,
      orderNumber: orig.orderNumber,
      ruleId: orig.ruleId,
      ruleCode: `${orig.ruleCode}-REV`,
      ruleVersion: orig.ruleVersion,
      channel: orig.channel,
      sellerId: orig.sellerId,
      grossOrderPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      deliveryChargesPaise: 0,
      platformFeePaise: -Math.abs(orig.platformFeePaise),
      sellerPayablePaise: 0,
      refundPaise: orig.grossOrderPaise,
      netSettlementPaise: -Math.abs(orig.platformFeePaise),
      isReversal: true,
      reversalReason: req.body.reason,
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG-REV'),
      domain: 'refund',
      accountId: String(orig.sellerId || orig.orderNumber),
      debitPaise: Math.abs(orig.platformFeePaise),
      creditPaise: 0,
      referenceType: 'CommissionReversal',
      referenceId: orig.orderNumber,
      description: `Commission reversal for ${orig.orderNumber}: ${req.body.reason}`,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'COMMISSION_REVERSED',
      resourceType: 'CommissionCalculationLog',
      resourceId: orig.orderNumber,
      details: req.body,
      req,
    });
    return ok(res, revLog, 'Commission reversal recorded cleanly', 201);
  })
);

// ─── 6. B2C VS B2B PROMOTIONS & COUPON FULL CRUD ────────────────────────────────
router.get(
  '/promotions',
  requirePermission('promotions.manage'),
  asyncHandler(async (req, res) => {
    const channel = req.query.channel ? String(req.query.channel) : undefined;
    const filter: Record<string, unknown> = {};
    if (channel) filter.channel = channel;
    return ok(res, await PromotionCampaign.find(filter).sort({ createdAt: -1 }).lean());
  })
);

router.post(
  '/promotions',
  requirePermission('promotions.manage'),
  validate(
    z.object({
      code: z.string().min(2),
      title: z.string().min(2),
      titleHi: z.string().optional(),
      channel: z.enum(['b2c', 'b2b']),
      campaignType: z.enum(['discount_rule', 'flash_sale', 'banner', 'referral', 'loyalty', 'product_offer', 'category_offer']),
      discountType: z.enum(['percentage', 'flat']).default('percentage'),
      discountValue: z.number().int().min(0),
      minOrderPaise: z.number().int().min(0).default(0),
      maxDiscountPaise: z.number().int().min(0).optional(),
      usageLimit: z.number().int().min(1).default(1000),
      targetPincodes: z.array(z.string()).default([]),
      targetCategoryId: z.string().optional(),
      bannerImageUrl: z.string().optional(),
      validDays: z.number().int().min(1).default(30),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await PromotionCampaign.create({
      ...req.body,
      code: req.body.code.toUpperCase(),
      startsAt: new Date(),
      endsAt: new Date(Date.now() + req.body.validDays * 86400000),
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PROMOTION_CREATED',
      resourceType: 'PromotionCampaign',
      resourceId: doc.code,
      req,
    });
    return ok(res, doc, 'Promotion campaign published', 201);
  })
);

router.patch(
  '/promotions/:id',
  requirePermission('promotions.manage'),
  validate(z.object({ isActive: z.boolean().optional(), title: z.string().optional(), titleHi: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const doc = await PromotionCampaign.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!doc) throw new AppError(404, 'Promotion not found');
    return ok(res, doc, 'Promotion updated');
  })
);

router.delete(
  '/promotions/:id',
  requirePermission('promotions.manage'),
  asyncHandler(async (req, res) => {
    const doc = await PromotionCampaign.findByIdAndDelete(req.params.id);
    if (!doc) throw new AppError(404, 'Promotion not found');
    return ok(res, { deleted: true }, 'Promotion deleted');
  })
);

// ─── 7. STAFF CREATION, EDIT & DEACTIVATION ─────────────────────────────────────
router.post(
  '/staff',
  requirePermission('staff.manage'),
  validate(
    z.object({
      fullName: z.string().min(2),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional(),
      password: z.string().min(6),
      staffRoleCode: z.string().min(2),
      customPermissions: z.array(z.string()).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let user = await User.findOne({ mobile: req.body.mobile });
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    if (!user) {
      user = await User.create({
        fullName: req.body.fullName,
        mobile: req.body.mobile,
        email: req.body.email,
        passwordHash,
        roles: ['admin'],
        activeRole: 'admin',
        status: 'active',
        verificationStatus: 'approved',
      });
    } else {
      if (!user.roles.includes('admin')) user.roles.push('admin');
      user.activeRole = 'admin';
      user.passwordHash = passwordHash;
      await user.save();
    }
    await UserRole.updateOne(
      { userId: user._id, role: 'admin' },
      { approvalStatus: 'approved', approvedBy: req.user!._id, approvedAt: new Date() },
      { upsert: true }
    );
    const assignment = await AdminStaffAssignment.findOneAndUpdate(
      { userId: user._id },
      {
        userId: user._id,
        staffRoleCode: req.body.staffRoleCode.toLowerCase(),
        customPermissions: req.body.customPermissions,
        assignedBy: req.user!._id,
        isActive: true,
      },
      { upsert: true, new: true }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'STAFF_CREATED',
      resourceType: 'AdminStaffAssignment',
      resourceId: String(user._id),
      details: { mobile: user.mobile, staffRoleCode: req.body.staffRoleCode },
      req,
    });
    return ok(res, { user: { id: user._id, fullName: user.fullName, mobile: user.mobile }, assignment }, 'Staff user created', 201);
  })
);

router.patch(
  '/staff/assignments/:id',
  requirePermission('staff.manage'),
  validate(
    z.object({
      staffRoleCode: z.string().optional(),
      customPermissions: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const assignment = await AdminStaffAssignment.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!assignment) throw new AppError(404, 'Staff assignment not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'STAFF_ASSIGNMENT_UPDATED',
      resourceType: 'AdminStaffAssignment',
      resourceId: String(assignment._id),
      details: req.body,
      req,
    });
    return ok(res, assignment, 'Staff assignment updated');
  })
);

// ─── 8. LENDER ENCRYPTED CREDENTIALS & HEALTH CHECK (WRITE-ONLY SECRETS) ─────────
router.put(
  '/lenders/:id/credentials',
  requirePermission('lenders.manage'),
  validate(
    z.object({
      apiKey: z.string().min(4).optional(),
      apiSecret: z.string().min(4).optional(),
      webhookUrl: z.string().url().optional(),
      webhookSecret: z.string().min(4).optional(),
      environment: z.enum(['sandbox', 'production']).optional(),
      isMock: z.boolean().optional(),
      lenderProducts: z.array(z.string()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updates: Record<string, unknown> = {};
    if (req.body.apiKey || req.body.apiSecret) {
      updates.encryptedCredentials = encryptSensitive(
        JSON.stringify({ apiKey: req.body.apiKey || '', apiSecret: req.body.apiSecret || '', updatedAt: new Date().toISOString() })
      );
    }
    if (req.body.webhookSecret) {
      updates.webhookSecretEncrypted = encryptSensitive(req.body.webhookSecret);
    }
    if (req.body.webhookUrl !== undefined) updates.webhookUrl = req.body.webhookUrl;
    if (req.body.environment !== undefined) updates.environment = req.body.environment;
    if (req.body.isMock !== undefined) updates.isMock = req.body.isMock;
    if (req.body.lenderProducts !== undefined) updates.lenderProducts = req.body.lenderProducts;

    const cfg = await LenderConfig.findByIdAndUpdate(req.params.id, updates, { new: true });
    if (!cfg) throw new AppError(404, 'Lender partner not found');

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'LENDER_CREDENTIALS_UPDATED',
      resourceType: 'LenderConfig',
      resourceId: cfg.code,
      details: { environment: cfg.environment, webhookUrl: cfg.webhookUrl },
      req,
    });
    // Return public metadata only; encrypted fields are select:false and explicitly excluded
    return ok(res, { _id: cfg._id, code: cfg.code, name: cfg.name, environment: cfg.environment, webhookUrl: cfg.webhookUrl }, 'Lender credentials encrypted & saved');
  })
);

router.post(
  '/lenders/:id/health-check',
  requirePermission('lenders.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cfg = await LenderConfig.findById(req.params.id).select('+encryptedCredentials');
    if (!cfg) throw new AppError(404, 'Lender partner not found');
    const healthStatus = cfg.isMock || Boolean(cfg.encryptedCredentials) ? 'healthy' : 'untested';
    cfg.healthStatus = healthStatus;
    cfg.lastHealthCheckAt = new Date();
    await cfg.save();
    return ok(res, { code: cfg.code, healthStatus, lastHealthCheckAt: cfg.lastHealthCheckAt, hasCredentials: Boolean(cfg.encryptedCredentials) }, 'Health check completed');
  })
);

// ─── 9. LEGAL & AGREEMENT MANAGEMENT ────────────────────────────────────────────
router.get(
  '/agreements/templates',
  requirePermission('cms.manage'),
  asyncHandler(async (_req, res) => ok(res, await AgreementTemplate.find().sort({ agreementType: 1, version: -1 }).lean()))
);

router.post(
  '/agreements/templates',
  requirePermission('cms.manage'),
  validate(
    z.object({
      code: z.string().min(2),
      agreementType: z.enum(['retailer', 'wholesaler', 'lender', 'platform', 'commission']),
      title: z.string().min(3),
      titleHi: z.string().optional(),
      body: z.string().min(10),
      bodyHi: z.string().optional(),
      expiresAt: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase();
    const latest = await AgreementTemplate.findOne({ code }).sort({ version: -1 });
    const nextVersion = latest ? latest.version + 1 : 1;
    await AgreementTemplate.updateMany({ code, isActive: true }, { isActive: false });
    const doc = await AgreementTemplate.create({
      ...req.body,
      code,
      version: nextVersion,
      expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : undefined,
      isActive: true,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_TEMPLATE_PUBLISHED',
      resourceType: 'AgreementTemplate',
      resourceId: `${code}@v${nextVersion}`,
      req,
    });
    return ok(res, doc, 'Agreement template published', 201);
  })
);

router.get(
  '/agreements/signed',
  requirePermission('cms.manage'),
  asyncHandler(async (_req, res) => ok(res, await SignedAgreement.find().populate('templateId', 'code title titleHi').sort({ createdAt: -1 }).lean()))
);

router.post(
  '/agreements/signed',
  requirePermission('cms.manage'),
  validate(
    z.object({
      templateId: z.string(),
      partyType: z.enum(['shop', 'wholesaler', 'lender', 'business_buyer', 'user']),
      partyId: z.string(),
      partyName: z.string().min(2),
      status: z.enum(['pending', 'signed', 'expired', 'revoked']).default('signed'),
      auditNotes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tpl = await AgreementTemplate.findById(req.body.templateId);
    if (!tpl) throw new AppError(404, 'Agreement template not found');
    const doc = await SignedAgreement.create({
      templateId: tpl._id,
      agreementType: tpl.agreementType,
      partyType: req.body.partyType,
      partyId: req.body.partyId,
      partyName: req.body.partyName,
      templateVersion: tpl.version,
      status: req.body.status,
      signedAt: req.body.status === 'signed' ? new Date() : undefined,
      expiresAt: tpl.expiresAt,
      acceptedIp: req.ip,
      acceptedByUserId: req.user!._id,
      auditNotes: req.body.auditNotes,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_RECORDED',
      resourceType: 'SignedAgreement',
      resourceId: String(doc._id),
      req,
    });
    return ok(res, doc, 'Agreement acceptance recorded', 201);
  })
);

router.patch(
  '/agreements/signed/:id',
  requirePermission('cms.manage'),
  validate(z.object({ status: z.enum(['pending', 'signed', 'expired', 'revoked']), auditNotes: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const doc = await SignedAgreement.findByIdAndUpdate(
      req.params.id,
      { ...req.body, signedAt: req.body.status === 'signed' ? new Date() : undefined },
      { new: true }
    );
    if (!doc) throw new AppError(404, 'Signed agreement not found');
    return ok(res, doc, 'Agreement status updated');
  })
);

// ─── 10. FAQ UPDATE / DELETE WITH I18N ──────────────────────────────────────────
router.patch(
  '/faqs/:id',
  requirePermission('cms.manage'),
  validate(
    z.object({
      question: z.string().min(3).optional(),
      questionHi: z.string().optional(),
      answer: z.string().min(3).optional(),
      answerHi: z.string().optional(),
      category: z.string().optional(),
      isPublished: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const faq = await FAQ.findById(req.params.id);
    if (!faq) throw new AppError(404, 'FAQ not found');
    if (req.body.question) faq.question = req.body.question;
    if (req.body.answer) faq.answer = req.body.answer;
    if (req.body.category) faq.category = req.body.category;
    if (req.body.isPublished !== undefined) faq.isPublished = req.body.isPublished;
    faq.questionI18n = { en: faq.question, hi: req.body.questionHi ?? faq.questionI18n?.hi ?? '' };
    faq.answerI18n = { en: faq.answer, hi: req.body.answerHi ?? faq.answerI18n?.hi ?? '' };
    await faq.save();
    return ok(res, faq, 'FAQ updated');
  })
);

router.delete(
  '/faqs/:id',
  requirePermission('cms.manage'),
  asyncHandler(async (req, res) => {
    const faq = await FAQ.findByIdAndDelete(req.params.id);
    if (!faq) throw new AppError(404, 'FAQ not found');
    return ok(res, { deleted: true }, 'FAQ deleted');
  })
);

// ─── 11. PLATFORM & ALL-PORTAL HEALTH MONITOR ──────────────────────────────────
router.get(
  '/platform-health',
  requirePermission('dashboard.view'),
  asyncHandler(async (_req, res) => {
    const [
      customers,
      shops,
      wholesalers,
      businesses,
      deliveryPartners,
      products,
      orders,
      pendingOutbox,
      failedOutbox,
    ] = await Promise.all([
      User.countDocuments({ activeRole: 'customer', status: 'active' }),
      Shop.countDocuments({ approvalStatus: 'approved' }),
      Wholesaler.countDocuments({ approvalStatus: 'approved' }),
      BusinessProfile.countDocuments({ verificationStatus: 'approved' }),
      DeliveryPartner.countDocuments({ verificationStatus: 'approved' }),
      Product.countDocuments({ isActive: true }),
      Order.countDocuments(),
      DomainEventOutbox.countDocuments({ status: 'pending' }),
      DomainEventOutbox.countDocuments({ status: 'failed' }),
    ]);

    const mem = process.memoryUsage();
    return ok(res, {
      status: mongoose.connection.readyState === 1 ? 'operational' : 'degraded',
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(mem.rss / (1024 * 1024)),
      outbox: { pending: pendingOutbox, failed: failedOutbox },
      portals: [
        { id: 'customer', name: 'Customer B2C Portal', port: 5173, activeEntities: customers, status: 'integrated' },
        { id: 'admin', name: 'Super Admin Portal', port: 5175, activeEntities: orders, status: 'integrated' },
        { id: 'wholesaler', name: 'Wholesaler ERP Portal', port: 5176, activeEntities: wholesalers, status: 'integrated' },
        { id: 'shopkeeper', name: 'Retail Shopkeeper Portal', port: 5177, activeEntities: shops, status: 'integrated' },
        { id: 'business', name: 'Business Buyer B2B Portal', port: 5178, activeEntities: businesses, status: 'integrated' },
        { id: 'delivery', name: 'Delivery Partner Portal', port: 5179, activeEntities: deliveryPartners, status: 'integrated' },
      ],
      catalogCount: products,
      checkedAt: new Date().toISOString(),
    });
  })
);

export default router;
