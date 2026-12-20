import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop } from '../../models/Business.js';
import { AdminStaffAssignment } from '../../models/Enterprise.js';
import {
  LenderApplication,
  LenderTransaction,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  WalletTransaction,
} from '../../models/Finance.js';
import { Delivery, Order } from '../../models/Orders.js';
import { AuditLog, SupportTicket } from '../../models/Platform.js';
import { Address, Session, User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

const CUSTOMER_SCOPE: Record<string, unknown> = {
  status: { $ne: 'deleted' },
  $or: [{ activeRole: 'customer' }, { roles: { $size: 1, $all: ['customer'] } }],
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function canViewSensitive(req: AuthenticatedRequest): boolean {
  return Boolean(req.adminStaffRoleCode === 'super_admin' || req.adminPermissions?.includes('customers.view_sensitive'));
}

function maskMobile(mobile?: string | null): string {
  if (!mobile) return '';
  return mobile.replace(/.(?=.{4})/g, '*');
}

function maskEmail(email?: string | null): string {
  if (!email) return '';
  return email.replace(/^(.{1,2})[^@]*(@.*)$/, '$1***$2');
}

function formatCustomerCode(id: Types.ObjectId | string): string {
  const s = String(id);
  return `CUS-${s.slice(-6).toUpperCase()}`;
}

function csvEscape(v: unknown): string {
  const str = String(v ?? '').replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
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

async function resolveCustomerOrThrow(idParam: string) {
  let user = Types.ObjectId.isValid(idParam)
    ? await User.findOne({ _id: idParam, status: { $ne: 'deleted' } }).select('-passwordHash').lean()
    : null;
  if (!user) {
    const clean = idParam.replace(/^CUS-/i, '').toLowerCase();
    if (/^[a-f0-9]{6}$/.test(clean)) {
      const candidates = await User.find(CUSTOMER_SCOPE).select('-passwordHash').limit(500).lean();
      user = candidates.find((u) => String(u._id).slice(-6).toLowerCase() === clean) || null;
    }
  }
  if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  return user;
}

async function buildWalletSummary(userId: Types.ObjectId | string) {
  const txns = await WalletTransaction.find({ userId }).sort({ createdAt: -1 }).lean();
  const creditTotal = txns
    .filter((t) => t.status !== 'pending' && ['credit', 'refund', 'cashback', 'referral'].includes(t.type))
    .reduce((sum, t) => sum + Number(t.amountPaise || 0), 0);
  const debitTotal = txns
    .filter((t) => t.status !== 'pending' && t.type === 'debit')
    .reduce((sum, t) => sum + Number(t.amountPaise || 0), 0);
  const totalRefundCreditedPaise = txns
    .filter((t) => t.status !== 'pending' && t.type === 'refund')
    .reduce((sum, t) => sum + Number(t.amountPaise || 0), 0);
  const totalCashbackPaise = txns
    .filter((t) => t.status !== 'pending' && (t.type === 'cashback' || t.type === 'referral'))
    .reduce((sum, t) => sum + Number(t.amountPaise || 0), 0);
  return {
    balancePaise: Math.max(0, creditTotal - debitTotal),
    totalCreditedPaise: creditTotal,
    totalDebitedPaise: debitTotal,
    totalRefundCreditedPaise,
    totalCashbackPaise,
    transactions: txns,
  };
}

// ---------------------------------------------------------------------------
// 1. CUSTOMER ANALYTICS DASHBOARD (ALL 20 KPIs + REAL MONGODB CHARTS)
// ---------------------------------------------------------------------------
router.get(
  '/customers/analytics',
  requirePermission('customers.view'),
  asyncHandler(async (req, res) => {
    const period = (req.query.period as string) || '30d';
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, period);
    const cityFilter = (req.query.city as string)?.trim();
    const pincodeFilter = (req.query.pincode as string)?.trim();

    const customerQuery: Record<string, unknown> = { ...CUSTOMER_SCOPE };
    if (cityFilter) customerQuery['deliveryLocation.city'] = { $regex: escapeRegex(cityFilter), $options: 'i' };
    if (pincodeFilter) customerQuery['deliveryLocation.pincode'] = pincodeFilter;

    const allCustomers = await User.find(customerQuery)
      .select('_id status verificationStatus createdAt lastLoginAt lastActiveAt deliveryLocation')
      .lean();
    const customerIds = allCustomers.map((c) => c._id);

    const dateMatch: Record<string, unknown> = {};
    if (start || end) {
      dateMatch.createdAt = {
        ...(start ? { $gte: start } : {}),
        ...(end ? { $lte: end } : {}),
      };
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const monthStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);

    const [
      orders,
      payments,
      refunds,
      walletTxns,
      shopCredits,
      lenderCredits,
      complaints,
      addresses,
    ] = await Promise.all([
      Order.find({ buyerId: { $in: customerIds }, ...dateMatch })
        .select('_id buyerId status totalPaise paymentMode paymentStatus deliveryAddress createdAt')
        .lean(),
      Payment.find({ payerId: { $in: customerIds }, ...dateMatch })
        .select('_id payerId amountPaise mode status createdAt')
        .lean(),
      Refund.find({ ...dateMatch }).select('_id orderId amountPaise status createdAt').lean(),
      WalletTransaction.find({ userId: { $in: customerIds } })
        .select('userId type amountPaise status')
        .lean(),
      ShopkeeperCreditAccount.find({ customerId: { $in: customerIds } })
        .select('customerId creditLimitPaise outstandingPaise status')
        .lean(),
      LenderApplication.find({ applicantId: { $in: customerIds } })
        .select('applicantId requestedAmountPaise approvedLimitPaise outstandingPaise status')
        .lean(),
      SupportTicket.find({ userId: { $in: customerIds } })
        .select('_id category status priority createdAt')
        .lean(),
      Address.find({ userId: { $in: customerIds } })
        .select('userId city pincode verificationStatus')
        .lean(),
    ]);

    const orderIdsSet = new Set(orders.map((o) => String(o._id)));
    const customerRefunds = refunds.filter((r) => orderIdsSet.has(String(r.orderId)));

    const activeCustomers = allCustomers.filter((c) => c.status === 'active').length;
    const inactiveCustomers = allCustomers.filter((c) => c.status === 'inactive').length;
    const blockedCustomers = allCustomers.filter((c) => c.status === 'blocked' || c.status === 'suspended').length;
    const pendingVerificationCustomers = allCustomers.filter(
      (c) => c.status === 'pending_verification' || c.verificationStatus === 'pending' || c.verificationStatus === 'under_review'
    ).length;
    const newToday = allCustomers.filter((c) => c.createdAt && new Date(c.createdAt) >= todayStart).length;
    const newThisMonth = allCustomers.filter((c) => c.createdAt && new Date(c.createdAt) >= monthStart).length;

    const validOrders = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected');
    const totalRevenuePaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
    const avgOrderValuePaise = validOrders.length > 0 ? Math.round(totalRevenuePaise / validOrders.length) : 0;

    const orderCountsByBuyer = new Map<string, number>();
    for (const o of orders) {
      const k = String(o.buyerId);
      orderCountsByBuyer.set(k, (orderCountsByBuyer.get(k) || 0) + 1);
    }
    const repeatCustomers = [...orderCountsByBuyer.values()].filter((c) => c > 1).length;
    const repeatOrderRatePct =
      orderCountsByBuyer.size > 0 ? Number(((repeatCustomers / orderCountsByBuyer.size) * 100).toFixed(1)) : 0;

    const verifiedPayments = payments.filter((p) => p.status === 'verified' || p.status === 'refunded');
    const failedPayments = payments.filter((p) => p.status === 'failed');
    const totalPaymentsPaise = verifiedPayments.reduce((s, p) => s + Number(p.amountPaise || 0), 0);

    const processedRefunds = customerRefunds.filter((r) => r.status === 'processed' || r.status === 'approved');
    const totalRefundsPaise = processedRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);

    const walletCredited = walletTxns
      .filter((t) => t.status !== 'pending' && ['credit', 'refund', 'cashback', 'referral'].includes(t.type))
      .reduce((s, t) => s + Number(t.amountPaise || 0), 0);
    const walletDebited = walletTxns
      .filter((t) => t.status !== 'pending' && t.type === 'debit')
      .reduce((s, t) => s + Number(t.amountPaise || 0), 0);
    const totalWalletBalancePaise = Math.max(0, walletCredited - walletDebited);

    const retailerCreditOutstandingPaise = shopCredits.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
    const lenderCreditOutstandingPaise = lenderCredits.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
    const openComplaintsCount = complaints.filter((c) => !['resolved', 'closed', 'rejected'].includes(c.status)).length;
    const flaggedAddressesCount = addresses.filter((a) => a.verificationStatus === 'flagged_invalid').length;

    // Trend aggregations (daily over window)
    const regTrendMap = new Map<string, number>();
    for (const c of allCustomers) {
      if (!c.createdAt) continue;
      if (start && new Date(c.createdAt) < start) continue;
      const day = new Date(c.createdAt).toISOString().slice(0, 10);
      regTrendMap.set(day, (regTrendMap.get(day) || 0) + 1);
    }
    const registrationsTrend = [...regTrendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([name, value]) => ({ name: name.slice(5), value }));

    const revTrendMap = new Map<string, { revenue: number; orders: number }>();
    for (const o of validOrders) {
      if (!o.createdAt) continue;
      const day = new Date(o.createdAt).toISOString().slice(0, 10);
      const prev = revTrendMap.get(day) || { revenue: 0, orders: 0 };
      revTrendMap.set(day, { revenue: prev.revenue + Math.round((o.totalPaise || 0) / 100), orders: prev.orders + 1 });
    }
    const revenueTrend = [...revTrendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([name, v]) => ({ name: name.slice(5), value: v.revenue, orders: v.orders }));

    const cityMap = new Map<string, number>();
    for (const c of allCustomers) {
      const city = c.deliveryLocation?.city || 'Unassigned';
      cityMap.set(city, (cityMap.get(city) || 0) + 1);
    }
    const cityDistribution = [...cityMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, value]) => ({ name, value }));

    const pincodeMap = new Map<string, number>();
    for (const c of allCustomers) {
      const pin = c.deliveryLocation?.pincode || 'Unassigned';
      pincodeMap.set(pin, (pincodeMap.get(pin) || 0) + 1);
    }
    const pincodeDistribution = [...pincodeMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, value]) => ({ name, value }));

    const payModeMap = new Map<string, number>();
    for (const o of orders) {
      const mode = o.paymentMode || 'unknown';
      payModeMap.set(mode, (payModeMap.get(mode) || 0) + Math.round((o.totalPaise || 0) / 100));
    }
    const paymentMethodPreference = [...payModeMap.entries()].map(([name, value]) => ({ name, value }));

    const complaintCatMap = new Map<string, number>();
    for (const c of complaints) {
      complaintCatMap.set(c.category || 'other', (complaintCatMap.get(c.category || 'other') || 0) + 1);
    }
    const complaintCategories = [...complaintCatMap.entries()].map(([name, value]) => ({ name, value }));

    const activeVsInactive = [
      { name: 'Active', value: activeCustomers },
      { name: 'Inactive', value: inactiveCustomers },
      { name: 'Blocked/Suspended', value: blockedCustomers },
      { name: 'Pending Verification', value: pendingVerificationCustomers },
    ].filter((x) => x.value > 0);

    const creditUtilization = [
      { name: 'Retailer Khata Outstanding (₹)', value: Math.round(retailerCreditOutstandingPaise / 100) },
      { name: 'Lender Credit Outstanding (₹)', value: Math.round(lenderCreditOutstandingPaise / 100) },
    ];

    const inactiveThirtyDays = allCustomers.filter(
      (c) =>
        c.status === 'active' &&
        ((c.lastActiveAt && new Date(c.lastActiveAt) < thirtyDaysAgo) ||
          (!c.lastActiveAt && c.lastLoginAt && new Date(c.lastLoginAt) < thirtyDaysAgo))
    ).length;

    return ok(res, {
      kpis: {
        totalCustomers: allCustomers.length,
        activeCustomers,
        inactiveCustomers,
        blockedCustomers,
        pendingVerificationCustomers,
        newCustomersToday: newToday,
        newCustomersThisMonth: newThisMonth,
        totalCustomerOrders: orders.length,
        completedOrdersCount: orders.filter((o) => o.status === 'delivered').length,
        cancelledOrdersCount: orders.filter((o) => o.status === 'cancelled').length,
        totalCustomerRevenuePaise: totalRevenuePaise,
        averageOrderValuePaise: avgOrderValuePaise,
        repeatOrderRatePct,
        totalPaymentsPaise,
        failedPaymentsCount: failedPayments.length,
        totalRefundsPaise,
        totalWalletBalancePaise,
        retailerCreditOutstandingPaise,
        lenderCreditOutstandingPaise,
        openComplaintsCount,
        flaggedAddressesCount,
        inactiveThirtyDaysCount: inactiveThirtyDays,
      },
      charts: {
        registrationsTrend,
        revenueTrend,
        activeVsInactive,
        cityDistribution,
        pincodeDistribution,
        paymentMethodPreference,
        complaintCategories,
        creditUtilization,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// 2. CUSTOMER DIRECTORY LIST & EXPORT (ALL / ACTIVE / INACTIVE / BLOCKED / PENDING VERIFICATION)
// ---------------------------------------------------------------------------
async function queryCustomersList(req: AuthenticatedRequest) {
  const { page, limit, skip } = parsePagination(req.query);
  const statusParam = (req.query.status as string) || 'all';
  const verificationParam = (req.query.verificationStatus as string) || '';
  const city = (req.query.city as string)?.trim();
  const pincode = (req.query.pincode as string)?.trim();
  const search = (req.query.search as string)?.trim();
  const hasCredit = req.query.hasCredit as string | undefined;
  const sortBy = (req.query.sortBy as string) || 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 1 : -1;
  const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

  const andClauses: Record<string, unknown>[] = [CUSTOMER_SCOPE];
  const query: Record<string, unknown> = { $and: andClauses };

  if (statusParam === 'active') {
    query.status = 'active';
  } else if (statusParam === 'inactive') {
    query.status = 'inactive';
  } else if (statusParam === 'blocked') {
    query.status = { $in: ['blocked', 'suspended'] };
  } else if (statusParam === 'pending_verification') {
    andClauses.push({
      $or: [
        { status: 'pending_verification' },
        { verificationStatus: { $in: ['pending', 'under_review', 'additional_docs_required'] } },
      ],
    });
  } else if (statusParam && statusParam !== 'all') {
    query.status = statusParam;
  }

  if (verificationParam) query.verificationStatus = verificationParam;
  if (city) query['deliveryLocation.city'] = { $regex: escapeRegex(city), $options: 'i' };
  if (pincode) query['deliveryLocation.pincode'] = pincode;
  if (start || end) {
    query.createdAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lte: end } : {}),
    };
  }
  if (search) {
    const rx = escapeRegex(search);
    const idCandidates = /^[a-f0-9]{24}$/i.test(search) ? [{ _id: new Types.ObjectId(search) }] : [];
    const codeMatch = /^CUS-([a-f0-9]{6})$/i.exec(search);
    if (codeMatch) {
      const matchedIds = (
        await User.find(CUSTOMER_SCOPE).select('_id').lean()
      )
        .filter((u) => String(u._id).slice(-6).toLowerCase() === codeMatch[1].toLowerCase())
        .map((u) => u._id);
      if (matchedIds.length) idCandidates.push({ _id: { $in: matchedIds } } as unknown as { _id: Types.ObjectId });
    }
    andClauses.push({
      $or: [
        { fullName: { $regex: rx, $options: 'i' } },
        { mobile: { $regex: rx, $options: 'i' } },
        { email: { $regex: rx, $options: 'i' } },
        { 'deliveryLocation.city': { $regex: rx, $options: 'i' } },
        { 'deliveryLocation.pincode': { $regex: rx, $options: 'i' } },
        ...idCandidates,
      ],
    });
  }

  const sortFieldMap: Record<string, string> = {
    createdAt: 'createdAt',
    fullName: 'fullName',
    lastActiveAt: 'lastActiveAt',
    status: 'status',
  };
  const mongoSort: Record<string, 1 | -1> = { [sortFieldMap[sortBy] || 'createdAt']: sortDir };

  const [users, total] = await Promise.all([
    User.find(query).select('-passwordHash').sort(mongoSort).skip(skip).limit(limit).lean(),
    User.countDocuments(query),
  ]);

  const ids = users.map((u) => u._id);
  const [orderAgg, creditAgg, defaultAddrs, walletAgg, complaintAgg] = ids.length
    ? await Promise.all([
        Order.aggregate([
          { $match: { buyerId: { $in: ids } } },
          {
            $group: {
              _id: '$buyerId',
              totalOrders: { $sum: 1 },
              totalPurchasesPaise: {
                $sum: {
                  $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 0, '$totalPaise'],
                },
              },
              lastOrderAt: { $max: '$createdAt' },
            },
          },
        ]),
        ShopkeeperCreditAccount.aggregate([
          { $match: { customerId: { $in: ids } } },
          { $group: { _id: '$customerId', outstandingPaise: { $sum: '$outstandingPaise' } } },
        ]),
        Address.find({ userId: { $in: ids } }).sort({ isDefault: -1, createdAt: -1 }).lean(),
        WalletTransaction.aggregate([
          { $match: { userId: { $in: ids }, status: { $ne: 'pending' } } },
          {
            $group: {
              _id: '$userId',
              credits: {
                $sum: {
                  $cond: [{ $in: ['$type', ['credit', 'refund', 'cashback', 'referral']] }, '$amountPaise', 0],
                },
              },
              debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amountPaise', 0] } },
            },
          },
        ]),
        SupportTicket.aggregate([
          { $match: { userId: { $in: ids }, status: { $nin: ['resolved', 'closed', 'rejected'] } } },
          { $group: { _id: '$userId', openComplaints: { $sum: 1 } } },
        ]),
      ])
    : [[], [], [], [], []];

  const orderMap = new Map(orderAgg.map((o) => [String(o._id), o]));
  const creditMap = new Map(creditAgg.map((c) => [String(c._id), c]));
  const walletMap = new Map(walletAgg.map((w) => [String(w._id), Math.max(0, (w.credits || 0) - (w.debits || 0))]));
  const complaintMap = new Map(complaintAgg.map((c) => [String(c._id), c.openComplaints]));
  const addrMap = new Map<string, typeof defaultAddrs[0]>();
  for (const a of defaultAddrs) {
    if (!addrMap.has(String(a.userId))) addrMap.set(String(a.userId), a);
  }

  const sensitive = canViewSensitive(req);
  let items = users.map((u) => {
    const ord = orderMap.get(String(u._id));
    const cred = creditMap.get(String(u._id));
    const addr = addrMap.get(String(u._id));
    const outstandingBalancePaise = Number(cred?.outstandingPaise || 0);
    return {
      ...u,
      customerCode: formatCustomerCode(u._id),
      mobile: sensitive ? u.mobile : maskMobile(u.mobile),
      email: sensitive ? u.email || '' : maskEmail(u.email),
      city: u.deliveryLocation?.city || addr?.city || '—',
      pincode: u.deliveryLocation?.pincode || addr?.pincode || '—',
      verificationStatus: u.verificationStatus || (u.status === 'pending_verification' ? 'pending' : 'approved'),
      totalOrders: ord?.totalOrders || 0,
      totalPurchasesPaise: ord?.totalPurchasesPaise || 0,
      lastOrderAt: ord?.lastOrderAt || null,
      outstandingBalancePaise,
      walletBalancePaise: walletMap.get(String(u._id)) || 0,
      openComplaints: complaintMap.get(String(u._id)) || 0,
      lastActiveAt: u.lastActiveAt || u.lastLoginAt || u.updatedAt || u.createdAt,
      masked: !sensitive,
    };
  });

  if (hasCredit === 'yes') {
    items = items.filter((i) => i.outstandingBalancePaise > 0);
  } else if (hasCredit === 'no') {
    items = items.filter((i) => i.outstandingBalancePaise === 0);
  }

  return { items, total, page, limit };
}

