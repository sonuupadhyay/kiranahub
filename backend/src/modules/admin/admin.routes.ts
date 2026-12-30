import { Router } from 'express';
import { z } from 'zod';
import {
  authenticate,
  AuthenticatedRequest,
  DEFAULT_STAFF_ROLE_PERMISSIONS,
  recordAudit,
  requireAdminAccess,
  requirePermission,
} from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { User, UserRole } from '../../models/User.js';
import {
  B2BCategoryConfig,
  BusinessProfile,
  DeliveryPartner,
  PincodeServiceArea,
  Shop,
  Wholesaler,
} from '../../models/Business.js';
import { attachSignedDocumentUrls } from '../b2b/businessBuyers.routes.js';
import { attachWholesalerSignedDocUrls } from '../b2b/wholesalers.routes.js';
import adminDetailRoutes from './adminDetail.routes.js';
import adminKpiRoutes from './adminKpi.routes.js';
import adminLocationsRoutes from './adminLocations.routes.js';
import adminCatalogueRoutes from './adminCatalogue.routes.js';
import adminCustomerRoutes from './adminCustomers.routes.js';
import adminRetailerRoutes from './adminRetailers.routes.js';
import adminWholesalerRoutes from './adminWholesalers.routes.js';
import adminB2cOrderRoutes from './adminB2cOrders.routes.js';
import adminB2bOrderRoutes from './adminB2bOrders.routes.js';
import adminCustomerPromotionsRoutes from './adminCustomerPromotions.routes.js';
import adminB2bPromotionsRoutes from './adminB2bPromotions.routes.js';
import adminCommissionsRoutes from './adminCommissions.routes.js';
import adminFinanceRoutes from './adminFinance.routes.js';
import adminCreditRoutes from './adminCredit.routes.js';
import adminLenderRoutes from './adminLender.routes.js';
import adminReportsRoutes from './adminReports.routes.js';
import adminRbacRoutes from './adminRbac.routes.js';
import adminCmsRoutes from './adminCms.routes.js';
import adminHomepageRoutes from './adminHomepage.routes.js';
import adminLegalRoutes from './adminLegal.routes.js';
import adminSupportRoutes from './adminSupport.routes.js';
import adminSystemSettingsRoutes from './adminSystemSettings.routes.js';
import adminEnterpriseRoutes from './adminEnterprise.routes.js';
import { Category, Product } from '../../models/Catalog.js';
import { Order, PurchaseOrder, RFQ } from '../../models/Orders.js';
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
import { AuditLog, CMSPage, Coupon, FAQ, Review, SupportTicket, SystemSetting } from '../../models/Platform.js';
import {
  AdCampaign,
  AdminStaffAssignment,
  AdminStaffRole,
  ALL_ADMIN_PERMISSIONS,
  CommissionCalculationLog,
  CommissionRule,
  DomainEventOutbox,
  MembershipPlan,
  NotificationLog,
  NotificationTemplate,
  SellerSubscription,
} from '../../models/Enterprise.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { generateRef } from '../../utils/crypto.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  recordPayoutSettlementJournal,
  recordRefundJournalAndTax,
} from '../../services/financeAccounting.js';
import { dispatchDueCreditReminders, notificationService } from '../../services/notifications.js';
import { getBusinessOverviewKPIs } from '../../services/businessOverview.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import {
  adminVerifyRetailerBankAccount,
  transitionRetailerPayoutStatus,
} from '../../services/retailerFinanceService.js';
import {
  getAdminDeliveryPolicy,
  updateAdminDeliveryPolicy,
} from '../../services/retailerDeliveryService.js';
import { RetailerDeliveryProof, RetailerDeliveryReturn, RetailerPayout } from '../../models/RetailerErp.js';
import { Delivery } from '../../models/Orders.js';

const router = Router();

router.use(authenticate, requireAdminAccess);
router.use('/records', adminDetailRoutes);
router.use('/kpi', adminKpiRoutes);
router.use('/locations', adminLocationsRoutes);
router.use('/catalogue', adminCatalogueRoutes);
router.use('/master-catalogue', adminCatalogueRoutes);
router.use(adminCustomerRoutes);
router.use(adminRetailerRoutes);
router.use(adminWholesalerRoutes);
router.use(adminB2cOrderRoutes);
router.use(adminB2bOrderRoutes);
router.use('/customer-promotions', adminCustomerPromotionsRoutes);
router.use('/b2b-promotions', adminB2bPromotionsRoutes);
router.use('/commission-management', adminCommissionsRoutes);
router.use('/finance-management', adminFinanceRoutes);
router.use('/credit-management', adminCreditRoutes);
router.use('/lender-management', adminLenderRoutes);
router.use('/reports-management', adminReportsRoutes);
router.use('/rbac-management', adminRbacRoutes);
router.use('/cms-management', adminCmsRoutes);
router.use('/homepage', adminHomepageRoutes);
router.use('/legal-management', adminLegalRoutes);
router.use('/support-management', adminSupportRoutes);
router.use('/system-settings', adminSystemSettingsRoutes);
router.use(adminEnterpriseRoutes);

const businessOverviewQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  period: z.enum(['7d', '30d', '90d', 'all', 'custom']).optional(),
  city: z.string().max(80).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional().or(z.literal('')),
  portal: z.enum(['all', 'b2c', 'b2b']).optional(),
  status: z.string().max(40).optional(),
});

// 1A. CENTRALIZED 18-KPI BUSINESS OVERVIEW ENDPOINT
router.get(
  '/dashboard/business-overview',
  requirePermission('dashboard.view'),
  asyncHandler(async (req, res) => {
    const parsed = businessOverviewQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid overview filter parameters', 'VALIDATION_ERROR');
    }
    const q = parsed.data;
    const data = await getBusinessOverviewKPIs({
      startDate: q.startDate || q.from,
      endDate: q.endDate || q.to,
      period: q.period,
      city: q.city,
      pincode: q.pincode || undefined,
      portal: q.portal,
      status: q.status,
    });
    return ok(res, data);
  })
);

// 1. DASHBOARD KPIs (Date filtered, real DB records)
router.get(
  '/dashboard',
  requirePermission('dashboard.view'),
  asyncHandler(async (req, res) => {
    const data = await getBusinessOverviewKPIs({
      startDate: req.query.from ? String(req.query.from) : req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.to ? String(req.query.to) : req.query.endDate ? String(req.query.endDate) : undefined,
      period: req.query.period ? String(req.query.period) : undefined,
      city: req.query.city ? String(req.query.city) : undefined,
      pincode: req.query.pincode ? String(req.query.pincode) : undefined,
      portal: req.query.portal ? String(req.query.portal) : undefined,
    });

    const k = data.kpis;
    const leg = data.legacySummary;

    return ok(res, {
      counts: {
        customers: k.totalCustomers.value,
        activeCustomers: k.activeCustomers.value,
        businessBuyers: leg.businessBuyers,
        retailShops: k.totalRetailers.value,
        activeRetailShops: k.activeRetailers.value,
        wholesalers: k.totalWholesalers.value,
        activeWholesalers: k.activeWholesalers.value,
        deliveryPartners: leg.deliveryPartners,
        products: k.totalProducts.totalListings,
        uniqueProducts: k.totalProducts.value,
        totalOrders: k.totalB2cOrders.value + k.totalB2bOrders.value,
        b2cOrders: k.totalB2cOrders.value,
        b2bOrders: k.totalB2bOrders.value,
        pendingOrders: leg.pendingOrders,
        pendingVerifications: leg.pendingVerifications,
        failedPayments: leg.failedPayments,
        refundRequests: k.refunds.pendingCount,
        activeCreditAccounts: k.totalActiveCreditAccounts.value,
      },
      financials: {
        b2cGmvPaise: k.gmv.b2cGmvPaise,
        b2bGmvPaise: k.gmv.b2bGmvPaise,
        totalGmvPaise: k.gmv.valuePaise,
        platformRevenuePaise: k.totalRevenue.valuePaise,
        platformCommissionPaise: k.platformCommission.valuePaise,
        totalRefundsPaise: k.refunds.valuePaise,
        settledPayoutsPaise: k.totalPayout.valuePaise,
        pendingSettlementsPaise: k.pendingSettlements.valuePaise,
        totalCreditIssuedPaise: k.totalCreditIssued.valuePaise,
        totalCreditOutstandingPaise: k.totalCreditOutstanding.valuePaise,
        outstandingShopkeeperCreditPaise: k.totalCreditOutstanding.shopkeeperCreditPaise,
        outstandingSupplierCreditPaise: k.totalCreditOutstanding.supplierCreditPaise,
      },
      lenderStats: {
        totalApplications: leg.lenderTotalApplications,
        approvedOrDisbursed: leg.lenderApprovedOrDisbursed,
        rejected: leg.lenderRejected,
        testModeCount: leg.lenderTestModeCount,
      },
      businessOverview: data,
    });
  })
);

