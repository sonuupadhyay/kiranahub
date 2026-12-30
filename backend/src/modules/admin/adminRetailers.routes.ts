import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop } from '../../models/Business.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { AdminStaffAssignment, CommissionCalculationLog, CommissionRule } from '../../models/Enterprise.js';
import { AgreementTemplate, CatalogueSettings, LocationNode, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import {
  RetailerInventoryBatch,
  RetailerStockAdjustment,
  RetailerStockTransfer,
} from '../../models/RetailerInventory.js';
import {
  decideRetailerStockAdjustment,
  emitRetailerInventoryEvents,
} from '../../services/retailerInventoryService.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  Payment,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
} from '../../models/Finance.js';
import { Delivery, Order } from '../../models/Orders.js';
import { AuditLog, SupportTicket } from '../../models/Platform.js';
import { Session, User, UserRole } from '../../models/User.js';
import { resolvePrivateKycPath } from '../../integrations/cloudinary.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef, signHmac, verifyHmac } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function canViewSensitive(req: AuthenticatedRequest): boolean {
  return Boolean(req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('retailers.view_sensitive'));
}

function maskMobile(val?: string | null): string {
  if (!val) return '';
  return val.replace(/.(?=.{4})/g, '*');
}

function maskEmail(val?: string | null): string {
  if (!val) return '';
  return val.replace(/^(.{1,2})[^@]*(@.*)$/, '$1***$2');
}

function maskSensitiveCode(val?: string | null): string {
  if (!val) return '';
  return val.replace(/.(?=.{4})/g, '*');
}

function formatRetailerCode(shop: { retailerCode?: string; _id: Types.ObjectId | string }): string {
  return shop.retailerCode || `RET-${String(shop._id).slice(-6).toUpperCase()}`;
}

