import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BusinessProfile, Shop } from '../../models/Business.js';
import { ContractPrice, Product, WholesalePriceHistory } from '../../models/Catalog.js';
import { Payment, Refund, SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { SupportTicket } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import {
  RetailerActivity,
  RetailerRelationship,
  WholesalerRetailerPrice,
} from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import {
  getRetailerSettingsDoc,
  maskGstinForViewer,
  recordRetailerActivity,
  syncRetailerRelationshipsFromActivity,
} from '../../services/retailerCrmService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildXlsxBuffer } from '../../utils/reportExporters.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function formatRetailerCode(r: { retailerCode?: string; _id: unknown }) {
  return r.retailerCode || `RET-${String(r._id).slice(-6).toUpperCase()}`;
}

async function resolveRelOr404(id: string, wholesalerId: Types.ObjectId) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid retailer relationship ID', 'INVALID_ID');
  const rel = await RetailerRelationship.findOne({ _id: id, wholesalerId });
  if (!rel) throw new AppError(404, 'Retailer relationship record not found', 'NOT_FOUND');
  return rel;
}

// 1. Retailer Dashboard KPIs + All Retailers Directory
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    await syncRetailerRelationshipsFromActivity(w._id);

    const [rels, orders, creditAccts, contracts, retailerPrices, settings] = await Promise.all([
      RetailerRelationship.find({ wholesalerId: w._id }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditAccount.find({ wholesalerId: w._id }).lean(),
      ContractPrice.find({ wholesalerId: w._id, isActive: true, status: 'active' }).lean(),
      WholesalerRetailerPrice.find({ wholesalerId: w._id, isActive: true, status: 'active' }).lean(),
      getRetailerSettingsDoc(w._id),
    ]);

    const orderIds = orders.map((o) => o._id);
    const payments = orderIds.length
      ? await Payment.find({ orderId: { $in: orderIds }, status: 'verified' }).lean()
      : [];
    const creditTxns = await SupplierCreditTransaction.find({ wholesalerId: w._id, type: 'repayment' }).lean();

    const now = new Date();
    const recentOrderCutoff = new Date(now.getTime() - 30 * 86400000);
    const creditByBuyer = new Map(creditAccts.map((c) => [String(c.buyerId), c]));
    const maskGstin = !actor.isOwner && settings.maskRetailerGstinForStaff;

    const enriched = rels.map((r) => {
      const bid = String(r.buyerId);
      const bOrders = orders.filter((o) => String(o.buyerId) === bid);
      const validOrders = bOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
      const totalPurchasePaise = validOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
      const lastOrder = bOrders[0];
      const cred = creditByBuyer.get(bid);
      const isOverdue = Boolean(
        cred &&
          cred.outstandingPaise > 0 &&
          cred.nextDueDate &&
          new Date(cred.nextDueDate).getTime() < now.getTime()
      );
      const isRecent = Boolean(lastOrder && new Date((lastOrder as { createdAt?: Date }).createdAt || 0) >= recentOrderCutoff);
      const creditLimitPaise = cred?.creditLimitPaise || 0;
      const outstandingPaise = cred?.outstandingPaise || 0;
      const availableCreditPaise = Math.max(0, creditLimitPaise - outstandingPaise);
      const utilizationPct = creditLimitPaise > 0 ? Math.min(100, Math.round((outstandingPaise / creditLimitPaise) * 100)) : 0;

      const customPriceCount =
        contracts.filter((c) => String(c.buyerId) === bid).length +
        retailerPrices.filter((rp) => String(rp.buyerId) === bid).length;

      return {
        ...r,
        retailerCode: formatRetailerCode(r),
        gstin: maskGstinForViewer(r.gstin, maskGstin),
        gstVerified: Boolean(r.gstin),
        isServiceable: Boolean(r.pincode && (w.serviceablePincodes || []).includes(r.pincode)),
        totalOrders: bOrders.length,
        totalPurchasePaise,
        lastOrderAt: (lastOrder as { createdAt?: Date } | undefined)?.createdAt || null,
        creditLimitPaise,
        outstandingPaise,
        availableCreditPaise,
        utilizationPct,
        creditStatus: cred?.status || 'none',
        creditAccountId: cred?._id ? String(cred._id) : null,
        nextDueDate: cred?.nextDueDate || null,
        isOverdue,
        isRecentBuyer: isRecent,
        customPriceCount,
      };
    });

    const totalPaymentsReceivedPaise =
      payments.reduce((s, p) => s + (p.amountPaise || 0), 0) +
      creditTxns.reduce((s, t) => s + (t.amountPaise || 0), 0);

    const kpis = {
      totalRetailers: enriched.length,
      newRetailerRequests: enriched.filter((r) => r.status === 'pending' && (!r.onboardingStage || r.onboardingStage === 'requested')).length,
      pendingApproval: enriched.filter((r) => r.status === 'pending').length,
      approvedRetailers: enriched.filter((r) => r.status === 'approved').length,
      activeRetailers: enriched.filter((r) => r.status === 'active').length,
      inactiveRetailers: enriched.filter((r) => r.status === 'inactive').length,
      blockedRetailers: enriched.filter((r) => r.status === 'blocked').length,
      totalPurchaseValuePaise: enriched.reduce((s, r) => s + r.totalPurchasePaise, 0),
      totalOutstandingCreditPaise: enriched.reduce((s, r) => s + r.outstandingPaise, 0),
      totalCreditLimitAssignedPaise: enriched.reduce((s, r) => s + r.creditLimitPaise, 0),
      totalCreditUtilizedPaise: enriched.reduce((s, r) => s + r.outstandingPaise, 0),
      totalPaymentsReceivedPaise,
      retailersWithOverduePayments: enriched.filter((r) => r.isOverdue).length,
      retailersWithRecentOrders: enriched.filter((r) => r.isRecentBuyer).length,
    };

    // Filtering
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const stageFilter = req.query.onboardingStage ? String(req.query.onboardingStage).trim() : '';
    const cityFilter = req.query.city ? String(req.query.city).trim().toLowerCase() : '';
    const pincodeFilter = req.query.pincode ? String(req.query.pincode).trim() : '';
    const overdueOnly = req.query.overdue === 'true';
    const recentOnly = req.query.recent === 'true';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;
    const sortBy = req.query.sortBy ? String(req.query.sortBy) : 'purchase_desc';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    let filtered = enriched;
    if (statusFilter && statusFilter !== 'all') {
      filtered = filtered.filter((r) => r.status === statusFilter);
    }
    if (stageFilter) filtered = filtered.filter((r) => (r.onboardingStage || 'requested') === stageFilter);
    if (cityFilter) filtered = filtered.filter((r) => (r.city || '').toLowerCase().includes(cityFilter));
    if (pincodeFilter) filtered = filtered.filter((r) => (r.pincode || '').includes(pincodeFilter));
    if (overdueOnly) filtered = filtered.filter((r) => r.isOverdue);
    if (recentOnly) filtered = filtered.filter((r) => r.isRecentBuyer);
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      filtered = filtered.filter((r) => new Date((r as { createdAt?: Date }).createdAt || 0) >= fromDate);
    }
    if (toDate && !Number.isNaN(toDate.getTime())) {
      filtered = filtered.filter((r) => new Date((r as { createdAt?: Date }).createdAt || 0) <= toDate);
    }
    if (search) {
      filtered = filtered.filter(
        (r) =>
          r.businessName.toLowerCase().includes(search) ||
          r.ownerName.toLowerCase().includes(search) ||
          r.mobile.includes(search) ||
          r.retailerCode.toLowerCase().includes(search) ||
          (r.pincode || '').includes(search) ||
          (r.city || '').toLowerCase().includes(search)
      );
    }

    if (sortBy === 'outstanding_desc') filtered.sort((a, b) => b.outstandingPaise - a.outstandingPaise);
    else if (sortBy === 'purchase_asc') filtered.sort((a, b) => a.totalPurchasePaise - b.totalPurchasePaise);
    else if (sortBy === 'newest') {
      filtered.sort(
        (a, b) =>
          new Date((b as { createdAt?: Date }).createdAt || 0).getTime() -
          new Date((a as { createdAt?: Date }).createdAt || 0).getTime()
      );
    } else filtered.sort((a, b) => b.totalPurchasePaise - a.totalPurchasePaise);

    if (req.query.export === 'csv' || req.query.export === 'xlsx') {
      const headers = [
        'Retailer ID',
        'Business Name',
        'Owner Name',
        'Mobile',
        'Email',
        'City',
        'State',
        'Pincode',
        'GSTIN',
        'Status',
        'Onboarding Stage',
        'Total Orders',
        'Total Purchase (INR)',
        'Credit Limit (INR)',
        'Outstanding (INR)',
      ];
      const rows = filtered.map((r) => [
        r.retailerCode,
        r.businessName,
        r.ownerName,
        r.mobile,
        r.email || '',
        r.city || '',
        r.state || '',
        r.pincode || '',
        r.gstin || '',
        r.status,
        r.onboardingStage || '',
        String(r.totalOrders),
        (r.totalPurchasePaise / 100).toFixed(2),
        (r.creditLimitPaise / 100).toFixed(2),
        (r.outstandingPaise / 100).toFixed(2),
      ]);
      if (req.query.export === 'xlsx') {
        const buf = buildXlsxBuffer({
          title: 'Wholesaler Retailer CRM Directory',
          summaryRows: [['Total Retailers', rows.length]],
          headers,
          rows,
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-retailers.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-retailers.csv"');
      return res.status(200).send(csv);
    }

    const cities = [...new Set(enriched.map((r) => r.city).filter(Boolean))];
    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);

    return ok(res, {
      kpis,
      items,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      cities,
      settings,
    });
  })
);

