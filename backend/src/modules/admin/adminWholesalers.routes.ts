import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Wholesaler, WholesalerWarehouse } from '../../models/Business.js';
import {
  ContractPrice,
  Inventory,
  Product,
  QuantityPriceSlab,
  StockMovement,
  WholesalePriceHistory,
  WholesalePriceSchedule,
} from '../../models/Catalog.js';
import { CommissionCalculationLog, CommissionRule } from '../../models/Enterprise.js';
import { AgreementTemplate, LocationNode, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { FinancialLedgerEntry, Payment, Settlement, SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { B2BReturn, Delivery, Order, PurchaseOrder } from '../../models/Orders.js';
import { AuditLog } from '../../models/Platform.js';
import { Session, User, UserRole } from '../../models/User.js';
import { RetailerRelationship, WholesaleInvoice } from '../../models/WholesalerErp.js';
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
  return Boolean(req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('wholesalers.view_sensitive'));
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

function formatWholesalerCode(w: { wholesalerCode?: string; _id: Types.ObjectId | string }): string {
  return w.wholesalerCode || `WHL-${String(w._id).slice(-6).toUpperCase()}`;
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

function signWholesalerDocUrl(fileKey: string): string {
  const exp = Date.now() + 15 * 60 * 1000;
  const sig = signHmac(`ws_admin_doc:${fileKey}:${exp}`, env.JWT_ACCESS_SECRET);
  return `/api/admin/wholesalers/documents/preview?key=${encodeURIComponent(fileKey)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

function attachSignedWsDocs(documents: unknown) {
  if (!Array.isArray(documents)) return [];
  return documents.map((raw) => {
    const doc = (raw && typeof (raw as { toObject?: () => unknown }).toObject === 'function'
      ? (raw as { toObject: () => Record<string, unknown> }).toObject()
      : { ...(raw as Record<string, unknown>) }) as Record<string, unknown>;
    if (doc.fileKey && doc.storageType !== 'cloudinary') {
      doc.signedUrl = signWholesalerDocUrl(String(doc.fileKey));
    } else if (doc.url) {
      doc.signedUrl = String(doc.url);
    }
    return doc;
  });
}

async function resolveWholesalerOrThrow(idParam: string) {
  let ws = Types.ObjectId.isValid(idParam) ? await Wholesaler.findById(idParam).lean() : null;
  if (!ws) {
    ws = await Wholesaler.findOne({ wholesalerCode: idParam.toUpperCase() }).lean();
    if (!ws && /^WHL-[A-F0-9]{6}$/i.test(idParam)) {
      const hex = idParam.slice(-6).toLowerCase();
      const candidates = await Wholesaler.find({}).limit(500).lean();
      ws = candidates.find((w) => String(w._id).slice(-6).toLowerCase() === hex) || null;
    }
  }
  if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');
  return ws;
}

// ---------------------------------------------------------------------------
// 1. PRIVATE SIGNED DOCUMENT PREVIEW
// ---------------------------------------------------------------------------
router.get(
  '/wholesalers/documents/preview',
  requirePermission('wholesalers.verify_documents'),
  asyncHandler(async (req, res) => {
    const fileKey = String(req.query.key || '');
    const exp = Number(req.query.exp || 0);
    const sig = String(req.query.sig || '');
    if (!fileKey || !exp || !sig || Date.now() > exp) {
      throw new AppError(403, 'Document preview token missing or expired', 'TOKEN_EXPIRED');
    }
    if (!verifyHmac(`ws_admin_doc:${fileKey}:${exp}`, sig, env.JWT_ACCESS_SECRET)) {
      throw new AppError(403, 'Invalid document preview signature', 'INVALID_SIGNATURE');
    }
    const resolved = resolvePrivateKycPath(fileKey);
    if (!resolved || !fs.existsSync(resolved)) {
      throw new AppError(404, 'Document file not found in secure storage', 'FILE_NOT_FOUND');
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(resolved).pipe(res);
  })
);

// ---------------------------------------------------------------------------
// 2. ANALYTICS & REPORTS (ALL 20 KPIs + CHARTS FROM REAL MONGODB RECORDS)
// ---------------------------------------------------------------------------
router.get(
  '/wholesalers/analytics',
  requirePermission('wholesalers.view'),
  asyncHandler(async (req, res) => {
    const period = (req.query.period as string) || '30d';
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, period);
    const cityFilter = (req.query.city as string)?.trim();
    const pincodeFilter = (req.query.pincode as string)?.trim();
    const wholesalerIdFilter = (req.query.wholesalerId as string)?.trim();

    const wsFilter: Record<string, unknown> = {};
    if (cityFilter) wsFilter.city = { $regex: escapeRegex(cityFilter), $options: 'i' };
    if (pincodeFilter) wsFilter.$or = [{ pincode: pincodeFilter }, { serviceablePincodes: pincodeFilter }];
    if (wholesalerIdFilter && Types.ObjectId.isValid(wholesalerIdFilter)) wsFilter._id = new Types.ObjectId(wholesalerIdFilter);

    const wholesalers = await Wholesaler.find(wsFilter).lean();
    const wsIds = wholesalers.map((w) => w._id);
    const dateMatch: Record<string, unknown> = start || end ? { createdAt: { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) } } : {};

    const [products, inventories, warehouses, orders, settlements, commLogs, creditAccounts, agreements] = await Promise.all([
      Product.find({ sellerType: 'wholesaler', sellerId: { $in: wsIds } }).select('_id sellerId isActive moderationStatus').lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: { $in: wsIds } }).lean(),
      WholesalerWarehouse.find({ wholesalerId: { $in: wsIds } }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: { $in: wsIds }, ...dateMatch }).select('_id sellerId status totalPaise platformFeePaise createdAt').lean(),
      Settlement.find({ sellerType: 'wholesaler', sellerId: { $in: wsIds }, ...dateMatch }).lean(),
      CommissionCalculationLog.find({ sellerId: { $in: wsIds }, ...dateMatch }).lean(),
      SupplierCreditAccount.find({ wholesalerId: { $in: wsIds } }).lean(),
      SignedAgreement.find({ partyType: 'wholesaler', partyId: { $in: wsIds } }).select('status').lean(),
    ]);

    const pendingApproval = wholesalers.filter((w) =>
      ['draft', 'submitted', 'pending', 'under_review', 'additional_docs_required'].includes(w.approvalStatus)
    ).length;
    const approvedWholesalers = wholesalers.filter((w) => w.approvalStatus === 'approved').length;
    const activeWholesalers = wholesalers.filter(
      (w) => w.approvalStatus === 'approved' && (w.accountStatus || 'active') === 'active'
    ).length;
    const inactiveWholesalers = wholesalers.filter((w) => w.accountStatus === 'inactive').length;
    const blockedWholesalers = wholesalers.filter(
      (w) => w.approvalStatus === 'suspended' || w.accountStatus === 'blocked' || w.accountStatus === 'suspended'
    ).length;
    const rejectedWholesalers = wholesalers.filter((w) => w.approvalStatus === 'rejected').length;

    const totalInventoryUnits = inventories.reduce((s, i) => s + Number(i.availableStock || 0), 0);
    const lowStockProducts = inventories.filter((i) => i.availableStock > 0 && i.availableStock <= (i.lowStockThreshold || 10)).length;

    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const totalWholesaleSalesPaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
    const platformCommissionPaise = commLogs.length
      ? commLogs.reduce((s, c) => s + Number(c.platformFeePaise || 0), 0)
      : validOrders.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);

    const totalPayoutPaise = settlements
      .filter((s) => s.status === 'settled' || s.status === 'reconciled')
      .reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const pendingPayoutPaise = settlements
      .filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status))
      .reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);

    const now = new Date();
    const totalCreditIssuedPaise = creditAccounts.reduce((s, a) => s + Number(a.creditLimitPaise || 0), 0);
    const totalCreditOutstandingPaise = creditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
    const overdueCreditPaise = creditAccounts
      .filter((a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now)
      .reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);

    // Chart datasets (real DB aggregations only)
    const statusDistribution = [
      { name: 'Active', value: activeWholesalers },
      { name: 'Pending', value: pendingApproval },
      { name: 'Inactive', value: inactiveWholesalers },
      { name: 'Blocked/Suspended', value: blockedWholesalers },
      { name: 'Rejected', value: rejectedWholesalers },
    ].filter((x) => x.value > 0);

    const nameMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));
    const salesMap = new Map<string, number>();
    for (const o of validOrders) {
      const k = String(o.sellerId);
      salesMap.set(k, (salesMap.get(k) || 0) + Math.round((o.totalPaise || 0) / 100));
    }
    const topWholesalersBySales = [...salesMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([sid, val]) => ({ name: (nameMap.get(sid) || 'Wholesaler').slice(0, 18), value: val }));

    const cityMap = new Map<string, number>();
    for (const w of wholesalers) {
      const c = w.city || 'Unassigned';
      cityMap.set(c, (cityMap.get(c) || 0) + 1);
    }
    const cityDistribution = [...cityMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, value]) => ({ name, value }));

    const pincodeMap = new Map<string, number>();
    for (const w of wholesalers) {
      for (const pin of w.serviceablePincodes || [w.pincode]) {
        pincodeMap.set(pin, (pincodeMap.get(pin) || 0) + 1);
      }
    }
    const pincodeCoverage = [...pincodeMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, value]) => ({ name, value }));

    return ok(res, {
      kpis: {
        totalWholesalers: wholesalers.length,
        pendingApproval,
        approvedWholesalers,
        activeWholesalers,
        inactiveWholesalers,
        blockedWholesalers,
        rejectedWholesalers,
        totalWarehouses: warehouses.length,
        totalWholesaleProducts: products.length,
        activeProducts: products.filter((p) => p.isActive && p.moderationStatus === 'approved').length,
        totalInventoryUnits,
        lowStockProducts,
        totalB2bOrders: orders.length,
        completedB2bOrders: orders.filter((o) => o.status === 'delivered').length,
        cancelledB2bOrders: orders.filter((o) => o.status === 'cancelled').length,
        totalWholesaleSalesPaise,
        platformCommissionPaise,
        totalPayoutPaise,
        pendingPayoutPaise,
        totalCreditIssuedPaise,
        totalCreditOutstandingPaise,
        overdueCreditPaise,
        signedAgreementsCount: agreements.filter((a) => a.status === 'signed').length,
      },
      charts: {
        statusDistribution,
        topWholesalersBySales,
        cityDistribution,
        pincodeCoverage,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// 3. ONBOARDING & DIRECTORY LIST + CSV EXPORT
// ---------------------------------------------------------------------------
async function queryWholesalers(req: AuthenticatedRequest, forceOnboarding = false) {
  const { page, limit, skip } = parsePagination(req.query);
  const statusFilter = (req.query.status as string)?.trim() || (forceOnboarding ? 'onboarding' : 'all');
  const city = (req.query.city as string)?.trim();
  const pincode = (req.query.pincode as string)?.trim();
  const businessType = (req.query.businessType as string)?.trim();
  const search = (req.query.search as string)?.trim();
  const sortBy = (req.query.sortBy as string) || 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 1 : -1;
  const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

  const andClauses: Record<string, unknown>[] = [];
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
    andClauses.push({ $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }] });
  } else if (statusFilter === 'inactive') {
    query.accountStatus = 'inactive';
  } else if (statusFilter === 'blocked') {
    andClauses.push({ $or: [{ approvalStatus: 'suspended' }, { accountStatus: { $in: ['blocked', 'suspended'] } }] });
  }

  if (city) query.city = { $regex: escapeRegex(city), $options: 'i' };
  if (businessType) query.businessType = { $regex: escapeRegex(businessType), $options: 'i' };
  if (pincode) andClauses.push({ $or: [{ pincode }, { serviceablePincodes: pincode }] });
  if (start || end) query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
  if (search) {
    const rx = escapeRegex(search);
    andClauses.push({
      $or: [
        { companyName: { $regex: rx, $options: 'i' } },
        { businessName: { $regex: rx, $options: 'i' } },
        { wholesalerCode: { $regex: rx, $options: 'i' } },
        { mobile: { $regex: rx, $options: 'i' } },
        { city: { $regex: rx, $options: 'i' } },
        { pincode: { $regex: rx, $options: 'i' } },
        { gstin: { $regex: rx, $options: 'i' } },
        { 'ownerDetails.fullName': { $regex: rx, $options: 'i' } },
      ],
    });
  }
  if (andClauses.length) query.$and = andClauses;

  const sortMap: Record<string, string> = { createdAt: 'createdAt', companyName: 'companyName', city: 'city', approvalStatus: 'approvalStatus' };
  const [wholesalers, total] = await Promise.all([
    Wholesaler.find(query)
      .populate('ownerId', 'fullName mobile email status lastLoginAt')
      .populate('assignedReviewerId', 'fullName')
      .sort({ [sortMap[sortBy] || 'createdAt']: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    Wholesaler.countDocuments(query),
  ]);

  const wsIds = wholesalers.map((w) => w._id);
  const [whAgg, prodAgg, invAgg, ordAgg, setAgg, credAgg] = wsIds.length
    ? await Promise.all([
        WholesalerWarehouse.aggregate([{ $match: { wholesalerId: { $in: wsIds } } }, { $group: { _id: '$wholesalerId', totalWarehouses: { $sum: 1 } } }]),
        Product.aggregate([{ $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds } } }, { $group: { _id: '$sellerId', totalProducts: { $sum: 1 } } }]),
        Inventory.aggregate([{ $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds } } }, { $group: { _id: '$sellerId', totalInventory: { $sum: '$availableStock' } } }]),
        Order.aggregate([
          { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds } } },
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
          { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds }, status: { $in: ['pending', 'processing', 'on_hold'] } } },
          { $group: { _id: '$sellerId', pendingPayoutPaise: { $sum: '$netPayablePaise' } } },
        ]),
        SupplierCreditAccount.aggregate([
          { $match: { wholesalerId: { $in: wsIds } } },
          { $group: { _id: '$wholesalerId', outstandingCreditPaise: { $sum: '$outstandingPaise' } } },
        ]),
      ])
    : [[], [], [], [], [], []];

  const whMap = new Map(whAgg.map((x) => [String(x._id), x.totalWarehouses]));
  const prodMap = new Map(prodAgg.map((x) => [String(x._id), x.totalProducts]));
  const invMap = new Map(invAgg.map((x) => [String(x._id), x.totalInventory]));
  const ordMap = new Map(ordAgg.map((x) => [String(x._id), x]));
  const setMap = new Map(setAgg.map((x) => [String(x._id), x.pendingPayoutPaise]));
  const credMap = new Map(credAgg.map((x) => [String(x._id), x.outstandingCreditPaise]));
  const sensitive = canViewSensitive(req);

  const items = wholesalers.map((w) => {
    const owner = w.ownerId as unknown as { fullName?: string; mobile?: string; email?: string; lastLoginAt?: Date } | null;
    const reviewer = w.assignedReviewerId as unknown as { fullName?: string } | null;
    const o = ordMap.get(String(w._id));
    return {
      ...w,
      wholesalerCode: formatWholesalerCode(w),
      businessName: w.businessName || w.companyName,
      ownerName: w.ownerDetails?.fullName || owner?.fullName || w.companyName,
      mobile: sensitive ? w.mobile : maskMobile(w.mobile),
      email: sensitive ? w.email || owner?.email || '' : maskEmail(w.email || owner?.email),
      panNumber: sensitive ? w.panNumber || '' : maskSensitiveCode(w.panNumber),
      accountStatus: w.accountStatus || (w.approvalStatus === 'suspended' ? 'suspended' : w.approvalStatus === 'approved' ? 'active' : 'inactive'),
      verificationStatus: w.verificationStatus || (w.approvalStatus === 'approved' ? 'verified' : 'pending'),
      assignedReviewerName: reviewer?.fullName || null,
      documentsCount: (w.documents || []).length,
      documents: attachSignedWsDocs(w.documents),
      totalWarehouses: whMap.get(String(w._id)) || 0,
      totalProducts: prodMap.get(String(w._id)) || 0,
      totalInventory: invMap.get(String(w._id)) || 0,
      totalOrders: o?.totalOrders || 0,
      totalSalesPaise: o?.totalSalesPaise || 0,
      commissionPaise: o?.commissionPaise || 0,
      pendingPayoutPaise: setMap.get(String(w._id)) || 0,
      outstandingCreditPaise: credMap.get(String(w._id)) || 0,
      lastActiveAt: w.lastActiveAt || o?.lastOrderAt || owner?.lastLoginAt || w.updatedAt || w.createdAt,
      masked: !sensitive,
    };
  });

  return { items, total, page, limit };
}

router.get('/wholesalers/onboarding', requirePermission('wholesalers.view'), asyncHandler(async (req: AuthenticatedRequest, res) => ok(res, await queryWholesalers(req, true))));
router.get('/wholesalers', requirePermission('wholesalers.view'), asyncHandler(async (req: AuthenticatedRequest, res) => ok(res, await queryWholesalers(req, false))));

router.get(
  '/wholesalers/export',
  requirePermission('wholesalers.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    req.query.page = '1';
    req.query.limit = '5000';
    const result = await queryWholesalers(req, false);
    const headers = [
      'Wholesaler ID',
      'Company Name',
      'Owner Name',
      'Business Type',
      'Mobile',
      'GSTIN',
      'City',
      'PIN Code',
      'Approval Status',
      'Account Status',
      'Warehouses',
      'Products',
      'B2B Orders',
      'Wholesale Sales (INR)',
      'Commission (INR)',
      'Pending Payout (INR)',
      'Credit Outstanding (INR)',
    ];
    const rows = result.items.map((w) => [
      w.wholesalerCode,
      w.companyName,
      w.ownerName,
      w.businessType || w.category,
      w.mobile,
      w.gstin || '',
      w.city,
      w.pincode,
      w.approvalStatus,
      w.accountStatus,
      w.totalWarehouses,
      w.totalProducts,
      w.totalOrders,
      (Number(w.totalSalesPaise || 0) / 100).toFixed(2),
      (Number(w.commissionPaise || 0) / 100).toFixed(2),
      (Number(w.pendingPayoutPaise || 0) / 100).toFixed(2),
      (Number(w.outstandingCreditPaise || 0) / 100).toFixed(2),
    ]);
    const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALERS_EXPORTED', resourceType: 'Wholesaler', details: { count: rows.length }, req });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rashanhub-wholesalers.csv"');
    return res.status(200).send(csv);
  })
);

// ---------------------------------------------------------------------------
// 4. CENTRALIZED SUBMENU ENDPOINTS BEFORE :id WILDCARD
// ---------------------------------------------------------------------------
router.get(
  '/wholesalers/documents',
  requirePermission('wholesalers.verify_documents'),
  asyncHandler(async (req, res) => {
    const statusFilter = (req.query.status as string)?.trim();
    const docTypeFilter = (req.query.docType as string)?.trim();
    const search = (req.query.search as string)?.trim();
    const wholesalers = await Wholesaler.find(search ? { companyName: { $regex: escapeRegex(search), $options: 'i' } } : {})
      .select('companyName wholesalerCode city documents approvalStatus')
      .lean();
    const items: Array<Record<string, unknown>> = [];
    for (const w of wholesalers) {
      for (const doc of attachSignedWsDocs(w.documents || [])) {
        if (statusFilter && statusFilter !== 'all' && (doc.status || 'submitted') !== statusFilter) continue;
        if (docTypeFilter && docTypeFilter !== 'all' && doc.docType !== docTypeFilter) continue;
        items.push({ ...doc, wholesalerId: w._id, wholesalerCode: formatWholesalerCode(w), companyName: w.companyName, city: w.city });
      }
    }
    return ok(res, { items, total: items.length });
  })
);

router.get(
  '/wholesalers/products',
  requirePermission('wholesalers.manage_products'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const statusFilter = (req.query.status as string)?.trim();
    const query: Record<string, unknown> = { sellerType: 'wholesaler' };
    if (statusFilter && statusFilter !== 'all') query.moderationStatus = statusFilter;
    if (search) {
      const rx = escapeRegex(search);
      query.$or = [{ name: { $regex: rx, $options: 'i' } }, { sku: { $regex: rx, $options: 'i' } }, { brand: { $regex: rx, $options: 'i' } }];
    }
    const [products, total] = await Promise.all([
      Product.find(query).populate('categoryId', 'name').populate('masterProductId', 'name sku').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(query),
    ]);
    const sellerIds = [...new Set(products.map((p) => p.sellerId))];
    const prodIds = products.map((p) => p._id);
    const [wholesalers, inventories, slabs] = await Promise.all([
      sellerIds.length ? Wholesaler.find({ _id: { $in: sellerIds } }).select('_id companyName wholesalerCode').lean() : Promise.resolve([]),
      prodIds.length ? Inventory.find({ productId: { $in: prodIds } }).lean() : Promise.resolve([]),
      prodIds.length ? QuantityPriceSlab.find({ productId: { $in: prodIds }, isActive: true }).sort({ minQty: 1 }).lean() : Promise.resolve([]),
    ]);
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const slabMap = new Map<string, typeof slabs>();
    for (const sl of slabs) {
      const k = String(sl.productId);
      slabMap.set(k, [...(slabMap.get(k) || []), sl]);
    }
    const items = products.map((p) => {
      const ws = wsMap.get(String(p.sellerId));
      const inv = invMap.get(String(p._id));
      return {
        ...p,
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: ws ? formatWholesalerCode(ws) : '—',
        availableStock: inv?.availableStock ?? 0,
        reservedStock: inv?.reservedStock ?? 0,
        slabs: slabMap.get(String(p._id)) || [],
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.patch(
  '/wholesalers/products/:productId/moderation',
  requirePermission('wholesalers.manage_products'),
  validate(z.object({ moderationStatus: z.enum(['approved', 'pending_review', 'rejected', 'changes_requested', 'suspended']), isActive: z.boolean().optional(), reason: z.string().max(500).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const product = await Product.findOne({ _id: String(req.params.productId), sellerType: 'wholesaler' });
    if (!product) throw new AppError(404, 'Wholesaler product not found', 'NOT_FOUND');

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

    const ws = await Wholesaler.findById(product.sellerId).select('ownerId companyName').lean();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `WHOLESALER_PRODUCT_${modTarget.toUpperCase()}`,
      resourceType: 'Product',
      resourceId: String(product._id),
      details: { previousStatus: prevStatus, newStatus: modTarget, reason: req.body.reason, wholesalerId: String(product.sellerId) },
      req,
    });
    if (ws?.ownerId) {
      await notificationService.dispatch({
        userId: ws.ownerId,
        event: 'WHOLESALER_PRODUCT_MODERATED',
        title: `Wholesale Listing ${modTarget}`,
        titleHi: `थोक उत्पाद लिस्टिंग स्थिति: ${modTarget}`,
        message: `"${product.name}" status updated to ${modTarget}. ${req.body.reason || ''}`,
        messageHi: `"${product.name}" की स्थिति ${modTarget} में अपडेट हुई। ${req.body.reason || ''}`,
      });
    }
    return ok(res, product, 'Wholesaler product listing updated');
  })
);

router.get(
  '/wholesalers/inventory',
  requirePermission('wholesalers.manage_inventory'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const stockFilter = (req.query.stockFilter as string)?.trim() || 'all';
    const query: Record<string, unknown> = { sellerType: 'wholesaler' };
    if (stockFilter === 'out_of_stock') query.availableStock = { $lte: 0 };
    else if (stockFilter === 'low_stock') query.$expr = { $and: [{ $gt: ['$availableStock', 0] }, { $lte: ['$availableStock', '$lowStockThreshold'] }] };

    const inventories = await Inventory.find(query).populate('productId', 'name sku unit packSize moq wholesalePricePaise').sort({ updatedAt: -1 }).lean();
    const sellerIds = [...new Set(inventories.map((i) => i.sellerId))];
    const wholesalers = sellerIds.length ? await Wholesaler.find({ _id: { $in: sellerIds } }).select('_id companyName wholesalerCode').lean() : [];
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    let enriched = inventories.map((i) => {
      const p = i.productId as unknown as { name?: string; sku?: string } | null;
      const ws = wsMap.get(String(i.sellerId));
      return {
        ...i,
        productName: p?.name || 'Product',
        sku: p?.sku || '—',
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: ws ? formatWholesalerCode(ws) : '—',
        isLowStock: i.availableStock > 0 && i.availableStock <= (i.lowStockThreshold || 10),
        isOutOfStock: i.availableStock <= 0,
      };
    });
    if (search) {
      const q = search.toLowerCase();
      enriched = enriched.filter((x) => x.productName.toLowerCase().includes(q) || x.sku.toLowerCase().includes(q) || x.wholesalerName.toLowerCase().includes(q));
    }
    const paged = enriched.slice(skip, skip + limit);
    const invIds = paged.map((i) => i._id);
    const recentMovements = invIds.length ? await StockMovement.find({ inventoryId: { $in: invIds } }).sort({ createdAt: -1 }).limit(80).lean() : [];
    return ok(res, { items: paged, recentMovements, total: enriched.length, page, limit });
  })
);

router.post(
  '/wholesalers/inventory/:inventoryId/adjust',
  requirePermission('wholesalers.manage_inventory'),
  validate(z.object({ deltaQty: z.number().int().refine((v) => v !== 0, 'Delta must be non-zero'), reason: z.string().min(3).max(400), batchNo: z.string().optional(), warehouseId: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const inv = await Inventory.findOne({ _id: String(req.params.inventoryId), sellerType: 'wholesaler' });
    if (!inv) throw new AppError(404, 'Wholesaler inventory record not found', 'NOT_FOUND');

    const prevAvail = inv.availableStock;
    const nextAvail = prevAvail + req.body.deltaQty;
    if (nextAvail < 0) throw new AppError(400, 'Resulting available stock cannot be negative', 'INSUFFICIENT_STOCK');
    inv.availableStock = nextAvail;
    inv.totalStock = Math.max(0, inv.totalStock + req.body.deltaQty);
    await inv.save();

    const movement = await StockMovement.create({
      inventoryId: inv._id,
      sellerId: inv.sellerId,
      productId: inv.productId,
      warehouseId: req.body.warehouseId || undefined,
      type: 'adjustment',
      deltaQty: req.body.deltaQty,
      previousStock: prevAvail,
      updatedStock: nextAvail,
      batchNo: req.body.batchNo,
      referenceType: 'AdminAdjustment',
      referenceId: generateRef('WS-INVADJ'),
      notes: req.body.reason,
      createdBy: req.user!._id,
      staffMemberName: req.user!.fullName,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_INVENTORY_ADJUSTED',
      resourceType: 'Inventory',
      resourceId: String(inv._id),
      details: { previousStock: prevAvail, updatedStock: nextAvail, deltaQty: req.body.deltaQty, reason: req.body.reason, movementId: String(movement._id) },
      req,
    });
    return ok(res, { inventory: inv, movement }, 'Wholesaler inventory adjusted with ledger record');
  })
);

router.get(
  '/wholesalers/orders',
  requirePermission('wholesalers.view_orders'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const status = (req.query.status as string)?.trim();
    const paymentStatus = (req.query.paymentStatus as string)?.trim();
    const pincode = (req.query.pincode as string)?.trim();
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

    const query: Record<string, unknown> = { sellerType: 'wholesaler' };
    if (status && status !== 'all') query.status = status;
    if (paymentStatus && paymentStatus !== 'all') query.paymentStatus = paymentStatus;
    if (pincode) query['deliveryAddress.pincode'] = pincode;
    if (start || end) query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
    if (search) {
      const rx = escapeRegex(search);
      const matchedWs = await Wholesaler.find({ companyName: { $regex: rx, $options: 'i' } }).select('_id').lean();
      query.$or = [
        { orderNumber: { $regex: rx, $options: 'i' } },
        { invoiceNumber: { $regex: rx, $options: 'i' } },
        ...(matchedWs.length ? [{ sellerId: { $in: matchedWs.map((w) => w._id) } }] : []),
      ];
    }

    const [orders, total] = await Promise.all([
      Order.find(query).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);
    const sellerIds = [...new Set(orders.map((o) => o.sellerId))];
    const orderIds = orders.map((o) => o._id);
    const [wholesalers, pos, returns] = await Promise.all([
      sellerIds.length ? Wholesaler.find({ _id: { $in: sellerIds } }).select('_id companyName wholesalerCode').lean() : Promise.resolve([]),
      orderIds.length ? PurchaseOrder.find({ orderId: { $in: orderIds } }).select('orderId poNumber status').lean() : Promise.resolve([]),
      orderIds.length ? B2BReturn.find({ orderId: { $in: orderIds } }).select('orderId returnNumber status').lean() : Promise.resolve([]),
    ]);
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const poMap = new Map(pos.map((p) => [String(p.orderId), p]));
    const retMap = new Map(returns.map((r) => [String(r.orderId), r]));
    const sensitive = canViewSensitive(req);

    const items = orders.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string; mobile?: string } | null;
      const ws = wsMap.get(String(o.sellerId));
      const po = poMap.get(String(o._id));
      const ret = retMap.get(String(o._id));
      return {
        ...o,
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: ws ? formatWholesalerCode(ws) : '—',
        buyerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Buyer',
        buyerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
        poNumber: po?.poNumber || null,
        returnClaim: ret || null,
      };
    });
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/wholesalers/commissions',
  requirePermission('wholesalers.view'),
  asyncHandler(async (_req, res) => {
    const [rules, logs] = await Promise.all([
      CommissionRule.find({ channel: 'b2b' }).populate('categoryId', 'name').populate('productId', 'name sku').sort({ effectiveFrom: -1, version: -1 }).lean(),
      CommissionCalculationLog.find({ channel: 'b2b' }).populate('orderId', 'orderNumber createdAt').sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const wsIds = [...new Set([...rules.map((r) => r.sellerId).filter(Boolean), ...logs.map((l) => l.sellerId).filter(Boolean)])];
    const wholesalers = wsIds.length ? await Wholesaler.find({ _id: { $in: wsIds } }).select('_id companyName').lean() : [];
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    return ok(res, {
      rules: rules.map((r) => ({ ...r, wholesalerName: r.sellerId ? wsMap.get(String(r.sellerId))?.companyName || 'Wholesaler' : 'All Wholesalers' })),
      transactions: logs.map((l) => ({ ...l, wholesalerName: l.sellerId ? wsMap.get(String(l.sellerId))?.companyName || 'Wholesaler' : 'Wholesaler' })),
    });
  })
);

router.post(
  '/wholesalers/commissions/rules',
  requirePermission('wholesalers.manage_commission'),
  validate(z.object({ code: z.string().min(2).max(40), name: z.string().min(2).max(120), feeMode: z.enum(['percentage', 'fixed']), rateBps: z.number().int().min(0).max(5000).default(0), fixedPaise: z.number().int().min(0).default(0), minFeePaise: z.number().int().min(0).default(0), maxFeePaise: z.number().int().min(0).optional(), sellerId: z.string().optional(), categoryId: z.string().optional(), productId: z.string().optional(), effectiveFrom: z.string().optional(), effectiveTo: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.trim().toUpperCase();
    const latest = await CommissionRule.findOne({ code }).sort({ version: -1 });
    const rule = await CommissionRule.create({
      code,
      name: req.body.name,
      version: latest ? latest.version + 1 : 1,
      channel: 'b2b',
      revenueType: 'order_commission',
      sellerType: 'wholesaler',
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
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALER_COMMISSION_RULE_CREATED', resourceType: 'CommissionRule', resourceId: String(rule._id), details: { code: rule.code, version: rule.version }, req });
    return ok(res, rule, 'Wholesaler commission rule created', 201);
  })
);

router.get(
  '/wholesalers/payouts',
  requirePermission('wholesalers.view_payout'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const status = (req.query.status as string)?.trim();
    const query: Record<string, unknown> = { sellerType: 'wholesaler' };
    if (status && status !== 'all') query.status = status;

    const [settlements, total, allWsSettlements, allWsOrders] = await Promise.all([
      Settlement.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Settlement.countDocuments(query),
      Settlement.find({ sellerType: 'wholesaler' }).lean(),
      Order.find({ sellerType: 'wholesaler', status: { $nin: ['cancelled', 'rejected'] } }).select('totalPaise platformFeePaise').lean(),
    ]);
    const sellerIds = [...new Set(settlements.map((s) => s.sellerId))];
    const wholesalers = sellerIds.length ? await Wholesaler.find({ _id: { $in: sellerIds } }).select('_id companyName wholesalerCode bankDetails').lean() : [];
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    const items = settlements.map((s) => {
      const ws = wsMap.get(String(s.sellerId));
      return {
        ...s,
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: ws ? formatWholesalerCode(ws) : '—',
        bankAccountMasked: s.bankAccountMasked || ws?.bankDetails?.accountNumberMasked || '****0000',
      };
    });

    const summary = {
      totalSalesPaise: allWsOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0),
      grossSettlementPaise: allWsSettlements.reduce((s, x) => s + Number(x.grossPaise || 0), 0),
      platformCommissionPaise: allWsSettlements.reduce((s, x) => s + Number(x.platformFeePaise || 0), 0),
      chargesPaise: allWsSettlements.reduce((s, x) => s + Number(x.chargesPaise || 0), 0),
      taxDeductionPaise: allWsSettlements.reduce((s, x) => s + Number(x.taxDeductionPaise || 0), 0),
      refundAdjustmentsPaise: allWsSettlements.reduce((s, x) => s + Number(x.refundDeductionPaise || 0), 0),
      netPayablePaise: allWsSettlements.reduce((s, x) => s + Number(x.netPayablePaise || 0), 0),
      totalPaidPaise: allWsSettlements.filter((s) => s.status === 'settled' || s.status === 'reconciled').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      pendingPayoutPaise: allWsSettlements.filter((s) => s.status === 'pending').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      processingPayoutPaise: allWsSettlements.filter((s) => s.status === 'processing').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
      failedPayoutPaise: allWsSettlements.filter((s) => s.status === 'failed').reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0),
    };
    return ok(res, { items, total, page, limit, summary });
  })
);

router.put(
  '/wholesalers/payouts/:settlementId/action',
  requirePermission('wholesalers.manage_payout'),
  validate(z.object({ action: z.enum(['hold', 'release_hold', 'retry', 'mark_settled', 'mark_failed']), reason: z.string().min(3).max(400).optional(), utrNumber: z.string().min(4).max(100).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const s = await Settlement.findOne({ _id: String(req.params.settlementId), sellerType: 'wholesaler' });
    if (!s) throw new AppError(404, 'Wholesaler payout settlement not found', 'NOT_FOUND');

    const { action, reason, utrNumber } = req.body as { action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' | 'mark_failed'; reason?: string; utrNumber?: string };
    if (action === 'mark_settled') {
      if (s.status === 'settled' || s.status === 'reconciled') {
        throw new AppError(409, 'Payout already settled (duplicate settlement prevented)', 'ALREADY_SETTLED');
      }
      if (!utrNumber?.trim()) {
        throw new AppError(400, 'Verified UTR / gateway payment reference is required before marking payout settled', 'UTR_REQUIRED');
      }
      s.status = 'settled';
      s.utrNumber = utrNumber.trim();
      s.settledAt = new Date();
    } else if (action === 'hold') {
      if (s.status === 'settled' || s.status === 'reconciled') throw new AppError(400, 'Cannot hold settled payout', 'INVALID_STATE');
      if (!reason?.trim()) throw new AppError(400, 'Hold reason is required', 'REASON_REQUIRED');
      s.status = 'on_hold';
      s.holdReason = reason;
      s.holdPlacedBy = req.user!._id;
      s.holdPlacedAt = new Date();
    } else if (action === 'release_hold') {
      if (s.status !== 'on_hold') throw new AppError(400, 'Payout is not on hold', 'INVALID_STATE');
      s.status = 'pending';
      s.releasedAt = new Date();
    } else if (action === 'retry') {
      if (s.status !== 'failed') throw new AppError(400, 'Only failed payouts can be retried', 'INVALID_STATE');
      s.status = 'processing';
      s.retryCount = (s.retryCount || 0) + 1;
    } else if (action === 'mark_failed') {
      if (s.status === 'settled' || s.status === 'reconciled') throw new AppError(400, 'Cannot fail settled payout', 'INVALID_STATE');
      s.status = 'failed';
      s.failureReason = reason || 'Payout failure';
    }

    s.history = s.history || [];
    s.history.push({ status: s.status, actorId: req.user!._id, actorName: req.user!.fullName, notes: reason || (utrNumber ? `UTR: ${utrNumber}` : action), timestamp: new Date() });
    await s.save();

    if (s.status === 'settled') {
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG-WSPAY'),
        domain: 'settlement',
        accountId: String(s.sellerId),
        debitPaise: s.netPayablePaise,
        creditPaise: 0,
        referenceType: 'Settlement',
        referenceId: s.settlementRef,
        description: `Wholesaler payout settled (${s.settlementRef}) UTR ${s.utrNumber}`,
      });
    }

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `WHOLESALER_PAYOUT_${action.toUpperCase()}`, resourceType: 'Settlement', resourceId: String(s._id), details: { status: s.status, utrNumber: s.utrNumber, reason }, req });
    await publishDomainEvent({ eventType: 'PAYOUT_UPDATED', aggregateType: 'Settlement', aggregateId: String(s._id), payload: { status: s.status, sellerType: 'wholesaler' } });
    return ok(res, s, `Wholesaler payout ${action} completed`);
  })
);

router.get(
  '/wholesalers/credits',
  requirePermission('wholesalers.view_credit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const search = (req.query.search as string)?.trim().toLowerCase();
    const [accounts, transactions] = await Promise.all([
      SupplierCreditAccount.find({}).populate('wholesalerId', 'companyName wholesalerCode city').populate('buyerId', 'fullName mobile').sort({ outstandingPaise: -1 }).lean(),
      SupplierCreditTransaction.find({}).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const sensitive = canViewSensitive(req);
    const now = new Date();
    let items = accounts.map((a) => {
      const ws = a.wholesalerId as unknown as { _id?: Types.ObjectId; companyName?: string; wholesalerCode?: string } | null;
      const buyer = a.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const overdue = Boolean(a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now);
      return {
        ...a,
        wholesalerName: ws?.companyName || 'Wholesaler',
        wholesalerCode: ws ? formatWholesalerCode({ _id: ws._id || a.wholesalerId, wholesalerCode: ws.wholesalerCode }) : '—',
        buyerName: buyer?.fullName || 'Retailer/Buyer',
        buyerMobile: sensitive ? buyer?.mobile || '' : maskMobile(buyer?.mobile),
        availableCreditPaise: Math.max(0, Number(a.creditLimitPaise || 0) - Number(a.outstandingPaise || 0)),
        isOverdue: overdue,
      };
    });
    if (search) {
      items = items.filter((i) => i.wholesalerName.toLowerCase().includes(search) || i.buyerName.toLowerCase().includes(search));
    }
    return ok(res, {
      summary: {
        accountsCount: items.length,
        totalLimitPaise: items.reduce((s, a) => s + Number(a.creditLimitPaise || 0), 0),
        totalOutstandingPaise: items.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
        overdueAmountPaise: items.filter((a) => a.isOverdue).reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
      },
      accounts: items,
      transactions,
    });
  })
);

router.get(
  '/wholesalers/agreements',
  requirePermission('wholesalers.view'),
  asyncHandler(async (_req, res) => {
    const [templates, signed] = await Promise.all([
      AgreementTemplate.find({ agreementType: { $in: ['wholesaler', 'platform', 'commission'] } }).sort({ version: -1 }).lean(),
      SignedAgreement.find({ partyType: 'wholesaler' }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, { templates, signed });
  })
);

router.post(
  '/wholesalers/agreements/assign',
  requirePermission('wholesalers.manage_agreements'),
  validate(z.object({ templateId: z.string(), wholesalerId: z.string(), expiresAt: z.string().optional(), auditNotes: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [tpl, ws] = await Promise.all([AgreementTemplate.findById(req.body.templateId), Wholesaler.findById(req.body.wholesalerId)]);
    if (!tpl) throw new AppError(404, 'Agreement template not found', 'NOT_FOUND');
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const doc = await SignedAgreement.create({
      templateId: tpl._id,
      agreementType: tpl.agreementType,
      partyType: 'wholesaler',
      partyId: ws._id,
      partyName: ws.companyName,
      templateVersion: tpl.version,
      status: 'pending',
      expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : tpl.expiresAt,
      auditNotes: req.body.auditNotes || `Assigned by ${req.user!.fullName}`,
    });

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALER_AGREEMENT_ASSIGNED', resourceType: 'SignedAgreement', resourceId: String(doc._id), details: { wholesalerId: String(ws._id), templateCode: tpl.code }, req });
    await notificationService.dispatch({
      userId: ws.ownerId,
      event: 'AGREEMENT_ASSIGNED',
      title: `New Agreement Assigned: ${tpl.title}`,
      titleHi: `नया अनुबंध सौंपा गया: ${tpl.titleHi || tpl.title}`,
      message: `Please review and digitally accept ${tpl.title} (v${tpl.version}) in your Wholesaler Portal.`,
      messageHi: `कृपया अपने थोक पोर्टल में ${tpl.titleHi || tpl.title} (v${tpl.version}) स्वीकार करें।`,
    });
    return ok(res, doc, 'Agreement assigned to wholesaler', 201);
  })
);

router.put(
  '/wholesalers/agreements/:signedId/status',
  requirePermission('wholesalers.manage_agreements'),
  validate(z.object({ status: z.enum(['expired', 'revoked', 'pending']), notes: z.string().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await SignedAgreement.findOne({ _id: String(req.params.signedId), partyType: 'wholesaler' });
    if (!doc) throw new AppError(404, 'Wholesaler agreement not found', 'NOT_FOUND');
    doc.status = req.body.status;
    if (req.body.notes) doc.auditNotes = req.body.notes;
    await doc.save();
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALER_AGREEMENT_STATUS_UPDATED', resourceType: 'SignedAgreement', resourceId: String(doc._id), details: req.body, req });
    return ok(res, doc, `Agreement marked ${doc.status}`);
  })
);

// ---------------------------------------------------------------------------
// 5. INDIVIDUAL WHOLESALER DETAIL (18 TABS) & ACTIONS
// ---------------------------------------------------------------------------
router.get(
  '/wholesalers/:id',
  (req, _res, next) => {
    if (String(req.params.id) === 'service-pincodes') return next('route');
    return next();
  },
  requirePermission('wholesalers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await resolveWholesalerOrThrow(String(req.params.id));
    const sensitive = canViewSensitive(req);
    const wid = ws._id;

    const [
      owner,
      reviewer,
      warehouses,
      products,
      inventories,
      priceSchedules,
      contracts,
      relationships,
      orders,
      purchaseOrders,
      invoices,
      settlements,
      commissionLogs,
      creditAccounts,
      creditTxns,
      agreements,
      auditLogs,
    ] = await Promise.all([
      User.findById(ws.ownerId).select('fullName mobile email status lastLoginAt createdAt').lean(),
      ws.assignedReviewerId ? User.findById(ws.assignedReviewerId).select('fullName').lean() : Promise.resolve(null),
      WholesalerWarehouse.find({ wholesalerId: wid }).sort({ isPrimary: -1, createdAt: -1 }).lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: wid }).populate('categoryId', 'name').sort({ createdAt: -1 }).lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wid }).populate('productId', 'name sku').lean(),
      WholesalePriceSchedule.find({ wholesalerId: wid }).populate('productId', 'name sku').lean(),
      ContractPrice.find({ wholesalerId: wid }).populate('buyerId', 'fullName').populate('productId', 'name sku').lean(),
      RetailerRelationship.find({ wholesalerId: wid }).sort({ createdAt: -1 }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: wid }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(100).lean(),
      PurchaseOrder.find({ wholesalerId: wid }).sort({ createdAt: -1 }).limit(50).lean(),
      WholesaleInvoice.find({ wholesalerId: wid }).sort({ createdAt: -1 }).limit(50).lean(),
      Settlement.find({ sellerType: 'wholesaler', sellerId: wid }).sort({ createdAt: -1 }).lean(),
      CommissionCalculationLog.find({ sellerId: wid }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).lean(),
      SupplierCreditAccount.find({ wholesalerId: wid }).populate('buyerId', 'fullName mobile').lean(),
      SupplierCreditTransaction.find({ wholesalerId: wid }).sort({ createdAt: -1 }).limit(100).lean(),
      SignedAgreement.find({ partyType: 'wholesaler', partyId: wid }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean(),
      AuditLog.find({ $or: [{ resourceId: String(wid) }, { actorId: ws.ownerId }] }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const prodIds = products.map((p) => p._id);
    const orderIds = orders.map((o) => o._id);
    const [slabs, priceHistory, payments, deliveries] = await Promise.all([
      prodIds.length ? QuantityPriceSlab.find({ productId: { $in: prodIds } }).sort({ minQty: 1 }).lean() : Promise.resolve([]),
      prodIds.length ? WholesalePriceHistory.find({ wholesalerId: wid }).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      orderIds.length ? Payment.find({ orderId: { $in: orderIds } }).lean() : Promise.resolve([]),
      orderIds.length ? Delivery.find({ orderId: { $in: orderIds } }).populate('deliveryPartnerId', 'fullName').lean() : Promise.resolve([]),
    ]);

    const invMap = new Map(inventories.map((i) => [String((i.productId as { _id?: Types.ObjectId })?._id || i.productId), i]));
    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const totalSalesPaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
    const commissionPaise = validOrders.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);
    const pendingPayoutPaise = settlements.filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status)).reduce((s, x) => s + Number(x.netPayablePaise || 0), 0);

    return ok(res, {
      profile: {
        ...ws,
        wholesalerCode: formatWholesalerCode(ws),
        mobile: sensitive ? ws.mobile : maskMobile(ws.mobile),
        email: sensitive ? ws.email || owner?.email || '' : maskEmail(ws.email || owner?.email),
        panNumber: sensitive ? ws.panNumber || '' : maskSensitiveCode(ws.panNumber),
        bankDetails: ws.bankDetails
          ? {
              holderName: ws.bankDetails.holderName,
              bankName: ws.bankDetails.bankName,
              ifscCode: sensitive ? ws.bankDetails.ifscCode : maskSensitiveCode(ws.bankDetails.ifscCode),
              accountNumberMasked: ws.bankDetails.accountNumberMasked || '****',
              verified: ws.bankDetails.verified,
            }
          : null,
        owner: owner
          ? { ...owner, mobile: sensitive ? owner.mobile : maskMobile(owner.mobile), email: sensitive ? owner.email || '' : maskEmail(owner.email) }
          : null,
        assignedReviewerName: reviewer?.fullName || null,
        documents: attachSignedWsDocs(ws.documents),
        masked: !sensitive,
      },
      summary: {
        totalWarehouses: warehouses.length,
        totalProducts: products.length,
        totalInventoryUnits: inventories.reduce((s, i) => s + Number(i.availableStock || 0), 0),
        totalOrders: orders.length,
        totalSalesPaise,
        commissionPaise,
        pendingPayoutPaise,
        creditOutstandingPaise: creditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
      },
      warehouses,
      products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
      inventory: inventories,
      pricing: { slabs, schedules: priceSchedules, contracts, history: priceHistory },
      relationships,
      orders,
      purchaseOrders,
      invoices,
      payments,
      deliveries,
      settlements,
      commissionLogs,
      credit: { accounts: creditAccounts, transactions: creditTxns },
      agreements,
      auditLogs,
    });
  })
);

router.put(
  '/wholesalers/:id/approve',
  requirePermission('wholesalers.approve'),
  validate(z.object({ decision: z.enum(['approved', 'rejected', 'under_review', 'additional_docs_required']), reason: z.string().max(500).optional(), internalNotes: z.string().max(1000).optional(), requestedDocuments: z.array(z.string()).optional(), activateImmediately: z.boolean().optional().default(true) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { decision, reason, internalNotes, requestedDocuments, activateImmediately } = req.body as {
      decision: 'approved' | 'rejected' | 'under_review' | 'additional_docs_required';
      reason?: string;
      internalNotes?: string;
      requestedDocuments?: string[];
      activateImmediately: boolean;
    };
    if (decision === 'rejected') {
      const canReject = req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('wholesalers.reject') || req.adminPermissions?.includes('wholesalers.manage');
      if (!canReject) throw new AppError(403, 'Missing permission wholesalers.reject', 'FORBIDDEN');
    }
    if ((decision === 'rejected' || decision === 'additional_docs_required') && !reason?.trim()) {
      throw new AppError(400, 'Reason is required for rejection or requesting additional documents', 'REASON_REQUIRED');
    }

    const ws = await Wholesaler.findById(String(req.params.id));
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const prevApproval = ws.approvalStatus;
    ws.approvalStatus = decision;
    if (internalNotes) ws.internalNotes = internalNotes;
    if (requestedDocuments) ws.requestedDocuments = requestedDocuments;

    if (decision === 'approved') {
      ws.verificationStatus = 'verified';
      ws.accountStatus = activateImmediately ? 'active' : 'inactive';
      ws.verifiedBy = req.user!._id;
      ws.verifiedAt = new Date();
      ws.rejectionReason = undefined;
    } else if (decision === 'rejected') {
      ws.verificationStatus = 'rejected';
      ws.accountStatus = 'inactive';
      ws.rejectionReason = reason;
    } else {
      ws.verificationStatus = decision === 'additional_docs_required' ? 'additional_docs_required' : 'under_review';
    }

    ws.approvalHistory = ws.approvalHistory || [];
    ws.approvalHistory.push({ action: `DECISION_${decision.toUpperCase()}`, previousStatus: prevApproval, newStatus: decision, decision, reason, notes: internalNotes, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: new Date() });
    await ws.save();

    await UserRole.findOneAndUpdate(
      { userId: ws.ownerId, role: 'wholesaler' },
      { approvalStatus: decision, approvedBy: req.user!._id, approvedAt: new Date(), notes: reason || internalNotes },
      { upsert: true }
    );
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `WHOLESALER_ONBOARDING_${decision.toUpperCase()}`, resourceType: 'Wholesaler', resourceId: String(ws._id), details: { previousStatus: prevApproval, newStatus: decision, reason }, req });
    await publishDomainEvent({ eventType: 'WHOLESALER_STATUS_UPDATED', aggregateType: 'Wholesaler', aggregateId: String(ws._id), payload: { approvalStatus: decision, accountStatus: ws.accountStatus }, targetUserIds: [String(ws.ownerId)] });

    await notificationService.dispatch({
      userId: ws.ownerId,
      event: `WHOLESALER_${decision.toUpperCase()}`,
      title: `Wholesaler Application: ${decision.toUpperCase()}`,
      titleHi: `थोक विक्रेता आवेदन स्थिति: ${decision}`,
      message: `Your wholesale registration "${ws.companyName}" is now ${decision}. ${reason ? `Reason: ${reason}` : ''}`,
      messageHi: `आपकी थोक कंपनी "${ws.companyName}" की आवेदन स्थिति अब ${decision} है। ${reason ? `कारण: ${reason}` : ''}`,
    });
    return ok(res, ws, `Wholesaler application ${decision}`);
  })
);

router.put(
  '/wholesalers/:id/status',
  requirePermission('wholesalers.manage_status'),
  validate(z.object({ accountStatus: z.enum(['active', 'inactive', 'blocked', 'suspended']), reason: z.string().min(3).max(500).optional(), suspendedUntil: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { accountStatus, reason, suspendedUntil } = req.body as { accountStatus: 'active' | 'inactive' | 'blocked' | 'suspended'; reason?: string; suspendedUntil?: string };
    const ws = await Wholesaler.findById(String(req.params.id));
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    if ((accountStatus === 'blocked' || accountStatus === 'suspended') && !reason?.trim()) {
      throw new AppError(400, 'Reason is required when blocking or suspending a wholesaler', 'REASON_REQUIRED');
    }
    if (accountStatus === 'active' && ws.approvalStatus !== 'approved' && ws.approvalStatus !== 'suspended') {
      throw new AppError(400, 'Cannot activate unapproved wholesaler application', 'UNAPPROVED_WHOLESALER');
    }

    const prevStatus = ws.accountStatus || ws.approvalStatus;
    ws.accountStatus = accountStatus;
    if (accountStatus === 'blocked' || accountStatus === 'suspended') {
      ws.blockedReason = reason;
      ws.suspensionReason = reason;
      if (accountStatus === 'suspended') {
        ws.approvalStatus = 'suspended';
        if (suspendedUntil) ws.suspendedUntil = new Date(suspendedUntil);
      }
      await Session.updateMany({ userId: ws.ownerId, revokedAt: null }, { revokedAt: new Date() });
    } else if (accountStatus === 'active') {
      ws.blockedReason = undefined;
      ws.suspensionReason = undefined;
      ws.suspendedUntil = undefined;
      ws.approvalStatus = 'approved';
    }

    ws.statusHistory = ws.statusHistory || [];
    ws.statusHistory.push({ previousStatus: prevStatus, newStatus: accountStatus, reason, suspendedUntil: ws.suspendedUntil, actorId: req.user!._id, actorName: req.user!.fullName, timestamp: new Date() });
    await ws.save();

    await UserRole.updateOne({ userId: ws.ownerId, role: 'wholesaler' }, { approvalStatus: accountStatus === 'suspended' ? 'suspended' : ws.approvalStatus });
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `WHOLESALER_STATUS_${accountStatus.toUpperCase()}`, resourceType: 'Wholesaler', resourceId: String(ws._id), details: { previousStatus: prevStatus, newStatus: accountStatus, reason }, req });
    await publishDomainEvent({ eventType: 'WHOLESALER_STATUS_UPDATED', aggregateType: 'Wholesaler', aggregateId: String(ws._id), payload: { accountStatus, reason }, targetUserIds: [String(ws.ownerId)] });

    await notificationService.dispatch({
      userId: ws.ownerId,
      event: `WHOLESALER_STATUS_${accountStatus.toUpperCase()}`,
      title: `Wholesaler Account ${accountStatus.toUpperCase()}`,
      titleHi: `थोक विक्रेता खाता स्थिति: ${accountStatus}`,
      message: `Your wholesaler account "${ws.companyName}" status changed to ${accountStatus}. ${reason ? `Reason: ${reason}` : ''}`,
      messageHi: `आपका थोक खाता "${ws.companyName}" अब ${accountStatus} है। ${reason ? `कारण: ${reason}` : ''}`,
    });
    return ok(res, ws, `Wholesaler status updated to ${accountStatus}`);
  })
);

router.put(
  '/wholesalers/:id/documents/:docId',
  requirePermission('wholesalers.verify_documents'),
  validate(z.object({ status: z.enum(['verified', 'rejected', 'under_review', 'additional_info_required', 'expired']), reason: z.string().max(500).optional(), internalNotes: z.string().max(1000).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(String(req.params.id));
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const docKey = String(req.params.docId);
    const doc = (ws.documents || []).find(
      (d) => String((d as { _id?: Types.ObjectId })._id || '') === docKey || d.docId === docKey || d.docType === docKey
    );
    if (!doc) throw new AppError(404, 'Wholesaler document not found', 'NOT_FOUND');
    if ((req.body.status === 'rejected' || req.body.status === 'additional_info_required') && !req.body.reason?.trim()) {
      throw new AppError(400, 'Reason required when rejecting or requesting document replacement', 'REASON_REQUIRED');
    }

    const prevStatus = doc.status;
    doc.status = req.body.status;
    doc.rejectionReason = req.body.reason;
    doc.internalNotes = req.body.internalNotes;
    if (req.body.status === 'verified') {
      doc.verifiedBy = req.user!._id;
      doc.verifiedAt = new Date();
    }
    await ws.save();

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: `WHOLESALER_DOC_${req.body.status.toUpperCase()}`, resourceType: 'Wholesaler', resourceId: String(ws._id), details: { docType: doc.docType, previousStatus: prevStatus, newStatus: doc.status, reason: req.body.reason }, req });
    await publishDomainEvent({ eventType: 'WHOLESALER_DOC_VERIFIED', aggregateType: 'Wholesaler', aggregateId: String(ws._id), payload: { docType: doc.docType, status: doc.status }, targetUserIds: [String(ws.ownerId)] });

    await notificationService.dispatch({
      userId: ws.ownerId,
      event: 'WHOLESALER_DOCUMENT_UPDATED',
      title: `Document Review: ${doc.docType}`,
      titleHi: `दस्तावेज़ समीक्षा: ${doc.docType}`,
      message: `Your document "${doc.name}" is marked ${doc.status}. ${req.body.reason || ''}`,
      messageHi: `आपका दस्तावेज़ "${doc.name}" ${doc.status} के रूप में चिह्नित है। ${req.body.reason || ''}`,
    });
    return ok(res, attachSignedWsDocs(ws.documents), 'Wholesaler document review saved');
  })
);

router.put(
  '/wholesalers/:id/service-areas',
  requirePermission('wholesalers.manage_service_areas'),
  validate(z.object({ serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1), primaryZoneCode: z.string().optional(), deliveryRadiusKm: z.number().min(1).max(500).optional(), deliveryChargePaise: z.number().int().min(0).optional(), minOrderPaise: z.number().int().min(0).optional(), deliveryDays: z.array(z.string()).optional(), reason: z.string().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(String(req.params.id));
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const uniquePins = [...new Set(req.body.serviceablePincodes as string[])];
    const [centralAreas, locNodes] = await Promise.all([
      PincodeServiceArea.find({ pincode: { $in: uniquePins } }).select('pincode').lean(),
      LocationNode.find({ level: { $in: ['area', 'zone', 'serviceability'] }, pincodes: { $in: uniquePins }, isActive: true }).lean(),
    ]);
    const knownPins = new Set<string>(centralAreas.map((a) => a.pincode));
    for (const node of locNodes) for (const p of node.pincodes || []) knownPins.add(p);
    const unknownPins = uniquePins.filter((p) => !knownPins.has(p));
    if (unknownPins.length > 0 && knownPins.size > 0) {
      throw new AppError(400, `PIN code(s) not registered in Location Management: ${unknownPins.join(', ')}`, 'INVALID_SERVICE_PINCODE');
    }

    const prevPins = ws.serviceablePincodes || [];
    ws.serviceablePincodes = uniquePins;
    if (req.body.primaryZoneCode) ws.primaryZoneCode = req.body.primaryZoneCode.toUpperCase();
    if (req.body.deliveryRadiusKm !== undefined) ws.deliveryRadiusKm = req.body.deliveryRadiusKm;
    if (req.body.deliveryChargePaise !== undefined) ws.deliveryChargePaise = req.body.deliveryChargePaise;
    if (req.body.minOrderPaise !== undefined) ws.minOrderPaise = req.body.minOrderPaise;
    if (req.body.deliveryDays) ws.deliveryDays = req.body.deliveryDays;
    ws.locationHistory = ws.locationHistory || [];
    ws.locationHistory.push({ address: ws.address, pincode: ws.pincode, city: ws.city, state: ws.state, areaName: ws.areaName, zoneCode: ws.primaryZoneCode, changedAt: new Date(), changedBy: req.user!._id });
    await ws.save();

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALER_SERVICE_AREAS_UPDATED', resourceType: 'Wholesaler', resourceId: String(ws._id), details: { previousPincodes: prevPins, newPincodes: uniquePins }, req });
    await publishDomainEvent({ eventType: 'WHOLESALER_WAREHOUSE_UPDATED', aggregateType: 'Wholesaler', aggregateId: String(ws._id), payload: { serviceablePincodes: uniquePins } });
    return ok(res, ws, 'Wholesaler serviceable PIN codes and delivery terms updated');
  })
);

router.post(
  '/wholesalers/:id/warehouses',
  requirePermission('wholesalers.manage_service_areas'),
  validate(z.object({ code: z.string().min(2).max(30), name: z.string().min(2).max(120), address: z.string().min(5).max(300), city: z.string().default('Bhopal'), state: z.string().default('Madhya Pradesh'), pincode: z.string().regex(/^\d{6}$/), assignedZoneCode: z.string().optional(), serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).default([]), capacityUnits: z.number().int().min(0).default(10000), isPrimary: z.boolean().default(false) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(String(req.params.id));
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const pinsToSync = [...new Set([req.body.pincode, ...(req.body.serviceablePincodes || [])])];
    const wh = await WholesalerWarehouse.create({
      wholesalerId: ws._id,
      ...req.body,
      code: req.body.code.toUpperCase(),
      serviceablePincodes: pinsToSync,
      isActive: true,
    });
    // Sync warehouse serviceable pincodes onto parent wholesaler so buyer discovery includes the warehouse coverage
    ws.serviceablePincodes = [...new Set([...(ws.serviceablePincodes || []), ...pinsToSync])];
    await ws.save();

    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'WHOLESALER_WAREHOUSE_CREATED', resourceType: 'WholesalerWarehouse', resourceId: String(wh._id), details: { wholesalerId: String(ws._id), code: wh.code, serviceablePincodes: pinsToSync }, req });
    await publishDomainEvent({ eventType: 'WHOLESALER_WAREHOUSE_UPDATED', aggregateType: 'WholesalerWarehouse', aggregateId: String(wh._id), payload: { wholesalerId: String(ws._id), serviceablePincodes: ws.serviceablePincodes } });
    return ok(res, wh, 'Warehouse assigned and coverage synchronized', 201);
  })
);

// Sub-resources for Wholesaler Detail
router.get('/wholesalers/:id/documents', requirePermission('wholesalers.verify_documents'), asyncHandler(async (req, res) => ok(res, attachSignedWsDocs((await resolveWholesalerOrThrow(String(req.params.id))).documents))));
router.get('/wholesalers/:id/products', requirePermission('wholesalers.manage_products'), asyncHandler(async (req, res) => ok(res, await Product.find({ sellerType: 'wholesaler', sellerId: (await resolveWholesalerOrThrow(String(req.params.id)))._id }).populate('categoryId', 'name').lean())));
router.get('/wholesalers/:id/inventory', requirePermission('wholesalers.manage_inventory'), asyncHandler(async (req, res) => ok(res, await Inventory.find({ sellerType: 'wholesaler', sellerId: (await resolveWholesalerOrThrow(String(req.params.id)))._id }).populate('productId', 'name sku').lean())));
router.get('/wholesalers/:id/orders', requirePermission('wholesalers.view_orders'), asyncHandler(async (req, res) => ok(res, await Order.find({ sellerType: 'wholesaler', sellerId: (await resolveWholesalerOrThrow(String(req.params.id)))._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean())));
router.get('/wholesalers/:id/commission', requirePermission('wholesalers.view'), asyncHandler(async (req, res) => {
  const ws = await resolveWholesalerOrThrow(String(req.params.id));
  const [rules, logs] = await Promise.all([CommissionRule.find({ channel: 'b2b', $or: [{ sellerId: ws._id }, { sellerId: null }] }).lean(), CommissionCalculationLog.find({ sellerId: ws._id }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).lean()]);
  return ok(res, { rules, logs });
}));
router.get('/wholesalers/:id/payouts', requirePermission('wholesalers.view_payout'), asyncHandler(async (req, res) => ok(res, await Settlement.find({ sellerType: 'wholesaler', sellerId: (await resolveWholesalerOrThrow(String(req.params.id)))._id }).sort({ createdAt: -1 }).lean())));
router.get('/wholesalers/:id/credit', requirePermission('wholesalers.view_credit'), asyncHandler(async (req, res) => {
  const ws = await resolveWholesalerOrThrow(String(req.params.id));
  const [accounts, transactions] = await Promise.all([SupplierCreditAccount.find({ wholesalerId: ws._id }).populate('buyerId', 'fullName mobile').lean(), SupplierCreditTransaction.find({ wholesalerId: ws._id }).sort({ createdAt: -1 }).limit(100).lean()]);
  return ok(res, { accounts, transactions });
}));
router.get('/wholesalers/:id/agreements', requirePermission('wholesalers.view'), asyncHandler(async (req, res) => ok(res, await SignedAgreement.find({ partyType: 'wholesaler', partyId: (await resolveWholesalerOrThrow(String(req.params.id)))._id }).populate('templateId', 'code title titleHi version').sort({ createdAt: -1 }).lean())));

export default router;