function csvEscape(v: unknown): string {
  return `"${String(v ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
}

function parseDateRange(from?: string, to?: string, period?: string): { start?: Date; end?: Date } {
  let start: Date | undefined;
  let end: Date | undefined;
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) start = d;
  } else if (period && period !== 'all') {
    const days = period === '7d' ? 7 : period === '90d' ? 90 : period === '365d' ? 365 : 30;
    start = new Date(Date.now() - days * 86400000);
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      end = d;
    }
  }
  return { start, end };
}

function signRetailerDocUrl(fileKey: string): string {
  const exp = Date.now() + 15 * 60 * 1000;
  const sig = signHmac(`retailer_doc:${fileKey}:${exp}`, env.JWT_ACCESS_SECRET);
  return `/api/admin/retailers/documents/preview?key=${encodeURIComponent(fileKey)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

function attachSignedShopDocs(documents: unknown) {
  if (!Array.isArray(documents)) return [];
  return documents.map((raw) => {
    const doc = (raw && typeof (raw as { toObject?: () => unknown }).toObject === 'function'
      ? (raw as { toObject: () => Record<string, unknown> }).toObject()
      : { ...(raw as Record<string, unknown>) }) as Record<string, unknown>;
    if (doc.fileKey && doc.storageType !== 'cloudinary') {
      doc.signedUrl = signRetailerDocUrl(String(doc.fileKey));
    } else if (doc.url) {
      doc.signedUrl = String(doc.url);
    }
    return doc;
  });
}

async function resolveRetailerOrThrow(idParam: string) {
  let shop = Types.ObjectId.isValid(idParam) ? await Shop.findById(idParam).lean() : null;
  if (!shop) {
    const code = idParam.toUpperCase();
    shop = await Shop.findOne({ retailerCode: code }).lean();
    if (!shop && /^RET-[A-F0-9]{6}$/i.test(idParam)) {
      const hex = idParam.slice(-6).toLowerCase();
      const candidates = await Shop.find({}).limit(500).lean();
      shop = candidates.find((s) => String(s._id).slice(-6).toLowerCase() === hex) || null;
    }
  }
  if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');
  return shop;
}

// ---------------------------------------------------------------------------
// 1. PRIVATE SIGNED DOCUMENT PREVIEW (REQUIRES VERIFIED ADMIN SESSION OR VALID HMAC)
// ---------------------------------------------------------------------------
router.get(
  '/retailers/documents/preview',
  requirePermission('retailers.verify_documents'),
  asyncHandler(async (req, res) => {
    const fileKey = String(req.query.key || '');
    const exp = Number(req.query.exp || 0);
    const sig = String(req.query.sig || '');
    if (!fileKey || !exp || !sig || Date.now() > exp) {
      throw new AppError(403, 'Document preview token missing or expired', 'TOKEN_EXPIRED');
    }
    const valid = verifyHmac(`retailer_doc:${fileKey}:${exp}`, sig, env.JWT_ACCESS_SECRET);
    if (!valid) throw new AppError(403, 'Invalid document preview signature', 'INVALID_SIGNATURE');
    const resolved = resolvePrivateKycPath(fileKey);
    if (!resolved || !fs.existsSync(resolved)) {
      throw new AppError(404, 'Document file not found in secure storage', 'FILE_NOT_FOUND');
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime =
      ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(resolved).pipe(res);
  })
);

// ---------------------------------------------------------------------------
// 2. RETAILER ANALYTICS & REPORTS (ALL 19 KPIs + CHARTS + CSV REPORT DATASETS)
// ---------------------------------------------------------------------------
router.get(
  '/retailers/analytics',
  requirePermission('retailers.view'),
  asyncHandler(async (req, res) => {
    const period = (req.query.period as string) || '30d';
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, period);
    const cityFilter = (req.query.city as string)?.trim();
    const pincodeFilter = (req.query.pincode as string)?.trim();
    const retailerIdFilter = (req.query.retailerId as string)?.trim();

    const shopFilter: Record<string, unknown> = {};
    if (cityFilter) shopFilter.city = { $regex: escapeRegex(cityFilter), $options: 'i' };
    if (pincodeFilter) shopFilter.$or = [{ pincode: pincodeFilter }, { serviceablePincodes: pincodeFilter }];
    if (retailerIdFilter && Types.ObjectId.isValid(retailerIdFilter)) {
      shopFilter._id = new Types.ObjectId(retailerIdFilter);
    }

    const shops = await Shop.find(shopFilter).populate('ownerId', 'fullName mobile').lean();
    const shopIds = shops.map((s) => s._id);

    const dateMatch: Record<string, unknown> = {};
    if (start || end) {
      dateMatch.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
    }

    const [products, inventories, orders, settlements, commissionLogs, khataAccounts, agreements] = await Promise.all([
      Product.find({ sellerType: 'shop', sellerId: { $in: shopIds } }).select('_id sellerId isActive moderationStatus name').lean(),
      Inventory.find({ sellerType: 'shop', sellerId: { $in: shopIds } }).lean(),
      Order.find({ sellerType: 'shop', sellerId: { $in: shopIds }, ...dateMatch })
        .select('_id sellerId status totalPaise platformFeePaise createdAt deliveryAddress')
        .lean(),
      Settlement.find({ sellerType: 'shop', sellerId: { $in: shopIds }, ...dateMatch }).lean(),
      CommissionCalculationLog.find({ sellerId: { $in: shopIds }, ...dateMatch }).lean(),
      ShopkeeperCreditAccount.find({ shopId: { $in: shopIds } }).select('shopId outstandingPaise creditLimitPaise').lean(),
      SignedAgreement.find({ partyType: 'shop', partyId: { $in: shopIds } }).select('partyId status agreementType').lean(),
    ]);

    const pendingRetailers = shops.filter((s) =>
      ['draft', 'submitted', 'pending', 'under_review', 'additional_docs_required'].includes(s.approvalStatus)
    ).length;
    const approvedRetailers = shops.filter((s) => s.approvalStatus === 'approved').length;
    const rejectedRetailers = shops.filter((s) => s.approvalStatus === 'rejected').length;
    const activeRetailers = shops.filter(
      (s) => s.approvalStatus === 'approved' && (s.accountStatus || 'active') === 'active'
    ).length;
    const inactiveRetailers = shops.filter((s) => s.accountStatus === 'inactive').length;
    const blockedRetailers = shops.filter(
      (s) => s.approvalStatus === 'suspended' || s.accountStatus === 'blocked' || s.accountStatus === 'suspended'
    ).length;

    const totalInventoryUnits = inventories.reduce((s, i) => s + Number(i.availableStock || 0), 0);
    const lowStockProducts = inventories.filter((i) => i.availableStock > 0 && i.availableStock <= (i.lowStockThreshold || 10)).length;
    const outOfStockProducts = inventories.filter((i) => i.availableStock <= 0).length;

    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const grossSalesPaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
    const orderCommissions = validOrders.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);
    const loggedCommissions = commissionLogs.reduce((s, c) => s + Number(c.platformFeePaise || 0), 0);
    const platformCommissionPaise = loggedCommissions > 0 ? loggedCommissions : orderCommissions;

    const totalPayoutPaise = settlements
      .filter((s) => s.status === 'settled' || s.status === 'reconciled')
      .reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const pendingPayoutPaise = settlements
      .filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status))
      .reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const failedPayoutPaise = settlements
      .filter((s) => s.status === 'failed')
      .reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const totalCreditOutstandingPaise = khataAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);

    // Chart datasets
    const statusDistribution = [
      { name: 'Active', value: activeRetailers },
      { name: 'Pending', value: pendingRetailers },
      { name: 'Inactive', value: inactiveRetailers },
      { name: 'Blocked/Suspended', value: blockedRetailers },
      { name: 'Rejected', value: rejectedRetailers },
    ].filter((x) => x.value > 0);

    const cityMap = new Map<string, number>();
    for (const s of shops) {
      const c = s.city || 'Unassigned';
      cityMap.set(c, (cityMap.get(c) || 0) + 1);
    }
    const cityWiseRetailers = [...cityMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, value]) => ({ name, value }));

    const salesByShopMap = new Map<string, { sales: number; commission: number; orders: number }>();
    for (const o of validOrders) {
      const sid = String(o.sellerId);
      const prev = salesByShopMap.get(sid) || { sales: 0, commission: 0, orders: 0 };
      salesByShopMap.set(sid, {
        sales: prev.sales + Math.round((o.totalPaise || 0) / 100),
        commission: prev.commission + Math.round((o.platformFeePaise || 0) / 100),
        orders: prev.orders + 1,
      });
    }
    const shopNameMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const topRetailersBySales = [...salesByShopMap.entries()]
      .sort((a, b) => b[1].sales - a[1].sales)
      .slice(0, 8)
      .map(([sid, st]) => ({
        name: (shopNameMap.get(sid) || 'Retailer').slice(0, 18),
        value: st.sales,
        commission: st.commission,
        orders: st.orders,
      }));

    const regTrendMap = new Map<string, number>();
    for (const s of shops) {
      if (!s.createdAt) continue;
      const day = new Date(s.createdAt).toISOString().slice(0, 10);
      regTrendMap.set(day, (regTrendMap.get(day) || 0) + 1);
    }
    const onboardingTrend = [...regTrendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([name, value]) => ({ name: name.slice(5), value }));

    const pincodeCovMap = new Map<string, number>();
    for (const s of shops) {
      for (const p of s.serviceablePincodes || [s.pincode]) {
        pincodeCovMap.set(p, (pincodeCovMap.get(p) || 0) + 1);
      }
    }
    const pincodeCoverage = [...pincodeCovMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, value]) => ({ name, value }));

    const agreementStatusMix = [
      { name: 'Signed', value: agreements.filter((a) => a.status === 'signed').length },
      { name: 'Pending', value: agreements.filter((a) => a.status === 'pending').length },
      { name: 'Expired', value: agreements.filter((a) => a.status === 'expired').length },
      { name: 'Revoked', value: agreements.filter((a) => a.status === 'revoked').length },
    ].filter((x) => x.value > 0);

    return ok(res, {
      kpis: {
        totalRetailers: shops.length,
        pendingRetailers,
        approvedRetailers,
        rejectedRetailers,
        activeRetailers,
        inactiveRetailers,
        blockedRetailers,
        totalRetailerProducts: products.length,
        activeProducts: products.filter((p) => p.isActive && p.moderationStatus === 'approved').length,
        totalInventoryUnits,
        lowStockProducts,
        outOfStockProducts,
        totalOrders: orders.length,
        completedOrders: orders.filter((o) => o.status === 'delivered').length,
        cancelledOrders: orders.filter((o) => o.status === 'cancelled').length,
        grossSalesPaise,
        platformCommissionPaise,
        totalPayoutPaise,
        pendingPayoutPaise,
        failedPayoutPaise,
        totalCreditOutstandingPaise,
      },
      charts: {
        statusDistribution,
        cityWiseRetailers,
        topRetailersBySales,
        onboardingTrend,
        pincodeCoverage,
        agreementStatusMix,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// 3. ONBOARDING REQUESTS & DIRECTORY + CSV EXPORT
// ---------------------------------------------------------------------------
async function queryRetailers(req: AuthenticatedRequest, forceOnboarding = false) {
  const { page, limit, skip } = parsePagination(req.query);
  const statusFilter = (req.query.status as string)?.trim() || (forceOnboarding ? 'onboarding' : 'all');
  const city = (req.query.city as string)?.trim();
  const pincode = (req.query.pincode as string)?.trim();
  const search = (req.query.search as string)?.trim();
  const sortBy = (req.query.sortBy as string) || 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 1 : -1;
  const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

  const query: Record<string, unknown> = {};
  if (statusFilter === 'onboarding') {
    query.approvalStatus = { $in: ['draft', 'submitted', 'pending', 'under_review', 'additional_docs_required', 'rejected'] };
  } else if (statusFilter === 'pending') {
    query.approvalStatus = { $in: ['draft', 'submitted', 'pending', 'under_review', 'additional_docs_required'] };
  } else if (statusFilter === 'approved') {
    query.approvalStatus = 'approved';
  } else if (statusFilter === 'rejected') {
    query.approvalStatus = 'rejected';
  } else if (statusFilter === 'active') {
    query.approvalStatus = 'approved';
    query.$or = [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }];
  } else if (statusFilter === 'inactive') {
    query.accountStatus = 'inactive';
  } else if (statusFilter === 'blocked') {
    query.$or = [{ approvalStatus: 'suspended' }, { accountStatus: { $in: ['blocked', 'suspended'] } }];
  }

  if (city) query.city = { $regex: escapeRegex(city), $options: 'i' };
  if (pincode) {
    query.$and = [...((query.$and as unknown[]) || []), { $or: [{ pincode }, { serviceablePincodes: pincode }] }];
  }
  if (start || end) {
    query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
  }
  if (search) {
    const rx = escapeRegex(search);
    const matchedOwners = await User.find({
      $or: [{ fullName: { $regex: rx, $options: 'i' } }, { mobile: { $regex: rx, $options: 'i' } }],
    })
      .select('_id')
      .lean();
    const searchOr: Record<string, unknown>[] = [
      { name: { $regex: rx, $options: 'i' } },
      { businessName: { $regex: rx, $options: 'i' } },
      { retailerCode: { $regex: rx, $options: 'i' } },
      { mobile: { $regex: rx, $options: 'i' } },
      { city: { $regex: rx, $options: 'i' } },
      { pincode: { $regex: rx, $options: 'i' } },
      ...(matchedOwners.length ? [{ ownerId: { $in: matchedOwners.map((u) => u._id) } }] : []),
    ];
    query.$and = [...((query.$and as unknown[]) || []), { $or: searchOr }];
  }

  const sortMap: Record<string, string> = {
    createdAt: 'createdAt',
    name: 'name',
    city: 'city',
    approvalStatus: 'approvalStatus',
  };
  const [shops, total] = await Promise.all([
    Shop.find(query)
      .populate('ownerId', 'fullName mobile email status lastLoginAt')
      .populate('assignedReviewerId', 'fullName')
      .sort({ [sortMap[sortBy] || 'createdAt']: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    Shop.countDocuments(query),
  ]);

  const shopIds = shops.map((s) => s._id);
  const [prodAgg, ordAgg, setAgg, credAgg] = shopIds.length
    ? await Promise.all([
        Product.aggregate([{ $match: { sellerType: 'shop', sellerId: { $in: shopIds } } }, { $group: { _id: '$sellerId', totalProducts: { $sum: 1 } } }]),
        Order.aggregate([
          { $match: { sellerType: 'shop', sellerId: { $in: shopIds } } },
          {
            $group: {
              _id: '$sellerId',
              totalOrders: { $sum: 1 },
              totalSalesPaise: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 0, '$totalPaise'] } },
              commissionPaise: { $sum: '$platformFeePaise' },
              lastOrderAt: { $max: '$createdAt' },
            },
          },
        ]),
        Settlement.aggregate([
          { $match: { sellerType: 'shop', sellerId: { $in: shopIds }, status: { $in: ['pending', 'processing', 'on_hold'] } } },
          { $group: { _id: '$sellerId', pendingPayoutPaise: { $sum: '$netPayablePaise' } } },
        ]),
        ShopkeeperCreditAccount.aggregate([
          { $match: { shopId: { $in: shopIds } } },
          { $group: { _id: '$shopId', outstandingCreditPaise: { $sum: '$outstandingPaise' } } },
        ]),
      ])
    : [[], [], [], []];

  const prodMap = new Map(prodAgg.map((x) => [String(x._id), x.totalProducts]));
  const ordMap = new Map(ordAgg.map((x) => [String(x._id), x]));
  const setMap = new Map(setAgg.map((x) => [String(x._id), x.pendingPayoutPaise]));
  const credMap = new Map(credAgg.map((x) => [String(x._id), x.outstandingCreditPaise]));
  const sensitive = canViewSensitive(req);

  const items = shops.map((s) => {
    const owner = s.ownerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string; email?: string; lastLoginAt?: Date } | null;
    const reviewer = s.assignedReviewerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    const o = ordMap.get(String(s._id));
    return {
      ...s,
      retailerCode: formatRetailerCode(s),
      businessName: s.businessName || s.name,
      ownerName: owner?.fullName || s.name,
      mobile: sensitive ? s.mobile : maskMobile(s.mobile),
      email: sensitive ? s.ownerEmail || owner?.email || '' : maskEmail(s.ownerEmail || owner?.email),
      panNumber: sensitive ? s.panNumber || '' : maskSensitiveCode(s.panNumber),
      accountStatus: s.accountStatus || (s.approvalStatus === 'suspended' ? 'suspended' : s.approvalStatus === 'approved' ? 'active' : 'inactive'),
      verificationStatus: s.verificationStatus || (s.approvalStatus === 'approved' ? 'verified' : 'pending'),
      assignedReviewerName: reviewer?.fullName || null,
      documentsCount: (s.documents || []).length,
      documents: attachSignedShopDocs(s.documents),
      totalProducts: prodMap.get(String(s._id)) || 0,
      totalOrders: o?.totalOrders || 0,
      totalSalesPaise: o?.totalSalesPaise || 0,
      commissionPaise: o?.commissionPaise || 0,
      pendingPayoutPaise: setMap.get(String(s._id)) || 0,
      outstandingCreditPaise: credMap.get(String(s._id)) || 0,
      lastActiveAt: s.lastActiveAt || o?.lastOrderAt || owner?.lastLoginAt || s.updatedAt || s.createdAt,
      masked: !sensitive,
    };
  });

  return { items, total, page, limit };
}

router.get(
  '/retailers/onboarding',
  requirePermission('retailers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    return ok(res, await queryRetailers(req, true));
  })
);

router.get(
  '/retailers',
  requirePermission('retailers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    return ok(res, await queryRetailers(req, false));
  })
);