// 2. Onboarding Requests Queue (New Requests + Pending Review + Info Requested)
router.get(
  '/requests',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const stage = req.query.stage ? String(req.query.stage) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    const rels = await RetailerRelationship.find({
      wholesalerId: actor.wholesaler._id,
      status: 'pending',
      ...(stage ? { onboardingStage: stage } : {}),
    })
      .sort({ createdAt: -1 })
      .lean();

    const buyerIds = rels.map((r) => r.buyerId);
    const [bps, users] = await Promise.all([
      BusinessProfile.find({ userId: { $in: buyerIds } }).select('userId verificationStatus gstin panNumber businessName').lean(),
      User.find({ _id: { $in: buyerIds } }).select('fullName status createdAt').lean(),
    ]);
    const bpMap = new Map(bps.map((b) => [String(b.userId), b]));
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    let items = rels.map((r) => {
      const bp = bpMap.get(String(r.buyerId));
      const u = userMap.get(String(r.buyerId));
      return {
        ...r,
        retailerCode: formatRetailerCode(r),
        verificationStatus: bp?.verificationStatus || u?.status || 'unverified',
        isServiceable: Boolean(r.pincode && (actor.wholesaler.serviceablePincodes || []).includes(r.pincode)),
        userRegisteredAt: (u as { createdAt?: Date } | undefined)?.createdAt || null,
      };
    });

    if (search) {
      items = items.filter(
        (r) =>
          r.businessName.toLowerCase().includes(search) ||
          r.ownerName.toLowerCase().includes(search) ||
          r.mobile.includes(search) ||
          (r.pincode || '').includes(search)
      );
    }

    return ok(res, items);
  })
);