// 2–6. ENTITY MANAGEMENT (Customers, Business Buyers, Retail Shops, Wholesalers, Delivery Partners)
router.get(
  '/users',
  requirePermission('customers.manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const role = req.query.role ? String(req.query.role) : '';
    const status = req.query.status ? String(req.query.status) : '';
    const verificationStatus = req.query.verificationStatus ? String(req.query.verificationStatus) : '';

    const filter: Record<string, unknown> = {};
    const andClauses: Record<string, unknown>[] = [];
    if (role === 'customer') {
      andClauses.push({ $or: [{ activeRole: 'customer' }, { roles: ['customer'] }] });
    } else if (role) {
      filter.roles = role;
    }
    if (status === 'blocked') filter.status = 'suspended';
    else if (status === 'inactive') filter.status = { $in: ['suspended', 'deletion_requested', 'deleted'] };
    else if (status) filter.status = status;
    if (verificationStatus) filter.verificationStatus = verificationStatus;
    if (search) {
      andClauses.push({
        $or: [
          { fullName: { $regex: search, $options: 'i' } },
          { mobile: { $regex: search, $options: 'i' } },
          { email: { $regex: search, $options: 'i' } },
        ],
      });
    }
    if (andClauses.length === 1) Object.assign(filter, andClauses[0]);
    else if (andClauses.length > 1) filter.$and = andClauses;

    const [items, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    // Keep backward-compatible array return when no pagination params passed, or provide meta
    if (!req.query.paginated) {
      return ok(res, items, 'Users fetched', 200, { page, limit, total, pages: Math.ceil(total / limit) });
    }
    return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  })
);

router.patch(
  '/users/:id/status',
  requirePermission('customers.manage'),
  validate(z.object({ status: z.enum(['active', 'suspended']), reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
    if (!user) throw new AppError(404, 'User not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode || 'super_admin',
      action: `USER_${req.body.status.toUpperCase()}`,
      resourceType: 'User',
      resourceId: String(user._id),
      details: { reason: req.body.reason },
      req,
    });
    return ok(res, user, 'User status updated');
  })
);

router.get(
  '/entities/:type',
  requirePermission('dashboard.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status) : '';
    const type = String(req.params.type);

    if (type === 'businesses') {
      const f: Record<string, unknown> = {};
      if (status) f.verificationStatus = status;
      if (search) f.$or = [{ businessName: { $regex: search, $options: 'i' } }, { mobile: { $regex: search, $options: 'i' } }];
      const [items, total] = await Promise.all([
        BusinessProfile.find(f).populate('userId', 'fullName mobile status').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        BusinessProfile.countDocuments(f),
      ]);
      const enriched = items.map((item) => ({
        ...item,
        documents: attachSignedDocumentUrls(item.documents),
      }));
      return ok(res, { items: enriched, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    }
    if (type === 'shops') {
      const f: Record<string, unknown> = {};
      if (status) f.approvalStatus = status;
      if (search) f.$or = [{ name: { $regex: search, $options: 'i' } }, { pincode: { $regex: search, $options: 'i' } }];
      const [items, total] = await Promise.all([
        Shop.find(f).populate('ownerId', 'fullName mobile status').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        Shop.countDocuments(f),
      ]);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    }
    if (type === 'wholesalers') {
      const f: Record<string, unknown> = {};
      if (status) f.approvalStatus = status;
      if (search) f.$or = [{ companyName: { $regex: search, $options: 'i' } }, { category: { $regex: search, $options: 'i' } }];
      const [items, total] = await Promise.all([
        Wholesaler.find(f).populate('ownerId', 'fullName mobile status').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        Wholesaler.countDocuments(f),
      ]);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    }
    if (type === 'delivery') {
      const f: Record<string, unknown> = {};
      if (status) f.verificationStatus = status;
      if (search) f.vehicleNumber = { $regex: search, $options: 'i' };
      const [items, total] = await Promise.all([
        DeliveryPartner.find(f).populate('userId', 'fullName mobile status').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        DeliveryPartner.countDocuments(f),
      ]);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    }
    throw new AppError(400, 'Invalid entity type');
  })
);

// 7. SELLER & BUYER VERIFICATIONS
router.get(
  '/verifications',
  requirePermission('sellers.verify'),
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
  requirePermission('sellers.verify'),
  validate(
    z.object({
      status: z.enum(['approved', 'rejected', 'additional_docs_required', 'suspended']),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { entityType, id } = req.params;
    const { status, notes } = req.body;
    const eventType = status === 'approved' ? 'SELLER_APPROVED' : status === 'suspended' ? 'SELLER_SUSPENDED' : 'SELLER_REJECTED';

    if (entityType === 'shop') {
      const shop = await Shop.findByIdAndUpdate(id, { approvalStatus: status }, { new: true });
      if (!shop) throw new AppError(404, 'Shop not found');
      await UserRole.updateOne(
        { userId: shop.ownerId, role: 'retail_shopkeeper' },
        { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes },
        { upsert: true }
      );
      await notificationService.dispatch({
        userId: shop.ownerId,
        event: eventType,
        title: `Shop Verification: ${status.toUpperCase()}`,
        message: `Your shop "${shop.name}" status is now ${status}. ${notes || ''}`,
      });
      await publishDomainEvent({ eventType, aggregateType: 'Shop', aggregateId: String(shop._id), payload: { status }, targetUserIds: [String(shop.ownerId)] });
      await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `SHOP_${status.toUpperCase()}`, resourceType: 'Shop', resourceId: String(shop._id), details: { notes }, req });
      return ok(res, shop, 'Shop approval updated');
    }
    if (entityType === 'wholesaler') {
      const w = await Wholesaler.findByIdAndUpdate(id, { approvalStatus: status }, { new: true });
      if (!w) throw new AppError(404, 'Wholesaler not found');
      await UserRole.updateOne(
        { userId: w.ownerId, role: 'wholesaler' },
        { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes },
        { upsert: true }
      );
      await notificationService.dispatch({
        userId: w.ownerId,
        event: eventType,
        title: `Wholesaler Verification: ${status.toUpperCase()}`,
        message: `Your wholesale account "${w.companyName}" status is now ${status}.`,
      });
      await publishDomainEvent({ eventType, aggregateType: 'Wholesaler', aggregateId: String(w._id), payload: { status }, targetUserIds: [String(w.ownerId)] });
      await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `WHOLESALER_${status.toUpperCase()}`, resourceType: 'Wholesaler', resourceId: String(w._id), details: { notes }, req });
      return ok(res, w, 'Wholesaler approval updated');
    }
    if (entityType === 'business') {
      const b = await BusinessProfile.findByIdAndUpdate(
        id,
        {
          verificationStatus: status,
          verificationNotes: notes,
          ...(status === 'rejected' && notes ? { rejectionReason: notes } : {}),
          ...(status === 'suspended' && notes ? { suspensionReason: notes } : {}),
          ...(status === 'approved' ? { panStatus: 'verified', rejectionReason: undefined, suspensionReason: undefined } : {}),
          verifiedBy: req.user!._id,
          verifiedAt: new Date(),
        },
        { new: true }
      );
      if (!b) throw new AppError(404, 'Business profile not found');
      await UserRole.updateOne(
        { userId: b.userId, role: 'business_buyer' },
        { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes },
        { upsert: true }
      );
      if (status === 'approved') {
        await User.updateOne({ _id: b.userId }, { $addToSet: { roles: 'business_buyer' } });
      }
      await notificationService.dispatch({
        userId: b.userId,
        event: eventType,
        title: `Business Buyer Verification: ${status.toUpperCase()}`,
        message: `Your business account "${b.businessName}" is now ${status}.`,
      });
      await publishDomainEvent({ eventType, aggregateType: 'BusinessProfile', aggregateId: String(b._id), payload: { status }, targetUserIds: [String(b.userId)] });
      await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `BUSINESS_${status.toUpperCase()}`, resourceType: 'BusinessProfile', resourceId: String(b._id), details: { notes }, req });
      return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Business verification updated');
    }
    if (entityType === 'delivery') {
      const d = await DeliveryPartner.findByIdAndUpdate(id, { verificationStatus: status }, { new: true });
      if (!d) throw new AppError(404, 'Delivery partner not found');
      await UserRole.updateOne(
        { userId: d.userId, role: 'delivery_partner' },
        { approvalStatus: status, approvedBy: req.user!._id, approvedAt: new Date(), notes },
        { upsert: true }
      );
      return ok(res, d, 'Delivery partner verification updated');
    }
    throw new AppError(400, 'Invalid verification entity type');
  })
);