router.get(
  '/customers',
  requirePermission('customers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await queryCustomersList(req);
    return ok(res, result);
  })
);

router.get(
  '/customers/export',
  requirePermission('customers.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    req.query.limit = '5000';
    req.query.page = '1';
    const result = await queryCustomersList(req);
    const headers = [
      'Customer ID',
      'Full Name',
      'Mobile',
      'Email',
      'City',
      'PIN Code',
      'Account Status',
      'Verification Status',
      'Total Orders',
      'Total Purchases (INR)',
      'Outstanding Retailer Credit (INR)',
      'Wallet Balance (INR)',
      'Registered At',
    ];
    const rows = result.items.map((c) => [
      c.customerCode,
      c.fullName,
      c.mobile,
      c.email || '',
      c.city,
      c.pincode,
      c.status,
      c.verificationStatus,
      c.totalOrders,
      (Number(c.totalPurchasesPaise || 0) / 100).toFixed(2),
      (Number(c.outstandingBalancePaise || 0) / 100).toFixed(2),
      (Number(c.walletBalancePaise || 0) / 100).toFixed(2),
      c.createdAt ? new Date(c.createdAt).toISOString() : '',
    ]);
    const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CUSTOMERS_EXPORTED',
      resourceType: 'User',
      details: { count: rows.length, status: req.query.status || 'all' },
      req,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rashanhub-customers.csv"');
    return res.status(200).send(csv);
  })
);