router.get(
  '/retailers/export',
  requirePermission('retailers.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    req.query.page = '1';
    req.query.limit = '5000';
    const result = await queryRetailers(req, false);
    const headers = [
      'Retailer ID',
      'Shop Name',
      'Business Name',
      'Owner Name',
      'Mobile',
      'City',
      'PIN Code',
      'Approval Status',
      'Account Status',
      'Products',
      'Orders',
      'Total Sales (INR)',
      'Commission (INR)',
      'Pending Payout (INR)',
      'Khata Outstanding (INR)',
    ];
    const rows = result.items.map((r) => [
      r.retailerCode,
      r.name,
      r.businessName,
      r.ownerName,
      r.mobile,
      r.city,
      r.pincode,
      r.approvalStatus,
      r.accountStatus,
      r.totalProducts,
      r.totalOrders,
      (Number(r.totalSalesPaise || 0) / 100).toFixed(2),
      (Number(r.commissionPaise || 0) / 100).toFixed(2),
      (Number(r.pendingPayoutPaise || 0) / 100).toFixed(2),
      (Number(r.outstandingCreditPaise || 0) / 100).toFixed(2),
    ]);
    const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILERS_EXPORTED',
      resourceType: 'Shop',
      details: { count: rows.length },
      req,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rashanhub-retailers.csv"');
    return res.status(200).send(csv);
  })
);

// ---------------------------------------------------------------------------
// 4. CENTRALIZED SUBMENU RESOURCES BEFORE :id WILDCARD
// ---------------------------------------------------------------------------

// Documents list
router.get(
  '/retailers/documents',
  requirePermission('retailers.verify_documents'),
  asyncHandler(async (req, res) => {
    const statusFilter = (req.query.status as string)?.trim();
    const docTypeFilter = (req.query.docType as string)?.trim();
    const search = (req.query.search as string)?.trim().toLowerCase();

    const shops = await Shop.find(search ? { name: { $regex: escapeRegex(search), $options: 'i' } } : {})
      .select('name retailerCode city ownerId documents approvalStatus')
      .populate('ownerId', 'fullName mobile')
      .lean();

    const items: Array<Record<string, unknown>> = [];
    for (const s of shops) {
      for (const doc of attachSignedShopDocs(s.documents || [])) {
        if (statusFilter && statusFilter !== 'all' && doc.status !== statusFilter) continue;
        if (docTypeFilter && docTypeFilter !== 'all' && doc.docType !== docTypeFilter) continue;
        items.push({
          ...doc,
          shopId: s._id,
          retailerCode: formatRetailerCode(s),
          shopName: s.name,
          city: s.city,
        });
      }
    }
    return ok(res, { items, total: items.length });
  })
);