// 7B. DEDICATED ADMIN BUSINESS BUYER VERIFICATION & KYC WORKFLOW
router.get(
  '/business-buyers',
  requirePermission('businesses.manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status).trim() : '';
    const businessType = req.query.businessType ? String(req.query.businessType).trim() : '';
    const district = req.query.district ? String(req.query.district).trim() : '';

    const f: Record<string, unknown> = {};
    if (status) f.verificationStatus = status;
    if (businessType) f.businessType = businessType;
    if (district) f.district = { $regex: district, $options: 'i' };
    if (search) {
      f.$or = [
        { businessBuyerCode: { $regex: search, $options: 'i' } },
        { businessName: { $regex: search, $options: 'i' } },
        { ownerName: { $regex: search, $options: 'i' } },
        { mobile: { $regex: search, $options: 'i' } },
        { gstin: { $regex: search, $options: 'i' } },
        { pincode: { $regex: search, $options: 'i' } },
      ];
    }

    const [items, total, counts] = await Promise.all([
      BusinessProfile.find(f)
        .populate('userId', 'fullName mobile email status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      BusinessProfile.countDocuments(f),
      BusinessProfile.aggregate([
        { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
      ]),
    ]);

    return ok(res, {
      items: items.map((item) => ({
        ...item,
        documents: attachSignedDocumentUrls(item.documents),
      })),
      statusCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  })
);

router.get(
  '/business-buyers/:id',
  requirePermission('businesses.manage'),
  asyncHandler(async (req, res) => {
    const b = await BusinessProfile.findById(req.params.id)
      .populate('userId', 'fullName mobile email status lastLoginAt')
      .lean();
    if (!b) throw new AppError(404, 'Business buyer application not found');

    const buyerUserId = (b.userId as { _id?: unknown })?._id || b.userId;
    const [orderStats, rfqCount] = await Promise.all([
      Order.aggregate([
        { $match: { buyerId: buyerUserId, orderType: 'b2b' } },
        { $group: { _id: null, count: { $sum: 1 }, totalPaise: { $sum: '$totalPaise' } } },
      ]),
      RFQ.countDocuments({ buyerId: buyerUserId }),
    ]);

    return ok(res, {
      ...b,
      documents: attachSignedDocumentUrls(b.documents),
      stats: {
        ordersCount: orderStats[0]?.count || 0,
        totalSpendPaise: orderStats[0]?.totalPaise || 0,
        rfqCount,
      },
    });
  })
);

router.patch(
  '/business-buyers/:id/review',
  requirePermission('sellers.verify'),
  validate(z.object({ notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: 'under_review',
        verificationNotes: req.body.notes,
        verifiedBy: req.user!._id,
      },
      { new: true }
    );
    if (!b) throw new AppError(404, 'Business buyer not found');
    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'under_review', notes: req.body.notes },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: b.userId,
      event: 'REGISTRATION',
      title: 'Business KYC Under Review',
      message: `Your application "${b.businessName}" (${b.businessBuyerCode || ''}) is currently under review.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_UNDER_REVIEW',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: { notes: req.body.notes },
      req,
    });
    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Application marked under review');
  })
);

router.patch(
  '/business-buyers/:id/approve',
  requirePermission('sellers.verify'),
  validate(z.object({ notes: z.string().optional(), panVerified: z.boolean().default(true) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findById(req.params.id);
    if (!b) throw new AppError(404, 'Business buyer not found');

    if (!b.businessBuyerCode) {
      b.businessBuyerCode = generateRef('BB');
    }
    b.verificationStatus = 'approved';
    b.verifiedBy = req.user!._id;
    b.verifiedAt = new Date();
    b.verificationNotes = req.body.notes || 'Approved by Admin Verification Team';
    b.rejectionReason = undefined;
    b.suspensionReason = undefined;
    b.requestedDocuments = [];
    if (req.body.panVerified) {
      b.panStatus = 'verified';
    }
    await b.save();

    await User.updateOne(
      { _id: b.userId },
      { $addToSet: { roles: 'business_buyer' }, $set: { status: 'active' } }
    );
    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'approved', approvedBy: req.user!._id, approvedAt: new Date(), notes: b.verificationNotes },
      { upsert: true }
    );

    await notificationService.dispatch({
      userId: b.userId,
      event: 'SELLER_APPROVED',
      title: 'Business Account Approved!',
      message: `Congratulations! "${b.businessName}" (${b.businessBuyerCode}) is now approved. You can sign in to the B2B Wholesale Dashboard.`,
      metadata: { businessBuyerCode: b.businessBuyerCode },
    });
    await publishDomainEvent({
      eventType: 'SELLER_APPROVED',
      aggregateType: 'BusinessProfile',
      aggregateId: String(b._id),
      payload: { businessBuyerCode: b.businessBuyerCode, status: 'approved' },
      targetUserIds: [String(b.userId)],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_APPROVED',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: { businessBuyerCode: b.businessBuyerCode, notes: b.verificationNotes },
      req,
    });

    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Business buyer approved and activated');
  })
);

router.patch(
  '/business-buyers/:id/reject',
  requirePermission('sellers.verify'),
  validate(z.object({ reason: z.string().min(5, 'Rejection reason (min 5 characters) is mandatory') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: 'rejected',
        rejectionReason: req.body.reason,
        verificationNotes: req.body.reason,
        verifiedBy: req.user!._id,
        verifiedAt: new Date(),
      },
      { new: true }
    );
    if (!b) throw new AppError(404, 'Business buyer not found');

    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'rejected', approvedBy: req.user!._id, approvedAt: new Date(), notes: req.body.reason },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: b.userId,
      event: 'SELLER_REJECTED',
      title: 'Business Application Rejected',
      message: `Your business application "${b.businessName}" was rejected: ${req.body.reason}. You may review and resubmit documents.`,
      metadata: { reason: req.body.reason },
    });
    await publishDomainEvent({
      eventType: 'SELLER_REJECTED',
      aggregateType: 'BusinessProfile',
      aggregateId: String(b._id),
      payload: { status: 'rejected', reason: req.body.reason },
      targetUserIds: [String(b.userId)],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_REJECTED',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: { reason: req.body.reason },
      req,
    });

    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Business buyer application rejected');
  })
);

router.patch(
  '/business-buyers/:id/request-documents',
  requirePermission('sellers.verify'),
  validate(
    z.object({
      requestedDocuments: z.array(z.string().min(2)).min(1, 'Select at least one document to request'),
      notes: z.string().min(3, 'Provide clear instructions for the applicant'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: 'additional_docs_required',
        requestedDocuments: req.body.requestedDocuments,
        verificationNotes: req.body.notes,
        verifiedBy: req.user!._id,
      },
      { new: true }
    );
    if (!b) throw new AppError(404, 'Business buyer not found');

    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'additional_docs_required', notes: req.body.notes },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: b.userId,
      event: 'SELLER_REJECTED',
      title: 'Additional KYC Documents Required',
      message: `Please upload ${req.body.requestedDocuments.join(', ')}: ${req.body.notes}`,
      metadata: { requestedDocuments: req.body.requestedDocuments, notes: req.body.notes },
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_DOCS_REQUESTED',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: req.body,
      req,
    });

    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Additional documents requested from buyer');
  })
);

router.patch(
  '/business-buyers/:id/suspend',
  requirePermission('businesses.manage'),
  validate(z.object({ reason: z.string().min(5, 'Audit suspension reason is required') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: 'suspended',
        suspensionReason: req.body.reason,
        verificationNotes: req.body.reason,
      },
      { new: true }
    );
    if (!b) throw new AppError(404, 'Business buyer not found');

    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'suspended', notes: req.body.reason },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: b.userId,
      event: 'SELLER_SUSPENDED',
      title: 'Business Buyer Account Suspended',
      message: `Your B2B purchasing access for "${b.businessName}" is suspended: ${req.body.reason}. Existing orders and records remain preserved.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_SUSPENDED',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: { reason: req.body.reason },
      req,
    });

    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Business buyer suspended');
  })
);