// ---------------------------------------------------------------------------
// 3. INDIVIDUAL CUSTOMER DETAIL PAGE & UPDATES (SECTIONS A-H)
// ---------------------------------------------------------------------------
router.get(
  '/customers/:id',
  requirePermission('customers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await resolveCustomerOrThrow(String(req.params.id));
    const sensitive = canViewSensitive(req);
    const uid = user._id;

    const [
      addresses,
      orders,
      payments,
      walletSummary,
      shopCreditAccounts,
      shopCreditTxns,
      lenderApps,
      complaints,
      auditLogs,
      sessions,
    ] = await Promise.all([
      Address.find({ userId: uid }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      Order.find({ buyerId: uid }).sort({ createdAt: -1 }).limit(100).lean(),
      Payment.find({ payerId: uid }).sort({ createdAt: -1 }).limit(100).lean(),
      buildWalletSummary(uid),
      ShopkeeperCreditAccount.find({ customerId: uid }).populate('shopId', 'name city pincode').lean(),
      ShopkeeperCreditTransaction.find({ customerId: uid }).sort({ createdAt: -1 }).limit(100).lean(),
      LenderApplication.find({ applicantId: uid }).sort({ createdAt: -1 }).lean(),
      SupportTicket.find({ userId: uid }).populate('assignedTo', 'fullName').sort({ createdAt: -1 }).lean(),
      AuditLog.find({ $or: [{ resourceId: String(uid) }, { actorId: uid }] })
        .sort({ createdAt: -1 })
        .limit(40)
        .lean(),
      Session.countDocuments({ userId: uid, revokedAt: null, expiresAt: { $gt: new Date() } }),
    ]);

    const orderIds = orders.map((o) => o._id);
    const [refunds, deliveries, lenderTxns, shops] = await Promise.all([
      orderIds.length ? Refund.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean() : Promise.resolve([]),
      orderIds.length
        ? Delivery.find({ orderId: { $in: orderIds } }).populate('deliveryPartnerId', 'fullName vehicleType mobile').lean()
        : Promise.resolve([]),
      lenderApps.length
        ? LenderTransaction.find({ applicationId: { $in: lenderApps.map((a) => a._id) } }).sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
      orders.length
        ? Shop.find({ _id: { $in: orders.filter((o) => o.sellerType === 'shop').map((o) => o.sellerId) } })
            .select('_id name city pincode')
            .lean()
        : Promise.resolve([]),
    ]);

    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const delMap = new Map(deliveries.map((d) => [String(d.orderId), d]));

    const enrichedOrders = orders.map((o) => ({
      ...o,
      sellerName: shopMap.get(String(o.sellerId))?.name || 'Seller',
      delivery: delMap.get(String(o._id)) || null,
    }));

    const completedOrders = orders.filter((o) => o.status === 'delivered');
    const cancelledOrders = orders.filter((o) => o.status === 'cancelled');
    const validOrders = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected');
    const totalSpentPaise = validOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);

    const paymentModeFreq = new Map<string, number>();
    for (const o of orders) {
      paymentModeFreq.set(o.paymentMode, (paymentModeFreq.get(o.paymentMode) || 0) + 1);
    }
    const preferredPaymentMethod = [...paymentModeFreq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    const retailCreditLimitPaise = shopCreditAccounts.reduce((s, a) => s + Number(a.creditLimitPaise || 0), 0);
    const retailCreditOutstandingPaise = shopCreditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
    const lenderLimitPaise = lenderApps.reduce((s, a) => s + Number(a.approvedLimitPaise || 0), 0);
    const lenderOutstandingPaise = lenderApps.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);

    return ok(res, {
      profile: {
        ...user,
        customerCode: formatCustomerCode(user._id),
        mobile: sensitive ? user.mobile : maskMobile(user.mobile),
        email: sensitive ? user.email || '' : maskEmail(user.email),
        masked: !sensitive,
        activeSessionsCount: sessions,
      },
      addresses: addresses.map((a) => ({
        ...a,
        mobile: sensitive ? a.mobile : maskMobile(a.mobile),
      })),
      ordersSummary: {
        totalOrders: orders.length,
        completedOrders: completedOrders.length,
        cancelledOrders: cancelledOrders.length,
        totalSpentPaise,
        averageOrderValuePaise: validOrders.length > 0 ? Math.round(totalSpentPaise / validOrders.length) : 0,
        lastOrderDate: orders[0]?.createdAt || null,
        preferredPaymentMethod,
      },
      orders: enrichedOrders,
      payments: canViewPayments(req) ? payments : [],
      refunds: canViewPayments(req) ? refunds : [],
      wallet: canViewWallet(req) ? walletSummary : { balancePaise: 0, transactions: [], restricted: true },
      credit: canViewCredit(req)
        ? {
            retailerCredit: {
              totalAccounts: shopCreditAccounts.length,
              totalLimitPaise: retailCreditLimitPaise,
              totalOutstandingPaise: retailCreditOutstandingPaise,
              availableCreditPaise: Math.max(0, retailCreditLimitPaise - retailCreditOutstandingPaise),
              accounts: shopCreditAccounts,
              transactions: shopCreditTxns,
            },
            lenderCredit: {
              readOnly: true,
              notice: 'Regulated Lender Credit — Admin inspection only. Approvals, disbursements, and repayments remain strictly governed by RBI-regulated lender partner workflows.',
              totalApplications: lenderApps.length,
              totalApprovedLimitPaise: lenderLimitPaise,
              totalOutstandingPaise: lenderOutstandingPaise,
              applications: lenderApps,
              transactions: lenderTxns,
            },
          }
        : { restricted: true },
      complaints: canViewComplaints(req) ? complaints : [],
      auditLogs,
    });
  })
);

