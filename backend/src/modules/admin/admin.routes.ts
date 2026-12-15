import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { User, UserRole } from '../../models/User.js';
import {
  BusinessProfile,
  DeliveryPartner,
  PincodeServiceArea,
  Shop,
  Wholesaler,
} from '../../models/Business.js';
import { Category, Product } from '../../models/Catalog.js';
import { Order, PurchaseOrder, RFQ } from '../../models/Orders.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderConfig,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
} from '../../models/Finance.js';
import { AuditLog, CMSPage, Coupon, FAQ, SupportTicket, SystemSetting } from '../../models/Platform.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef } from '../../utils/crypto.js';

const router = Router();

router.use(authenticate, requireRole('super_admin'));

router.get(
  '/dashboard',
  asyncHandler(async (_req, res) => {
    const [
      customersCount,
      businessBuyersCount,
      shopsCount,
      wholesalersCount,
      deliveryPartnersCount,
      b2cOrders,
      b2bOrders,
      pendingVerifications,
      shopCreditAccounts,
      supplierCreditAccounts,
      lenderApps,
      failedPaymentsCount,
      pendingRefundsCount,
    ] = await Promise.all([
      User.countDocuments({ roles: 'customer' }),
      BusinessProfile.countDocuments(),
      Shop.countDocuments(),
      Wholesaler.countDocuments(),
      DeliveryPartner.countDocuments(),
      Order.find({ orderType: 'b2c' }).select('totalPaise platformFeePaise status').lean(),
      Order.find({ orderType: 'b2b' }).select('totalPaise platformFeePaise status').lean(),
      UserRole.countDocuments({ approvalStatus: 'pending' }),
      ShopkeeperCreditAccount.find().select('outstandingPaise creditLimitPaise').lean(),
      SupplierCreditAccount.find().select('outstandingPaise creditLimitPaise').lean(),
      LenderApplication.find().select('status requestedAmountPaise approvedLimitPaise isTestData').lean(),
      Payment.countDocuments({ status: 'failed' }),
      Refund.countDocuments({ status: 'requested' }),
    ]);

    const b2cGmvPaise = b2cOrders
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((s, o) => s + o.totalPaise, 0);
    const b2bGmvPaise = b2bOrders
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((s, o) => s + o.totalPaise, 0);
    const platformRevenuePaise = [...b2cOrders, ...b2bOrders]
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((s, o) => s + o.platformFeePaise, 0);

    return ok(res, {
      counts: {
        customers: customersCount,
        businessBuyers: businessBuyersCount,
        retailShops: shopsCount,
        wholesalers: wholesalersCount,
        deliveryPartners: deliveryPartnersCount,
        b2cOrders: b2cOrders.length,
        b2bOrders: b2bOrders.length,
        pendingOrders: [...b2cOrders, ...b2bOrders].filter((o) => o.status === 'pending').length,
        pendingVerifications,
        failedPayments: failedPaymentsCount,
        refundRequests: pendingRefundsCount,
      },
      financials: {
        b2cGmvPaise,
        b2bGmvPaise,
        totalGmvPaise: b2cGmvPaise + b2bGmvPaise,
        platformRevenuePaise,
        outstandingShopkeeperCreditPaise: shopCreditAccounts.reduce((s, a) => s + a.outstandingPaise, 0),
        outstandingSupplierCreditPaise: supplierCreditAccounts.reduce((s, a) => s + a.outstandingPaise, 0),
      },
      lenderStats: {
        totalApplications: lenderApps.length,
        approvedOrDisbursed: lenderApps.filter((l) => ['approved', 'agreement_pending', 'disbursed', 'closed'].includes(l.status)).length,
        rejected: lenderApps.filter((l) => l.status === 'rejected').length,
        testModeCount: lenderApps.filter((l) => l.isTestData).length,
      },
    });
  })
);

// Users & Verifications
router.get(
  '/users',
  asyncHandler(async (_req, res) => {
    const users = await User.find().sort({ createdAt: -1 }).limit(200).lean();
    return ok(res, users);
  })
);