router.patch(
  '/business-buyers/:id/reactivate',
  requirePermission('businesses.manage'),
  validate(z.object({ notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const b = await BusinessProfile.findByIdAndUpdate(
      req.params.id,
      {
        verificationStatus: 'approved',
        suspensionReason: undefined,
        verificationNotes: req.body.notes || 'Reactivated by Admin',
        verifiedBy: req.user!._id,
        verifiedAt: new Date(),
      },
      { new: true }
    );
    if (!b) throw new AppError(404, 'Business buyer not found');

    await UserRole.updateOne(
      { userId: b.userId, role: 'business_buyer' },
      { approvalStatus: 'approved', notes: 'Reactivated' },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: b.userId,
      event: 'SELLER_APPROVED',
      title: 'Business Buyer Account Reactivated',
      message: `Your B2B purchasing privileges for "${b.businessName}" have been restored.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'BUSINESS_BUYER_REACTIVATED',
      resourceType: 'BusinessProfile',
      resourceId: String(b._id),
      details: { notes: req.body.notes },
      req,
    });

    return ok(res, { ...b.toObject(), documents: attachSignedDocumentUrls(b.documents) }, 'Business buyer reactivated');
  })
);

// 7C. DEDICATED ADMIN WHOLESALER VERIFICATION & KYC WORKFLOW
router.get(
  '/wholesalers/service-pincodes',
  requirePermission('wholesalers.manage'),
  asyncHandler(async (req, res) => {
    const pincodeFilter = req.query.pincode ? String(req.query.pincode).trim() : '';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const f: Record<string, unknown> = {};
    if (pincodeFilter) f.serviceablePincodes = pincodeFilter;
    if (search) {
      f.$or = [
        { wholesalerCode: { $regex: search, $options: 'i' } },
        { companyName: { $regex: search, $options: 'i' } },
        { pincode: { $regex: search, $options: 'i' } },
        { serviceablePincodes: { $regex: search, $options: 'i' } },
      ];
    }

    const wholesalers = await Wholesaler.find(f)
      .select('wholesalerCode companyName businessType pincode serviceablePincodes city approvalStatus updatedAt')
      .sort({ updatedAt: -1 })
      .lean();

    const coverageMap = new Map<
      string,
      { pincode: string; wholesalers: { _id: string; wholesalerCode?: string; companyName: string; approvalStatus: string }[] }
    >();
    for (const w of wholesalers) {
      for (const pin of w.serviceablePincodes || []) {
        if (pincodeFilter && pin !== pincodeFilter) continue;
        if (!coverageMap.has(pin)) {
          coverageMap.set(pin, { pincode: pin, wholesalers: [] });
        }
        coverageMap.get(pin)!.wholesalers.push({
          _id: String(w._id),
          wholesalerCode: w.wholesalerCode,
          companyName: w.companyName,
          approvalStatus: w.approvalStatus,
        });
      }
    }

    const pincodeCoverage = Array.from(coverageMap.values())
      .map((entry) => ({
        pincode: entry.pincode,
        wholesalerCount: entry.wholesalers.length,
        overlapping: entry.wholesalers.length > 1,
        wholesalers: entry.wholesalers,
      }))
      .sort((a, b) => b.wholesalerCount - a.wholesalerCount || a.pincode.localeCompare(b.pincode));

    return ok(res, {
      wholesalers: wholesalers.map((w) => ({
        ...w,
        totalServiceablePincodes: (w.serviceablePincodes || []).length,
      })),
      pincodeCoverage,
      totalWholesalers: wholesalers.length,
      totalUniquePincodes: pincodeCoverage.length,
    });
  })
);

router.get(
  '/wholesalers',
  requirePermission('wholesalers.manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status).trim() : '';
    const businessType = req.query.businessType ? String(req.query.businessType).trim() : '';
    const category = req.query.category ? String(req.query.category).trim() : '';

    const f: Record<string, unknown> = {};
    if (status) f.approvalStatus = status;
    if (businessType) f.businessType = businessType;
    if (category) f.wholesaleCategories = category;
    if (search) {
      f.$or = [
        { wholesalerCode: { $regex: search, $options: 'i' } },
        { companyName: { $regex: search, $options: 'i' } },
        { 'ownerDetails.fullName': { $regex: search, $options: 'i' } },
        { mobile: { $regex: search, $options: 'i' } },
        { gstin: { $regex: search, $options: 'i' } },
        { fssaiNumber: { $regex: search, $options: 'i' } },
        { pincode: { $regex: search, $options: 'i' } },
      ];
    }

    const [items, total, counts] = await Promise.all([
      Wholesaler.find(f)
        .populate('ownerId', 'fullName mobile email status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Wholesaler.countDocuments(f),
      Wholesaler.aggregate([{ $group: { _id: '$approvalStatus', count: { $sum: 1 } } }]),
    ]);

    return ok(res, {
      items: items.map((item) => ({
        ...item,
        documents: attachWholesalerSignedDocUrls(item.documents),
      })),
      statusCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  })
);

router.get(
  '/wholesalers/:id',
  requirePermission('wholesalers.manage'),
  asyncHandler(async (req, res) => {
    const w = await Wholesaler.findById(req.params.id)
      .populate('ownerId', 'fullName mobile email status lastLoginAt')
      .lean();
    if (!w) throw new AppError(404, 'Wholesaler application not found');

    const [productsCount, orderStats, creditAccountsCount] = await Promise.all([
      Product.countDocuments({ sellerType: 'wholesaler', sellerId: w._id }),
      Order.aggregate([
        { $match: { sellerType: 'wholesaler', sellerId: w._id, orderType: 'b2b' } },
        { $group: { _id: null, count: { $sum: 1 }, totalPaise: { $sum: '$totalPaise' } } },
      ]),
      SupplierCreditAccount.countDocuments({ wholesalerId: w._id, status: 'active' }),
    ]);

    return ok(res, {
      ...w,
      documents: attachWholesalerSignedDocUrls(w.documents),
      stats: {
        productsCount,
        ordersCount: orderStats[0]?.count || 0,
        totalSalesPaise: orderStats[0]?.totalPaise || 0,
        creditAccountsCount,
      },
    });
  })
);

router.patch(
  '/wholesalers/:id/review',
  requirePermission('sellers.verify'),
  validate(z.object({ notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findByIdAndUpdate(
      req.params.id,
      {
        approvalStatus: 'under_review',
        verificationNotes: req.body.notes,
        verifiedBy: req.user!._id,
      },
      { new: true }
    );
    if (!w) throw new AppError(404, 'Wholesaler not found');

    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'under_review', notes: req.body.notes },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'REGISTRATION',
      title: 'Wholesaler KYC Under Review',
      message: `Your wholesale supplier application "${w.companyName}" (${w.wholesalerCode || ''}) is under review by our verification team.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_UNDER_REVIEW',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: { notes: req.body.notes, wholesalerCode: w.wholesalerCode },
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Wholesaler marked under review');
  })
);

router.patch(
  '/wholesalers/:id/approve',
  requirePermission('sellers.verify'),
  validate(z.object({ notes: z.string().optional(), panVerified: z.boolean().default(true) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findById(req.params.id);
    if (!w) throw new AppError(404, 'Wholesaler not found');

    if (!w.wholesalerCode) {
      w.wholesalerCode = generateRef('WS');
    }
    w.approvalStatus = 'approved';
    w.verifiedBy = req.user!._id;
    w.verifiedAt = new Date();
    w.verificationNotes = req.body.notes || 'Approved by Admin Verification Team';
    w.rejectionReason = undefined;
    w.suspensionReason = undefined;
    w.requestedDocuments = [];
    if (req.body.panVerified) {
      w.panStatus = 'verified';
    }
    await w.save();

    await User.updateOne(
      { _id: w.ownerId },
      { $addToSet: { roles: 'wholesaler' }, $set: { status: 'active' } }
    );
    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'approved', approvedBy: req.user!._id, approvedAt: new Date(), notes: w.verificationNotes },
      { upsert: true }
    );

    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'SELLER_APPROVED',
      title: 'Wholesale Supplier Approved!',
      message: `Congratulations! "${w.companyName}" (${w.wholesalerCode}) is verified and active. Sign in to manage bulk products and orders.`,
      metadata: { wholesalerCode: w.wholesalerCode },
    });
    await publishDomainEvent({
      eventType: 'SELLER_APPROVED',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { kind: 'WHOLESALER_APPROVED', wholesalerCode: w.wholesalerCode, status: 'approved' },
      targetUserIds: [String(w.ownerId)],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_APPROVED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: { wholesalerCode: w.wholesalerCode, notes: w.verificationNotes },
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Wholesaler approved and activated');
  })
);

router.patch(
  '/wholesalers/:id/reject',
  requirePermission('sellers.verify'),
  validate(z.object({ reason: z.string().min(5, 'Rejection reason (min 5 characters) is mandatory') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findByIdAndUpdate(
      req.params.id,
      {
        approvalStatus: 'rejected',
        rejectionReason: req.body.reason,
        verificationNotes: req.body.reason,
        verifiedBy: req.user!._id,
        verifiedAt: new Date(),
      },
      { new: true }
    );
    if (!w) throw new AppError(404, 'Wholesaler not found');

    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'rejected', approvedBy: req.user!._id, approvedAt: new Date(), notes: req.body.reason },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'SELLER_REJECTED',
      title: 'Wholesale Application Rejected',
      message: `Your wholesale application "${w.companyName}" was rejected: ${req.body.reason}. Review and resubmit documents.`,
      metadata: { reason: req.body.reason },
    });
    await publishDomainEvent({
      eventType: 'SELLER_REJECTED',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { kind: 'WHOLESALER_REJECTED', status: 'rejected', reason: req.body.reason },
      targetUserIds: [String(w.ownerId)],
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_REJECTED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: { reason: req.body.reason, wholesalerCode: w.wholesalerCode },
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Wholesaler application rejected');
  })
);

router.patch(
  '/wholesalers/:id/request-documents',
  requirePermission('sellers.verify'),
  validate(
    z.object({
      requestedDocuments: z.array(z.string().min(2)).min(1, 'Select at least one document to request'),
      notes: z.string().min(3, 'Provide clear instructions for the wholesaler'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findByIdAndUpdate(
      req.params.id,
      {
        approvalStatus: 'additional_docs_required',
        requestedDocuments: req.body.requestedDocuments,
        verificationNotes: req.body.notes,
        verifiedBy: req.user!._id,
      },
      { new: true }
    );
    if (!w) throw new AppError(404, 'Wholesaler not found');

    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'additional_docs_required', notes: req.body.notes },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'SELLER_REJECTED',
      title: 'Additional KYC / Certification Required',
      message: `Please upload ${req.body.requestedDocuments.join(', ')}: ${req.body.notes}`,
      metadata: { requestedDocuments: req.body.requestedDocuments, notes: req.body.notes },
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_DOCS_REQUESTED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: req.body,
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Additional documents requested from wholesaler');
  })
);

router.patch(
  '/wholesalers/:id/suspend',
  requirePermission('wholesalers.manage'),
  validate(z.object({ reason: z.string().min(5, 'Audit suspension reason is required') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findByIdAndUpdate(
      req.params.id,
      {
        approvalStatus: 'suspended',
        suspensionReason: req.body.reason,
        verificationNotes: req.body.reason,
      },
      { new: true }
    );
    if (!w) throw new AppError(404, 'Wholesaler not found');

    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'suspended', notes: req.body.reason },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'SELLER_SUSPENDED',
      title: 'Wholesaler Account Suspended',
      message: `Wholesale access for "${w.companyName}" is suspended: ${req.body.reason}. Existing orders remain preserved.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_SUSPENDED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: { reason: req.body.reason, wholesalerCode: w.wholesalerCode },
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Wholesaler account suspended');
  })
);

router.patch(
  '/wholesalers/:id/reactivate',
  requirePermission('wholesalers.manage'),
  validate(z.object({ notes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const w = await Wholesaler.findByIdAndUpdate(
      req.params.id,
      {
        approvalStatus: 'approved',
        suspensionReason: undefined,
        verificationNotes: req.body.notes || 'Reactivated by Admin',
        verifiedBy: req.user!._id,
        verifiedAt: new Date(),
      },
      { new: true }
    );
    if (!w) throw new AppError(404, 'Wholesaler not found');

    await UserRole.updateOne(
      { userId: w.ownerId, role: 'wholesaler' },
      { approvalStatus: 'approved', notes: 'Reactivated' },
      { upsert: true }
    );
    await notificationService.dispatch({
      userId: w.ownerId,
      event: 'SELLER_APPROVED',
      title: 'Wholesaler Account Reactivated',
      message: `Your wholesale supplier privileges for "${w.companyName}" have been restored.`,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_REACTIVATED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      details: { notes: req.body.notes, wholesalerCode: w.wholesalerCode },
      req,
    });

    return ok(res, { ...w.toObject(), documents: attachWholesalerSignedDocUrls(w.documents) }, 'Wholesaler reactivated');
  })
);

// 8–9. PINCODES & SERVICE AREAS
router.get('/pincodes', requirePermission('pincodes.manage'), asyncHandler(async (_req, res) => ok(res, await PincodeServiceArea.find().sort({ pincode: 1 }))));
router.post(
  '/pincodes',
  requirePermission('pincodes.manage'),
  validate(z.object({ pincode: z.string().regex(/^\d{6}$/), areaName: z.string().min(2), city: z.string().default('Bhopal'), state: z.string().default('Madhya Pradesh'), deliveryRadiusKm: z.number().default(8), isServiceable: z.boolean().default(true) })),
  asyncHandler(async (req, res) => {
    const area = await PincodeServiceArea.findOneAndUpdate({ pincode: req.body.pincode }, req.body, { upsert: true, new: true });
    await publishDomainEvent({ eventType: 'STOCK_UPDATED', aggregateType: 'PincodeServiceArea', aggregateId: String(area._id), payload: { kind: 'PINCODE_SAVED', pincode: area.pincode }, targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner'] });
    return ok(res, area, 'Serviceable pincode saved', 201);
  })
);
router.patch(
  '/pincodes/:id',
  requirePermission('pincodes.manage'),
  validate(z.object({ isServiceable: z.boolean().optional(), deliveryRadiusKm: z.number().optional(), areaName: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const area = await PincodeServiceArea.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!area) throw new AppError(404, 'Service area not found');
    await publishDomainEvent({ eventType: 'STOCK_UPDATED', aggregateType: 'PincodeServiceArea', aggregateId: String(area._id), payload: { kind: 'PINCODE_UPDATED', pincode: area.pincode }, targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner'] });
    return ok(res, area, 'Service area updated');
  })
);

// 10–11. CATEGORIES & PRODUCT MODERATION
router.get('/categories', requirePermission('categories.manage'), asyncHandler(async (_req, res) => ok(res, await Category.find().populate('parentCategoryId', 'name slug').sort({ displayOrder: 1 }))));
router.post(
  '/categories',
  requirePermission('categories.manage'),
  validate(z.object({ name: z.string().min(2), nameHi: z.string().optional(), description: z.string().optional(), descriptionHi: z.string().optional(), parentCategoryId: z.string().optional(), displayOrder: z.number().int().default(0), imageUrl: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`;
    const cat = await Category.create({
      ...req.body,
      slug,
      nameI18n: { en: req.body.name, hi: req.body.nameHi || '' },
      descriptionI18n: { en: req.body.description || '', hi: req.body.descriptionHi || '' },
      parentCategoryId: req.body.parentCategoryId || undefined,
    });
    await publishDomainEvent({ eventType: 'STOCK_UPDATED', aggregateType: 'Category', aggregateId: String(cat._id), payload: { kind: 'CATEGORY_CREATED', name: cat.name }, targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'] });
    return ok(res, cat, 'Category created', 201);
  })
);
router.patch(
  '/categories/:id',
  requirePermission('categories.manage'),
  validate(z.object({ name: z.string().optional(), nameHi: z.string().optional(), isActive: z.boolean().optional(), displayOrder: z.number().int().optional(), parentCategoryId: z.string().nullable().optional() })),
  asyncHandler(async (req, res) => {
    const cat = await Category.findById(req.params.id);
    if (!cat) throw new AppError(404, 'Category not found');
    if (req.body.name !== undefined) cat.name = req.body.name;
    if (req.body.isActive !== undefined) cat.isActive = req.body.isActive;
    if (req.body.displayOrder !== undefined) cat.displayOrder = req.body.displayOrder;
    if (req.body.parentCategoryId !== undefined) cat.parentCategoryId = req.body.parentCategoryId || undefined;
    if (req.body.name || req.body.nameHi !== undefined) {
      cat.nameI18n = { en: cat.name, hi: req.body.nameHi ?? cat.nameI18n?.hi ?? '' };
    }
    await cat.save();
    await publishDomainEvent({ eventType: 'STOCK_UPDATED', aggregateType: 'Category', aggregateId: String(cat._id), payload: { kind: 'CATEGORY_UPDATED', name: cat.name }, targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'] });
    return ok(res, cat, 'Category updated');
  })
);

// 10B. B2B BUSINESS BUYER & WHOLESALER CATEGORIES MANAGEMENT
router.get(
  '/b2b-categories',
  requirePermission('categories.manage'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.kind) filter.kind = String(req.query.kind);
    return ok(res, await B2BCategoryConfig.find(filter).sort({ kind: 1, displayOrder: 1, name: 1 }));
  })
);

router.post(
  '/b2b-categories',
  requirePermission('categories.manage'),
  validate(
    z.object({
      kind: z.enum(['business_buyer', 'wholesaler']),
      name: z.string().min(2).max(100),
      description: z.string().optional(),
      requiresGstin: z.boolean().default(false),
      displayOrder: z.number().int().default(0),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = `${req.body.kind === 'wholesaler' ? 'ws-' : ''}${req.body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}`;
    const doc = await B2BCategoryConfig.create({ ...req.body, slug });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2B_CATEGORY_CREATED',
      resourceType: 'B2BCategoryConfig',
      resourceId: String(doc._id),
      details: req.body,
      req,
    });
    return ok(res, doc, 'B2B category created', 201);
  })
);

router.patch(
  '/b2b-categories/:id',
  requirePermission('categories.manage'),
  validate(
    z.object({
      name: z.string().min(2).max(100).optional(),
      description: z.string().optional(),
      requiresGstin: z.boolean().optional(),
      displayOrder: z.number().int().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await B2BCategoryConfig.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!doc) throw new AppError(404, 'B2B category not found');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'B2B_CATEGORY_UPDATED',
      resourceType: 'B2BCategoryConfig',
      resourceId: String(doc._id),
      details: req.body,
      req,
    });
    return ok(res, doc, 'B2B category updated');
  })
);

router.get(
  '/products',
  requirePermission('products.moderate'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const mod = req.query.moderationStatus ? String(req.query.moderationStatus) : '';
    const filter: Record<string, unknown> = {};
    if (mod) filter.moderationStatus = mod;
    if (search) filter.$or = [{ name: { $regex: search, $options: 'i' } }, { brand: { $regex: search, $options: 'i' } }, { sku: { $regex: search, $options: 'i' } }];
    return ok(res, await Product.find(filter).populate('categoryId', 'name').sort({ createdAt: -1 }).limit(200));
  })
);
router.patch(
  '/products/:id/moderate',
  requirePermission('products.moderate'),
  validate(z.object({ moderationStatus: z.enum(['approved', 'pending', 'flagged']), isActive: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const p = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!p) throw new AppError(404, 'Product not found');
    await publishDomainEvent({ eventType: 'STOCK_UPDATED', aggregateType: 'Product', aggregateId: String(p._id), payload: { kind: 'PRODUCT_MODERATED', moderationStatus: p.moderationStatus }, targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler'] });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'PRODUCT_MODERATED', resourceType: 'Product', resourceId: String(p._id), details: req.body, req });
    return ok(res, p, 'Product moderation updated');
  })
);

// 12–15. ORDERS, PURCHASE ORDERS & RFQs
router.get(
  '/orders',
  requirePermission('orders.view'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.orderType) filter.orderType = req.query.orderType;
    if (req.query.status) filter.status = req.query.status;
    if (req.query.search) filter.orderNumber = { $regex: String(req.query.search), $options: 'i' };
    const orders = await Order.find(filter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(200);
    return ok(res, orders);
  })
);

router.get('/rfqs', requirePermission('rfqs.view'), asyncHandler(async (_req, res) => ok(res, await RFQ.find().populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(150))));
router.get('/purchase-orders', requirePermission('orders.view'), asyncHandler(async (_req, res) => ok(res, await PurchaseOrder.find().populate('buyerId', 'fullName mobile').populate('wholesalerId', 'companyName').sort({ createdAt: -1 }).limit(150))));

// 16–18. PAYMENTS, REFUNDS & SETTLEMENTS
router.get('/payments', requirePermission('payments.view'), asyncHandler(async (_req, res) => ok(res, await Payment.find().populate('orderId', 'orderNumber orderType').sort({ createdAt: -1 }).limit(200))));
router.get('/refunds', requirePermission('refunds.manage'), asyncHandler(async (_req, res) => ok(res, await Refund.find().populate('orderId', 'orderNumber totalPaise').sort({ createdAt: -1 }))));
router.patch(
  '/refunds/:id',
  requirePermission('refunds.manage'),
  validate(z.object({ status: z.enum(['approved', 'processed', 'rejected']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const refund = await Refund.findByIdAndUpdate(req.params.id, { status: req.body.status, processedBy: req.user!._id }, { new: true });
    if (!refund) throw new AppError(404, 'Refund not found');
    if (req.body.status === 'processed') {
      const ord = await Order.findByIdAndUpdate(refund.orderId, { status: 'refunded', paymentStatus: 'refunded' }, { new: true });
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
      if (ord) {
        await publishDomainEvent({ eventType: 'REFUND_COMPLETED', aggregateType: 'Refund', aggregateId: String(refund._id), payload: { refundRef: refund.refundRef, amountPaise: refund.amountPaise }, targetUserIds: [String(ord.buyerId)] });
        await reverseOrderCommissionForEvent({
          orderId: ord._id,
          triggerEvent: refund.amountPaise >= ord.totalPaise ? 'full_refund' : 'partial_refund',
          affectedOrderAmountPaise: refund.amountPaise,
          reason: refund.reason || `Refund ${refund.refundRef} processed`,
          idempotencyKey: refund.returnId ? `rev_ret_or_rfd_${String(refund.returnId)}` : `rev_rfd_${String(refund._id)}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
      }
      await recordRefundJournalAndTax({
        refundId: refund._id,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `REFUND_${req.body.status.toUpperCase()}`, resourceType: 'Refund', resourceId: refund.refundRef, req });
    return ok(res, refund, 'Refund updated');
  })
);

router.get('/settlements', requirePermission('settlements.manage'), asyncHandler(async (_req, res) => ok(res, await Settlement.find().sort({ createdAt: -1 }))));
router.post(
  '/settlements/generate',
  requirePermission('settlements.manage'),
  validate(z.object({ sellerType: z.enum(['shop', 'wholesaler']).optional(), sellerId: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const existingSettledOrderIds = new Set(
      (await Settlement.find().select('orderIds').lean()).flatMap((s) => (s.orderIds || []).map((id) => String(id)))
    );
    const filter: Record<string, unknown> = { status: 'delivered', paymentStatus: 'paid' };
    if (req.body.sellerType) filter.sellerType = req.body.sellerType;
    if (req.body.sellerId) filter.sellerId = req.body.sellerId;

    const candidateOrders = (await Order.find(filter).lean()).filter((o) => !existingSettledOrderIds.has(String(o._id)));
    if (candidateOrders.length === 0) {
      if (req.body.sellerId) throw new AppError(400, 'No eligible delivered & paid orders to settle');
      return ok(res, { createdCount: 0, batches: [] }, 'No unsettled delivered & paid orders remaining');
    }

    const grouped = new Map<string, typeof candidateOrders>();
    for (const o of candidateOrders) {
      const k = `${o.sellerType}:${String(o.sellerId)}`;
      const list = grouped.get(k) || [];
      list.push(o);
      grouped.set(k, list);
    }

    const created: unknown[] = [];
    for (const [k, orders] of grouped.entries()) {
      const [sType, sId] = k.split(':') as ['shop' | 'wholesaler', string];
      const grossPaise = orders.reduce((s, o) => s + o.totalPaise, 0);
      const platformFeePaise = orders.reduce((s, o) => s + o.platformFeePaise, 0);
      const netPayablePaise = grossPaise - platformFeePaise;
      const stl = await Settlement.create({
        settlementRef: generateRef('STL'),
        sellerType: sType,
        sellerId: sId,
        orderIds: orders.map((o) => o._id),
        grossPaise,
        platformFeePaise,
        refundDeductionPaise: 0,
        netPayablePaise,
        status: 'pending',
      });
      created.push(stl);
    }
    return ok(res, req.body.sellerId ? created[0] : { createdCount: created.length, batches: created }, `${created.length} settlement batch(es) generated`, 201);
  })
);

router.patch(
  '/settlements/:id/settle',
  requirePermission('settlements.manage'),
  validate(z.object({ utrNumber: z.string().min(4).optional(), payoutReference: z.string().min(4).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const utr = req.body.utrNumber || req.body.payoutReference;
    if (!utr || utr.trim().length < 4) throw new AppError(400, 'UTR / payout reference is required');
    const stl = await Settlement.findByIdAndUpdate(
      req.params.id,
      { status: 'settled', utrNumber: utr.trim(), settledAt: new Date() },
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
      description: `Seller settlement ${stl.settlementRef} UTR ${utr.trim()}`,
    });
    await publishDomainEvent({ eventType: 'SETTLEMENT_COMPLETED', aggregateType: 'Settlement', aggregateId: String(stl._id), payload: { settlementRef: stl.settlementRef, netPayablePaise: stl.netPayablePaise } });
    for (const oid of stl.orderIds || []) {
      await evaluateAndRecognizeOrderCommission({
        orderId: oid,
        eventType: 'payment_settled',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        idempotencyKey: `${String(oid)}:payment_settled:${stl.settlementRef}`,
      });
    }
    await recordPayoutSettlementJournal({
      settlementId: stl._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'SETTLEMENT_SETTLED', resourceType: 'Settlement', resourceId: stl.settlementRef, details: { utrNumber: utr.trim() }, req });
    return ok(res, stl, 'Settlement marked settled');
  })
);

router.get(
  '/settlements/retailer-payouts',
  requirePermission('settlements.manage'),
  asyncHandler(async (req, res) => {
    const query: Record<string, unknown> = {};
    if (req.query.shopId) query.shopId = req.query.shopId;
    if (req.query.status && req.query.status !== 'all') query.status = req.query.status;
    const payouts = await RetailerPayout.find(query).populate('shopId', 'name pincode').sort({ createdAt: -1 }).limit(150).lean();
    return ok(res, payouts);
  })
);

router.patch(
  '/settlements/retailer-payouts/:payoutId/transition',
  requirePermission('settlements.manage'),
  validate(
    z.object({
      targetStatus: z.enum(['pending', 'processing', 'paid', 'failed', 'on_hold']),
      utrNumber: z.string().max(80).optional(),
      providerReference: z.string().max(120).optional(),
      reason: z.string().max(300).optional(),
      notes: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await transitionRetailerPayoutStatus({
      payoutId: String(req.params.payoutId),
      targetStatus: req.body.targetStatus,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      utrNumber: req.body.utrNumber,
      providerReference: req.body.providerReference,
      reason: req.body.reason,
      notes: req.body.notes,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_PAYOUT_${req.body.targetStatus.toUpperCase()}`,
      resourceType: 'RetailerPayout',
      resourceId: result.payout.payoutId,
      details: req.body,
      req,
    });
    return ok(res, result.payout, `Retailer payout updated to ${result.payout.status}`);
  })
);

router.patch(
  '/settlements/retailer-bank-verify/:shopId',
  requirePermission('settlements.manage'),
  validate(
    z.object({
      bankAccountId: z.string().optional(),
      status: z.enum(['verified', 'rejected']),
      notes: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const verified = await adminVerifyRetailerBankAccount({
      shopId: String(req.params.shopId),
      bankAccountId: req.body.bankAccountId,
      status: req.body.status,
      notes: req.body.notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_BANK_${req.body.status.toUpperCase()}`,
      resourceType: 'RetailerBankAccount',
      resourceId: String(verified._id),
      details: { shopId: req.params.shopId, status: req.body.status },
      req,
    });
    return ok(res, verified, `Retailer bank account ${req.body.status}`);
  })
);

router.get(
  '/delivery/overview',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => {
    const [policy, totalStaff, activeStaff, totalDeliveries, failedReturns, proofs] = await Promise.all([
      getAdminDeliveryPolicy(),
      DeliveryPartner.countDocuments(),
      DeliveryPartner.countDocuments({ employmentStatus: 'active' }),
      Delivery.countDocuments(),
      RetailerDeliveryReturn.find().sort({ createdAt: -1 }).limit(50).lean(),
      RetailerDeliveryProof.find().select('-otpHash').sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    return ok(res, { policy, totalStaff, activeStaff, totalDeliveries, failedReturns, proofs });
  })
);

router.get(
  '/delivery/staff',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => {
    const staff = await DeliveryPartner.find().populate('userId', 'fullName mobile').populate('shopId', 'name city').sort({ createdAt: -1 }).limit(150).lean();
    return ok(res, staff);
  })
);

router.get(
  '/delivery/policy',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => ok(res, await getAdminDeliveryPolicy()))
);

router.put(
  '/delivery/policy',
  requirePermission('settings.manage'),
  validate(
    z.object({
      maxDeliveryRadiusKm: z.number().min(1).max(200).optional(),
      maxDeliveryFeePaise: z.number().int().min(0).optional(),
      allowPickupFee: z.boolean().optional(),
      mandatoryOtpForHighValueAbovePaise: z.number().int().min(0).optional(),
      requireVerifiedRiderForAssignment: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await updateAdminDeliveryPolicy(req.body, req.user!._id);
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ADMIN_DELIVERY_POLICY_UPDATED',
      resourceType: 'SystemSetting',
      resourceId: 'admin_delivery_policy',
      details: updated as unknown as Record<string, unknown>,
      req,
    });
    return ok(res, updated, 'Platform delivery policy updated');
  })
);

// 19–23. CREDIT MONITORING, LENDERS & CREDIT ANALYTICS (Read-only underwriting protection!)
router.get(
  '/credit-monitoring',
  requirePermission('credit.monitor'),
  asyncHandler(async (_req, res) => {
    const [shopkeeperCredit, supplierCredit, lenderApps, lenderConfigs, lenderTransactions] = await Promise.all([
      ShopkeeperCreditAccount.find().populate('shopId', 'name').populate('customerId', 'fullName mobile').lean(),
      SupplierCreditAccount.find().populate('wholesalerId', 'companyName').populate('buyerId', 'fullName mobile').lean(),
      LenderApplication.find().populate('applicantId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      LenderConfig.find().lean(),
      LenderTransaction.find().sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return ok(res, { shopkeeperCredit, supplierCredit, lenderApps, lenderConfigs, lenderTransactions });
  })
);

router.post(
  '/lenders',
  requirePermission('lenders.manage'),
  validate(z.object({ code: z.string().min(3), name: z.string().min(3), rbiRegulatedEntityName: z.string().min(3), isMock: z.boolean().default(true), minAmountPaise: z.number().int().default(50000), maxAmountPaise: z.number().int().default(50000000) })),
  asyncHandler(async (req, res) => {
    const cfg = await LenderConfig.findOneAndUpdate({ code: req.body.code }, req.body, { upsert: true, new: true });
    return ok(res, cfg, 'Lender partner config saved', 201);
  })
);

// 24. COUPONS & PROMOTIONS
router.get('/coupons', requirePermission('promotions.manage'), asyncHandler(async (_req, res) => ok(res, await Coupon.find().sort({ createdAt: -1 }))));
router.post(
  '/coupons',
  requirePermission('promotions.manage'),
  validate(z.object({ code: z.string().min(3), title: z.string(), discountType: z.enum(['percentage', 'flat']), discountValue: z.number().int().positive(), minOrderPaise: z.number().int().default(0), validDays: z.number().int().default(30) })),
  asyncHandler(async (req, res) => {
    const c = await Coupon.create({ ...req.body, code: req.body.code.toUpperCase(), validFrom: new Date(), validUntil: new Date(Date.now() + req.body.validDays * 86400000) });
    await publishDomainEvent({ eventType: 'COMMISSION_UPDATED', aggregateType: 'Coupon', aggregateId: String(c._id), payload: { kind: 'COUPON_CREATED', code: c.code }, targetRoles: ['super_admin', 'customer', 'business_buyer'] });
    return ok(res, c, 'Platform coupon created', 201);
  })
);
router.patch(
  '/coupons/:id',
  requirePermission('promotions.manage'),
  validate(z.object({ isActive: z.boolean() })),
  asyncHandler(async (req, res) => {
    const c = await Coupon.findByIdAndUpdate(req.params.id, { isActive: req.body.isActive }, { new: true });
    if (c) {
      await publishDomainEvent({ eventType: 'COMMISSION_UPDATED', aggregateType: 'Coupon', aggregateId: String(c._id), payload: { kind: 'COUPON_UPDATED', code: c.code }, targetRoles: ['super_admin', 'customer', 'business_buyer'] });
    }
    return ok(res, c, 'Coupon updated');
  })
);

// 25 & 27. MEMBERSHIP PLANS & SUBSCRIPTIONS
router.get('/memberships', requirePermission('memberships.manage'), asyncHandler(async (_req, res) => ok(res, await MembershipPlan.find().sort({ createdAt: -1 }))));
router.post(
  '/memberships',
  requirePermission('memberships.manage'),
  validate(z.object({ code: z.string().min(2), name: z.string().min(2), targetRole: z.enum(['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler']), pricePaise: z.number().int().min(0), billingCycle: z.enum(['monthly', 'quarterly', 'yearly']).default('monthly'), commissionDiscountBps: z.number().int().default(0), benefits: z.array(z.string()).default([]) })),
  asyncHandler(async (req, res) => ok(res, await MembershipPlan.create(req.body), 'Membership plan created', 201))
);
router.get('/subscriptions', requirePermission('subscriptions.manage'), asyncHandler(async (_req, res) => ok(res, await SellerSubscription.find().populate('subscriberId', 'fullName mobile').populate('planId', 'name code pricePaise').sort({ createdAt: -1 }))));

// 26. DYNAMIC VERSIONED COMMISSION MANAGEMENT
router.get('/commissions', requirePermission('commissions.manage'), asyncHandler(async (_req, res) => ok(res, await CommissionRule.find().sort({ code: 1, version: -1 }))));
router.post(
  '/commissions',
  requirePermission('commissions.manage'),
  validate(
    z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      channel: z.enum(['b2c', 'b2b', 'pos', 'khata', 'lender', 'advertising', 'subscription', 'delivery']),
      revenueType: z.enum([
        'order_commission',
        'seller_subscription',
        'featured_listing',
        'sponsored_product',
        'delivery_charge',
        'wholesaler_subscription',
        'premium_listing',
        'sponsored_supplier',
        'business_membership',
        'pos_subscription',
        'khata_premium',
        'lender_partnership_fee',
        'advertising',
      ]),
      feeMode: z.enum(['percentage', 'fixed']).default('percentage'),
      rateBps: z.number().int().min(0).max(5000).default(0),
      fixedPaise: z.number().int().min(0).default(0),
      minFeePaise: z.number().int().min(0).default(0),
      maxFeePaise: z.number().int().optional(),
      sellerType: z.enum(['all', 'shop', 'wholesaler']).optional(),
      sellerId: z.string().optional(),
      categoryId: z.string().optional(),
      productId: z.string().optional(),
      city: z.string().optional(),
      tierMinPaise: z.number().int().min(0).optional(),
      effectiveFrom: z.string().optional(),
      effectiveTo: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase();
    const latest = await CommissionRule.findOne({ code }).sort({ version: -1 });
    const nextVersion = latest ? latest.version + 1 : 1;
    // Deactivate prior versions of the same code so future transactions use the new version without touching history
    await CommissionRule.updateMany({ code, isActive: true }, { isActive: false });
    const rule = await CommissionRule.create({
      ...req.body,
      code,
      version: nextVersion,
      effectiveFrom: req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date(),
      effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined,
      isActive: true,
      createdBy: req.user!._id,
    });
    await publishDomainEvent({ eventType: 'COMMISSION_UPDATED', aggregateType: 'CommissionRule', aggregateId: String(rule._id), payload: { code: rule.code, version: rule.version } });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'COMMISSION_RULE_VERSIONED', resourceType: 'CommissionRule', resourceId: `${code}@v${nextVersion}`, details: req.body, req });
    return ok(res, rule, `Commission rule ${code} v${nextVersion} published`, 201);
  })
);
router.patch(
  '/commissions/:id/toggle',
  requirePermission('commissions.manage'),
  validate(z.object({ isActive: z.boolean() })),
  asyncHandler(async (req, res) => ok(res, await CommissionRule.findByIdAndUpdate(req.params.id, { isActive: req.body.isActive }, { new: true }), 'Commission rule toggled'))
);
router.get('/commission-logs', requirePermission('commissions.manage'), asyncHandler(async (_req, res) => ok(res, await CommissionCalculationLog.find().sort({ createdAt: -1 }).limit(150))));

// 28. ADVERTISING MANAGEMENT
router.get('/ads', requirePermission('advertising.manage'), asyncHandler(async (_req, res) => ok(res, await AdCampaign.find().sort({ createdAt: -1 }))));
router.post(
  '/ads',
  requirePermission('advertising.manage'),
  validate(z.object({ title: z.string().min(2), sellerType: z.enum(['shop', 'wholesaler']), sellerId: z.string(), adType: z.enum(['featured_listing', 'sponsored_product', 'sponsored_supplier', 'banner']), budgetPaise: z.number().int().min(0), endDays: z.number().int().default(30) })),
  asyncHandler(async (req, res) => {
    const ad = await AdCampaign.create({ ...req.body, startDate: new Date(), endDate: new Date(Date.now() + req.body.endDays * 86400000) });
    return ok(res, ad, 'Ad campaign created', 201);
  })
);
router.patch('/ads/:id', requirePermission('advertising.manage'), validate(z.object({ status: z.enum(['pending', 'active', 'paused', 'completed']) })), asyncHandler(async (req, res) => ok(res, await AdCampaign.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true }), 'Ad updated')));

// 29. REVIEWS & COMPLAINTS
router.get('/reviews', requirePermission('reviews.manage'), asyncHandler(async (_req, res) => ok(res, await Review.find().populate('authorId', 'fullName mobile').sort({ createdAt: -1 }).limit(100))));
router.get('/support', requirePermission('reviews.manage'), asyncHandler(async (_req, res) => ok(res, await SupportTicket.find().populate('userId', 'fullName mobile').sort({ createdAt: -1 }))));
router.patch(
  '/support/:id',
  requirePermission('reviews.manage'),
  validate(
    z.object({
      status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      ticketType: z.enum(['customer', 'retailer', 'wholesaler', 'payment', 'credit', 'order', 'refund']).optional(),
      internalNotes: z.string().optional(),
      resolutionNotes: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res) => ok(res, await SupportTicket.findByIdAndUpdate(req.params.id, req.body, { new: true }), 'Ticket updated'))
);

// 31–33. CMS, FAQ & POLICY MANAGEMENT
router.get('/cms', requirePermission('cms.manage'), asyncHandler(async (_req, res) => ok(res, await CMSPage.find().sort({ slug: 1 }))));
router.put(
  '/cms/:slug',
  requirePermission('cms.manage'),
  validate(
    z.object({
      title: z.string().min(2),
      titleHi: z.string().optional(),
      content: z.string().min(5),
      contentHi: z.string().optional(),
      sectionType: z.enum(['legal', 'info']).default('legal'),
      status: z.enum(['draft', 'published']).default('published'),
      isPublished: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug).toLowerCase();
    const existing = await CMSPage.findOne({ slug });
    const nextVersion = existing ? (existing.version || 1) + 1 : 1;
    const isPub = req.body.isPublished !== undefined ? req.body.isPublished : req.body.status === 'published';
    const snapshot = existing
      ? {
          version: existing.version || 1,
          title: existing.title,
          titleHi: existing.titleI18n?.hi || '',
          content: existing.content,
          contentHi: existing.contentI18n?.hi || '',
          savedAt: new Date(),
          savedBy: req.user!._id,
        }
      : null;

    const updatePayload: Record<string, unknown> = {
      title: req.body.title,
      titleI18n: { en: req.body.title, hi: req.body.titleHi || existing?.titleI18n?.hi || '' },
      content: req.body.content,
      contentI18n: { en: req.body.content, hi: req.body.contentHi || existing?.contentI18n?.hi || '' },
      sectionType: req.body.sectionType,
      status: req.body.status,
      isPublished: isPub,
      version: nextVersion,
      updatedBy: req.user!._id,
    };
    const updateOp = snapshot
      ? { $set: updatePayload, $push: { history: { $each: [snapshot], $slice: -10 } } }
      : { $set: updatePayload };

    const page = await CMSPage.findOneAndUpdate({ slug }, updateOp, { upsert: true, new: true });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'CMS_PAGE_SAVED', resourceType: 'CMSPage', resourceId: `${slug}@v${nextVersion}`, req });
    return ok(res, page, 'CMS page saved');
  })
);
router.get('/faqs', requirePermission('cms.manage'), asyncHandler(async (_req, res) => ok(res, await FAQ.find().sort({ displayOrder: 1 }))));
router.post(
  '/faqs',
  requirePermission('cms.manage'),
  validate(
    z.object({
      question: z.string().min(3),
      questionHi: z.string().optional(),
      answer: z.string().min(3),
      answerHi: z.string().optional(),
      category: z.string().default('General'),
      displayOrder: z.number().int().default(0),
    })
  ),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await FAQ.create({
        ...req.body,
        questionI18n: { en: req.body.question, hi: req.body.questionHi || '' },
        answerI18n: { en: req.body.answer, hi: req.body.answerHi || '' },
      }),
      'FAQ created',
      201
    )
  )
);

// 34. CENTRALIZED NOTIFICATION MANAGEMENT
router.get('/notifications/templates', requirePermission('notifications.manage'), asyncHandler(async (_req, res) => ok(res, await NotificationTemplate.find().sort({ event: 1 }))));
router.put(
  '/notifications/templates',
  requirePermission('notifications.manage'),
  validate(
    z.object({
      event: z.string().min(2),
      category: z.enum(['order', 'payment', 'credit', 'promotional', 'general']).default('general'),
      titleTemplate: z.string().min(2),
      bodyTemplate: z.string().min(2),
      titleTemplateHi: z.string().optional(),
      bodyTemplateHi: z.string().optional(),
      enabledChannels: z.array(z.enum(['in_app', 'email', 'sms', 'whatsapp'])),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req, res) => ok(res, await NotificationTemplate.findOneAndUpdate({ event: req.body.event.toUpperCase() }, req.body, { upsert: true, new: true }), 'Notification template saved'))
);
router.get('/notifications/logs', requirePermission('notifications.manage'), asyncHandler(async (_req, res) => ok(res, await NotificationLog.find().populate('userId', 'fullName mobile').sort({ createdAt: -1 }).limit(150))));
router.post('/notifications/logs/:id/retry', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
  const retried = await notificationService.retryLog(String(req.params.id));
  if (!retried) throw new AppError(404, 'Log entry not found');
  return ok(res, retried, 'Notification delivery retried');
}));
router.post(
  '/notifications/broadcast',
  requirePermission('notifications.manage'),
  validate(
    z.object({
      targetRole: z.string().default('customer'),
      title: z.string().min(2),
      message: z.string().min(3),
      titleHi: z.string().optional(),
      messageHi: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const recipients = await User.find({ roles: req.body.targetRole, status: 'active' }).select('_id').limit(100).lean();
    for (const u of recipients) {
      await notificationService.dispatch({
        userId: u._id,
        event: 'ADMIN_BROADCAST',
        title: req.body.title,
        message: req.body.message,
        titleHi: req.body.titleHi,
        messageHi: req.body.messageHi,
      });
    }
    return ok(res, { sentCount: recipients.length }, 'Broadcast dispatched');
  })
);
router.post(
  '/notifications/due-reminders/run',
  requirePermission('notifications.manage'),
  validate(z.object({ customerId: z.string().optional() }).optional()),
  asyncHandler(async (req, res) => {
    const summary = await dispatchDueCreditReminders({ customerId: req.body?.customerId });
    return ok(res, summary, 'Due credit reminders processed idempotently');
  })
);

// 35. STAFF & GRANULAR ROLE MANAGEMENT
router.get('/permissions', requirePermission('staff.manage'), asyncHandler(async (_req, res) => ok(res, { allPermissions: ALL_ADMIN_PERMISSIONS, defaults: DEFAULT_STAFF_ROLE_PERMISSIONS })));
router.get('/staff/roles', requirePermission('staff.manage'), asyncHandler(async (_req, res) => ok(res, await AdminStaffRole.find().sort({ code: 1 }))));
router.post(
  '/staff/roles',
  requirePermission('staff.manage'),
  validate(z.object({ code: z.string().min(2), name: z.string().min(2), description: z.string().default(''), permissions: z.array(z.string()) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const role = await AdminStaffRole.findOneAndUpdate({ code: req.body.code.toLowerCase() }, req.body, { upsert: true, new: true });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'STAFF_ROLE_SAVED', resourceType: 'AdminStaffRole', resourceId: role.code, req });
    return ok(res, role, 'Staff role saved', 201);
  })
);
router.get('/staff/assignments', requirePermission('staff.manage'), asyncHandler(async (_req, res) => ok(res, await AdminStaffAssignment.find().populate('userId', 'fullName mobile email').sort({ createdAt: -1 }))));
router.post(
  '/staff/assignments',
  requirePermission('staff.manage'),
  validate(z.object({ mobile: z.string().regex(/^[6-9]\d{9}$/), staffRoleCode: z.string().min(2), customPermissions: z.array(z.string()).default([]) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const target = await User.findOne({ mobile: req.body.mobile });
    if (!target) throw new AppError(404, 'User with mobile not found');
    const assignment = await AdminStaffAssignment.findOneAndUpdate(
      { userId: target._id },
      { userId: target._id, staffRoleCode: req.body.staffRoleCode.toLowerCase(), customPermissions: req.body.customPermissions, assignedBy: req.user!._id, isActive: true },
      { upsert: true, new: true }
    );
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'STAFF_ASSIGNED', resourceType: 'AdminStaffAssignment', resourceId: String(target._id), details: req.body, req });
    return ok(res, assignment, 'Staff role assigned', 201);
  })
);

// 36–37. AUDIT LOGS, DOMAIN EVENT OUTBOX & SYSTEM SETTINGS
router.get('/audit-logs', requirePermission('audit.view'), asyncHandler(async (_req, res) => ok(res, await AuditLog.find().populate('actorId', 'fullName mobile').sort({ createdAt: -1 }).limit(200))));
router.get('/events/outbox', requirePermission('audit.view'), asyncHandler(async (_req, res) => ok(res, await DomainEventOutbox.find().sort({ createdAt: -1 }).limit(100))));
router.get('/settings', requirePermission('settings.manage'), asyncHandler(async (_req, res) => ok(res, await SystemSetting.find())));
router.put(
  '/settings',
  requirePermission('settings.manage'),
  validate(z.object({ key: z.string().min(2), value: z.any(), description: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const s = await SystemSetting.findOneAndUpdate({ key: req.body.key }, req.body, { upsert: true, new: true });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'SETTING_UPDATED', resourceType: 'SystemSetting', resourceId: req.body.key, req });
    return ok(res, s, 'Setting updated');
  })
);

export default router;