function canViewPayments(req: AuthenticatedRequest) {
  return Boolean(
    req.adminStaffRoleCode === 'super_admin' ||
      req.adminPermissions?.some((p) => ['customers.view_payments', 'customers.manage', 'payments.manage', 'dashboard.view'].includes(p))
  );
}
function canViewWallet(req: AuthenticatedRequest) {
  return Boolean(
    req.adminStaffRoleCode === 'super_admin' ||
      req.adminPermissions?.some((p) => ['customers.view_wallet', 'customers.manage_wallet', 'customers.manage', 'dashboard.view'].includes(p))
  );
}
function canViewCredit(req: AuthenticatedRequest) {
  return Boolean(
    req.adminStaffRoleCode === 'super_admin' ||
      req.adminPermissions?.some((p) => ['customers.view_credit', 'customers.manage', 'credits.manage', 'lending.manage', 'dashboard.view'].includes(p))
  );
}
function canViewComplaints(req: AuthenticatedRequest) {
  return Boolean(
    req.adminStaffRoleCode === 'super_admin' ||
      req.adminPermissions?.some((p) => ['customers.view_complaints', 'customers.manage_complaints', 'customers.manage', 'dashboard.view'].includes(p))
  );
}

router.patch(
  '/customers/:id',
  requirePermission('customers.manage'),
  validate(
    z.object({
      fullName: z.string().min(2).max(120).optional(),
      email: z.string().email().optional().or(z.literal('')),
      preferredLanguage: z.enum(['en', 'hi']).optional(),
      verificationNotes: z.string().max(1000).optional(),
      deliveryLocation: z
        .object({
          pincode: z.string().regex(/^\d{6}$/).optional(),
          areaName: z.string().max(120).optional(),
          city: z.string().max(80).optional(),
          state: z.string().max(80).optional(),
        })
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

    const before = {
      fullName: user.fullName,
      email: user.email,
      preferredLanguage: user.preferredLanguage,
      deliveryLocation: user.deliveryLocation,
    };

    if (req.body.fullName !== undefined) user.fullName = req.body.fullName;
    if (req.body.email !== undefined) user.email = req.body.email || undefined;
    if (req.body.preferredLanguage !== undefined) user.preferredLanguage = req.body.preferredLanguage;
    if (req.body.verificationNotes !== undefined) user.verificationNotes = req.body.verificationNotes;
    if (req.body.deliveryLocation) {
      user.deliveryLocation = {
        pincode: req.body.deliveryLocation.pincode || user.deliveryLocation?.pincode || '',
        areaName: req.body.deliveryLocation.areaName ?? user.deliveryLocation?.areaName,
        city: req.body.deliveryLocation.city ?? user.deliveryLocation?.city,
        state: req.body.deliveryLocation.state ?? user.deliveryLocation?.state,
        updatedAt: new Date(),
      };
    }

    await user.save();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CUSTOMER_PROFILE_UPDATED',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { before, after: req.body },
      req,
    });
    return ok(res, user, 'Customer details updated');
  })
);

// PUT /customers/:id/status (Block / Unblock / Suspend / Activate / Deactivate)
router.put(
  '/customers/:id/status',
  requirePermission('customers.view'),
  validate(
    z.object({
      status: z.enum(['active', 'inactive', 'blocked', 'suspended', 'pending_verification', 'rejected']),
      reason: z.string().min(3).max(500).optional(),
      suspendedUntil: z.string().optional(),
      notifyCustomer: z.boolean().optional().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const newStatus = req.body.status;
    // Enforce granular action-level RBAC permission
    const permNeeded =
      newStatus === 'blocked'
        ? 'customers.block'
        : newStatus === 'suspended'
        ? 'customers.suspend'
        : newStatus === 'active'
        ? 'customers.unblock'
        : 'customers.manage';
    const allowed =
      req.adminStaffRoleCode === 'super_admin' ||
      req.adminPermissions?.includes(permNeeded) ||
      req.adminPermissions?.includes('customers.manage');
    if (!allowed) {
      throw new AppError(403, `Missing required permission: ${permNeeded}`, 'FORBIDDEN');
    }

    if ((newStatus === 'blocked' || newStatus === 'suspended' || newStatus === 'rejected') && !req.body.reason?.trim()) {
      throw new AppError(400, 'A reason is required when blocking, suspending, or rejecting a customer', 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

    const prevStatus = user.status;
    user.status = newStatus;
    if (newStatus === 'blocked' || newStatus === 'suspended') {
      user.blockedReason = req.body.reason;
      if (newStatus === 'suspended' && req.body.suspendedUntil) {
        user.suspendedUntil = new Date(req.body.suspendedUntil);
      }
      // Immediately terminate active sessions
      await Session.updateMany({ userId: user._id, revokedAt: null }, { revokedAt: new Date() });
    } else if (newStatus === 'active') {
      user.blockedReason = undefined;
      user.suspendedUntil = undefined;
    } else if (newStatus === 'rejected') {
      user.rejectionReason = req.body.reason;
      user.verificationStatus = 'rejected';
    }

    user.statusHistory = user.statusHistory || [];
    user.statusHistory.push({
      previousStatus: prevStatus,
      newStatus,
      reason: req.body.reason,
      suspendedUntil: user.suspendedUntil,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });

    await user.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `CUSTOMER_STATUS_${newStatus.toUpperCase()}`,
      resourceType: 'User',
      resourceId: String(user._id),
      details: { previousStatus: prevStatus, newStatus, reason: req.body.reason },
      req,
    });

    await publishDomainEvent({
      eventType: 'CUSTOMER_STATUS_UPDATED',
      aggregateType: 'User',
      aggregateId: String(user._id),
      payload: { previousStatus: prevStatus, newStatus, reason: req.body.reason },
      targetUserIds: [String(user._id)],
    });

    if (req.body.notifyCustomer !== false) {
      const titleMap: Record<string, { en: string; hi: string }> = {
        blocked: { en: 'Account Blocked', hi: 'खाता ब्लॉक कर दिया गया है' },
        suspended: { en: 'Account Temporarily Suspended', hi: 'खाता अस्थायी रूप से निलंबित है' },
        active: { en: 'Account Activated', hi: 'खाता सक्रिय हो गया है' },
        inactive: { en: 'Account Deactivated', hi: 'खाता निष्क्रिय किया गया है' },
        rejected: { en: 'Account Verification Rejected', hi: 'खाता सत्यापन अस्वीकृत' },
        pending_verification: { en: 'Account Pending Verification', hi: 'खाता सत्यापन लंबित' },
      };
      const t = titleMap[newStatus] || { en: 'Account Status Updated', hi: 'खाता स्थिति अपडेट हुई' };
      await notificationService.dispatch({
        userId: user._id,
        event: `CUSTOMER_${newStatus.toUpperCase()}`,
        title: t.en,
        titleHi: t.hi,
        message: req.body.reason
          ? `Your RashanHub customer account status is now ${newStatus}. Reason: ${req.body.reason}`
          : `Your RashanHub customer account status is now ${newStatus}.`,
        messageHi: req.body.reason
          ? `आपके राशनहब ग्राहक खाते की स्थिति अब ${newStatus} है। कारण: ${req.body.reason}`
          : `आपके राशनहब ग्राहक खाते की स्थिति अब ${newStatus} है।`,
      });
    }

    return ok(res, user, `Customer status updated to ${newStatus}`);
  })
);

// PUT /customers/:id/verify (Approve / Reject / Request Additional Info / Under Review)
router.put(
  '/customers/:id/verify',
  requirePermission('customers.verify'),
  validate(
    z.object({
      action: z.enum(['approve', 'reject', 'request_info', 'under_review']),
      reason: z.string().max(500).optional(),
      notes: z.string().max(1000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

    const { action, reason, notes } = req.body as {
      action: 'approve' | 'reject' | 'request_info' | 'under_review';
      reason?: string;
      notes?: string;
    };
    if ((action === 'reject' || action === 'request_info') && !reason?.trim() && !notes?.trim()) {
      throw new AppError(400, 'Reason or notes are required for rejection or info request', 'VALIDATION_ERROR');
    }

    const prevStatus = user.status;
    const prevVer = user.verificationStatus;

    if (action === 'approve') {
      const approvePerm =
        req.adminStaffRoleCode === 'super_admin' ||
        req.adminPermissions?.includes('customers.approve') ||
        req.adminPermissions?.includes('customers.verify') ||
        req.adminPermissions?.includes('customers.manage');
      if (!approvePerm) throw new AppError(403, 'Missing permission customers.approve', 'FORBIDDEN');
      user.verificationStatus = 'approved';
      user.status = 'active';
      user.rejectionReason = undefined;
    } else if (action === 'reject') {
      user.verificationStatus = 'rejected';
      user.status = 'rejected';
      user.rejectionReason = reason || notes;
      await Session.updateMany({ userId: user._id, revokedAt: null }, { revokedAt: new Date() });
    } else if (action === 'request_info') {
      user.verificationStatus = 'additional_docs_required';
      user.status = 'pending_verification';
    } else {
      user.verificationStatus = 'under_review';
      user.status = 'pending_verification';
    }

    if (notes) user.verificationNotes = notes;
    user.verificationHistory = user.verificationHistory || [];
    user.verificationHistory.push({
      action,
      status: user.verificationStatus,
      reason,
      notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    user.statusHistory = user.statusHistory || [];
    user.statusHistory.push({
      previousStatus: prevStatus,
      newStatus: user.status,
      previousVerificationStatus: prevVer,
      newVerificationStatus: user.verificationStatus,
      reason: reason || notes,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });

    await user.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `CUSTOMER_VERIFICATION_${action.toUpperCase()}`,
      resourceType: 'User',
      resourceId: String(user._id),
      details: { action, previousStatus: prevStatus, newStatus: user.status, verificationStatus: user.verificationStatus, reason, notes },
      req,
    });

    const msgMap = {
      approve: {
        title: 'Account Verified & Approved',
        titleHi: 'खाता सत्यापित और स्वीकृत हो गया',
        message: 'Welcome to RashanHub! Your customer account has been verified and activated.',
        messageHi: 'राशनहब में आपका स्वागत है! आपका ग्राहक खाता सत्यापित और सक्रिय हो गया है।',
      },
      reject: {
        title: 'Verification Rejected',
        titleHi: 'सत्यापन अस्वीकृत हुआ',
        message: `Your customer verification could not be approved. Reason: ${reason || notes || 'Check details'}`,
        messageHi: `आपका ग्राहक सत्यापन स्वीकृत नहीं हो सका। कारण: ${reason || notes || 'विवरण जांचें'}`,
      },
      request_info: {
        title: 'Additional Information Required',
        titleHi: 'अतिरिक्त जानकारी आवश्यक है',
        message: `Please update your profile/verification info: ${reason || notes || 'Update required'}`,
        messageHi: `कृपया अपनी प्रोफ़ाइल/सत्यापन जानकारी अपडेट करें: ${reason || notes || 'अतिरिक्त विवरण आवश्यक'}`,
      },
      under_review: {
        title: 'Verification Under Review',
        titleHi: 'सत्यापन समीक्षाधीन है',
        message: 'Your account verification is currently under review by our team.',
        messageHi: 'आपके खाते का सत्यापन हमारी टीम द्वारा समीक्षाधीन है।',
      },
    }[action];

    await notificationService.dispatch({
      userId: user._id,
      event: `CUSTOMER_VERIFICATION_${action.toUpperCase()}`,
      title: msgMap.title,
      titleHi: msgMap.titleHi,
      message: msgMap.message,
      messageHi: msgMap.messageHi,
    });

    return ok(res, user, `Customer verification ${action} completed`);
  })
);

// Sub-resource direct endpoints for Customer Detail & tabs
router.get('/customers/:id/orders', requirePermission('customers.view_orders'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const orders = await Order.find({ buyerId: user._id }).sort({ createdAt: -1 }).lean();
  return ok(res, orders);
}));

router.get('/customers/:id/payments', requirePermission('customers.view_payments'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const payments = await Payment.find({ payerId: user._id }).sort({ createdAt: -1 }).lean();
  return ok(res, payments);
}));

router.get('/customers/:id/refunds', requirePermission('customers.view_payments'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const orders = await Order.find({ buyerId: user._id }).select('_id').lean();
  const refunds = await Refund.find({ orderId: { $in: orders.map((o) => o._id) } }).sort({ createdAt: -1 }).lean();
  return ok(res, refunds);
}));