// Retailer products list & moderation
router.get(
  '/retailers/products',
  requirePermission('retailers.manage_products'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const statusFilter = (req.query.status as string)?.trim();
    const shopId = (req.query.shopId as string)?.trim();

    const query: Record<string, unknown> = { sellerType: 'shop' };
    if (shopId && Types.ObjectId.isValid(shopId)) query.sellerId = new Types.ObjectId(shopId);
    if (statusFilter && statusFilter !== 'all') query.moderationStatus = statusFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ name: { $regex: rx, $options: 'i' } }, { sku: { $regex: rx, $options: 'i' } }, { brand: { $regex: rx, $options: 'i' } }];
    }

    const [products, total] = await Promise.all([
      Product.find(query)
        .populate('categoryId', 'name')
        .populate('masterProductId', 'name sku')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(query),
    ]);

    const sellerIds = [...new Set(products.map((p) => p.sellerId))];
    const prodIds = products.map((p) => p._id);
    const [shops, inventories] = await Promise.all([
      sellerIds.length ? Shop.find({ _id: { $in: sellerIds } }).select('_id name retailerCode city').lean() : Promise.resolve([]),
      prodIds.length ? Inventory.find({ productId: { $in: prodIds } }).lean() : Promise.resolve([]),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));

    const items = products.map((p) => {
      const shop = shopMap.get(String(p.sellerId));
      const inv = invMap.get(String(p._id));
      return {
        ...p,
        retailerName: shop?.name || 'Retailer',
        retailerCode: shop ? formatRetailerCode(shop) : '—',
        availableStock: inv?.availableStock ?? 0,
        reservedStock: inv?.reservedStock ?? 0,
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

router.patch(
  '/retailers/products/:productId/moderation',
  requirePermission('retailers.manage_products'),
  validate(
    z.object({
      moderationStatus: z.enum(['approved', 'pending_review', 'rejected', 'changes_requested', 'suspended']),
      isActive: z.boolean().optional(),
      reason: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const product = await Product.findOne({ _id: String(req.params.productId), sellerType: 'shop' });
    if (!product) throw new AppError(404, 'Retailer product not found', 'NOT_FOUND');

    const prevStatus = product.moderationStatus;
    const modTarget = req.body.moderationStatus as string;
    if (modTarget === 'approved') {
      product.moderationStatus = 'approved';
      product.status = 'active';
      product.isActive = req.body.isActive ?? true;
    } else if (modTarget === 'rejected' || modTarget === 'suspended') {
      product.moderationStatus = 'flagged';
      product.status = modTarget === 'suspended' ? 'suspended' : 'rejected';
      product.isActive = false;
    } else {
      product.moderationStatus = 'pending';
      product.status = 'pending_approval';
      if (req.body.isActive !== undefined) product.isActive = req.body.isActive;
    }
    await product.save();

    const shop = await Shop.findById(product.sellerId).select('ownerId name').lean();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_PRODUCT_${modTarget.toUpperCase()}`,
      resourceType: 'Product',
      resourceId: String(product._id),
      details: { previousStatus: prevStatus, newStatus: modTarget, reason: req.body.reason, shopId: String(product.sellerId) },
      req,
    });
    if (shop?.ownerId) {
      await notificationService.dispatch({
        userId: shop.ownerId,
        event: 'RETAILER_PRODUCT_MODERATED',
        title: `Product Listing ${modTarget}`,
        titleHi: `उत्पाद लिस्टिंग स्थिति: ${modTarget}`,
        message: `"${product.name}" status updated to ${modTarget}. ${req.body.reason || ''}`,
        messageHi: `"${product.name}" की स्थिति ${modTarget} में अपडेट हुई। ${req.body.reason || ''}`,
      });
    }
    return ok(res, product, 'Retailer product listing updated');
  })
);

// Inventory monitoring & audited ledger adjustment
router.get(
  '/retailers/inventory',
  requirePermission('retailers.view_inventory'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const stockFilter = (req.query.stockFilter as string)?.trim() || 'all';
    const shopId = (req.query.shopId as string)?.trim();

    const query: Record<string, unknown> = { sellerType: 'shop' };
    if (shopId && Types.ObjectId.isValid(shopId)) query.sellerId = new Types.ObjectId(shopId);
    if (stockFilter === 'out_of_stock') query.availableStock = { $lte: 0 };
    else if (stockFilter === 'low_stock') {
      query.$expr = { $and: [{ $gt: ['$availableStock', 0] }, { $lte: ['$availableStock', '$lowStockThreshold'] }] };
    }

    const inventories = await Inventory.find(query)
      .populate('productId', 'name sku unit packSize isActive sellingPricePaise')
      .sort({ updatedAt: -1 })
      .lean();

    const sellerIds = [...new Set(inventories.map((i) => i.sellerId))];
    const shops = sellerIds.length ? await Shop.find({ _id: { $in: sellerIds } }).select('_id name retailerCode city').lean() : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));

    let enriched = inventories.map((i) => {
      const p = i.productId as unknown as { _id?: Types.ObjectId; name?: string; sku?: string; unit?: string; packSize?: string } | null;
      const shop = shopMap.get(String(i.sellerId));
      const isOutOfStock = i.availableStock <= 0;
      const isLowStock = i.availableStock > 0 && i.availableStock <= (i.lowStockThreshold || 10);
      return {
        ...i,
        productName: p?.name || 'Product',
        sku: p?.sku || '—',
        retailerName: shop?.name || 'Retailer',
        retailerCode: shop ? formatRetailerCode(shop) : '—',
        isLowStock,
        isOutOfStock,
      };
    });

    if (search) {
      const q = search.toLowerCase();
      enriched = enriched.filter(
        (x) => x.productName.toLowerCase().includes(q) || x.sku.toLowerCase().includes(q) || x.retailerName.toLowerCase().includes(q)
      );
    }

    const paged = enriched.slice(skip, skip + limit);
    const invIds = paged.map((i) => i._id);
    const recentMovements = invIds.length
      ? await StockMovement.find({ inventoryId: { $in: invIds } }).sort({ createdAt: -1 }).limit(80).lean()
      : [];

    return ok(res, { items: paged, recentMovements, total: enriched.length, page, limit });
  })
);

router.post(
  '/retailers/inventory/:inventoryId/adjust',
  requirePermission('retailers.manage_products'),
  validate(
    z.object({
      deltaQty: z.number().int().refine((v) => v !== 0, 'Delta must be non-zero'),
      reason: z.string().min(3).max(400),
      batchNo: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const inv = await Inventory.findOne({ _id: String(req.params.inventoryId), sellerType: 'shop' });
    if (!inv) throw new AppError(404, 'Retailer inventory record not found', 'NOT_FOUND');

    const prevAvail = inv.availableStock;
    const nextAvail = prevAvail + req.body.deltaQty;
    if (nextAvail < 0) {
      throw new AppError(400, 'Resulting available stock cannot be negative', 'INSUFFICIENT_STOCK');
    }

    inv.availableStock = nextAvail;
    inv.totalStock = Math.max(0, inv.totalStock + req.body.deltaQty);
    await inv.save();

    const movement = await StockMovement.create({
      inventoryId: inv._id,
      sellerId: inv.sellerId,
      productId: inv.productId,
      type: 'adjustment',
      deltaQty: req.body.deltaQty,
      previousStock: prevAvail,
      updatedStock: nextAvail,
      batchNo: req.body.batchNo,
      referenceType: 'AdminAdjustment',
      referenceId: generateRef('INVADJ'),
      notes: req.body.reason,
      createdBy: req.user!._id,
      staffMemberName: req.user!.fullName,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_INVENTORY_ADJUSTED',
      resourceType: 'Inventory',
      resourceId: String(inv._id),
      details: { previousStock: prevAvail, updatedStock: nextAvail, deltaQty: req.body.deltaQty, reason: req.body.reason, movementId: String(movement._id) },
      req,
    });

    await emitRetailerInventoryEvents({
      shopId: inv.sellerId,
      productId: inv.productId,
      eventTypes: ['inventory:stock-adjusted', 'inventory:stock-updated', 'inventory:history-updated'],
      payload: { previousStock: prevAvail, updatedStock: nextAvail, deltaQty: req.body.deltaQty, adminAdjusted: true },
      includeCustomers: true,
    });

    return ok(res, { inventory: inv, movement }, 'Inventory adjusted with ledger record');
  })
);

router.get(
  '/retailers/inventory/oversight',
  requirePermission('retailers.view_inventory'),
  asyncHandler(async (req, res) => {
    const shopId = (req.query.shopId as string)?.trim();
    const filter: Record<string, unknown> = {};
    if (shopId && Types.ObjectId.isValid(shopId)) filter.shopId = new Types.ObjectId(shopId);
    const mvFilter: Record<string, unknown> = {};
    if (shopId && Types.ObjectId.isValid(shopId)) mvFilter.sellerId = new Types.ObjectId(shopId);

    const [
      inventories,
      batches,
      pendingAdjustments,
      transfers,
      recentMovements,
      settings,
      shops,
    ] = await Promise.all([
      Inventory.find({ sellerType: 'shop', ...(shopId && Types.ObjectId.isValid(shopId) ? { sellerId: new Types.ObjectId(shopId) } : {}) })
        .populate('productId', 'name sku unit packSize wholesalePricePaise sellingPricePaise')
        .lean(),
      RetailerInventoryBatch.find(filter)
        .populate('productId', 'name sku unit')
        .sort({ expiryDate: 1 })
        .limit(200)
        .lean(),
      RetailerStockAdjustment.find({ ...filter, status: 'pending_approval' })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      RetailerStockTransfer.find(filter)
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      StockMovement.find(mvFilter)
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(120)
        .lean(),
      CatalogueSettings.findOneAndUpdate({ key: 'default' }, { $setOnInsert: { key: 'default' } }, { upsert: true, new: true }).lean(),
      Shop.find({ approvalStatus: 'approved' }).select('_id name retailerCode city').lean(),
    ]);

    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const now = new Date();
    const warnDays = settings?.defaultExpiryWarningDays || 30;
    const warnCutoff = new Date(now.getTime() + warnDays * 86400000);

    const expiryAlerts = batches
      .filter((b) => b.expiryDate && new Date(b.expiryDate) <= warnCutoff && (b.remainingQty > 0 || b.status === 'expired'))
      .map((b) => ({
        ...b,
        retailerName: shopMap.get(String(b.shopId))?.name || 'Retailer',
        daysRemaining: b.expiryDate ? Math.ceil((new Date(b.expiryDate).getTime() - now.getTime()) / 86400000) : null,
      }));

    const lowStockRetailers = inventories
      .filter((i) => i.availableStock <= (i.lowStockThreshold || 10))
      .map((i) => {
        const p = i.productId as unknown as { name?: string; sku?: string } | null;
        return {
          ...i,
          productName: p?.name || 'Product',
          sku: p?.sku || '',
          retailerName: shopMap.get(String(i.sellerId))?.name || 'Retailer',
        };
      });

    const suspiciousMovements = recentMovements.filter((m) => Math.abs(m.deltaQty || 0) >= 50 || ['damaged', 'expired', 'adjustment'].includes(m.type));

    if (req.query.export === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['Retailer', 'Product', 'SKU', 'Total Stock', 'Reserved', 'Available', 'Threshold'];
      const rows = inventories.map((i) => {
        const p = i.productId as unknown as { name?: string; sku?: string } | null;
        return [
          shopMap.get(String(i.sellerId))?.name || String(i.sellerId),
          p?.name || 'Product',
          p?.sku || '',
          i.totalStock,
          i.reservedStock,
          i.availableStock,
          i.lowStockThreshold,
        ].map(esc).join(',');
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="admin-retailer-inventory-${Date.now()}.csv"`);
      return res.status(200).send(`\uFEFF${header.map(esc).join(',')}\n${rows.join('\n')}`);
    }

    return ok(res, {
      summary: {
        totalRetailersTracked: new Set(inventories.map((i) => String(i.sellerId))).size,
        totalSkus: inventories.length,
        lowStockCount: lowStockRetailers.length,
        expiryAlertsCount: expiryAlerts.length,
        pendingAdjustmentsCount: pendingAdjustments.length,
        activeTransfersCount: transfers.filter((t) => ['pending_approval', 'approved', 'in_transit', 'partially_received'].includes(t.status)).length,
      },
      lowStockRetailers: lowStockRetailers.slice(0, 50),
      expiryAlerts: expiryAlerts.slice(0, 50),
      pendingAdjustments: pendingAdjustments.map((a) => ({
        ...a,
        retailerName: shopMap.get(String(a.shopId))?.name || 'Retailer',
      })),
      transfers: transfers.map((t) => ({
        ...t,
        retailerName: shopMap.get(String(t.shopId))?.name || 'Retailer',
      })),
      suspiciousMovements: suspiciousMovements.slice(0, 50).map((m) => ({
        ...m,
        retailerName: shopMap.get(String(m.sellerId))?.name || 'Retailer',
      })),
      policy: settings,
    });
  })
);

router.post(
  '/retailers/inventory/adjustments/:adjustmentId/review',
  requirePermission('retailers.manage_products'),
  validate(z.object({ decision: z.enum(['approve', 'reject']), rejectionReason: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const adj = await decideRetailerStockAdjustment({
      adjustmentId: String(req.params.adjustmentId),
      decision: req.body.decision,
      rejectionReason: req.body.rejectionReason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `ADMIN_RETAILER_ADJUSTMENT_${req.body.decision.toUpperCase()}`,
      resourceType: 'RetailerStockAdjustment',
      resourceId: adj.adjustmentId,
      details: { shopId: String(adj.shopId), differenceQty: adj.differenceQty },
      req,
    });
    return ok(res, adj, `Retailer adjustment ${req.body.decision}d`);
  })
);

router.get(
  '/retailers/inventory/policies',
  requirePermission('retailers.view_inventory'),
  asyncHandler(async (_req, res) => {
    const settings = await CatalogueSettings.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: { key: 'default' } },
      { upsert: true, new: true }
    ).lean();
    return ok(res, settings);
  })
);

router.put(
  '/retailers/inventory/policies',
  requirePermission('retailers.manage_products'),
  validate(
    z.object({
      defaultExpiryWarningDays: z.number().int().min(1).max(365).optional(),
      retailerAdjustmentApprovalThresholdUnits: z.number().int().min(1).max(100000).optional(),
      allowNegativeRetailerStock: z.boolean().optional(),
      enforceFefoForPerishables: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await CatalogueSettings.findOneAndUpdate(
      { key: 'default' },
      {
        $set: {
          ...req.body,
          allowNegativeRetailerStock: false,
          updatedBy: req.user!._id,
        },
      },
      { upsert: true, new: true }
    );
    return ok(res, settings, 'Global retailer inventory policy updated');
  })
);

// Customer Orders across Retailers
router.get(
  '/retailers/orders',
  requirePermission('retailers.view_orders'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const status = (req.query.status as string)?.trim();
    const paymentStatus = (req.query.paymentStatus as string)?.trim();
    const pincode = (req.query.pincode as string)?.trim();
    const shopId = (req.query.shopId as string)?.trim();
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

    const query: Record<string, unknown> = { sellerType: 'shop' };
    if (shopId && Types.ObjectId.isValid(shopId)) query.sellerId = new Types.ObjectId(shopId);
    if (status && status !== 'all') query.status = status;
    if (paymentStatus && paymentStatus !== 'all') query.paymentStatus = paymentStatus;
    if (pincode) query['deliveryAddress.pincode'] = pincode;
    if (start || end) query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
    if (search) {
      const rx = escapeRegex(search);
      const matchedShops = await Shop.find({ name: { $regex: rx, $options: 'i' } }).select('_id').lean();
      query.$or = [
        { orderNumber: { $regex: rx, $options: 'i' } },
        { 'deliveryAddress.pincode': { $regex: rx, $options: 'i' } },
        ...(matchedShops.length ? [{ sellerId: { $in: matchedShops.map((s) => s._id) } }] : []),
      ];
    }

    const [orders, total] = await Promise.all([
      Order.find(query).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);

    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const shops = sellerIds.length ? await Shop.find({ _id: { $in: sellerIds } }).select('_id name retailerCode').lean() : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const sensitive = canViewSensitive(req);

    const items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const shop = shopMap.get(String(o.sellerId));
      return {
        ...o,
        retailerName: shop?.name || 'Retailer',
        retailerCode: shop ? formatRetailerCode(shop) : '—',
        customerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        customerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

// Payout Management (Settlements)
router.get(
  '/retailers/payouts',
  requirePermission('retailers.view_payouts'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const status = (req.query.status as string)?.trim();
    const shopId = (req.query.shopId as string)?.trim();

    const query: Record<string, unknown> = { sellerType: 'shop' };
    if (shopId && Types.ObjectId.isValid(shopId)) query.sellerId = new Types.ObjectId(shopId);
    if (status && status !== 'all') query.status = status;

    const [settlements, total, allShopSettlements, allShopOrders] = await Promise.all([
      Settlement.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Settlement.countDocuments(query),
      Settlement.find({ sellerType: 'shop' }).lean(),
      Order.find({ sellerType: 'shop', status: { $nin: ['cancelled', 'rejected'] } })
        .select('totalPaise platformFeePaise')
        .lean(),
    ]);

    const sellerIds = [...new Set(settlements.map((s) => s.sellerId))];
    const shops = sellerIds.length
      ? await Shop.find({ _id: { $in: sellerIds } }).select('_id name retailerCode bankDetails').lean()
      : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));

    const items = settlements.map((s) => {
      const shop = shopMap.get(String(s.sellerId));
      return {
        ...s,
        retailerName: shop?.name || 'Retailer',
        retailerCode: shop ? formatRetailerCode(shop) : '—',
        bankAccountMasked: s.bankAccountMasked || shop?.bankDetails?.accountNumberMasked || '****0000',
      };
    });

    const summary = {
      totalSalesPaise: allShopOrders.reduce((sum, o) => sum + Number(o.totalPaise || 0), 0),
      grossSettlementPaise: allShopSettlements.reduce((sum, s) => sum + Number(s.grossPaise || 0), 0),
      platformCommissionPaise: allShopSettlements.reduce((sum, s) => sum + Number(s.platformFeePaise || 0), 0),
      chargesPaise: allShopSettlements.reduce((sum, s) => sum + Number(s.chargesPaise || 0), 0),
      taxDeductionPaise: allShopSettlements.reduce((sum, s) => sum + Number(s.taxDeductionPaise || 0), 0),
      refundAdjustmentsPaise: allShopSettlements.reduce((sum, s) => sum + Number(s.refundDeductionPaise || 0), 0),
      netPayablePaise: allShopSettlements.reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      totalPaidPaise: allShopSettlements.filter((s) => s.status === 'settled' || s.status === 'reconciled').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      pendingPayoutPaise: allShopSettlements.filter((s) => s.status === 'pending').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      processingPayoutPaise: allShopSettlements.filter((s) => s.status === 'processing').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      failedPayoutPaise: allShopSettlements.filter((s) => s.status === 'failed').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
    };

    return ok(res, { items, total, page, limit, summary });
  })
);

router.put(
  '/retailers/payouts/:settlementId/action',
  requirePermission('settlements.manage'),
  validate(
    z.object({
      action: z.enum(['hold', 'release_hold', 'retry', 'mark_settled', 'mark_failed']),
      reason: z.string().min(3).max(400).optional(),
      utrNumber: z.string().min(4).max(100).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const s = await Settlement.findOne({ _id: String(req.params.settlementId), sellerType: 'shop' });
    if (!s) throw new AppError(404, 'Retailer payout settlement not found', 'NOT_FOUND');

    const { action, reason, utrNumber } = req.body as {
      action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' | 'mark_failed';
      reason?: string;
      utrNumber?: string;
    };

    if (action === 'mark_settled') {
      if (s.status === 'settled' || s.status === 'reconciled') {
        throw new AppError(409, 'Payout is already settled (duplicate settlement prevented)', 'ALREADY_SETTLED');
      }
      if (!utrNumber?.trim()) {
        throw new AppError(400, 'Verified gateway reference / UTR number is required before marking payout completed', 'UTR_REQUIRED');
      }
      s.status = 'settled';
      s.utrNumber = utrNumber.trim();
      s.settledAt = new Date();
    } else if (action === 'hold') {
      if (s.status === 'settled' || s.status === 'reconciled') {
        throw new AppError(400, 'Cannot place hold on already settled payout', 'INVALID_STATE');
      }
      if (!reason?.trim()) throw new AppError(400, 'Hold reason is required', 'REASON_REQUIRED');
      s.status = 'on_hold';
      s.holdReason = reason;
      s.holdPlacedBy = req.user!._id;
      s.holdPlacedAt = new Date();
    } else if (action === 'release_hold') {
      if (s.status !== 'on_hold') throw new AppError(400, 'Payout is not currently on hold', 'INVALID_STATE');
      s.status = 'pending';
      s.releasedAt = new Date();
    } else if (action === 'retry') {
      if (s.status !== 'failed') throw new AppError(400, 'Only failed payouts are eligible for retry', 'INVALID_STATE');
      s.status = 'processing';
      s.retryCount = (s.retryCount || 0) + 1;
    } else if (action === 'mark_failed') {
      if (s.status === 'settled' || s.status === 'reconciled') {
        throw new AppError(400, 'Cannot fail an already settled payout', 'INVALID_STATE');
      }
      s.status = 'failed';
      s.failureReason = reason || 'Gateway failure';
    }

    s.history = s.history || [];
    s.history.push({
      status: s.status,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      notes: reason || (utrNumber ? `UTR: ${utrNumber}` : action),
      timestamp: new Date(),
    });
    await s.save();

    if (s.status === 'settled') {
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG-PAYOUT'),
        domain: 'settlement',
        accountId: String(s.sellerId),
        debitPaise: s.netPayablePaise,
        creditPaise: 0,
        referenceType: 'Settlement',
        referenceId: s.settlementRef,
        description: `Retailer payout settled (${s.settlementRef}) UTR ${s.utrNumber}`,
      });
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_PAYOUT_${action.toUpperCase()}`,
      resourceType: 'Settlement',
      resourceId: String(s._id),
      details: { status: s.status, utrNumber: s.utrNumber, reason },
      req,
    });

    await publishDomainEvent({
      eventType: 'PAYOUT_UPDATED',
      aggregateType: 'Settlement',
      aggregateId: String(s._id),
      payload: { status: s.status, settlementRef: s.settlementRef },
    });

    return ok(res, s, `Payout ${action} processed`);
  })
);

// Commission Configuration & Transactions
router.get(
  '/retailers/commissions',
  requirePermission('retailers.view'),
  asyncHandler(async (req, res) => {
    const shopId = (req.query.shopId as string)?.trim();
    const [rules, logs] = await Promise.all([
      CommissionRule.find({ channel: 'b2c', ...(shopId && Types.ObjectId.isValid(shopId) ? { sellerId: new Types.ObjectId(shopId) } : {}) })
        .populate('categoryId', 'name')
        .populate('productId', 'name sku')
        .sort({ effectiveFrom: -1, version: -1 })
        .lean(),
      CommissionCalculationLog.find({ channel: 'b2c', ...(shopId && Types.ObjectId.isValid(shopId) ? { sellerId: new Types.ObjectId(shopId) } : {}) })
        .populate('orderId', 'orderNumber createdAt')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const shopIds = [...new Set([...rules.map((r) => r.sellerId).filter(Boolean), ...logs.map((l) => l.sellerId).filter(Boolean)])];
    const shops = shopIds.length ? await Shop.find({ _id: { $in: shopIds } }).select('_id name retailerCode').lean() : [];
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));

    return ok(res, {
      rules: rules.map((r) => ({ ...r, retailerName: r.sellerId ? shopMap.get(String(r.sellerId))?.name || 'Retailer' : 'All Retailers' })),
      transactions: logs.map((l) => ({ ...l, retailerName: l.sellerId ? shopMap.get(String(l.sellerId))?.name || 'Retailer' : 'Retailer' })),
    });
  })
);

router.post(
  '/retailers/commissions/rules',
  requirePermission('retailers.manage_commission'),
  validate(
    z.object({
      code: z.string().min(2).max(40),
      name: z.string().min(2).max(120),
      feeMode: z.enum(['percentage', 'fixed']),
      rateBps: z.number().int().min(0).max(5000).default(0),
      fixedPaise: z.number().int().min(0).default(0),
      minFeePaise: z.number().int().min(0).default(0),
      maxFeePaise: z.number().int().min(0).optional(),
      sellerId: z.string().optional(),
      categoryId: z.string().optional(),
      productId: z.string().optional(),
      effectiveFrom: z.string().optional(),
      effectiveTo: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.trim().toUpperCase();
    const latest = await CommissionRule.findOne({ code }).sort({ version: -1 });
    const nextVersion = latest ? latest.version + 1 : 1;

    const rule = await CommissionRule.create({
      code,
      name: req.body.name,
      version: nextVersion,
      channel: 'b2c',
      revenueType: 'order_commission',
      sellerType: 'shop',
      feeMode: req.body.feeMode,
      rateBps: req.body.rateBps,
      fixedPaise: req.body.fixedPaise,
      minFeePaise: req.body.minFeePaise,
      maxFeePaise: req.body.maxFeePaise,
      sellerId: req.body.sellerId || undefined,
      categoryId: req.body.categoryId || undefined,
      productId: req.body.productId || undefined,
      effectiveFrom: req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date(),
      effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined,
      isActive: true,
      createdBy: req.user!._id,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_COMMISSION_RULE_CREATED',
      resourceType: 'CommissionRule',
      resourceId: String(rule._id),
      details: { code: rule.code, version: rule.version, rateBps: rule.rateBps, fixedPaise: rule.fixedPaise },
      req,
    });

    return ok(res, rule, 'Commission rule saved without modifying historical orders', 201);
  })
);

router.patch(
  '/retailers/commissions/rules/:ruleId',
  requirePermission('retailers.manage_commission'),
  validate(z.object({ isActive: z.boolean().optional(), effectiveTo: z.string().optional().nullable() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rule = await CommissionRule.findById(String(req.params.ruleId));
    if (!rule) throw new AppError(404, 'Commission rule not found', 'NOT_FOUND');
    if (req.body.isActive !== undefined) rule.isActive = req.body.isActive;
    if (req.body.effectiveTo !== undefined) rule.effectiveTo = req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined;
    await rule.save();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_COMMISSION_RULE_UPDATED',
      resourceType: 'CommissionRule',
      resourceId: String(rule._id),
      details: req.body,
      req,
    });
    return ok(res, rule, 'Commission rule updated');
  })
);

// Credit Management (Strictly separated Retailer Khata vs Supplier Credit vs Regulated Lender Credit)
router.get(
  '/retailers/credits',
  requirePermission('retailers.view_credit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const search = (req.query.search as string)?.trim().toLowerCase();
    const shops = await Shop.find({}).select('_id ownerId name retailerCode city creditEnabled').lean();
    const shopIds = shops.map((s) => s._id);
    const ownerIds = shops.map((s) => s.ownerId);

    const [khataAccounts, supplierAccounts, lenderApps] = await Promise.all([
      ShopkeeperCreditAccount.find({ shopId: { $in: shopIds } })
        .populate('shopId', 'name retailerCode city')
        .populate('customerId', 'fullName mobile')
        .sort({ outstandingPaise: -1 })
        .lean(),
      SupplierCreditAccount.find({ buyerId: { $in: ownerIds } })
        .populate('wholesalerId', 'companyName city')
        .populate('buyerId', 'fullName mobile')
        .lean(),
      LenderApplication.find({ applicantId: { $in: ownerIds } })
        .populate('applicantId', 'fullName mobile')
        .lean(),
    ]);

    const sensitive = canViewSensitive(req);
    const now = new Date();
    let retailerKhata = khataAccounts.map((k) => {
      const shop = k.shopId as unknown as { _id?: Types.ObjectId; name?: string; retailerCode?: string } | null;
      const cust = k.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const overdue = Boolean(k.outstandingPaise > 0 && k.nextDueDate && new Date(k.nextDueDate) < now);
      return {
        ...k,
        shopName: shop?.name || 'Retailer',
        retailerCode: shop ? formatRetailerCode({ _id: shop._id || k.shopId, retailerCode: shop.retailerCode }) : '—',
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile),
        availableCreditPaise: Math.max(0, Number(k.creditLimitPaise || 0) - Number(k.outstandingPaise || 0)),
        isOverdue: overdue,
      };
    });

    if (search) {
      retailerKhata = retailerKhata.filter(
        (r) =>
          r.shopName.toLowerCase().includes(search) ||
          r.customerName.toLowerCase().includes(search) ||
          r.retailerCode.toLowerCase().includes(search)
      );
    }

    return ok(res, {
      summary: {
        khataAccountsCount: retailerKhata.length,
        khataTotalLimitPaise: retailerKhata.reduce((s, r) => s + Number(r.creditLimitPaise || 0), 0),
        khataTotalOutstandingPaise: retailerKhata.reduce((s, r) => s + Number(r.outstandingPaise || 0), 0),
        khataOverdueCount: retailerKhata.filter((r) => r.isOverdue).length,
        supplierCreditAccountsCount: supplierAccounts.length,
        supplierTotalOutstandingPaise: supplierAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
        lenderApplicationsCount: lenderApps.length,
        lenderTotalOutstandingPaise: lenderApps.reduce((s, l) => s + Number(l.outstandingPaise || 0), 0),
      },
      retailerKhata,
      supplierCredits: supplierAccounts,
      lenderCredits: lenderApps.map((l) => ({ ...l, readOnly: true })),
    });
  })
);

// Agreements management for Retailers
router.get(
  '/retailers/agreements',
  requirePermission('retailers.view'),
  asyncHandler(async (_req, res) => {
    const [templates, signed] = await Promise.all([
      AgreementTemplate.find({ agreementType: { $in: ['retailer', 'platform', 'commission'] } }).sort({ version: -1 }).lean(),
      SignedAgreement.find({ partyType: 'shop' }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { templates, signed });
  })
);

router.post(
  '/retailers/agreements/assign',
  requirePermission('retailers.manage_agreements'),
  validate(
    z.object({
      templateId: z.string(),
      shopId: z.string(),
      expiresAt: z.string().optional(),
      auditNotes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [tpl, shop] = await Promise.all([
      AgreementTemplate.findById(req.body.templateId),
      Shop.findById(req.body.shopId),
    ]);
    if (!tpl) throw new AppError(404, 'Agreement template not found', 'NOT_FOUND');
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    const doc = await SignedAgreement.create({
      templateId: tpl._id,
      agreementType: tpl.agreementType,
      partyType: 'shop',
      partyId: shop._id,
      partyName: shop.name,
      templateVersion: tpl.version,
      status: 'pending',
      expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : tpl.expiresAt,
      auditNotes: req.body.auditNotes || `Assigned by ${req.user!.fullName}`,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_AGREEMENT_ASSIGNED',
      resourceType: 'SignedAgreement',
      resourceId: String(doc._id),
      details: { shopId: String(shop._id), templateCode: tpl.code, version: tpl.version },
      req,
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: 'AGREEMENT_ASSIGNED',
      title: `New Agreement Assigned: ${tpl.title}`,
      titleHi: `नया अनुबंध सौंपा गया: ${tpl.titleHi || tpl.title}`,
      message: `Please review and digitally accept ${tpl.title} (v${tpl.version}) in your Retailer Portal.`,
      messageHi: `कृपया अपने रिटेलर पोर्टल में ${tpl.titleHi || tpl.title} (v${tpl.version}) की समीक्षा करके स्वीकार करें।`,
    });

    return ok(res, doc, 'Agreement assigned to retailer', 201);
  })
);

router.put(
  '/retailers/agreements/:signedId/status',
  requirePermission('retailers.manage_agreements'),
  validate(
    z.object({
      status: z.enum(['expired', 'revoked', 'pending']),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await SignedAgreement.findOne({ _id: String(req.params.signedId), partyType: 'shop' });
    if (!doc) throw new AppError(404, 'Retailer agreement not found', 'NOT_FOUND');

    const prevStatus = doc.status;
    doc.status = req.body.status;
    if (req.body.notes) doc.auditNotes = req.body.notes;
    await doc.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_AGREEMENT_STATUS_UPDATED',
      resourceType: 'SignedAgreement',
      resourceId: String(doc._id),
      details: { previousStatus: prevStatus, newStatus: doc.status, notes: req.body.notes },
      req,
    });

    return ok(res, doc, `Agreement marked ${doc.status}`);
  })
);

// ---------------------------------------------------------------------------
// 5. FULL 16-SECTION RETAILER DETAIL PAGE & RETAILER-SPECIFIC ACTIONS
// ---------------------------------------------------------------------------
router.get(
  '/retailers/:id',
  requirePermission('retailers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await resolveRetailerOrThrow(String(req.params.id));
    const sensitive = canViewSensitive(req);
    const sid = shop._id;

    const [
      owner,
      reviewer,
      products,
      inventories,
      orders,
      settlements,
      commissionLogs,
      khataAccounts,
      supplierCredits,
      lenderApps,
      agreements,
      auditLogs,
    ] = await Promise.all([
      User.findById(shop.ownerId).select('fullName mobile email status lastLoginAt createdAt').lean(),
      shop.assignedReviewerId ? User.findById(shop.assignedReviewerId).select('fullName').lean() : Promise.resolve(null),
      Product.find({ sellerType: 'shop', sellerId: sid }).populate('categoryId', 'name').sort({ createdAt: -1 }).lean(),
      Inventory.find({ sellerType: 'shop', sellerId: sid }).populate('productId', 'name sku').lean(),
      Order.find({ sellerType: 'shop', sellerId: sid }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(100).lean(),
      Settlement.find({ sellerType: 'shop', sellerId: sid }).sort({ createdAt: -1 }).lean(),
      CommissionCalculationLog.find({ sellerId: sid }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).lean(),
      ShopkeeperCreditAccount.find({ shopId: sid }).populate('customerId', 'fullName mobile').lean(),
      SupplierCreditAccount.find({ buyerId: shop.ownerId }).populate('wholesalerId', 'companyName city').lean(),
      LenderApplication.find({ applicantId: shop.ownerId }).lean(),
      SignedAgreement.find({ partyType: 'shop', partyId: sid }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean(),
      AuditLog.find({ $or: [{ resourceId: String(sid) }, { actorId: shop.ownerId }] }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const orderIds = orders.map((o) => o._id);
    const [payments, deliveries, complaints] = await Promise.all([
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : Promise.resolve([]),
      orderIds.length ? Delivery.find({ orderId: { $in: orderIds } }).populate('deliveryPartnerId', 'fullName').lean() : Promise.resolve([]),
      orderIds.length ? SupportTicket.find({ orderId: { $in: orderIds } }).populate('userId', 'fullName').sort({ createdAt: -1 }).lean() : Promise.resolve([]),
    ]);

    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const totalSalesPaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
    const commissionPaise = validOrders.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);
    const pendingPayoutPaise = settlements
      .filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status))
      .reduce((s, x) => s + Number(x.netPayablePaise || 0), 0);
    const invMap = new Map(inventories.map((i) => [String((i.productId as { _id?: Types.ObjectId })?._id || i.productId), i]));
    const delMap = new Map(deliveries.map((d) => [String(d.orderId), d]));

    return ok(res, {
      profile: {
        ...shop,
        retailerCode: formatRetailerCode(shop),
        businessName: shop.businessName || shop.name,
        mobile: sensitive ? shop.mobile : maskMobile(shop.mobile),
        ownerEmail: sensitive ? shop.ownerEmail || owner?.email || '' : maskEmail(shop.ownerEmail || owner?.email),
        panNumber: sensitive ? shop.panNumber || '' : maskSensitiveCode(shop.panNumber),
        bankDetails: shop.bankDetails
          ? {
              accountHolderName: shop.bankDetails.accountHolderName,
              bankName: shop.bankDetails.bankName,
              bankCode: shop.bankDetails.bankCode,
              branchName: shop.bankDetails.branchName,
              branchAddress: shop.bankDetails.branchAddress,
              bankCity: shop.bankDetails.bankCity,
              bankDistrict: shop.bankDetails.bankDistrict,
              bankState: shop.bankDetails.bankState,
              micrCode: shop.bankDetails.micrCode,
              bankContact: shop.bankDetails.bankContact,
              ifscLookupStatus: shop.bankDetails.ifscLookupStatus || 'not_checked',
              ifscVerifiedAt: shop.bankDetails.ifscVerifiedAt,
              ifscCode: sensitive ? shop.bankDetails.ifscCode : maskSensitiveCode(shop.bankDetails.ifscCode),
              accountNumberMasked: shop.bankDetails.accountNumberMasked || '****',
              upiId: sensitive ? shop.bankDetails.upiId : maskSensitiveCode(shop.bankDetails.upiId),
              verificationStatus: shop.bankDetails.verificationStatus || 'pending_verification',
              verificationNotes: shop.bankDetails.verificationNotes,
              verifiedAt: shop.bankDetails.verifiedAt,
            }
          : null,
        bankDetailsHistory: shop.bankDetailsHistory || [],
        owner: owner
          ? {
              ...owner,
              mobile: sensitive ? owner.mobile : maskMobile(owner.mobile),
              email: sensitive ? owner.email || '' : maskEmail(owner.email),
            }
          : null,
        assignedReviewerName: reviewer?.fullName || null,
        documents: attachSignedShopDocs(shop.documents),
        masked: !sensitive,
      },
      summary: {
        totalProducts: products.length,
        activeProducts: products.filter((p) => p.isActive && p.moderationStatus === 'approved').length,
        totalOrders: orders.length,
        completedOrders: orders.filter((o) => o.status === 'delivered').length,
        totalSalesPaise,
        commissionPaise,
        pendingPayoutPaise,
        khataOutstandingPaise: khataAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
        openComplaints: complaints.filter((c) => !['resolved', 'closed', 'rejected'].includes(c.status)).length,
      },
      products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
      inventory: inventories,
      orders: orders.map((o) => ({ ...o, delivery: delMap.get(String(o._id)) || null })),
      payments,
      settlements,
      commissionLogs,
      credit: {
        retailerKhata: khataAccounts,
        supplierCredits,
        lenderCredits: lenderApps.map((l) => ({ ...l, readOnly: true })),
      },
      agreements,
      complaints,
      auditLogs,
    });
  })
);

router.patch(
  '/retailers/:id',
  requirePermission('shops.manage'),
  validate(
    z.object({
      name: z.string().min(2).optional(),
      businessName: z.string().optional(),
      description: z.string().optional(),
      isOpen: z.boolean().optional(),
      creditEnabled: z.boolean().optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      deliveryFeePaise: z.number().int().min(0).optional(),
      assignedReviewerId: z.string().optional().nullable(),
      internalNotes: z.string().max(1000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    const before = { name: shop.name, isOpen: shop.isOpen, creditEnabled: shop.creditEnabled, assignedReviewerId: shop.assignedReviewerId };
    Object.assign(shop, {
      ...(req.body.name !== undefined ? { name: req.body.name } : {}),
      ...(req.body.businessName !== undefined ? { businessName: req.body.businessName } : {}),
      ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      ...(req.body.isOpen !== undefined ? { isOpen: req.body.isOpen } : {}),
      ...(req.body.creditEnabled !== undefined ? { creditEnabled: req.body.creditEnabled } : {}),
      ...(req.body.minOrderPaise !== undefined ? { minOrderPaise: req.body.minOrderPaise } : {}),
      ...(req.body.deliveryFeePaise !== undefined ? { deliveryFeePaise: req.body.deliveryFeePaise } : {}),
      ...(req.body.assignedReviewerId !== undefined ? { assignedReviewerId: req.body.assignedReviewerId || undefined } : {}),
      ...(req.body.internalNotes !== undefined ? { internalNotes: req.body.internalNotes } : {}),
    });
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_UPDATED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { before, after: req.body },
      req,
    });
    return ok(res, shop, 'Retailer profile updated');
  })
);

// Approval & Onboarding Decision Workflow
router.put(
  '/retailers/:id/approve',
  requirePermission('retailers.approve'),
  validate(
    z.object({
      decision: z.enum(['approved', 'rejected', 'under_review', 'additional_docs_required']),
      reason: z.string().max(500).optional(),
      internalNotes: z.string().max(1000).optional(),
      activateImmediately: z.boolean().optional().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { decision, reason, internalNotes, activateImmediately } = req.body as {
      decision: 'approved' | 'rejected' | 'under_review' | 'additional_docs_required';
      reason?: string;
      internalNotes?: string;
      activateImmediately: boolean;
    };
    if (decision === 'rejected') {
      const canReject =
        req.adminStaffRoleCode === 'super_admin' ||
        req.adminPermissions?.includes('retailers.reject') ||
        req.adminPermissions?.includes('shops.manage');
      if (!canReject) throw new AppError(403, 'Missing permission retailers.reject', 'FORBIDDEN');
    }
    if ((decision === 'rejected' || decision === 'additional_docs_required') && !reason?.trim()) {
      throw new AppError(400, 'Reason is required for rejection or requesting additional documents', 'REASON_REQUIRED');
    }

    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    const prevApproval = shop.approvalStatus;
    shop.approvalStatus = decision;
    if (internalNotes) shop.internalNotes = internalNotes;

    if (decision === 'approved') {
      shop.verificationStatus = 'verified';
      shop.accountStatus = activateImmediately ? 'active' : 'inactive';
      shop.isOpen = activateImmediately;
      shop.rejectionReason = undefined;
    } else if (decision === 'rejected') {
      shop.verificationStatus = 'rejected';
      shop.accountStatus = 'inactive';
      shop.isOpen = false;
      shop.rejectionReason = reason;
    } else {
      shop.verificationStatus = decision === 'additional_docs_required' ? 'additional_docs_required' : 'under_review';
    }

    shop.approvalHistory = shop.approvalHistory || [];
    shop.approvalHistory.push({
      action: `DECISION_${decision.toUpperCase()}`,
      previousStatus: prevApproval,
      newStatus: decision,
      decision,
      reason,
      notes: internalNotes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await shop.save();

    await UserRole.findOneAndUpdate(
      { userId: shop.ownerId, role: 'retail_shopkeeper' },
      { approvalStatus: decision, approvedBy: req.user!._id, approvedAt: new Date(), notes: reason || internalNotes },
      { upsert: true }
    );

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_ONBOARDING_${decision.toUpperCase()}`,
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { previousStatus: prevApproval, newStatus: decision, reason, internalNotes },
      req,
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: `RETAILER_${decision.toUpperCase()}`,
      title: `Retailer Application: ${decision.toUpperCase()}`,
      titleHi: `रिटेलर आवेदन स्थिति: ${decision}`,
      message: `Your shop "${shop.name}" onboarding application is now ${decision}. ${reason ? `Reason: ${reason}` : ''}`,
      messageHi: `आपकी दुकान "${shop.name}" के आवेदन की स्थिति अब ${decision} है। ${reason ? `कारण: ${reason}` : ''}`,
    });

    await publishDomainEvent({
      eventType: decision === 'approved' ? 'SELLER_APPROVED' : 'RETAILER_STORE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { shopId: String(shop._id), approvalStatus: shop.approvalStatus, accountStatus: shop.accountStatus },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
    });

    return ok(res, shop, `Retailer application ${decision}`);
  })
);

// Status Transition (Activate / Deactivate / Block / Unblock / Suspend)
router.put(
  '/retailers/:id/status',
  requirePermission('retailers.manage_status'),
  validate(
    z.object({
      accountStatus: z.enum(['active', 'inactive', 'blocked', 'suspended']),
      reason: z.string().min(3).max(500).optional(),
      suspendedUntil: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { accountStatus, reason, suspendedUntil } = req.body as {
      accountStatus: 'active' | 'inactive' | 'blocked' | 'suspended';
      reason?: string;
      suspendedUntil?: string;
    };
    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    if ((accountStatus === 'blocked' || accountStatus === 'suspended') && !reason?.trim()) {
      throw new AppError(400, 'Reason is required when blocking or suspending a retailer', 'REASON_REQUIRED');
    }
    if (accountStatus === 'active' && shop.approvalStatus !== 'approved' && shop.approvalStatus !== 'suspended') {
      throw new AppError(400, 'Cannot activate an unapproved retailer application. Approve onboarding first.', 'UNAPPROVED_RETAILER');
    }

    const prevStatus = shop.accountStatus || shop.approvalStatus;
    shop.accountStatus = accountStatus;
    if (accountStatus === 'blocked' || accountStatus === 'suspended') {
      shop.blockedReason = reason;
      shop.isOpen = false;
      if (accountStatus === 'suspended') {
        shop.approvalStatus = 'suspended';
        if (suspendedUntil) shop.suspendedUntil = new Date(suspendedUntil);
      }
      await Session.updateMany({ userId: shop.ownerId, revokedAt: null }, { revokedAt: new Date() });
    } else if (accountStatus === 'inactive') {
      shop.isOpen = false;
    } else if (accountStatus === 'active') {
      shop.blockedReason = undefined;
      shop.suspendedUntil = undefined;
      shop.approvalStatus = 'approved';
      shop.isOpen = true;
    }

    shop.statusHistory = shop.statusHistory || [];
    shop.statusHistory.push({
      previousStatus: prevStatus,
      newStatus: accountStatus,
      reason,
      suspendedUntil: shop.suspendedUntil,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await shop.save();

    await UserRole.updateOne(
      { userId: shop.ownerId, role: 'retail_shopkeeper' },
      { approvalStatus: accountStatus === 'suspended' ? 'suspended' : shop.approvalStatus }
    );

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_STATUS_${accountStatus.toUpperCase()}`,
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { previousStatus: prevStatus, newStatus: accountStatus, reason },
      req,
    });

    await publishDomainEvent({
      eventType: 'RETAILER_STATUS_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { accountStatus, reason },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
      targetUserIds: [String(shop.ownerId)],
    });

    await publishDomainEvent({
      eventType: 'RETAILER_STORE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { shopId: String(shop._id), accountStatus, isOpen: shop.isOpen, approvalStatus: shop.approvalStatus },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: `RETAILER_STATUS_${accountStatus.toUpperCase()}`,
      title: `Store Account ${accountStatus.toUpperCase()}`,
      titleHi: `दुकान खाता स्थिति: ${accountStatus}`,
      message: `Your store "${shop.name}" status changed to ${accountStatus}. ${reason ? `Reason: ${reason}` : ''}`,
      messageHi: `आपकी दुकान "${shop.name}" की स्थिति ${accountStatus} में बदल दी गई है। ${reason ? `कारण: ${reason}` : ''}`,
    });

    return ok(res, shop, `Retailer status updated to ${accountStatus}`);
  })
);

// Verify / Reject / Request Replacement for a Retailer Document
router.put(
  '/retailers/:id/documents/:docId',
  requirePermission('retailers.verify_documents'),
  validate(
    z.object({
      status: z.enum(['verified', 'rejected', 'under_review', 'additional_info_required', 'expired']),
      reason: z.string().max(500).optional(),
      internalNotes: z.string().max(1000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    const docKey = String(req.params.docId);
    const doc = (shop.documents || []).find(
      (d) => String((d as { _id?: Types.ObjectId })._id || '') === docKey || d.docId === docKey || d.docType === docKey
    );
    if (!doc) throw new AppError(404, 'Retailer document not found', 'NOT_FOUND');

    if ((req.body.status === 'rejected' || req.body.status === 'additional_info_required') && !req.body.reason?.trim()) {
      throw new AppError(400, 'Reason is required when rejecting or requesting document replacement', 'REASON_REQUIRED');
    }

    const prevStatus = doc.status;
    doc.status = req.body.status;
    doc.rejectionReason = req.body.reason;
    doc.internalNotes = req.body.internalNotes;
    if (req.body.status === 'verified') {
      doc.verifiedBy = req.user!._id;
      doc.verifiedAt = new Date();
    }
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_DOCUMENT_${req.body.status.toUpperCase()}`,
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { docType: doc.docType, previousStatus: prevStatus, newStatus: doc.status, reason: req.body.reason },
      req,
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: 'RETAILER_DOCUMENT_UPDATED',
      title: `Document Review: ${doc.docType}`,
      titleHi: `दस्तावेज़ समीक्षा: ${doc.docType}`,
      message: `Your document "${doc.name}" is marked ${doc.status}. ${req.body.reason || ''}`,
      messageHi: `आपका दस्तावेज़ "${doc.name}" ${doc.status} के रूप में चिह्नित है। ${req.body.reason || ''}`,
    });

    return ok(res, attachSignedShopDocs(shop.documents), 'Document review updated');
  })
);

// Assign / Validate Serviceable PIN Codes & Zones against Central Location Records
router.put(
  '/retailers/:id/service-areas',
  requirePermission('retailers.manage_service_areas'),
  validate(
    z.object({
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      primaryZoneCode: z.string().optional(),
      reason: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    const uniquePins = [...new Set(req.body.serviceablePincodes as string[])];
    const [centralAreas, locNodes] = await Promise.all([
      PincodeServiceArea.find({ pincode: { $in: uniquePins } }).select('pincode isServiceable').lean(),
      LocationNode.find({ level: { $in: ['area', 'zone', 'serviceability'] }, pincodes: { $in: uniquePins }, isActive: true }).lean(),
    ]);

    const knownPins = new Set<string>(centralAreas.map((a) => a.pincode));
    for (const node of locNodes) {
      for (const p of node.pincodes || []) knownPins.add(p);
    }

    const unknownPins = uniquePins.filter((p) => !knownPins.has(p));
    if (unknownPins.length > 0 && knownPins.size > 0) {
      throw new AppError(400, `PIN code(s) not registered in central Location Management: ${unknownPins.join(', ')}`, 'INVALID_SERVICE_PINCODE');
    }

    const prevPins = shop.serviceablePincodes || [];
    shop.serviceablePincodes = uniquePins;
    if (req.body.primaryZoneCode) shop.primaryZoneCode = req.body.primaryZoneCode.toUpperCase();
    shop.locationHistory = shop.locationHistory || [];
    shop.locationHistory.push({
      address: shop.address,
      pincode: shop.pincode,
      city: shop.city,
      state: shop.state,
      areaName: shop.areaName,
      zoneCode: shop.primaryZoneCode,
      changedAt: new Date(),
      changedBy: req.user!._id,
    });
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_SERVICE_AREAS_UPDATED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { previousPincodes: prevPins, newPincodes: uniquePins, primaryZoneCode: shop.primaryZoneCode, reason: req.body.reason },
      req,
    });

    await publishDomainEvent({
      eventType: 'RETAILER_STORE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { shopId: String(shop._id), serviceablePincodes: uniquePins },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
    });

    return ok(res, shop, 'Retailer serviceable PIN codes updated');
  })
);

// Admin Store Discovery Visibility, Order Acceptance & Delivery Config
router.patch(
  '/retailers/:id/discovery',
  requirePermission('retailers.manage_service_areas'),
  validate(
    z.object({
      discoveryVisible: z.boolean().optional(),
      acceptingOrders: z.boolean().optional(),
      temporarilyClosed: z.boolean().optional(),
      isFeatured: z.boolean().optional(),
      showPublicContact: z.boolean().optional(),
      deliveryAvailable: z.boolean().optional(),
      pickupAvailable: z.boolean().optional(),
      deliveryFeePaise: z.number().int().min(0).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      freeDeliveryAbovePaise: z.number().int().min(0).optional(),
      estimatedDeliveryMins: z.number().int().min(5).max(240).optional(),
      closureReason: z.string().max(300).optional(),
      operatingHours: z.object({ open: z.string(), close: z.string() }).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(String(req.params.id));
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');

    Object.assign(shop, req.body);
    if (req.body.temporarilyClosed === true && req.body.isOpen === undefined) shop.isOpen = false;
    else if (req.body.temporarilyClosed === false && req.body.isOpen === undefined) shop.isOpen = true;
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_DISCOVERY_CONFIG_UPDATED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: req.body,
      req,
    });

    await publishDomainEvent({
      eventType: 'RETAILER_STORE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: { shopId: String(shop._id), ...req.body },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
    });

    return ok(res, shop, 'Retailer discovery & delivery configuration updated');
  })
);