router.post(
  '/requests/:id/approve',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      activateImmediately: z.boolean().optional(),
      priceListName: z.string().trim().max(100).optional(),
      notes: z.string().trim().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    if (rel.status === 'blocked') {
      throw new AppError(400, 'Blocked retailers must be explicitly unblocked before approval', 'RETAILER_BLOCKED');
    }

    const buyer = await User.findById(rel.buyerId).select('status roles').lean();
    if (!buyer || buyer.status === 'suspended' || buyer.status === 'blocked') {
      throw new AppError(403, 'Retailer user account is blocked or suspended at platform level', 'ACCOUNT_INELIGIBLE');
    }

    const settings = await getRetailerSettingsDoc(actor.wholesaler._id);
    const shouldActivate = req.body.activateImmediately ?? settings.autoActivateOnApprove;
    const prevStatus = rel.status;
    const nextStatus = shouldActivate ? 'active' : 'approved';

    rel.status = nextStatus;
    rel.onboardingStage = 'approved';
    if (req.body.priceListName) rel.priceListName = req.body.priceListName;
    if (req.body.notes) rel.notes = req.body.notes;
    rel.approvedBy = actor.actorId;
    rel.approvedAt = new Date();
    if (shouldActivate) {
      rel.activatedBy = actor.actorId;
      rel.activatedAt = new Date();
    }
    rel.approvalHistory = rel.approvalHistory || [];
    rel.approvalHistory.push({
      action: 'approved',
      status: nextStatus,
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.notes || 'Approved wholesale buyer relationship',
      timestamp: new Date(),
    });
    rel.statusHistory = rel.statusHistory || [];
    rel.statusHistory.push({
      previousStatus: prevStatus,
      status: nextStatus,
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.notes || 'Request approved',
      timestamp: new Date(),
    });
    await rel.save();

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: shouldActivate ? 'retailer_activated' : 'retailer_request_approved',
      title: shouldActivate ? 'Retailer Approved & Activated' : 'Retailer Request Approved',
      description: req.body.notes || `${rel.businessName} approved by ${actor.actorName}.`,
      sourceType: 'RetailerOnboarding',
      sourceRef: formatRetailerCode(rel),
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: 'wholesaler',
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_ACCESS_APPROVED',
        title: `Trade Relationship Approved: ${actor.wholesaler.companyName}`,
        message: shouldActivate
          ? `${actor.wholesaler.companyName} approved and activated your wholesale buyer account.`
          : `${actor.wholesaler.companyName} approved your trade request.`,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), status: nextStatus },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: 'retailer_request_approved',
      aggregateType: 'RetailerRelationship',
      aggregateId: String(rel._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), status: nextStatus },
    }).catch(() => {});

    if (shouldActivate) {
      await publishDomainEvent({
        eventType: 'retailer_activated',
        aggregateType: 'RetailerRelationship',
        aggregateId: String(rel._id),
        targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
        payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id) },
      }).catch(() => {});
    }

    return ok(res, rel, `Retailer ${nextStatus}`);
  })
);

router.post(
  '/requests/:id/reject',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ reason: z.string().trim().min(3).max(500) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const prevStatus = rel.status;

    rel.status = 'rejected';
    rel.onboardingStage = 'rejected';
    rel.rejectionReason = req.body.reason;
    rel.rejectedBy = actor.actorId;
    rel.rejectedAt = new Date();
    rel.approvalHistory = rel.approvalHistory || [];
    rel.approvalHistory.push({
      action: 'rejected',
      status: 'rejected',
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.reason,
      timestamp: new Date(),
    });
    rel.statusHistory = rel.statusHistory || [];
    rel.statusHistory.push({
      previousStatus: prevStatus,
      status: 'rejected',
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.reason,
      timestamp: new Date(),
    });
    await rel.save();

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: 'retailer_request_rejected',
      title: 'Retailer Request Rejected',
      description: req.body.reason,
      sourceType: 'RetailerOnboarding',
      sourceRef: formatRetailerCode(rel),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_ACCESS_REJECTED',
        title: `Trade Request Declined: ${actor.wholesaler.companyName}`,
        message: `Reason: ${req.body.reason}`,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id) },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: 'retailer_request_rejected',
      aggregateType: 'RetailerRelationship',
      aggregateId: String(rel._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), reason: req.body.reason },
    }).catch(() => {});

    return ok(res, rel, 'Retailer request rejected');
  })
);

router.post(
  '/requests/:id/request-info',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ message: z.string().trim().min(5).max(500) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    if (rel.status !== 'pending') {
      throw new AppError(400, 'Additional information can only be requested for pending applications', 'INVALID_STATE');
    }

    rel.onboardingStage = 'info_requested';
    rel.infoRequestedAt = new Date();
    rel.infoRequestMessage = req.body.message;
    rel.approvalHistory = rel.approvalHistory || [];
    rel.approvalHistory.push({
      action: 'info_requested',
      status: 'pending',
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.message,
      timestamp: new Date(),
    });
    await rel.save();

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: 'retailer_info_requested',
      title: 'Additional Information Requested',
      description: req.body.message,
      sourceType: 'RetailerOnboarding',
      sourceRef: formatRetailerCode(rel),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_INFO_REQUESTED',
        title: `Action Needed: ${actor.wholesaler.companyName} requested details`,
        message: req.body.message,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id) },
      })
      .catch(() => {});

    return ok(res, rel, 'Additional information request sent to retailer');
  })
);