router.get('/customers/:id/addresses', requirePermission('customers.view'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const sensitive = canViewSensitive(req);
  const addresses = await Address.find({ userId: user._id }).sort({ isDefault: -1, createdAt: -1 }).lean();
  return ok(res, addresses.map((a) => ({ ...a, mobile: sensitive ? a.mobile : maskMobile(a.mobile) })));
}));

router.get('/customers/:id/wallet', requirePermission('customers.view_wallet'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  return ok(res, await buildWalletSummary(user._id));
}));

router.get('/customers/:id/credit', requirePermission('customers.view_credit'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const [shopCreditAccounts, shopCreditTxns, lenderApps] = await Promise.all([
    ShopkeeperCreditAccount.find({ customerId: user._id }).populate('shopId', 'name city pincode').lean(),
    ShopkeeperCreditTransaction.find({ customerId: user._id }).sort({ createdAt: -1 }).lean(),
    LenderApplication.find({ applicantId: user._id }).sort({ createdAt: -1 }).lean(),
  ]);
  const lenderTxns = lenderApps.length
    ? await LenderTransaction.find({ applicationId: { $in: lenderApps.map((a) => a._id) } }).sort({ createdAt: -1 }).lean()
    : [];
  const totalLimitPaise = shopCreditAccounts.reduce((s, a) => s + Number(a.creditLimitPaise || 0), 0);
  const totalOutstandingPaise = shopCreditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  return ok(res, {
    retailerCredit: {
      totalLimitPaise,
      totalOutstandingPaise,
      availableCreditPaise: Math.max(0, totalLimitPaise - totalOutstandingPaise),
      accounts: shopCreditAccounts,
      transactions: shopCreditTxns,
    },
    lenderCredit: {
      readOnly: true,
      totalApprovedLimitPaise: lenderApps.reduce((s, a) => s + Number(a.approvedLimitPaise || 0), 0),
      totalOutstandingPaise: lenderApps.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0),
      applications: lenderApps,
      transactions: lenderTxns,
    },
  });
}));

router.get('/customers/:id/complaints', requirePermission('customers.view_complaints'), asyncHandler(async (req, res) => {
  const user = await resolveCustomerOrThrow(String(req.params.id));
  const tickets = await SupportTicket.find({ userId: user._id }).populate('assignedTo', 'fullName').sort({ createdAt: -1 }).lean();
  return ok(res, tickets);
}));