router.patch(
  '/users/:id/status',
  validate(z.object({ status: z.enum(['active', 'suspended']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
    if (!user) throw new AppError(404, 'User not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'super_admin',
      action: `USER_${req.body.status.toUpperCase()}`,
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });
    return ok(res, user, 'User status updated');
  })
);

router.get(
  '/verifications',
  asyncHandler(async (_req, res) => {
    const [shops, wholesalers, businesses, deliveryPartners] = await Promise.all([
      Shop.find().populate('ownerId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      Wholesaler.find().populate('ownerId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      BusinessProfile.find().populate('userId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      DeliveryPartner.find().populate('userId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { shops, wholesalers, businesses, deliveryPartners });
  })
);

router.patch(
  '/verifications/:entityType/:id',
  validate(
    z.object({
      status: z.enum(['approved', 'rejected', 'additional_docs_required', 'suspended']),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { entityType, id } = req.params;
    const { status, notes } = req.body;

    if (entityType === 'shop') {
      const shop = await Shop.findByIdAndUpdate(id, { approvalStatus: status }, { new: true });
      if (!shop) throw new AppError(404, 'Shop not found');
      await UserRole.updateOne({ userId: shop.ownerId, role: 'retail_shopkeeper' }, { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes });
      return ok(res, shop, 'Shop approval updated');
    }
    if (entityType === 'wholesaler') {
      const w = await Wholesaler.findByIdAndUpdate(id, { approvalStatus: status }, { new: true });
      if (!w) throw new AppError(404, 'Wholesaler not found');
      await UserRole.updateOne({ userId: w.ownerId, role: 'wholesaler' }, { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes });
      return ok(res, w, 'Wholesaler approval updated');
    }
    if (entityType === 'business') {
      const b = await BusinessProfile.findByIdAndUpdate(id, { verificationStatus: status, verificationNotes: notes, verifiedBy: req.user!._id, verifiedAt: new Date() }, { new: true });
      if (!b) throw new AppError(404, 'Business profile not found');
      await UserRole.updateOne({ userId: b.userId, role: 'business_buyer' }, { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes });
      return ok(res, b, 'Business verification updated');
    }
    if (entityType === 'delivery') {
      const d = await DeliveryPartner.findByIdAndUpdate(id, { verificationStatus: status }, { new: true });
      if (!d) throw new AppError(404, 'Delivery partner not found');
      await UserRole.updateOne({ userId: d.userId, role: 'delivery_partner' }, { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes });
      return ok(res, d, 'Delivery partner verification updated');
    }
    throw new AppError(400, 'Invalid verification entity type');
  })
);

// Pincodes & Categories & Product Moderation
router.get('/pincodes', asyncHandler(async (_req, res) => ok(res, await PincodeServiceArea.find().sort({ pincode: 1 }))));
router.post(
  '/pincodes',
  validate(z.object({ pincode: z.string().regex(/^\d{6}$/), areaName: z.string().min(2), city: z.string().default('Bhopal'), state: z.string().default('Madhya Pradesh'), deliveryRadiusKm: z.number().default(8) })),
  asyncHandler(async (req, res) => {
    const area = await PincodeServiceArea.findOneAndUpdate({ pincode: req.body.pincode }, { ...req.body, isServiceable: true }, { upsert: true, new: true });
    return ok(res, area, 'Serviceable pincode saved', 201);
  })
);

router.get('/categories', asyncHandler(async (_req, res) => ok(res, await Category.find().sort({ displayOrder: 1 }))));
router.post(
  '/categories',
  validate(z.object({ name: z.string().min(2), description: z.string().optional(), displayOrder: z.number().int().default(0) })),
  asyncHandler(async (req, res) => {
    const slug = req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const cat = await Category.create({ ...req.body, slug });
    return ok(res, cat, 'Category created', 201);
  })
);

router.get('/products', asyncHandler(async (_req, res) => ok(res, await Product.find().populate('categoryId', 'name').sort({ createdAt: -1 }).limit(200))));
router.patch(
  '/products/:id/moderate',
  validate(z.object({ moderationStatus: z.enum(['approved', 'pending', 'flagged']), isActive: z.boolean().optional() })),
  asyncHandler(async (req, res) => {
    const p = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!p) throw new AppError(404, 'Product not found');
    return ok(res, p, 'Product moderation updated');
  })
);

// Orders, RFQs, Payments, Refunds, Settlements
router.get('/orders', asyncHandler(async (req, res) => {
  const filter = req.query.orderType ? { orderType: req.query.orderType } : {};
  const orders = await Order.find(filter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(150);
  return ok(res, orders);
}));

router.get('/rfqs', asyncHandler(async (_req, res) => ok(res, await RFQ.find().populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(100))));
router.get('/purchase-orders', asyncHandler(async (_req, res) => ok(res, await PurchaseOrder.find().sort({ createdAt: -1 }).limit(100))));

router.get('/payments', asyncHandler(async (_req, res) => ok(res, await Payment.find().sort({ createdAt: -1 }).limit(150))));
router.get('/refunds', asyncHandler(async (_req, res) => ok(res, await Refund.find().populate('orderId', 'orderNumber totalPaise').sort({ createdAt: -1 }))));
router.patch(
  '/refunds/:id',
  validate(z.object({ status: z.enum(['approved', 'processed', 'rejected']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const refund = await Refund.findByIdAndUpdate(req.params.id, { status: req.body.status, processedBy: req.user!._id }, { new: true });
    if (!refund) throw new AppError(404, 'Refund not found');
    if (req.body.status === 'processed') {
      await Order.updateOne({ _id: refund.orderId }, { status: 'refunded', paymentStatus: 'refunded' });
      await Payment.updateOne({ _id: refund.paymentId }, { status: 'refunded' });
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG'),
        domain: 'refund',
        accountId: String(refund.orderId),
        debitPaise: refund.amountPaise,
        creditPaise: 0,
        referenceType: 'Refund',
        referenceId: refund.refundRef,
        description: `Refund processed ${refund.refundRef}`,
      });
    }
    return ok(res, refund, 'Refund updated');
  })
);

router.get('/settlements', asyncHandler(async (_req, res) => ok(res, await Settlement.find().sort({ createdAt: -1 }))));
router.post(
  '/settlements/generate',
  validate(z.object({ sellerType: z.enum(['shop', 'wholesaler']), sellerId: z.string() })),
  asyncHandler(async (req, res) => {
    const orders = await Order.find({
      sellerType: req.body.sellerType,
      sellerId: req.body.sellerId,
      status: 'delivered',
      paymentStatus: 'paid',
    });
    if (orders.length === 0) throw new AppError(400, 'No eligible delivered & paid orders to settle');
    const grossPaise = orders.reduce((s, o) => s + o.totalPaise, 0);
    const platformFeePaise = orders.reduce((s, o) => s + o.platformFeePaise, 0);
    const netPayablePaise = grossPaise - platformFeePaise;
    const settlement = await Settlement.create({
      settlementRef: generateRef('STL'),
      sellerType: req.body.sellerType,
      sellerId: req.body.sellerId,
      orderIds: orders.map((o) => o._id),
      grossPaise,
      platformFeePaise,
      refundDeductionPaise: 0,
      netPayablePaise,
      status: 'pending',
    });
    return ok(res, settlement, 'Settlement batch generated', 201);
  })
);

router.patch(
  '/settlements/:id/settle',
  validate(z.object({ utrNumber: z.string().min(4) })),
  asyncHandler(async (req, res) => {
    const stl = await Settlement.findByIdAndUpdate(
      req.params.id,
      { status: 'settled', utrNumber: req.body.utrNumber, settledAt: new Date() },
      { new: true }
    );
    if (!stl) throw new AppError(404, 'Settlement not found');
    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'settlement',
      accountId: String(stl.sellerId),
      debitPaise: stl.netPayablePaise,
      creditPaise: 0,
      referenceType: 'Settlement',
      referenceId: stl.settlementRef,
      description: `Seller settlement ${stl.settlementRef} UTR ${req.body.utrNumber}`,
    });
    return ok(res, stl, 'Settlement marked settled');
  })
);

// Credit & Lender Monitoring (Admin can monitor, NOT override lender decisions)
router.get(
  '/credit-monitoring',
  asyncHandler(async (_req, res) => {
    const [shopkeeperCredit, supplierCredit, lenderApps, lenderConfigs] = await Promise.all([
      ShopkeeperCreditAccount.find().populate('shopId', 'name').populate('customerId', 'fullName mobile').lean(),
      SupplierCreditAccount.find().populate('wholesalerId', 'companyName').populate('buyerId', 'fullName mobile').lean(),
      LenderApplication.find().populate('applicantId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      LenderConfig.find().lean(),
    ]);
    return ok(res, { shopkeeperCredit, supplierCredit, lenderApps, lenderConfigs });
  })
);

// Settings, Commissions, Coupons, CMS, FAQs, Support, AuditLogs
router.get('/settings', asyncHandler(async (_req, res) => ok(res, await SystemSetting.find())));
router.put(
  '/settings',
  validate(z.object({ key: z.string().min(2), value: z.any(), description: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const s = await SystemSetting.findOneAndUpdate({ key: req.body.key }, req.body, { upsert: true, new: true });
    await recordAudit({ actorId: req.user!._id, actorRole: 'super_admin', action: 'SETTING_UPDATED', resourceType: 'SystemSetting', resourceId: req.body.key, req });
    return ok(res, s, 'Setting updated');
  })
);

router.get('/coupons', asyncHandler(async (_req, res) => ok(res, await Coupon.find().sort({ createdAt: -1 }))));
router.post(
  '/coupons',
  validate(z.object({ code: z.string().min(3), title: z.string(), discountType: z.enum(['percentage', 'flat']), discountValue: z.number().int().positive(), minOrderPaise: z.number().int().default(0), validDays: z.number().int().default(30) })),
  asyncHandler(async (req, res) => {
    const c = await Coupon.create({ ...req.body, code: req.body.code.toUpperCase(), validFrom: new Date(), validUntil: new Date(Date.now() + req.body.validDays * 86400000) });
    return ok(res, c, 'Platform coupon created', 201);
  })
);

router.get('/cms', asyncHandler(async (_req, res) => ok(res, await CMSPage.find().sort({ slug: 1 }))));
router.put(
  '/cms/:slug',
  validate(z.object({ title: z.string().min(2), content: z.string().min(10), sectionType: z.enum(['legal', 'info']).default('legal'), isPublished: z.boolean().default(true) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const page = await CMSPage.findOneAndUpdate({ slug: String(req.params.slug).toLowerCase() }, { ...req.body, updatedBy: req.user!._id }, { upsert: true, new: true });
    return ok(res, page, 'CMS page saved');
  })
);

router.get('/faqs', asyncHandler(async (_req, res) => ok(res, await FAQ.find().sort({ displayOrder: 1 }))));
router.post(
  '/faqs',
  validate(z.object({ question: z.string().min(5), answer: z.string().min(5), category: z.string().default('General'), displayOrder: z.number().int().default(0) })),
  asyncHandler(async (req, res) => ok(res, await FAQ.create(req.body), 'FAQ created', 201))
);

router.get('/support', asyncHandler(async (_req, res) => ok(res, await SupportTicket.find().populate('userId', 'fullName mobile').sort({ createdAt: -1 }))));
router.patch(
  '/support/:id',
  validate(z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'closed']), resolutionNotes: z.string().optional() })),
  asyncHandler(async (req, res) => ok(res, await SupportTicket.findByIdAndUpdate(req.params.id, req.body, { new: true }), 'Ticket updated'))
);

router.get('/audit-logs', asyncHandler(async (_req, res) => ok(res, await AuditLog.find().populate('actorId', 'fullName mobile').sort({ createdAt: -1 }).limit(200))));

export default router;