// 3. Global Lists for CRM Submenus: Price Lists, Credit Accounts, Purchase History, Payment History, Order History, Activity, Settings
router.get(
  '/price-lists',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [retailerPrices, contracts, rels] = await Promise.all([
      WholesalerRetailerPrice.find({ wholesalerId: actor.wholesaler._id })
        .populate('productId', 'name sku wholesalePricePaise mrpPaise')
        .populate('buyerId', 'fullName mobile')
        .sort({ updatedAt: -1 })
        .lean(),
      ContractPrice.find({ wholesalerId: actor.wholesaler._id })
        .populate('productId', 'name sku wholesalePricePaise mrpPaise')
        .populate('buyerId', 'fullName mobile')
        .sort({ updatedAt: -1 })
        .lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName retailerCode status').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    return ok(res, {
      retailerPrices: retailerPrices.map((rp) => {
        const bId = (rp.buyerId as { _id?: Types.ObjectId } | undefined)?._id ? String((rp.buyerId as { _id: Types.ObjectId })._id) : String(rp.buyerId);
        return { ...rp, relationship: relMap.get(bId) || null };
      }),
      contracts: contracts.map((c) => {
        const bId = (c.buyerId as { _id?: Types.ObjectId } | undefined)?._id ? String((c.buyerId as { _id: Types.ObjectId })._id) : String(c.buyerId);
        return { ...c, relationship: relMap.get(bId) || null };
      }),
    });
  })
);

router.get(
  '/credit',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [accounts, rels, txns] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: actor.wholesaler._id }).populate('buyerId', 'fullName mobile').sort({ updatedAt: -1 }).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName retailerCode status pincode').lean(),
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id }).sort({ createdAt: -1 }).limit(120).lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const now = new Date();
    const enriched = accounts.map((a) => {
      const bId = (a.buyerId as { _id?: Types.ObjectId } | undefined)?._id ? String((a.buyerId as { _id: Types.ObjectId })._id) : String(a.buyerId);
      const avail = Math.max(0, (a.creditLimitPaise || 0) - (a.outstandingPaise || 0));
      const utilPct = a.creditLimitPaise > 0 ? Math.min(100, Math.round((a.outstandingPaise / a.creditLimitPaise) * 100)) : 0;
      const isOverdue = Boolean(a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now);
      return {
        ...a,
        relationship: relMap.get(bId) || null,
        availableCreditPaise: avail,
        utilizationPct: utilPct,
        isOverdue,
      };
    });
    return ok(res, { accounts: enriched, transactions: txns });
  })
);