// ---------------------------------------------------------------------------
// 4. CUSTOMER ADDRESSES MANAGEMENT (GLOBAL + VERIFY / FLAG INVALID)
// ---------------------------------------------------------------------------
router.get(
  '/customer-addresses',
  requirePermission('customers.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const city = (req.query.city as string)?.trim();
    const pincode = (req.query.pincode as string)?.trim();
    const verificationStatus = (req.query.verificationStatus as string)?.trim();
    const addressType = (req.query.addressType as string)?.trim();

    const customerUsers = await User.find(CUSTOMER_SCOPE).select('_id fullName mobile email').lean();
    const customerMap = new Map(customerUsers.map((u) => [String(u._id), u]));

    const query: Record<string, unknown> = { userId: { $in: customerUsers.map((u) => u._id) } };
    if (city) query.city = { $regex: escapeRegex(city), $options: 'i' };
    if (pincode) query.pincode = pincode;
    if (verificationStatus) query.verificationStatus = verificationStatus;
    if (addressType) query.addressType = addressType;
    if (search) {
      const rx = escapeRegex(search);
      const matchingUsers = customerUsers
        .filter((u) => u.fullName?.toLowerCase().includes(search.toLowerCase()) || u.mobile?.includes(search))
        .map((u) => u._id);
      query.$or = [
        { recipientName: { $regex: rx, $options: 'i' } },
        { line1: { $regex: rx, $options: 'i' } },
        { areaName: { $regex: rx, $options: 'i' } },
        { city: { $regex: rx, $options: 'i' } },
        { pincode: { $regex: rx, $options: 'i' } },
        ...(matchingUsers.length ? [{ userId: { $in: matchingUsers } }] : []),
      ];
    }

    const [addresses, total] = await Promise.all([
      Address.find(query).sort({ isDefault: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      Address.countDocuments(query),
    ]);

    const pincodes = [...new Set(addresses.map((a) => a.pincode).filter(Boolean))];
    const areas = pincodes.length
      ? await PincodeServiceArea.find({ pincode: { $in: pincodes } })
          .select('pincode areaName isServiceable homeDeliveryAvailable')
          .lean()
      : [];
    const areaMap = new Map(areas.map((n) => [n.pincode, n]));
    const sensitive = canViewSensitive(req);

    const items = addresses.map((a) => {
      const cust = customerMap.get(String(a.userId));
      const areaNode = areaMap.get(a.pincode);
      return {
        ...a,
        customerName: cust?.fullName || a.recipientName,
        customerCode: formatCustomerCode(a.userId),
        mobile: sensitive ? a.mobile : maskMobile(a.mobile),
        customerMobile: sensitive ? cust?.mobile || a.mobile : maskMobile(cust?.mobile || a.mobile),
        locationServiceable: areaNode ? Boolean(areaNode.isServiceable && areaNode.homeDeliveryAvailable !== false) : null,
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

router.patch(
  '/customer-addresses/:addressId',
  requirePermission('customers.manage_addresses'),
  validate(
    z.object({
      verificationStatus: z.enum(['unverified', 'verified', 'flagged_invalid']).optional(),
      flagReason: z.string().max(400).optional(),
      line1: z.string().min(3).max(200).optional(),
      line2: z.string().max(200).optional(),
      landmark: z.string().max(150).optional(),
      areaName: z.string().max(120).optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      city: z.string().min(2).max(80).optional(),
      state: z.string().min(2).max(80).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const addr = await Address.findById(req.params.addressId);
    if (!addr) throw new AppError(404, 'Customer address not found', 'NOT_FOUND');

    if (req.body.verificationStatus === 'flagged_invalid' && !req.body.flagReason?.trim()) {
      throw new AppError(400, 'Flag reason is required when flagging an invalid address', 'VALIDATION_ERROR');
    }

    const before = {
      verificationStatus: addr.verificationStatus,
      line1: addr.line1,
      pincode: addr.pincode,
      city: addr.city,
    };

    Object.assign(addr, {
      ...(req.body.line1 !== undefined ? { line1: req.body.line1 } : {}),
      ...(req.body.line2 !== undefined ? { line2: req.body.line2 } : {}),
      ...(req.body.landmark !== undefined ? { landmark: req.body.landmark } : {}),
      ...(req.body.areaName !== undefined ? { areaName: req.body.areaName } : {}),
      ...(req.body.pincode !== undefined ? { pincode: req.body.pincode } : {}),
      ...(req.body.city !== undefined ? { city: req.body.city } : {}),
      ...(req.body.state !== undefined ? { state: req.body.state } : {}),
    });

    if (req.body.verificationStatus) {
      addr.verificationStatus = req.body.verificationStatus;
      addr.verifiedBy = req.user!._id;
      addr.verifiedAt = new Date();
      addr.flagReason = req.body.verificationStatus === 'flagged_invalid' ? req.body.flagReason : undefined;
    }

    await addr.save();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CUSTOMER_ADDRESS_UPDATED',
      resourceType: 'Address',
      resourceId: String(addr._id),
      details: { customerId: String(addr.userId), before, after: req.body },
      req,
    });

    if (req.body.verificationStatus === 'flagged_invalid') {
      await notificationService.dispatch({
        userId: addr.userId,
        event: 'ADDRESS_FLAGGED_INVALID',
        title: 'Delivery Address Needs Attention',
        titleHi: 'डिलीवरी पते में सुधार आवश्यक है',
        message: `Your address (${addr.pincode}) was flagged: ${req.body.flagReason}. Please update it before placing orders.`,
        messageHi: `आपका पता (${addr.pincode}) अमान्य के रूप में चिह्नित किया गया: ${req.body.flagReason}। कृपया इसे अपडेट करें।`,
      });
    }

    return ok(res, addr, 'Customer address updated');
  })
);

// ---------------------------------------------------------------------------
// 5. CUSTOMER ORDERS MANAGEMENT
// ---------------------------------------------------------------------------
router.get(
  '/customer-orders',
  requirePermission('customers.view_orders'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const status = (req.query.status as string)?.trim();
    const paymentMode = (req.query.paymentMode as string)?.trim();
    const paymentStatus = (req.query.paymentStatus as string)?.trim();
    const city = (req.query.city as string)?.trim();
    const pincode = (req.query.pincode as string)?.trim();
    const customerId = (req.query.customerId as string)?.trim();
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

    const customerUsers = await User.find(CUSTOMER_SCOPE).select('_id fullName mobile').lean();
    const customerMap = new Map(customerUsers.map((u) => [String(u._id), u]));

    const query: Record<string, unknown> = {
      buyerId: customerId && Types.ObjectId.isValid(customerId)
        ? new Types.ObjectId(customerId)
        : { $in: customerUsers.map((u) => u._id) },
    };

    if (status && status !== 'all') query.status = status;
    if (paymentMode && paymentMode !== 'all') query.paymentMode = paymentMode;
    if (paymentStatus && paymentStatus !== 'all') query.paymentStatus = paymentStatus;
    if (city) query['deliveryAddress.city'] = { $regex: escapeRegex(city), $options: 'i' };
    if (pincode) query['deliveryAddress.pincode'] = pincode;
    if (start || end) {
      query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
    }
    if (search) {
      const rx = escapeRegex(search);
      const matchingUsers = customerUsers
        .filter((u) => u.fullName?.toLowerCase().includes(search.toLowerCase()) || u.mobile?.includes(search))
        .map((u) => u._id);
      query.$or = [
        { orderNumber: { $regex: rx, $options: 'i' } },
        { 'deliveryAddress.pincode': { $regex: rx, $options: 'i' } },
        { 'deliveryAddress.city': { $regex: rx, $options: 'i' } },
        ...(matchingUsers.length ? [{ buyerId: { $in: matchingUsers } }] : []),
      ];
    }

    const [orders, total] = await Promise.all([
      Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);

    const shopIds = [...new Set(orders.filter((o) => o.sellerType === 'shop').map((o) => String(o.sellerId)))];
    const orderIds = orders.map((o) => o._id);
    const [shops, deliveries] = await Promise.all([
      shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('_id name city').lean() : Promise.resolve([]),
      orderIds.length
        ? Delivery.find({ orderId: { $in: orderIds } }).populate('deliveryPartnerId', 'fullName mobile vehicleType').lean()
        : Promise.resolve([]),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const delMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
    const sensitive = canViewSensitive(req);

    const items = orders.map((o) => {
      const cust = customerMap.get(String(o.buyerId));
      const shop = shopMap.get(String(o.sellerId));
      const del = delMap.get(String(o._id));
      const dp = del?.deliveryPartnerId as unknown as { fullName?: string; vehicleType?: string } | undefined;
      return {
        ...o,
        customerName: cust?.fullName || o.deliveryAddress?.recipientName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile || ''),
        customerCode: formatCustomerCode(o.buyerId),
        sellerName: shop?.name || 'Seller',
        deliveryPartnerName: dp?.fullName || null,
        deliveryStatus: del?.status || o.status,
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

// ---------------------------------------------------------------------------
// 6. CUSTOMER PAYMENTS MANAGEMENT
// ---------------------------------------------------------------------------
router.get(
  '/customer-payments',
  requirePermission('customers.view_payments'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const status = (req.query.status as string)?.trim();
    const mode = (req.query.mode as string)?.trim();
    const { start, end } = parseDateRange(req.query.from as string, req.query.to as string, req.query.period as string);

    const customerUsers = await User.find(CUSTOMER_SCOPE).select('_id fullName mobile').lean();
    const customerMap = new Map(customerUsers.map((u) => [String(u._id), u]));

    const query: Record<string, unknown> = { payerId: { $in: customerUsers.map((u) => u._id) } };
    if (status && status !== 'all') query.status = status;
    if (mode && mode !== 'all') query.mode = mode;
    if (start || end) {
      query.createdAt = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };
    }
    if (search) {
      const rx = escapeRegex(search);
      const matchingUsers = customerUsers
        .filter((u) => u.fullName?.toLowerCase().includes(search.toLowerCase()) || u.mobile?.includes(search))
        .map((u) => u._id);
      const matchingOrders = await Order.find({ orderNumber: { $regex: rx, $options: 'i' } }).select('_id').lean();
      query.$or = [
        { paymentRef: { $regex: rx, $options: 'i' } },
        { gatewayPaymentId: { $regex: rx, $options: 'i' } },
        ...(matchingUsers.length ? [{ payerId: { $in: matchingUsers } }] : []),
        ...(matchingOrders.length ? [{ orderId: { $in: matchingOrders.map((o) => o._id) } }] : []),
      ];
    }

    const [payments, total, summaryAgg] = await Promise.all([
      Payment.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Payment.countDocuments(query),
      Payment.aggregate([
        { $match: { payerId: { $in: customerUsers.map((u) => u._id) } } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            amountPaise: { $sum: '$amountPaise' },
          },
        },
      ]),
    ]);

    const orderIds = [...new Set(payments.map((p) => p.orderId))];
    const orders = orderIds.length ? await Order.find({ _id: { $in: orderIds } }).select('_id orderNumber').lean() : [];
    const orderMap = new Map(orders.map((o) => [String(o._id), o]));
    const sensitive = canViewSensitive(req);

    const items = payments.map((p) => {
      const cust = customerMap.get(String(p.payerId));
      return {
        ...p,
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile || ''),
        customerCode: formatCustomerCode(p.payerId),
        orderNumber: orderMap.get(String(p.orderId))?.orderNumber || '—',
      };
    });

    const summary = {
      totalCollectedPaise: summaryAgg.find((s) => s._id === 'verified')?.amountPaise || 0,
      failedCount: summaryAgg.find((s) => s._id === 'failed')?.count || 0,
      failedPaise: summaryAgg.find((s) => s._id === 'failed')?.amountPaise || 0,
      pendingCount: (summaryAgg.find((s) => s._id === 'pending')?.count || 0) + (summaryAgg.find((s) => s._id === 'initiated')?.count || 0),
      refundedPaise: summaryAgg.find((s) => s._id === 'refunded')?.amountPaise || 0,
    };

    return ok(res, { items, total, page, limit, summary });
  })
);

// ---------------------------------------------------------------------------
// 7. CUSTOMER WALLET MANAGEMENT (IMMUTABLE LEDGER, ADJUSTMENTS & REVERSAL)
// ---------------------------------------------------------------------------
router.get(
  '/customer-wallets',
  requirePermission('customers.view_wallet'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const txType = (req.query.type as string)?.trim();

    const custQuery: Record<string, unknown> = { ...CUSTOMER_SCOPE };
    if (search) {
      const rx = escapeRegex(search);
      custQuery.$or = [{ fullName: { $regex: rx, $options: 'i' } }, { mobile: { $regex: rx, $options: 'i' } }];
    }

    const [customers, total] = await Promise.all([
      User.find(custQuery).select('_id fullName mobile status deliveryLocation').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(custQuery),
    ]);

    const ids = customers.map((c) => c._id);
    const [walletAgg, recentTxns] = await Promise.all([
      ids.length
        ? WalletTransaction.aggregate([
            { $match: { userId: { $in: ids }, status: { $ne: 'pending' } } },
            {
              $group: {
                _id: '$userId',
                credits: {
                  $sum: { $cond: [{ $in: ['$type', ['credit', 'refund', 'cashback', 'referral']] }, '$amountPaise', 0] },
                },
                debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amountPaise', 0] } },
                refundCredits: { $sum: { $cond: [{ $eq: ['$type', 'refund'] }, '$amountPaise', 0] } },
                cashbacks: {
                  $sum: { $cond: [{ $in: ['$type', ['cashback', 'referral']] }, '$amountPaise', 0] },
                },
                txnCount: { $sum: 1 },
                lastTxnAt: { $max: '$createdAt' },
              },
            },
          ])
        : [],
      WalletTransaction.find({
        ...(txType && txType !== 'all' ? { type: txType } : {}),
        ...(ids.length && search ? { userId: { $in: ids } } : {}),
      })
        .populate('userId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const aggMap = new Map(walletAgg.map((w) => [String(w._id), w]));
    const sensitive = canViewSensitive(req);

    const wallets = customers.map((c) => {
      const a = aggMap.get(String(c._id));
      const credits = Number(a?.credits || 0);
      const debits = Number(a?.debits || 0);
      return {
        customerId: c._id,
        customerCode: formatCustomerCode(c._id),
        fullName: c.fullName,
        mobile: sensitive ? c.mobile : maskMobile(c.mobile),
        city: c.deliveryLocation?.city || '—',
        status: c.status,
        balancePaise: Math.max(0, credits - debits),
        totalCreditedPaise: credits,
        totalDebitedPaise: debits,
        refundCreditsPaise: a?.refundCredits || 0,
        cashbackPaise: a?.cashbacks || 0,
        transactionCount: a?.txnCount || 0,
        lastTransactionAt: a?.lastTxnAt || null,
      };
    });

    const sanitizedTxns = recentTxns.map((t) => {
      const u = t.userId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      return {
        ...t,
        customerId: u?._id || t.userId,
        customerName: u?.fullName || 'Customer',
        customerMobile: sensitive ? u?.mobile || '' : maskMobile(u?.mobile || ''),
      };
    });

    return ok(res, { wallets, transactions: sanitizedTxns, total, page, limit });
  })
);

router.post(
  '/customer-wallets/:userId/adjust',
  requirePermission('customers.manage_wallet'),
  validate(
    z.object({
      type: z.enum(['credit', 'debit', 'refund', 'cashback']),
      amountPaise: z.number().int().min(100).max(50000000),
      reason: z.string().min(3).max(400),
      referenceNote: z.string().max(200).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.params.userId);
    if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

    const wallet = await buildWalletSummary(user._id);
    const { type, amountPaise, reason, referenceNote } = req.body;
    const balanceBefore = wallet.balancePaise;

    if (type === 'debit' && balanceBefore < amountPaise) {
      throw new AppError(400, `Insufficient customer wallet balance (Available: ₹${(balanceBefore / 100).toFixed(2)})`, 'INSUFFICIENT_WALLET_BALANCE');
    }

    const balanceAfter = type === 'debit' ? balanceBefore - amountPaise : balanceBefore + amountPaise;
    const txn = await WalletTransaction.create({
      userId: user._id,
      type,
      amountPaise,
      balanceBeforePaise: balanceBefore,
      balanceAfterPaise: balanceAfter,
      reference: generateRef('WAL'),
      description: referenceNote ? `${reason} (${referenceNote})` : reason,
      reason,
      status: 'completed',
      isReversal: false,
      createdBy: req.user!._id,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `CUSTOMER_WALLET_${type.toUpperCase()}`,
      resourceType: 'WalletTransaction',
      resourceId: String(txn._id),
      details: {
        customerId: String(user._id),
        type,
        amountPaise,
        balanceBeforePaise: balanceBefore,
        balanceAfterPaise: balanceAfter,
        reason,
      },
      req,
    });

    await notificationService.dispatch({
      userId: user._id,
      event: 'WALLET_ADJUSTED',
      title: type === 'debit' ? 'Wallet Debited' : 'Wallet Credited',
      titleHi: type === 'debit' ? 'वॉलेट से राशि कटी' : 'वॉलेट में राशि जोड़ी गई',
      message: `₹${(amountPaise / 100).toFixed(2)} ${type === 'debit' ? 'debited from' : 'credited to'} your RashanHub Wallet. Reason: ${reason}`,
      messageHi: `आपके राशनहब वॉलेट में ₹${(amountPaise / 100).toFixed(2)} ${type === 'debit' ? 'कटे हैं' : 'जोड़े गए हैं'}। कारण: ${reason}`,
    });

    return ok(res, { transaction: txn, balancePaise: balanceAfter }, 'Wallet transaction recorded', 201);
  })
);

router.post(
  '/customer-wallets/transactions/:txId/reverse',
  requirePermission('customers.manage_wallet'),
  validate(z.object({ reason: z.string().min(3).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const orig = await WalletTransaction.findById(req.params.txId);
    if (!orig) throw new AppError(404, 'Wallet transaction not found', 'NOT_FOUND');
    if (orig.isReversal) throw new AppError(400, 'Cannot reverse a reversal transaction', 'INVALID_REVERSAL');
    if (orig.status === 'reversed') {
      throw new AppError(409, 'This wallet transaction has already been reversed', 'ALREADY_REVERSED');
    }
    const existingRev = await WalletTransaction.findOne({ reversedTransactionId: orig._id });
    if (existingRev) {
      throw new AppError(409, 'Duplicate reversal is not permitted', 'ALREADY_REVERSED');
    }

    const wallet = await buildWalletSummary(orig.userId);
    const reverseType: 'credit' | 'debit' = orig.type === 'debit' ? 'credit' : 'debit';
    if (reverseType === 'debit' && wallet.balancePaise < orig.amountPaise) {
      throw new AppError(400, 'Customer wallet balance is lower than reversal debit amount', 'INSUFFICIENT_WALLET_BALANCE');
    }

    const balanceBefore = wallet.balancePaise;
    const balanceAfter = reverseType === 'debit' ? balanceBefore - orig.amountPaise : balanceBefore + orig.amountPaise;

    orig.status = 'reversed';
    await orig.save();

    const reversalTxn = await WalletTransaction.create({
      userId: orig.userId,
      type: reverseType,
      amountPaise: orig.amountPaise,
      balanceBeforePaise: balanceBefore,
      balanceAfterPaise: balanceAfter,
      reference: generateRef('WREV'),
      description: `Reversal of ${orig.reference}: ${req.body.reason}`,
      reason: req.body.reason,
      status: 'completed',
      isReversal: true,
      reversedTransactionId: orig._id,
      createdBy: req.user!._id,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CUSTOMER_WALLET_TXN_REVERSED',
      resourceType: 'WalletTransaction',
      resourceId: String(orig._id),
      details: {
        reversalId: String(reversalTxn._id),
        customerId: String(orig.userId),
        amountPaise: orig.amountPaise,
        balanceBeforePaise: balanceBefore,
        balanceAfterPaise: balanceAfter,
        reason: req.body.reason,
      },
      req,
    });

    return ok(res, { original: orig, reversal: reversalTxn, balancePaise: balanceAfter }, 'Wallet transaction reversed');
  })
);

// ---------------------------------------------------------------------------
// 8. CUSTOMER CREDIT OVERVIEW (SEPARATE RETAILER KHATA VS REGULATED LENDER CREDIT)
// ---------------------------------------------------------------------------
router.get(
  '/customer-credits',
  requirePermission('customers.view_credit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const search = (req.query.search as string)?.trim().toLowerCase();
    const customerUsers = await User.find(CUSTOMER_SCOPE).select('_id fullName mobile deliveryLocation').lean();
    const custIds = customerUsers.map((c) => c._id);

    const [shopAccounts, lenderApps] = await Promise.all([
      ShopkeeperCreditAccount.find({ customerId: { $in: custIds } })
        .populate('customerId', 'fullName mobile deliveryLocation')
        .populate('shopId', 'name city pincode')
        .sort({ outstandingPaise: -1 })
        .lean(),
      LenderApplication.find({ applicantId: { $in: custIds } })
        .populate('applicantId', 'fullName mobile deliveryLocation')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const sensitive = canViewSensitive(req);
    const now = new Date();

    let retailerCredits = shopAccounts.map((a) => {
      const cust = a.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const shop = a.shopId as unknown as { _id?: Types.ObjectId; name?: string; city?: string } | null;
      const overdue = Boolean(a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now);
      return {
        ...a,
        customerId: cust?._id || a.customerId,
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile || ''),
        customerCode: formatCustomerCode(cust?._id || a.customerId),
        shopName: shop?.name || 'Kirana Shop',
        shopCity: shop?.city || '',
        availableCreditPaise: Math.max(0, Number(a.creditLimitPaise || 0) - Number(a.outstandingPaise || 0)),
        isOverdue: overdue,
      };
    });

    let lenderCredits = lenderApps.map((l) => {
      const appUser = l.applicantId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      return {
        ...l,
        readOnly: true,
        customerId: appUser?._id || l.applicantId,
        customerName: appUser?.fullName || 'Applicant',
        customerMobile: sensitive ? appUser?.mobile || '' : maskMobile(appUser?.mobile || ''),
        customerCode: formatCustomerCode(appUser?._id || l.applicantId),
      };
    });

    if (search) {
      retailerCredits = retailerCredits.filter(
        (r) =>
          r.customerName.toLowerCase().includes(search) ||
          r.shopName.toLowerCase().includes(search) ||
          r.customerCode.toLowerCase().includes(search)
      );
      lenderCredits = lenderCredits.filter(
        (l) =>
          l.customerName.toLowerCase().includes(search) ||
          l.applicationNumber.toLowerCase().includes(search) ||
          l.lenderCode.toLowerCase().includes(search)
      );
    }

    return ok(res, {
      summary: {
        retailerCreditAccounts: retailerCredits.length,
        retailerTotalLimitPaise: retailerCredits.reduce((s, r) => s + Number(r.creditLimitPaise || 0), 0),
        retailerTotalOutstandingPaise: retailerCredits.reduce((s, r) => s + Number(r.outstandingPaise || 0), 0),
        retailerOverdueCount: retailerCredits.filter((r) => r.isOverdue).length,
        lenderApplicationsCount: lenderCredits.length,
        lenderTotalApprovedLimitPaise: lenderCredits.reduce((s, l) => s + Number(l.approvedLimitPaise || 0), 0),
        lenderTotalOutstandingPaise: lenderCredits.reduce((s, l) => s + Number(l.outstandingPaise || 0), 0),
      },
      retailerCredits,
      lenderCredits,
      complianceNote:
        'Retailer Khata Credit and Regulated Lender Credit are maintained in strictly separate ledgers. Regulated Lender decisions, KFS agreements, and disbursements are read-only for Admin.',
    });
  })
);

// ---------------------------------------------------------------------------
// 9. CUSTOMER COMPLAINTS & SUPPORT TICKETS
// ---------------------------------------------------------------------------
router.get(
  '/customer-complaints/staff-options',
  requirePermission('customers.view_complaints'),
  asyncHandler(async (_req, res) => {
    const assignments = await AdminStaffAssignment.find({ isActive: true }).populate('userId', 'fullName mobile activeRole').lean();
    const admins = await User.find({ activeRole: { $in: ['admin', 'super_admin'] }, status: 'active' })
      .select('_id fullName activeRole')
      .lean();
    const seen = new Set<string>();
    const options: Array<{ _id: string; fullName: string; roleCode: string }> = [];
    for (const a of assignments) {
      const u = a.userId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
      if (u?._id && !seen.has(String(u._id))) {
        seen.add(String(u._id));
        options.push({ _id: String(u._id), fullName: u.fullName || 'Staff', roleCode: a.staffRoleCode });
      }
    }
    for (const u of admins) {
      if (!seen.has(String(u._id))) {
        seen.add(String(u._id));
        options.push({ _id: String(u._id), fullName: u.fullName, roleCode: u.activeRole });
      }
    }
    return ok(res, options);
  })
);

router.get(
  '/customer-complaints',
  requirePermission('customers.view_complaints'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const search = (req.query.search as string)?.trim();
    const status = (req.query.status as string)?.trim();
    const priority = (req.query.priority as string)?.trim();
    const category = (req.query.category as string)?.trim();

    const customerUsers = await User.find(CUSTOMER_SCOPE).select('_id fullName mobile email').lean();
    const customerMap = new Map(customerUsers.map((u) => [String(u._id), u]));

    const query: Record<string, unknown> = {
      $or: [{ ticketType: 'customer' }, { userId: { $in: customerUsers.map((u) => u._id) } }],
    };
    if (status && status !== 'all') query.status = status;
    if (priority && priority !== 'all') query.priority = priority;
    if (category && category !== 'all') query.category = category;
    if (search) {
      const rx = escapeRegex(search);
      const matchingUsers = customerUsers
        .filter((u) => u.fullName?.toLowerCase().includes(search.toLowerCase()) || u.mobile?.includes(search))
        .map((u) => u._id);
      query.$and = [
        {
          $or: [
            { ticketNumber: { $regex: rx, $options: 'i' } },
            { subject: { $regex: rx, $options: 'i' } },
            { description: { $regex: rx, $options: 'i' } },
            ...(matchingUsers.length ? [{ userId: { $in: matchingUsers } }] : []),
          ],
        },
      ];
    }

    const [tickets, total] = await Promise.all([
      SupportTicket.find(query)
        .populate('assignedTo', 'fullName')
        .populate('orderId', 'orderNumber totalPaise status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SupportTicket.countDocuments(query),
    ]);

    const sensitive = canViewSensitive(req);
    const items = tickets.map((t) => {
      const cust = customerMap.get(String(t.userId));
      return {
        ...t,
        customerName: cust?.fullName || 'Customer',
        customerMobile: sensitive ? cust?.mobile || '' : maskMobile(cust?.mobile || ''),
        customerCode: formatCustomerCode(t.userId),
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

router.put(
  '/customer-complaints/:id',
  requirePermission('customers.manage_complaints'),
  validate(
    z.object({
      status: z
        .enum(['open', 'pending', 'under_review', 'assigned', 'in_progress', 'escalated', 'resolved', 'rejected', 'closed'])
        .optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      assignedTo: z.string().optional().nullable(),
      replyMessage: z.string().max(1500).optional(),
      internalNotes: z.string().max(1500).optional(),
      resolutionNotes: z.string().max(1500).optional(),
      escalatedReason: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) throw new AppError(404, 'Customer complaint ticket not found', 'NOT_FOUND');

    const prevStatus = ticket.status;
    if (req.body.priority) ticket.priority = req.body.priority;
    if (req.body.assignedTo !== undefined) {
      ticket.assignedTo = req.body.assignedTo ? new Types.ObjectId(req.body.assignedTo) : undefined;
      ticket.assignedAt = req.body.assignedTo ? new Date() : undefined;
      if (!req.body.status && req.body.assignedTo && ['open', 'pending'].includes(ticket.status)) {
        ticket.status = 'assigned';
      }
    }
    if (req.body.status) {
      ticket.status = req.body.status;
      if (req.body.status === 'escalated') {
        ticket.escalatedAt = new Date();
        ticket.escalatedReason = req.body.escalatedReason || req.body.internalNotes;
      }
      if (req.body.status === 'resolved' || req.body.status === 'closed') {
        ticket.resolvedAt = new Date();
      }
    }
    if (req.body.internalNotes !== undefined) {
      ticket.internalNotes = req.body.internalNotes;
      if (req.body.internalNotes.trim()) {
        ticket.conversationHistory = ticket.conversationHistory || [];
        ticket.conversationHistory.push({
          senderId: req.user!._id,
          senderName: req.user!.fullName,
          senderRole: req.adminStaffRoleCode || 'admin',
          message: req.body.internalNotes,
          isInternal: true,
          createdAt: new Date(),
        });
      }
    }
    if (req.body.resolutionNotes !== undefined) {
      ticket.resolutionNotes = req.body.resolutionNotes;
    }
    if (req.body.replyMessage?.trim()) {
      ticket.conversationHistory = ticket.conversationHistory || [];
      ticket.conversationHistory.push({
        senderId: req.user!._id,
        senderName: req.user!.fullName,
        senderRole: req.adminStaffRoleCode || 'admin',
        message: req.body.replyMessage,
        isInternal: false,
        createdAt: new Date(),
      });
    }
    if (ticket.status !== prevStatus) {
      ticket.statusHistory = ticket.statusHistory || [];
      ticket.statusHistory.push({
        previousStatus: prevStatus,
        newStatus: ticket.status,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        notes: req.body.resolutionNotes || req.body.escalatedReason || req.body.replyMessage,
        timestamp: new Date(),
      });
    }

    await ticket.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CUSTOMER_COMPLAINT_UPDATED',
      resourceType: 'SupportTicket',
      resourceId: String(ticket._id),
      details: { previousStatus: prevStatus, newStatus: ticket.status, assignedTo: ticket.assignedTo, priority: ticket.priority },
      req,
    });

    if (req.body.replyMessage?.trim() || ticket.status !== prevStatus) {
      await notificationService.dispatch({
        userId: ticket.userId,
        event: 'SUPPORT_TICKET_UPDATED',
        title: `Ticket ${ticket.ticketNumber} Updated`,
        titleHi: `शिकायत टिकट ${ticket.ticketNumber} अपडेट हुआ`,
        message: req.body.replyMessage?.trim()
          ? `Support reply (${ticket.status}): ${req.body.replyMessage}`
          : `Your complaint status is now ${ticket.status}.${req.body.resolutionNotes ? ` Note: ${req.body.resolutionNotes}` : ''}`,
        messageHi: req.body.replyMessage?.trim()
          ? `सहायता उत्तर (${ticket.status}): ${req.body.replyMessage}`
          : `आपकी शिकायत की स्थिति अब ${ticket.status} है।${req.body.resolutionNotes ? ` नोट: ${req.body.resolutionNotes}` : ''}`,
      });
    }

    const updated = await SupportTicket.findById(ticket._id)
      .populate('assignedTo', 'fullName')
      .populate('orderId', 'orderNumber totalPaise status')
      .lean();
    return ok(res, updated, 'Complaint updated successfully');
  })
);

export default router;