// Sub-resource direct endpoints for Retailer Detail Page
router.get('/retailers/:id/documents', requirePermission('retailers.verify_documents'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, attachSignedShopDocs(shop.documents));
}));
router.get('/retailers/:id/products', requirePermission('retailers.manage_products'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, await Product.find({ sellerType: 'shop', sellerId: shop._id }).populate('categoryId', 'name').lean());
}));
router.get('/retailers/:id/inventory', requirePermission('retailers.view_inventory'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, await Inventory.find({ sellerType: 'shop', sellerId: shop._id }).populate('productId', 'name sku').lean());
}));
router.get('/retailers/:id/orders', requirePermission('retailers.view_orders'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, await Order.find({ sellerType: 'shop', sellerId: shop._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean());
}));
router.get('/retailers/:id/payouts', requirePermission('retailers.view_payouts'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, await Settlement.find({ sellerType: 'shop', sellerId: shop._id }).sort({ createdAt: -1 }).lean());
}));
router.get('/retailers/:id/commission', requirePermission('retailers.view'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  const [rules, logs] = await Promise.all([
    CommissionRule.find({ channel: 'b2c', $or: [{ sellerId: shop._id }, { sellerId: null }] }).lean(),
    CommissionCalculationLog.find({ sellerId: shop._id }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).lean(),
  ]);
  return ok(res, { rules, logs });
}));
router.get('/retailers/:id/credit', requirePermission('retailers.view_credit'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  const [khataAccounts, khataTxns, supplierCredits, lenderApps] = await Promise.all([
    ShopkeeperCreditAccount.find({ shopId: shop._id }).populate('customerId', 'fullName mobile').lean(),
    ShopkeeperCreditTransaction.find({ shopId: shop._id }).sort({ createdAt: -1 }).limit(100).lean(),
    SupplierCreditAccount.find({ buyerId: shop.ownerId }).populate('wholesalerId', 'companyName city').lean(),
    LenderApplication.find({ applicantId: shop.ownerId }).lean(),
  ]);
  return ok(res, { retailerKhata: khataAccounts, khataTransactions: khataTxns, supplierCredits, lenderCredits: lenderApps.map((l) => ({ ...l, readOnly: true })) });
}));
router.get('/retailers/:id/agreements', requirePermission('retailers.view'), asyncHandler(async (req, res) => {
  const shop = await resolveRetailerOrThrow(String(req.params.id));
  return ok(res, await SignedAgreement.find({ partyType: 'shop', partyId: shop._id }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean());
}));

// Admin Bank Account Verification / Rejection / Request Update Workflow
router.put(
  '/retailers/:id/bank-verification',
  requirePermission('retailers.approve'),
  validate(
    z.object({
      decision: z.enum(['verified', 'rejected', 'update_requested']),
      notes: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const resolved = await resolveRetailerOrThrow(String(req.params.id));
    const shop = await Shop.findById(resolved._id);
    if (!shop) throw new AppError(404, 'Retailer shop not found', 'NOT_FOUND');
    if (!shop.bankDetails || !shop.bankDetails.accountNumberMasked) {
      throw new AppError(400, 'Retailer has not submitted bank account details yet.', 'BANK_DETAILS_MISSING');
    }
    const { decision, notes } = req.body as { decision: 'verified' | 'rejected' | 'update_requested'; notes?: string };
    if ((decision === 'rejected' || decision === 'update_requested') && !notes?.trim()) {
      throw new AppError(400, 'Reason / notes required when rejecting or requesting updated bank details.', 'REASON_REQUIRED');
    }

    const prevStatus = shop.bankDetails.verificationStatus || 'pending_verification';
    shop.bankDetails.verificationStatus = decision;
    shop.bankDetails.verificationNotes = notes?.trim() || undefined;
    if (decision === 'verified') {
      shop.bankDetails.verifiedBy = req.user!._id;
      shop.bankDetails.verifiedAt = new Date();
    }

    shop.bankDetailsHistory = shop.bankDetailsHistory || [];
    shop.bankDetailsHistory.push({
      action: `ADMIN_BANK_${decision.toUpperCase()}`,
      accountHolderName: shop.bankDetails.accountHolderName,
      accountNumberMasked: shop.bankDetails.accountNumberMasked,
      bankName: shop.bankDetails.bankName,
      bankCode: shop.bankDetails.bankCode,
      ifscCode: shop.bankDetails.ifscCode,
      branchName: shop.bankDetails.branchName,
      ifscLookupStatus: shop.bankDetails.ifscLookupStatus,
      verificationStatus: decision,
      notes: notes?.trim() || `Admin updated bank verification from ${prevStatus} to ${decision}`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `RETAILER_BANK_${decision.toUpperCase()}`,
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { previousStatus: prevStatus, newStatus: decision, notes, ifscCode: shop.bankDetails.ifscCode },
      req,
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: `RETAILER_BANK_${decision.toUpperCase()}`,
      title: `Settlement Bank Account ${decision.replace(/_/g, ' ').toUpperCase()}`,
      titleHi: `बैंक खाता सत्यापन: ${decision}`,
      message: `Settlement bank (${shop.bankDetails.accountNumberMasked}) status updated to ${decision}. ${notes || ''}`,
      messageHi: `आपका बैंक खाता (${shop.bankDetails.accountNumberMasked}) अब ${decision} है। ${notes || ''}`,
    });

    return ok(
      res,
      {
        bankDetails: {
          accountHolderName: shop.bankDetails.accountHolderName,
          accountNumberMasked: shop.bankDetails.accountNumberMasked,
          bankName: shop.bankDetails.bankName,
          bankCode: shop.bankDetails.bankCode,
          ifscCode: shop.bankDetails.ifscCode,
          branchName: shop.bankDetails.branchName,
          ifscLookupStatus: shop.bankDetails.ifscLookupStatus,
          verificationStatus: shop.bankDetails.verificationStatus,
          verificationNotes: shop.bankDetails.verificationNotes,
          verifiedAt: shop.bankDetails.verifiedAt,
        },
        bankDetailsHistory: shop.bankDetailsHistory,
      },
      `Retailer bank details marked ${decision}`
    );
  })
);

export default router;