router.get(
  '/purchases',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: actor.wholesaler._id };
    if (req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId))) filter.buyerId = new Types.ObjectId(String(req.query.buyerId));
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);
    if (req.query.from || req.query.to) {
      const range: Record<string, Date> = {};
      if (req.query.from) range.$gte = new Date(String(req.query.from));
      if (req.query.to) range.$lte = new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`);
      filter.createdAt = range;
    }

    const [orders, rels] = await Promise.all([
      Order.find(filter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(200).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName retailerCode').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const productFilter = req.query.productId ? String(req.query.productId) : '';

    const rows: Array<Record<string, unknown>> = [];
    for (const o of orders) {
      const buyerObj = o.buyerId as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const bId = buyerObj?._id ? String(buyerObj._id) : String(o.buyerId);
      const rel = relMap.get(bId);
      for (let i = 0; i < (o.items || []).length; i++) {
        const it = o.items[i];
        if (productFilter && String(it.productId) !== productFilter) continue;
        const row = {
          purchaseId: `${o.orderNumber}-${i + 1}`,
          orderId: String(o._id),
          orderNumber: o.orderNumber,
          retailerId: rel?._id ? String(rel._id) : '',
          retailerCode: rel?.retailerCode || `BUY-${bId.slice(-5).toUpperCase()}`,
          retailerName: rel?.businessName || buyerObj?.fullName || 'Retailer',
          productId: String(it.productId),
          productName: it.name,
          sku: it.sku || '',
          quantity: it.quantity,
          unitPricePaise: it.unitPricePaise,
          appliedPricingTier: it.pricingSnapshot?.pricingType || it.appliedPricingTier || 'wholesale_base',
          discountPaise: it.pricingSnapshot?.discountPaise || 0,
          taxPaise: it.taxPaise || 0,
          totalPurchasePaise: it.lineTotalPaise,
          paymentType: o.paymentMode,
          purchaseDate: (o as { createdAt?: Date }).createdAt,
          orderStatus: o.status,
        };
        if (
          search &&
          !row.orderNumber.toLowerCase().includes(search) &&
          !row.retailerName.toLowerCase().includes(search) &&
          !row.productName.toLowerCase().includes(search)
        ) {
          continue;
        }
        rows.push(row);
      }
    }

    if (req.query.export === 'csv') {
      const headers = ['Purchase ID', 'Order ID', 'Retailer', 'Product', 'Qty', 'Unit Price (INR)', 'Tier', 'Discount (INR)', 'Tax (INR)', 'Total (INR)', 'Payment', 'Status', 'Date'];
      const csv = [
        headers.map(csvCell).join(','),
        ...rows.map((r) =>
          [
            String(r.purchaseId),
            String(r.orderNumber),
            String(r.retailerName),
            String(r.productName),
            String(r.quantity),
            (Number(r.unitPricePaise) / 100).toFixed(2),
            String(r.appliedPricingTier),
            (Number(r.discountPaise) / 100).toFixed(2),
            (Number(r.taxPaise) / 100).toFixed(2),
            (Number(r.totalPurchasePaise) / 100).toFixed(2),
            String(r.paymentType),
            String(r.orderStatus),
            new Date(String(r.purchaseDate)).toISOString(),
          ]
            .map(csvCell)
            .join(',')
        ),
      ].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-retailer-purchases.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, rows);
  })
);

router.get(
  '/payments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .select('_id orderNumber buyerId paymentMode')
      .lean();
    const orderMap = new Map(orders.map((o) => [String(o._id), o]));
    const orderIds = orders.map((o) => o._id);

    const [payments, refunds, repayments, rels] = await Promise.all([
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [],
      orderIds.length ? Refund.find({ orderId: { $in: orderIds } }).lean() : [],
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, type: 'repayment' }).sort({ createdAt: -1 }).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName retailerCode').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const refundByPayment = new Map(refunds.map((rf) => [String(rf.paymentId), rf]));

    const statusFilter = req.query.status ? String(req.query.status) : '';

    const items = [
      ...payments.map((p) => {
        const ord = orderMap.get(String(p.orderId));
        const bId = String(ord?.buyerId || p.payerId);
        const rel = relMap.get(bId);
        const rf = refundByPayment.get(String(p._id));
        const mappedStatus =
          p.status === 'verified' ? 'successful' : p.status === 'refunded' ? 'refunded' : p.status === 'failed' ? 'failed' : 'pending';
        return {
          paymentId: p.paymentRef,
          orderRef: ord?.orderNumber || String(p.orderId),
          retailerName: rel?.businessName || 'Retailer',
          retailerId: rel?._id ? String(rel._id) : '',
          amountPaise: p.amountPaise,
          method: p.mode,
          transactionRef: p.gatewayPaymentId || p.gatewayOrderId || p.paymentRef,
          paymentDate: (p as { createdAt?: Date }).createdAt,
          status: mappedStatus,
          refundStatus: rf?.status || (p.status === 'refunded' ? 'processed' : 'none'),
          kind: 'order_payment',
        };
      }),
      ...repayments.map((rp) => {
        const rel = relMap.get(String(rp.buyerId));
        return {
          paymentId: rp.transactionRef,
          orderRef: rp.notes || 'SUPPLIER_CREDIT_REPAYMENT',
          retailerName: rel?.businessName || 'Retailer',
          retailerId: rel?._id ? String(rel._id) : '',
          amountPaise: rp.amountPaise,
          method: rp.paymentMethod || 'upi',
          transactionRef: rp.paymentReference || rp.transactionRef,
          paymentDate: (rp as { createdAt?: Date }).createdAt,
          status: 'successful',
          refundStatus: 'none',
          kind: 'credit_repayment',
        };
      }),
    ].filter((x) => !statusFilter || statusFilter === 'all' || x.status === statusFilter);

    items.sort((a, b) => new Date(b.paymentDate || 0).getTime() - new Date(a.paymentDate || 0).getTime());
    return ok(res, items);
  })
);

router.get(
  '/orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: actor.wholesaler._id };
    if (req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId))) filter.buyerId = new Types.ObjectId(String(req.query.buyerId));
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);

    const [orders, rels] = await Promise.all([
      Order.find(filter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(200).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('buyerId businessName retailerCode').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r.buyerId), r]));
    const items = orders.map((o) => {
      const bId = (o.buyerId as { _id?: Types.ObjectId } | undefined)?._id ? String((o.buyerId as { _id: Types.ObjectId })._id) : String(o.buyerId);
      const rel = relMap.get(bId);
      return {
        ...o,
        retailerName: rel?.businessName || (o.buyerId as { fullName?: string } | undefined)?.fullName || 'Retailer',
        retailerId: rel?._id ? String(rel._id) : '',
        productSummary: (o.items || []).map((it) => `${it.name} ×${it.quantity}`).join(', '),
        totalQty: (o.items || []).reduce((s, it) => s + (it.quantity || 0), 0),
      };
    });
    return ok(res, items);
  })
);

router.get(
  '/activity',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.retailerId && Types.ObjectId.isValid(String(req.query.retailerId))) filter.retailerId = new Types.ObjectId(String(req.query.retailerId));
    if (req.query.eventType && req.query.eventType !== 'all') filter.eventType = String(req.query.eventType);

    const [activities, rels] = await Promise.all([
      RetailerActivity.find(filter).sort({ createdAt: -1 }).limit(200).lean(),
      RetailerRelationship.find({ wholesalerId: actor.wholesaler._id }).select('_id businessName retailerCode').lean(),
    ]);
    const relMap = new Map(rels.map((r) => [String(r._id), r]));
    return ok(
      res,
      activities.map((a) => ({
        ...a,
        retailerName: relMap.get(String(a.retailerId))?.businessName || 'Retailer',
        retailerCode: relMap.get(String(a.retailerId))?.retailerCode || '',
      }))
    );
  })
);

router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const doc = await getRetailerSettingsDoc(actor.wholesaler._id);
    return ok(res, doc);
  })
);

router.put(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      requireRetailerApproval: z.boolean().optional(),
      autoActivateOnApprove: z.boolean().optional(),
      requireCreditApproval: z.boolean().optional(),
      defaultCreditDays: z.number().int().min(1).max(180).optional(),
      restrictOrderingWhenInactive: z.boolean().optional(),
      maskRetailerGstinForStaff: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const doc = await getRetailerSettingsDoc(actor.wholesaler._id);
    Object.assign(doc, req.body, { updatedBy: actor.actorId });
    await doc.save();

    if (typeof req.body.requireRetailerApproval === 'boolean') {
      actor.wholesaler.requireRetailerApproval = req.body.requireRetailerApproval;
      await actor.wholesaler.save();
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_RETAILER_SETTINGS_UPDATED',
      resourceType: 'WholesalerRetailerSettings',
      resourceId: String(doc._id),
      details: req.body,
      req,
    });
    return ok(res, doc, 'Retailer CRM policy settings updated');
  })
);

// 4. Complete Single Retailer Profile + Sub-resources
router.get(
  '/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const rel = await resolveRelOr404(String(req.params.id), w._id);
    const settings = await getRetailerSettingsDoc(w._id);
    const maskGstin = !actor.isOwner && settings.maskRetailerGstinForStaff;

    const [buyerUser, orders, creditAccount, creditTxns, contracts, retailerPrices, activities, tickets] = await Promise.all([
      User.findById(rel.buyerId).select('fullName mobile email status createdAt').lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id, buyerId: rel.buyerId }).sort({ createdAt: -1 }).limit(100).lean(),
      SupplierCreditAccount.findOne({ wholesalerId: w._id, buyerId: rel.buyerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id, buyerId: rel.buyerId }).sort({ createdAt: -1 }).limit(100).lean(),
      ContractPrice.find({ wholesalerId: w._id, buyerId: rel.buyerId }).populate('productId', 'name sku wholesalePricePaise').lean(),
      WholesalerRetailerPrice.find({ wholesalerId: w._id, buyerId: rel.buyerId }).populate('productId', 'name sku wholesalePricePaise').lean(),
      RetailerActivity.find({ wholesalerId: w._id, retailerId: rel._id }).sort({ createdAt: -1 }).limit(60).lean(),
      SupportTicket.find({ userId: rel.buyerId }).sort({ createdAt: -1 }).limit(15).lean(),
    ]);

    const orderIds = orders.map((o) => o._id);
    const [payments, refunds] = orderIds.length
      ? await Promise.all([
          Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean(),
          Refund.find({ orderId: { $in: orderIds } }).lean(),
        ])
      : [[], []];

    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const totalPurchasePaise = validOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const creditLimitPaise = creditAccount?.creditLimitPaise || 0;
    const outstandingPaise = creditAccount?.outstandingPaise || 0;
    const availableCreditPaise = Math.max(0, creditLimitPaise - outstandingPaise);
    const utilizationPct = creditLimitPaise > 0 ? Math.min(100, Math.round((outstandingPaise / creditLimitPaise) * 100)) : 0;

    return ok(res, {
      retailer: {
        ...rel.toObject(),
        retailerCode: formatRetailerCode(rel),
        gstin: maskGstinForViewer(rel.gstin, maskGstin),
        gstVerified: Boolean(rel.gstin),
        isServiceable: Boolean(rel.pincode && (w.serviceablePincodes || []).includes(rel.pincode)),
        registrationDate: (buyerUser as { createdAt?: Date } | undefined)?.createdAt || (rel as { createdAt?: Date }).createdAt,
      },
      summary: {
        totalOrders: orders.length,
        totalPurchasePaise,
        creditLimitPaise,
        outstandingPaise,
        availableCreditPaise,
        utilizationPct,
        creditStatus: creditAccount?.status || 'none',
      },
      purchases: orders.flatMap((o) =>
        (o.items || []).map((it, idx) => ({
          purchaseId: `${o.orderNumber}-${idx + 1}`,
          orderId: String(o._id),
          orderNumber: o.orderNumber,
          purchaseDate: (o as { createdAt?: Date }).createdAt,
          productId: String(it.productId),
          productName: it.name,
          quantity: it.quantity,
          unitPricePaise: it.unitPricePaise,
          discountPaise: it.pricingSnapshot?.discountPaise || 0,
          taxPaise: it.taxPaise || 0,
          totalPaise: it.lineTotalPaise,
          orderStatus: o.status,
        }))
      ),
      orders,
      payments,
      refunds,
      creditAccount,
      creditLedger: creditTxns,
      contracts,
      retailerPrices,
      activities,
      tickets,
    });
  })
);

router.patch(
  '/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['approved', 'rejected', 'active', 'inactive', 'blocked']),
      reason: z.string().trim().max(500).optional(),
      priceListName: z.string().trim().max(100).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const prevStatus = rel.status;
    const nextStatus = req.body.status;

    if ((nextStatus === 'blocked' || nextStatus === 'rejected') && (!req.body.reason || req.body.reason.length < 3)) {
      throw new AppError(400, `A valid reason is required when marking retailer as ${nextStatus}`, 'REASON_REQUIRED');
    }

    rel.status = nextStatus;
    if (req.body.priceListName) rel.priceListName = req.body.priceListName;
    if (nextStatus === 'active') {
      rel.activatedBy = actor.actorId;
      rel.activatedAt = new Date();
    } else if (nextStatus === 'inactive') {
      rel.inactivatedBy = actor.actorId;
      rel.inactivatedAt = new Date();
      rel.inactivityReason = req.body.reason || 'Marked inactive by wholesaler';
    } else if (nextStatus === 'blocked') {
      rel.blockedBy = actor.actorId;
      rel.blockedByName = actor.actorName;
      rel.blockedAt = new Date();
      rel.blockingReason = req.body.reason;
    } else if (nextStatus === 'approved') {
      rel.approvedBy = actor.actorId;
      rel.approvedAt = new Date();
      rel.onboardingStage = 'approved';
    }

    rel.statusHistory = rel.statusHistory || [];
    rel.statusHistory.push({
      previousStatus: prevStatus,
      status: nextStatus,
      actorId: actor.actorId,
      actorName: actor.actorName,
      reason: req.body.reason || `Transitioned ${prevStatus} -> ${nextStatus}`,
      timestamp: new Date(),
    });
    await rel.save();

    const eventTypeMap: Record<string, string> = {
      approved: 'retailer_request_approved',
      rejected: 'retailer_request_rejected',
      active: prevStatus === 'blocked' ? 'retailer_unblocked' : 'retailer_activated',
      inactive: 'retailer_deactivated',
      blocked: 'retailer_blocked',
    };

    const actEvent = eventTypeMap[nextStatus] || 'retailer_activated';
    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: actEvent,
      title: `Retailer ${nextStatus.toUpperCase()}`,
      description: req.body.reason || `${rel.businessName} status updated from ${prevStatus} to ${nextStatus}.`,
      sourceType: 'RetailerRelationshipStatus',
      sourceRef: formatRetailerCode(rel),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_ACCESS_UPDATED',
        title: `Trade Account ${nextStatus.toUpperCase()}: ${actor.wholesaler.companyName}`,
        message: req.body.reason || `Your wholesale trade status is now ${nextStatus}.`,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), status: nextStatus },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: actEvent as 'retailer_activated',
      aggregateType: 'RetailerRelationship',
      aggregateId: String(rel._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), status: nextStatus },
    }).catch(() => {});

    return ok(res, rel, `Retailer status updated to ${nextStatus}`);
  })
);

router.get(
  '/:id/purchases',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, buyerId: rel.buyerId })
      .sort({ createdAt: -1 })
      .lean();
    const rows = orders.flatMap((o) =>
      (o.items || []).map((it, idx) => ({
        purchaseId: `${o.orderNumber}-${idx + 1}`,
        orderNumber: o.orderNumber,
        productName: it.name,
        quantity: it.quantity,
        unitPricePaise: it.unitPricePaise,
        appliedPricingTier: it.pricingSnapshot?.pricingType || it.appliedPricingTier || 'wholesale_base',
        discountPaise: it.pricingSnapshot?.discountPaise || 0,
        taxPaise: it.taxPaise || 0,
        totalPurchasePaise: it.lineTotalPaise,
        purchaseDate: (o as { createdAt?: Date }).createdAt,
        orderStatus: o.status,
      }))
    );
    return ok(res, rows);
  })
);

router.get(
  '/:id/orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, buyerId: rel.buyerId })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, orders);
  })
);

router.get(
  '/:id/payments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, buyerId: rel.buyerId }).select('_id orderNumber').lean();
    const orderIds = orders.map((o) => o._id);
    const [payments, repayments] = await Promise.all([
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : [],
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId, type: 'repayment' }).sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { payments, repayments });
  })
);

router.get(
  '/:id/credit',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const [acct, txns] = await Promise.all([
      SupplierCreditAccount.findOne({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId }).sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { account: acct, transactions: txns });
  })
);

router.post(
  '/:id/credit-limit',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0),
      durationDays: z.number().int().min(1).max(180).default(30),
      effectiveFrom: z.string().optional(),
      expiresAt: z.string().optional(),
      reason: z.string().trim().max(300).default('Credit limit updated by wholesaler'),
      enableCredit: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    if (!['approved', 'active'].includes(rel.status)) {
      throw new AppError(400, 'Retailer must be approved or active before assigning credit limit', 'RETAILER_NOT_APPROVED');
    }

    const existing = await SupplierCreditAccount.findOne({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId });
    const prevLimit = existing?.creditLimitPaise ?? 0;
    const effFrom = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date();
    const expAt = req.body.expiresAt ? new Date(req.body.expiresAt) : undefined;
    const targetStatus = req.body.enableCredit === false ? 'blocked' : existing?.status || 'active';

    const acct = await SupplierCreditAccount.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId },
      {
        $set: {
          wholesalerId: actor.wholesaler._id,
          buyerId: rel.buyerId,
          creditLimitPaise: req.body.creditLimitPaise,
          durationDays: req.body.durationDays,
          effectiveFrom: effFrom,
          ...(expAt ? { expiresAt: expAt } : {}),
          limitAssignedReason: req.body.reason,
          status: targetStatus,
          approvedBy: actor.actorId,
          approvedAt: new Date(),
        },
        $push: {
          limitHistory: {
            previousLimitPaise: prevLimit,
            newLimitPaise: req.body.creditLimitPaise,
            effectiveFrom: effFrom,
            expiresAt: expAt,
            reason: req.body.reason,
            assignedBy: actor.actorId,
            assignedByName: actor.actorName,
            timestamp: new Date(),
          },
        },
      },
      { upsert: true, new: true }
    );

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: 'retailer_credit_limit_updated',
      title: `Credit Limit Updated: ₹${(req.body.creditLimitPaise / 100).toLocaleString('en-IN')}`,
      description: req.body.reason,
      sourceType: 'SupplierCreditAccount',
      sourceRef: String(acct._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_CREDIT_UPDATED',
        title: `Supplier Credit Limit Updated by ${actor.wholesaler.companyName}`,
        message: `Assigned credit limit: ₹${(req.body.creditLimitPaise / 100).toLocaleString('en-IN')} (${req.body.durationDays} days).`,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), creditAccountId: String(acct._id) },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: 'retailer_credit_limit_updated',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), creditLimitPaise: acct.creditLimitPaise },
    }).catch(() => {});

    return ok(res, acct, 'Retailer credit limit assigned cleanly');
  })
);

router.patch(
  '/:id/credit-status',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ enabled: z.boolean(), reason: z.string().trim().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const acct = await SupplierCreditAccount.findOne({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId });
    if (!acct) throw new AppError(404, 'Assign a credit limit before toggling credit status', 'CREDIT_ACCOUNT_NOT_FOUND');

    acct.status = req.body.enabled ? 'active' : 'blocked';
    if (!req.body.enabled) {
      acct.disabledAt = new Date();
      acct.disabledReason = req.body.reason || 'Credit disabled by wholesaler (existing balance preserved)';
    }
    await acct.save(); // NOTE: outstandingPaise is strictly preserved!

    const evType = req.body.enabled ? 'retailer_credit_enabled' : 'retailer_credit_disabled';
    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: evType,
      title: req.body.enabled ? 'Retailer Credit Enabled' : 'Retailer Credit Disabled',
      description: req.body.reason || (req.body.enabled ? 'Credit facility activated' : 'Credit facility suspended; outstanding balance preserved.'),
      sourceType: 'SupplierCreditAccount',
      sourceRef: String(acct._id),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await notificationService
      .dispatch({
        userId: String(rel.buyerId),
        event: 'RETAILER_CREDIT_UPDATED',
        title: `Supplier Credit ${req.body.enabled ? 'Enabled' : 'Disabled'}`,
        message: req.body.reason || `${actor.wholesaler.companyName} ${req.body.enabled ? 'enabled' : 'disabled'} your credit facility.`,
        channels: ['in_app'],
        metadata: { wholesalerId: String(actor.wholesaler._id), enabled: req.body.enabled },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: evType,
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), status: acct.status, outstandingPaise: acct.outstandingPaise },
    }).catch(() => {});

    return ok(res, acct, req.body.enabled ? 'Credit enabled' : 'Credit disabled (outstanding balance preserved)');
  })
);

router.post(
  '/:id/price-list',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      priceListName: z.string().trim().max(100).optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            variantId: z.string().optional(),
            unitPricePaise: z.number().int().positive(),
            minOrderQty: z.number().int().min(1).default(1),
            effectiveFrom: z.string().optional(),
            effectiveTo: z.string().optional(),
            slabs: z
              .array(z.object({ minQty: z.number().int().min(1), maxQty: z.number().int().positive().nullable().optional(), pricePaise: z.number().int().positive() }))
              .default([]),
            notes: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    if (!['approved', 'active'].includes(rel.status)) {
      throw new AppError(400, 'Retailer must be approved or active to assign private price list', 'RETAILER_NOT_APPROVED');
    }

    if (req.body.priceListName) {
      rel.priceListName = req.body.priceListName;
      await rel.save();
    }

    const saved = [];
    for (const row of req.body.items as Array<{
      productId: string;
      variantId?: string;
      unitPricePaise: number;
      minOrderQty: number;
      effectiveFrom?: string;
      effectiveTo?: string;
      slabs?: Array<{ minQty: number; maxQty?: number | null; pricePaise: number }>;
      notes?: string;
    }>) {
      const prod = await Product.findOne({ _id: row.productId, sellerType: 'wholesaler', sellerId: actor.wholesaler._id }).lean();
      if (!prod) continue;
      if (row.unitPricePaise > prod.mrpPaise) {
        throw new AppError(400, `Price for ${prod.name} cannot exceed MRP`, 'PRICE_EXCEEDS_MRP');
      }

      const effFrom = row.effectiveFrom ? new Date(row.effectiveFrom) : new Date();
      const effTo = row.effectiveTo ? new Date(row.effectiveTo) : undefined;
      const doc = await WholesalerRetailerPrice.findOneAndUpdate(
        { wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId, productId: prod._id, variantId: row.variantId || '' },
        {
          wholesalerId: actor.wholesaler._id,
          buyerId: rel.buyerId,
          productId: prod._id,
          variantId: row.variantId || '',
          unitPricePaise: row.unitPricePaise,
          slabs: (row.slabs || []).map((s) => ({ minQty: s.minQty, maxQty: s.maxQty ?? undefined, pricePaise: s.pricePaise })),
          minOrderQty: row.minOrderQty || 1,
          effectiveFrom: effFrom,
          effectiveTo: effTo,
          status: effFrom > new Date() ? 'scheduled' : 'active',
          isActive: effFrom <= new Date(),
          notes: row.notes || req.body.priceListName || 'CRM Price List Assignment',
          updatedBy: actor.actorId,
        },
        { upsert: true, new: true }
      );
      saved.push(doc);

      await WholesalePriceHistory.create({
        wholesalerId: actor.wholesaler._id,
        productId: prod._id,
        variantId: row.variantId || undefined,
        priceType: 'retailer_specific',
        previousPricePaise: prod.wholesalePricePaise ?? prod.sellingPricePaise,
        newPricePaise: row.unitPricePaise,
        buyerId: rel.buyerId,
        retailerName: rel.businessName,
        effectiveFrom: effFrom,
        effectiveTo: effTo,
        reason: `CRM Price List (${rel.priceListName})`,
        changedBy: actor.actorId,
        changedByName: actor.actorName,
      });
    }

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      retailerId: rel._id,
      buyerId: rel.buyerId,
      eventType: 'retailer_price_list_assigned',
      title: `Custom Price List Assigned (${saved.length} SKUs)`,
      description: `List "${rel.priceListName}" assigned by ${actor.actorName}.`,
      sourceType: 'WholesalerRetailerPrice',
      sourceRef: generateRef('PRL'),
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    // Private WS event strictly scoped to [retailer buyerId, wholesaler ownerId]
    await publishDomainEvent({
      eventType: 'retailer_price_list_assigned',
      aggregateType: 'WholesalerRetailerPrice',
      aggregateId: String(rel._id),
      targetUserIds: [String(rel.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), retailerId: String(rel._id), count: saved.length },
    }).catch(() => {});

    return ok(res, saved, `Assigned ${saved.length} retailer-specific price list entries`);
  })
);

router.get(
  '/:id/activity',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await resolveRelOr404(String(req.params.id), actor.wholesaler._id);
    const items = await RetailerActivity.find({ wholesalerId: actor.wholesaler._id, retailerId: rel._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, items);
  })
);

export default router;
