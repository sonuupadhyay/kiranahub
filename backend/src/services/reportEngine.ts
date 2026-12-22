import fs from 'fs/promises';
import path from 'path';
import { Types } from 'mongoose';
import { Shop, Wholesaler, WholesalerWarehouse } from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { CommissionReversal, CommissionTransaction } from '../models/CommissionManagement.js';
import {
  LenderApplication,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
} from '../models/Finance.js';
import { TaxRecord } from '../models/FinanceAccounting.js';
import { Order } from '../models/Orders.js';
import {
  CustomReportTemplate,
  ReportAuditLog,
  ReportExportJob,
  ReportGlobalSettings,
  ScheduledReport,
} from '../models/ReportManagement.js';
import { Address, User, UserRole } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../utils/reportExporters.js';
import { internalEventBus, publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

export interface ReportFilters {
  from?: Date;
  to?: Date;
  range?: string;
  granularity?: 'daily' | 'weekly' | 'monthly';
  city?: string;
  pincode?: string;
  userId?: string;
  orderStatus?: string;
  paymentStatus?: string;
  channel?: 'all' | 'b2c' | 'b2b';
  paymentMethod?: string;
  categoryId?: string;
  productId?: string;
  commissionStatus?: string;
  payoutStatus?: string;
  creditStatus?: string;
  refundStatus?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ReportColumnDef {
  key: string;
  label: string;
  labelHi: string;
  type?: 'text' | 'currency_paise' | 'number' | 'date' | 'status';
}

const REPORTS_STORAGE_DIR = path.resolve(process.cwd(), 'private_reports');

// Short in-memory summary cache invalidated immediately on relevant domain mutations
const dashboardCache = new Map<string, { expiresAt: number; payload: unknown }>();
const INVALIDATING_EVENTS = [
  'ORDER_CREATED',
  'ORDER_ACCEPTED',
  'ORDER_REJECTED',
  'ORDER_DISPATCHED',
  'ORDER_DELIVERED',
  'ORDER_CANCELLED',
  'PAYMENT_VERIFIED',
  'PAYMENT_FAILED',
  'REFUND_COMPLETED',
  'SETTLEMENT_COMPLETED',
  'COMMISSION_RECOGNIZED',
  'COMMISSION_REVERSED',
  'CREDIT_GRANTED',
  'CREDIT_REPAID',
  'STOCK_UPDATED',
  'USER_REGISTERED',
  'PAYOUT_UPDATED',
  'FINANCE_JOURNAL_POSTED',
];
for (const ev of INVALIDATING_EVENTS) {
  internalEventBus.on(ev, () => dashboardCache.clear());
}

export function clearReportCache() {
  dashboardCache.clear();
}

export async function getOrCreateReportSettings() {
  let s = await ReportGlobalSettings.findOne({ key: 'default' });
  if (!s) {
    try {
      s = await ReportGlobalSettings.create({ key: 'default' });
    } catch {
      s = await ReportGlobalSettings.findOne({ key: 'default' });
    }
  }
  return s!;
}

export function parseReportFilters(query: Record<string, unknown>): ReportFilters {
  const range = String(query.range || 'all');
  const now = new Date();
  let from: Date | undefined;
  let to: Date | undefined;

  if (query.from) {
    const d = new Date(String(query.from));
    if (Number.isNaN(d.getTime())) throw new AppError(400, 'Invalid start date filter', 'INVALID_DATE_RANGE');
    from = d;
  }
  if (query.to) {
    const d = new Date(String(query.to));
    if (Number.isNaN(d.getTime())) throw new AppError(400, 'Invalid end date filter', 'INVALID_DATE_RANGE');
    if (String(query.to).length <= 10) d.setUTCHours(23, 59, 59, 999);
    to = d;
  }

  if (!from && !to && range !== 'all') {
    to = now;
    if (range === 'today') {
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    } else if (range === '7d') {
      from = new Date(now.getTime() - 7 * 86400000);
    } else if (range === '30d') {
      from = new Date(now.getTime() - 30 * 86400000);
    } else if (range === '90d') {
      from = new Date(now.getTime() - 90 * 86400000);
    } else if (range === 'this_month') {
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    }
  }

  if (from && to && from.getTime() > to.getTime()) {
    throw new AppError(400, 'Start date cannot be after end date', 'INVALID_DATE_RANGE');
  }

  const gran = String(query.granularity || 'daily');
  const granularity: 'daily' | 'weekly' | 'monthly' = gran === 'weekly' || gran === 'monthly' ? gran : 'daily';

  const clean = (k: unknown) => {
    const s = String(k || '').trim();
    return s && s !== 'all' ? s : undefined;
  };

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));

  return {
    from,
    to,
    range,
    granularity,
    city: clean(query.city),
    pincode: clean(query.pincode),
    userId: clean(query.userId),
    orderStatus: clean(query.orderStatus),
    paymentStatus: clean(query.paymentStatus),
    channel: (query.channel === 'b2c' || query.channel === 'b2b' ? query.channel : 'all') as 'all' | 'b2c' | 'b2b',
    paymentMethod: clean(query.paymentMethod),
    categoryId: clean(query.categoryId),
    productId: clean(query.productId),
    commissionStatus: clean(query.commissionStatus),
    payoutStatus: clean(query.payoutStatus),
    creditStatus: clean(query.creditStatus),
    refundStatus: clean(query.refundStatus),
    search: clean(query.search),
    page,
    limit,
  };
}

function createdAtMatch(from?: Date, to?: Date) {
  if (!from && !to) return undefined;
  const q: Record<string, Date> = {};
  if (from) q.$gte = from;
  if (to) q.$lte = to;
  return q;
}

function bucketDate(dateInput: Date | string, gran: 'daily' | 'weekly' | 'monthly'): string {
  const d = new Date(dateInput);
  if (gran === 'monthly') return d.toISOString().slice(0, 7);
  if (gran === 'weekly') {
    const copy = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const day = copy.getUTCDay() || 7;
    copy.setUTCDate(copy.getUTCDate() - day + 1);
    return copy.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

function calcPct(cur: number, prev: number | null): number | null {
  if (prev === null) return null;
  if (prev === 0) return cur > 0 ? 100 : null;
  return Number((((cur - prev) / prev) * 100).toFixed(1));
}

function maskEmail(email?: string): string {
  if (!email) return '—';
  const [u, d] = email.split('@');
  if (!d) return '***';
  return `${u.slice(0, 2)}***@${d}`;
}

function maskMobile(mobile?: string): string {
  const m = String(mobile || '');
  if (m.length < 4) return '****';
  return `******${m.slice(-4)}`;
}

function ageingBucket(dueDate?: Date | string, outstandingPaise = 0): string {
  if (!outstandingPaise || outstandingPaise <= 0) return 'Not Due';
  if (!dueDate) return 'Not Due';
  const diffDays = Math.floor((Date.now() - new Date(dueDate).getTime()) / 86400000);
  if (diffDays <= 0) return 'Not Due';
  if (diffDays <= 30) return '1-30 Days';
  if (diffDays <= 60) return '31-60 Days';
  if (diffDays <= 90) return '61-90 Days';
  return 'Above 90 Days';
}

export async function getReportsFilterMetadata() {
  const [citiesRaw, shops, wholesalers, categories, customerRoles] = await Promise.all([
    Shop.distinct('city'),
    Shop.find().select('name city pincode').limit(100).lean(),
    Wholesaler.find().select('companyName businessName city pincode').limit(100).lean(),
    Category.find({ isActive: true }).select('name').limit(100).lean(),
    UserRole.find({ role: 'customer' }).select('userId').limit(150).lean(),
  ]);

  const wsCities = await Wholesaler.distinct('city');
  const cities = Array.from(new Set([...(citiesRaw || []), ...(wsCities || [])].filter(Boolean))).sort();
  const pincodes = Array.from(
    new Set([...shops.map((s) => s.pincode), ...wholesalers.map((w) => w.pincode)].filter(Boolean))
  ).sort();
  const custIds = customerRoles.map((r) => r.userId);
  const users = custIds.length
    ? await User.find({ _id: { $in: custIds } }).select('fullName mobile').limit(100).lean()
    : [];

  return {
    cities,
    pincodes,
    categories: categories.map((c) => ({ _id: String(c._id), name: c.name })),
    retailers: shops.map((s) => ({ _id: String(s._id), name: s.name, city: s.city })),
    wholesalers: wholesalers.map((w) => ({ _id: String(w._id), name: w.companyName || w.businessName || 'Wholesaler', city: w.city })),
    users: users.map((u) => ({ _id: String(u._id), fullName: u.fullName, mobile: u.mobile })),
  };
}

export async function getReportsDashboardData(filters: ReportFilters, forceRefresh = false) {
  const settings = await getOrCreateReportSettings();
  const cacheKey = JSON.stringify(filters);
  if (!forceRefresh && settings.enableDashboardCache) {
    const hit = dashboardCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.payload;
  }

  const df = createdAtMatch(filters.from, filters.to);
  const gran = filters.granularity || 'daily';

  // Previous equivalent window when from & to are specified
  let prevDf: Record<string, Date> | undefined;
  if (filters.from) {
    const toDate = filters.to || new Date();
    const spanMs = Math.max(86400000, toDate.getTime() - filters.from.getTime());
    prevDf = { $gte: new Date(filters.from.getTime() - spanMs), $lte: new Date(filters.from.getTime() - 1) };
  }

  const orderQuery: Record<string, unknown> = {};
  if (df) orderQuery.createdAt = df;
  if (filters.channel && filters.channel !== 'all') orderQuery.orderType = filters.channel;
  if (filters.city) orderQuery['deliveryAddress.city'] = { $regex: `^${filters.city}$`, $options: 'i' };
  if (filters.pincode) orderQuery['deliveryAddress.pincode'] = filters.pincode;
  if (filters.userId && Types.ObjectId.isValid(filters.userId)) {
    orderQuery.$or = [{ buyerId: new Types.ObjectId(filters.userId) }, { sellerId: new Types.ObjectId(filters.userId) }];
  }
  if (filters.orderStatus) orderQuery.status = filters.orderStatus;
  if (filters.paymentStatus) orderQuery.paymentStatus = filters.paymentStatus;
  if (filters.paymentMethod) orderQuery.paymentMode = filters.paymentMethod;

  const custUserIds = await UserRole.distinct('userId', { role: 'customer' });

  const [
    totalCustomers,
    newCustInWin,
    newCustPrev,
    totalRetailers,
    totalWholesalers,
    orders,
    prevOrders,
    payments,
    refunds,
    settlements,
    commissions,
    reversals,
    inventories,
    crAccts,
    rwAccts,
    lndApps,
    customersList,
  ] = await Promise.all([
    User.countDocuments({ _id: { $in: custUserIds } }),
    User.countDocuments({ _id: { $in: custUserIds }, ...(df ? { createdAt: df } : {}) }),
    prevDf ? User.countDocuments({ _id: { $in: custUserIds }, createdAt: prevDf }) : Promise.resolve(null),
    Shop.countDocuments(filters.city ? { city: { $regex: `^${filters.city}$`, $options: 'i' } } : {}),
    Wholesaler.countDocuments(filters.city ? { city: { $regex: `^${filters.city}$`, $options: 'i' } } : {}),
    Order.find(orderQuery).lean(),
    prevDf ? Order.find({ ...orderQuery, createdAt: prevDf }).select('totalPaise orderType status platformFeePaise').lean() : Promise.resolve(null),
    Payment.find(df ? { createdAt: df } : {}).lean(),
    Refund.find(df ? { createdAt: df } : {}).lean(),
    Settlement.find(df ? { createdAt: df } : {}).lean(),
    CommissionTransaction.find(df ? { createdAt: df } : {}).lean(),
    CommissionReversal.find(df ? { createdAt: df } : {}).lean(),
    Inventory.find().populate('productId', 'sellingPricePaise costPricePaise name').lean(),
    ShopkeeperCreditAccount.find().lean(),
    SupplierCreditAccount.find().lean(),
    LenderApplication.find().lean(),
    User.find({ _id: { $in: custUserIds }, ...(df ? { createdAt: df } : {}) }).select('createdAt').lean(),
  ]);

  const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const b2cOrders = orders.filter((o) => o.orderType === 'b2c');
  const b2bOrders = orders.filter((o) => o.orderType === 'b2b');

  const gmvPaise = validOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
  const netSalesPaise = validOrders.reduce((s, o) => s + Math.max(0, (o.subtotalPaise || 0) - (o.discountPaise || 0)), 0);

  const commRecognized = commissions
    .filter((c) => ['earned', 'settled', 'eligible', 'partially_reversed'].includes(c.status))
    .reduce((s, c) => s + (c.netCommissionPaise || 0), 0);
  const totalCommissionPaise = commRecognized > 0 ? commRecognized : validOrders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
  const deliveryFeesPaise = validOrders.reduce((s, o) => s + (o.deliveryFeePaise || 0), 0);
  const grossPlatformRevenuePaise = totalCommissionPaise + deliveryFeesPaise;

  const verifiedPaymentsPaise = payments.filter((p) => p.status === 'verified' || p.status === 'refunded').reduce((s, p) => s + (p.amountPaise || 0), 0);
  const totalRefundsPaise = refunds.filter((r) => ['processed', 'successful'].includes(r.status)).reduce((s, r) => s + (r.amountPaise || 0), 0);
  const retPayoutsPaise = settlements.filter((s) => s.sellerType === 'shop' && ['settled', 'reconciled'].includes(s.status)).reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
  const wsPayoutsPaise = settlements.filter((s) => s.sellerType === 'wholesaler' && ['settled', 'reconciled'].includes(s.status)).reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);

  const crOut = crAccts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
  const rwOut = rwAccts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
  const lndOut = lndApps.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
  const outstandingCreditPaise = crOut + rwOut + lndOut;

  const totalInventoryValuePaise = inventories.reduce((s, inv) => {
    const prod = inv.productId as unknown as { sellingPricePaise?: number; costPricePaise?: number } | null;
    const unitPrice = prod?.sellingPricePaise || prod?.costPricePaise || 0;
    return s + (inv.availableStock || 0) * unitPrice;
  }, 0);

  const prevValidOrders = prevOrders ? prevOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status)) : null;
  const prevGmv = prevValidOrders && prevValidOrders.length > 0 ? prevValidOrders.reduce((s, o) => s + (o.totalPaise || 0), 0) : null;
  const prevOrdCount = prevOrders && prevOrders.length > 0 ? prevOrders.length : null;

  // Dynamic Chart Aggregations
  const trendMap = new Map<
    string,
    { bucket: string; b2cSalesPaise: number; b2bSalesPaise: number; totalGmvPaise: number; ordersCount: number; revenuePaise: number; commissionPaise: number; refundsPaise: number; registrations: number }
  >();
  const ensureBucket = (b: string) => {
    if (!trendMap.has(b)) {
      trendMap.set(b, { bucket: b, b2cSalesPaise: 0, b2bSalesPaise: 0, totalGmvPaise: 0, ordersCount: 0, revenuePaise: 0, commissionPaise: 0, refundsPaise: 0, registrations: 0 });
    }
    return trendMap.get(b)!;
  };

  const geoMap = new Map<string, { city: string; pincode: string; orders: number; salesPaise: number }>();
  const retailerPerfMap = new Map<string, number>();
  const wholesalerPerfMap = new Map<string, number>();

  for (const o of validOrders) {
    const b = bucketDate((o as any).createdAt || new Date(), gran);
    const row = ensureBucket(b);
    row.ordersCount += 1;
    row.totalGmvPaise += o.totalPaise || 0;
    if (o.orderType === 'b2b') {
      row.b2bSalesPaise += o.totalPaise || 0;
      wholesalerPerfMap.set(String(o.sellerId), (wholesalerPerfMap.get(String(o.sellerId)) || 0) + (o.totalPaise || 0));
    } else {
      row.b2cSalesPaise += o.totalPaise || 0;
      retailerPerfMap.set(String(o.sellerId), (retailerPerfMap.get(String(o.sellerId)) || 0) + (o.totalPaise || 0));
    }
    row.revenuePaise += (o.platformFeePaise || 0) + (o.deliveryFeePaise || 0);
    row.commissionPaise += o.platformFeePaise || 0;

    const city = o.deliveryAddress?.city || 'Other';
    const pin = o.deliveryAddress?.pincode || '000000';
    const gk = `${city}:${pin}`;
    const g = geoMap.get(gk) || { city, pincode: pin, orders: 0, salesPaise: 0 };
    g.orders += 1;
    g.salesPaise += o.totalPaise || 0;
    geoMap.set(gk, g);
  }

  for (const r of refunds.filter((x) => ['processed', 'successful'].includes(x.status))) {
    const b = bucketDate((r as any).createdAt || new Date(), gran);
    ensureBucket(b).refundsPaise += r.amountPaise || 0;
  }
  for (const c of customersList) {
    const b = bucketDate((c as any).createdAt || new Date(), gran);
    ensureBucket(b).registrations += 1;
  }

  const modeCounts = new Map<string, { mode: string; count: number; amountPaise: number }>();
  for (const p of payments) {
    const cur = modeCounts.get(p.mode) || { mode: p.mode, count: 0, amountPaise: 0 };
    cur.count += 1;
    cur.amountPaise += p.amountPaise || 0;
    modeCounts.set(p.mode, cur);
  }

  const [shopDocs, wsDocs] = await Promise.all([
    Shop.find({ _id: { $in: Array.from(retailerPerfMap.keys()) } }).select('name').lean(),
    Wholesaler.find({ _id: { $in: Array.from(wholesalerPerfMap.keys()) } }).select('companyName businessName').lean(),
  ]);
  const shopNameMap = new Map(shopDocs.map((s) => [String(s._id), s.name]));
  const wsNameMap = new Map(wsDocs.map((w) => [String(w._id), w.companyName || w.businessName || 'Wholesaler']));

  const payload = {
    lastUpdated: new Date().toISOString(),
    dateRange: {
      from: filters.from?.toISOString() || null,
      to: filters.to?.toISOString() || null,
      range: filters.range || 'all',
    },
    kpis: {
      totalCustomers: { value: totalCustomers, prevValue: null, pctChange: null },
      newCustomerRegistrations: { value: newCustInWin, prevValue: newCustPrev && newCustPrev > 0 ? newCustPrev : null, pctChange: calcPct(newCustInWin, newCustPrev && newCustPrev > 0 ? newCustPrev : null) },
      totalRetailers: { value: totalRetailers, prevValue: null, pctChange: null },
      totalWholesalers: { value: totalWholesalers, prevValue: null, pctChange: null },
      totalB2cOrders: { value: b2cOrders.length, prevValue: prevOrdCount, pctChange: calcPct(b2cOrders.length, prevOrdCount) },
      totalB2bOrders: { value: b2bOrders.length, prevValue: null, pctChange: null },
      totalSalesPaise: { value: netSalesPaise, prevValue: prevGmv, pctChange: calcPct(netSalesPaise, prevGmv) },
      grossMerchandiseValuePaise: { value: gmvPaise, prevValue: prevGmv, pctChange: calcPct(gmvPaise, prevGmv) },
      grossPlatformRevenuePaise: { value: grossPlatformRevenuePaise, prevValue: null, pctChange: null },
      totalCommissionPaise: { value: totalCommissionPaise, prevValue: null, pctChange: null },
      totalPaymentsPaise: { value: verifiedPaymentsPaise, prevValue: null, pctChange: null },
      totalRefundsPaise: { value: totalRefundsPaise, prevValue: null, pctChange: null },
      totalRetailerPayoutsPaise: { value: retPayoutsPaise, prevValue: null, pctChange: null },
      totalWholesalerPayoutsPaise: { value: wsPayoutsPaise, prevValue: null, pctChange: null },
      outstandingCreditPaise: {
        value: outstandingCreditPaise,
        breakdown: { customerRetailerPaise: crOut, retailerWholesalerPaise: rwOut, thirdPartyLenderPaise: lndOut },
        prevValue: null,
        pctChange: null,
      },
      totalInventoryValuePaise: { value: totalInventoryValuePaise, prevValue: null, pctChange: null },
    },
    charts: {
      series: Array.from(trendMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)),
      paymentMethodDistribution: Array.from(modeCounts.values()),
      geographicSales: Array.from(geoMap.values()).sort((a, b) => b.salesPaise - a.salesPaise).slice(0, 12),
      retailerPerformance: Array.from(retailerPerfMap.entries())
        .map(([id, salesPaise]) => ({ id, name: shopNameMap.get(id) || 'Retailer', salesPaise }))
        .sort((a, b) => b.salesPaise - a.salesPaise)
        .slice(0, 8),
      wholesalerPerformance: Array.from(wholesalerPerfMap.entries())
        .map(([id, salesPaise]) => ({ id, name: wsNameMap.get(id) || 'Wholesaler', salesPaise }))
        .sort((a, b) => b.salesPaise - a.salesPaise)
        .slice(0, 8),
      creditExposureSplit: [
        { system: 'Customer-Retailer', limitPaise: crAccts.reduce((s, a) => s + a.creditLimitPaise, 0), outstandingPaise: crOut },
        { system: 'Retailer-Wholesaler', limitPaise: rwAccts.reduce((s, a) => s + a.creditLimitPaise, 0), outstandingPaise: rwOut },
        { system: 'Third-Party Lender', limitPaise: lndApps.reduce((s, a) => s + (a.approvedLimitPaise || 0), 0), outstandingPaise: lndOut },
      ],
    },
    reconciliationNote: `Commissions & revenue reconciled against ${commissions.length} CommissionTransaction entries and ${reversals.length} reversals.`,
  };

  if (settings.enableDashboardCache) {
    dashboardCache.set(cacheKey, { expiresAt: Date.now() + (settings.cacheTtlSeconds || 20) * 1000, payload });
  }
  return payload;
}

export async function generateDynamicReport(
  reportKey: string,
  filters: ReportFilters,
  options: { maskPii?: boolean; paginate?: boolean } = {}
): Promise<{
  reportKey: string;
  title: string;
  titleHi: string;
  category: string;
  columns: ReportColumnDef[];
  rows: Array<Record<string, unknown>>;
  summaryItems: Array<[string, string | number]>;
  total: number;
  page: number;
  limit: number;
  lastUpdated: string;
}> {
  const df = createdAtMatch(filters.from, filters.to);
  const maskPii = Boolean(options.maskPii);
  const page = filters.page || 1;
  const limit = filters.limit || 25;

  const orderFilter = (extra: Record<string, unknown> = {}) => {
    const q: Record<string, unknown> = { ...extra };
    if (df) q.createdAt = df;
    if (filters.channel && filters.channel !== 'all') q.orderType = filters.channel;
    if (filters.city) q['deliveryAddress.city'] = { $regex: `^${filters.city}$`, $options: 'i' };
    if (filters.pincode) q['deliveryAddress.pincode'] = filters.pincode;
    if (filters.orderStatus) q.status = filters.orderStatus;
    if (filters.paymentStatus) q.paymentStatus = filters.paymentStatus;
    if (filters.paymentMethod) q.paymentMode = filters.paymentMethod;
    if (filters.userId && Types.ObjectId.isValid(filters.userId)) {
      q.$or = [{ buyerId: new Types.ObjectId(filters.userId) }, { sellerId: new Types.ObjectId(filters.userId) }];
    }
    return q;
  };

  let title = reportKey;
  let titleHi = reportKey;
  let category = 'general';
  let columns: ReportColumnDef[] = [];
  let rows: Array<Record<string, unknown>> = [];
  let summaryItems: Array<[string, string | number]> = [];

  // =========================================================================
  // CUSTOMER REPORTS
  // =========================================================================
  if (reportKey === 'cust_registrations') {
    category = 'customer';
    title = 'Customer Registration Report';
    titleHi = 'ग्राहक पंजीकरण रिपोर्ट';
    columns = [
      { key: 'customerId', label: 'Customer ID', labelHi: 'ग्राहक ID' },
      { key: 'fullName', label: 'Full Name', labelHi: 'पूरा नाम' },
      { key: 'email', label: 'Email', labelHi: 'ईमेल' },
      { key: 'mobile', label: 'Mobile', labelHi: 'मोबाइल' },
      { key: 'city', label: 'City', labelHi: 'शहर' },
      { key: 'pincode', label: 'PIN Code', labelHi: 'पिन कोड' },
      { key: 'verificationStatus', label: 'Verified', labelHi: 'सत्यापित', type: 'status' },
      { key: 'status', label: 'Account Status', labelHi: 'खाता स्थिति', type: 'status' },
      { key: 'totalOrders', label: 'Total Orders', labelHi: 'कुल ऑर्डर', type: 'number' },
      { key: 'totalValuePaise', label: 'Purchase Value', labelHi: 'खरीद मूल्य', type: 'currency_paise' },
      { key: 'registeredAt', label: 'Registered On', labelHi: 'पंजीकरण तिथि', type: 'date' },
    ];
    const custIds = await UserRole.distinct('userId', { role: 'customer' });
    const [users, addrs, ords] = await Promise.all([
      User.find({ _id: { $in: custIds }, ...(df ? { createdAt: df } : {}) }).sort({ createdAt: -1 }).lean(),
      Address.find({ userId: { $in: custIds } }).lean(),
      Order.find({ buyerId: { $in: custIds }, status: { $nin: ['cancelled', 'rejected'] } }).select('buyerId totalPaise createdAt').lean(),
    ]);
    const addrMap = new Map(addrs.map((a) => [String(a.userId), a]));
    const ordStats = new Map<string, { count: number; totalPaise: number; last?: Date }>();
    for (const o of ords) {
      const k = String(o.buyerId);
      const cur = ordStats.get(k) || { count: 0, totalPaise: 0 };
      cur.count += 1;
      cur.totalPaise += o.totalPaise || 0;
      const dt = (o as any).createdAt;
      if (dt && (!cur.last || new Date(dt) > cur.last)) cur.last = new Date(dt);
      ordStats.set(k, cur);
    }
    rows = users
      .map((u) => {
        const ad = addrMap.get(String(u._id));
        const st = ordStats.get(String(u._id)) || { count: 0, totalPaise: 0 };
        return {
          customerId: String(u._id),
          fullName: u.fullName,
          email: maskPii ? maskEmail(u.email) : u.email || '—',
          mobile: maskPii ? maskMobile(u.mobile) : u.mobile,
          city: ad?.city || '—',
          pincode: ad?.pincode || '—',
          verificationStatus: u.verificationStatus || (u.status === 'active' ? 'verified' : 'pending'),
          status: u.status,
          totalOrders: st.count,
          totalValuePaise: st.totalPaise,
          registeredAt: (u as any).createdAt,
        };
      })
      .filter((r) => (!filters.city || String(r.city).toLowerCase() === filters.city.toLowerCase()) && (!filters.pincode || r.pincode === filters.pincode));

    summaryItems = [
      ['Total Customers Matching', rows.length],
      ['Verified Customers', rows.filter((r) => r.verificationStatus === 'verified').length],
      ['Active Accounts', rows.filter((r) => r.status === 'active').length],
    ];
  } else if (reportKey === 'cust_orders' || reportKey === 'ret_orders' || reportKey === 'order_analytics') {
    category = reportKey === 'ret_orders' ? 'retailer' : reportKey === 'order_analytics' ? 'orders' : 'customer';
    title = reportKey === 'ret_orders' ? 'Retailer Orders Report' : reportKey === 'order_analytics' ? 'Order Analytics Report' : 'Customer Orders Report';
    titleHi = reportKey === 'ret_orders' ? 'रिटेलर ऑर्डर रिपोर्ट' : reportKey === 'order_analytics' ? 'ऑर्डर एनालिटिक्स रिपोर्ट' : 'ग्राहक ऑर्डर रिपोर्ट';
    columns = [
      { key: 'orderNumber', label: 'Order ID', labelHi: 'ऑर्डर ID' },
      { key: 'channel', label: 'Channel', labelHi: 'चैनल' },
      { key: 'customerName', label: 'Customer', labelHi: 'ग्राहक' },
      { key: 'sellerName', label: 'Seller', labelHi: 'विक्रेता' },
      { key: 'city', label: 'City', labelHi: 'शहर' },
      { key: 'pincode', label: 'PIN', labelHi: 'पिन' },
      { key: 'itemCount', label: 'Qty / Items', labelHi: 'मात्रा', type: 'number' },
      { key: 'totalPaise', label: 'Order Value', labelHi: 'ऑर्डर मूल्य', type: 'currency_paise' },
      { key: 'paymentMode', label: 'Method', labelHi: 'माध्यम' },
      { key: 'paymentStatus', label: 'Payment', labelHi: 'भुगतान', type: 'status' },
      { key: 'status', label: 'Order Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'createdAt', label: 'Date', labelHi: 'तिथि', type: 'date' },
    ];
    const baseExtra = reportKey === 'ret_orders' ? { orderType: 'b2c' } : {};
    const ords = await Order.find(orderFilter(baseExtra)).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean();
    const shopIds = ords.filter((o) => o.sellerType === 'shop').map((o) => o.sellerId);
    const wsIds = ords.filter((o) => o.sellerType === 'wholesaler').map((o) => o.sellerId);
    const [shops, wss] = await Promise.all([
      shopIds.length ? Shop.find({ _id: { $in: shopIds } }).select('name').lean() : [],
      wsIds.length ? Wholesaler.find({ _id: { $in: wsIds } }).select('companyName businessName').lean() : [],
    ]);
    const sMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wMap = new Map(wss.map((w) => [String(w._id), w.companyName || w.businessName || 'Wholesaler']));

    rows = ords.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string } | null;
      return {
        orderNumber: o.orderNumber,
        channel: o.orderType.toUpperCase(),
        customerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Buyer',
        sellerName: o.sellerType === 'shop' ? sMap.get(String(o.sellerId)) || 'Retailer' : wMap.get(String(o.sellerId)) || 'Wholesaler',
        city: o.deliveryAddress?.city || '—',
        pincode: o.deliveryAddress?.pincode || '—',
        itemCount: (o.items || []).reduce((s, i) => s + (i.quantity || 0), 0),
        totalPaise: o.totalPaise,
        paymentMode: o.paymentMode,
        paymentStatus: o.paymentStatus,
        status: o.status,
        createdAt: (o as any).createdAt,
      };
    });
    const completed = ords.filter((o) => o.status === 'delivered').length;
    const cancelled = ords.filter((o) => o.status === 'cancelled').length;
    summaryItems = [
      ['Total Orders', rows.length],
      ['Delivered / Completed', completed],
      ['Cancelled', cancelled],
      ['Total Order Value (INR)', (ords.reduce((s, o) => s + o.totalPaise, 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'cust_sales') {
    category = 'customer';
    title = 'Customer Sales Report';
    titleHi = 'ग्राहक बिक्री रिपोर्ट';
    columns = [
      { key: 'customerId', label: 'Customer ID', labelHi: 'ग्राहक ID' },
      { key: 'customerName', label: 'Customer Name', labelHi: 'ग्राहक नाम' },
      { key: 'ordersCount', label: 'Orders', labelHi: 'ऑर्डर', type: 'number' },
      { key: 'grossPaise', label: 'Gross Purchase', labelHi: 'कुल खरीद', type: 'currency_paise' },
      { key: 'discountPaise', label: 'Discounts', labelHi: 'छूट', type: 'currency_paise' },
      { key: 'refundedPaise', label: 'Refunds', labelHi: 'रिफंड', type: 'currency_paise' },
      { key: 'netPaise', label: 'Net Purchase', labelHi: 'शुद्ध खरीद', type: 'currency_paise' },
      { key: 'avgOrderPaise', label: 'Avg Order', labelHi: 'औसत ऑर्डर', type: 'currency_paise' },
    ];
    const [ords, rfds] = await Promise.all([
      Order.find(orderFilter({ orderType: 'b2c', status: { $nin: ['cancelled', 'rejected'] } })).populate('buyerId', 'fullName').lean(),
      Refund.find({ status: { $in: ['processed', 'successful'] }, ...(df ? { createdAt: df } : {}) }).lean(),
    ]);
    const rfdByOrder = new Map(rfds.map((r) => [String(r.orderId), r.amountPaise || 0]));
    const byCust = new Map<string, any>();
    for (const o of ords) {
      const b = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
      const cid = String(b?._id || o.buyerId);
      const cur = byCust.get(cid) || { customerId: cid, customerName: b?.fullName || 'Customer', ordersCount: 0, grossPaise: 0, discountPaise: 0, refundedPaise: 0, netPaise: 0 };
      cur.ordersCount += 1;
      cur.grossPaise += o.totalPaise || 0;
      cur.discountPaise += o.discountPaise || 0;
      cur.refundedPaise += rfdByOrder.get(String(o._id)) || 0;
      cur.netPaise = Math.max(0, cur.grossPaise - cur.refundedPaise);
      byCust.set(cid, cur);
    }
    rows = Array.from(byCust.values()).map((r) => ({ ...r, avgOrderPaise: Math.round(r.grossPaise / Math.max(1, r.ordersCount)) }));
    summaryItems = [
      ['Purchasing Customers', rows.length],
      ['Gross Purchases (INR)', (rows.reduce((s, r) => s + Number(r.grossPaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'cust_credit' || reportKey === 'ret_credit') {
    category = reportKey === 'ret_credit' ? 'retailer' : 'customer';
    title = reportKey === 'ret_credit' ? 'Retailer Credit Issued (Customer–Retailer)' : 'Customer Credit Report (Customer–Retailer)';
    titleHi = reportKey === 'ret_credit' ? 'रिटेलर द्वारा जारी क्रेडिट' : 'ग्राहक क्रेडिट रिपोर्ट';
    columns = [
      { key: 'accountId', label: 'Account ID', labelHi: 'खाता ID' },
      { key: 'customerName', label: 'Customer', labelHi: 'ग्राहक' },
      { key: 'retailerName', label: 'Retailer', labelHi: 'रिटेलर' },
      { key: 'creditLimitPaise', label: 'Limit', labelHi: 'क्रेडिट सीमा', type: 'currency_paise' },
      { key: 'outstandingPaise', label: 'Outstanding', labelHi: 'बकाया', type: 'currency_paise' },
      { key: 'availablePaise', label: 'Available', labelHi: 'उपलब्ध', type: 'currency_paise' },
      { key: 'repaidPaise', label: 'Total Repaid', labelHi: 'चुकाया गया', type: 'currency_paise' },
      { key: 'dueDate', label: 'Due Date', labelHi: 'देय तिथि', type: 'date' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
    ];
    const [accts, repays] = await Promise.all([
      ShopkeeperCreditAccount.find(filters.creditStatus ? { status: filters.creditStatus } : {})
        .populate('shopId', 'name city pincode')
        .populate('customerId', 'fullName mobile')
        .lean(),
      ShopkeeperCreditTransaction.find({ type: 'repayment' }).select('accountId amountPaise').lean(),
    ]);
    const repaidMap = new Map<string, number>();
    for (const r of repays) repaidMap.set(String(r.accountId), (repaidMap.get(String(r.accountId)) || 0) + r.amountPaise);
    rows = accts.map((a) => {
      const sh = a.shopId as unknown as { name?: string } | null;
      const cu = a.customerId as unknown as { fullName?: string } | null;
      return {
        accountId: String(a._id),
        customerName: cu?.fullName || 'Customer',
        retailerName: sh?.name || 'Retailer',
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        availablePaise: Math.max(0, a.creditLimitPaise - a.outstandingPaise),
        repaidPaise: repaidMap.get(String(a._id)) || 0,
        dueDate: a.nextDueDate || null,
        status: a.status,
      };
    });
    summaryItems = [
      ['Total Khata Accounts', rows.length],
      ['Total Limits (INR)', (rows.reduce((s, r) => s + Number(r.creditLimitPaise || 0), 0) / 100).toFixed(2)],
      ['Total Outstanding (INR)', (rows.reduce((s, r) => s + Number(r.outstandingPaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'cust_payments' || reportKey === 'payment_analytics') {
    category = reportKey === 'payment_analytics' ? 'payments' : 'customer';
    title = reportKey === 'payment_analytics' ? 'Payment Analytics Report' : 'Customer Payments Report';
    titleHi = reportKey === 'payment_analytics' ? 'भुगतान एनालिटिक्स रिपोर्ट' : 'ग्राहक भुगतान रिपोर्ट';
    columns = [
      { key: 'paymentRef', label: 'Transaction Ref', labelHi: 'लेनदेन संदर्भ' },
      { key: 'orderNumber', label: 'Order #', labelHi: 'ऑर्डर #' },
      { key: 'customerName', label: 'Customer', labelHi: 'ग्राहक' },
      { key: 'mode', label: 'Method', labelHi: 'माध्यम' },
      { key: 'amountPaise', label: 'Amount', labelHi: 'राशि', type: 'currency_paise' },
      { key: 'refundedPaise', label: 'Refunded', labelHi: 'रिफंड', type: 'currency_paise' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'createdAt', label: 'Payment Date', labelHi: 'भुगतान तिथि', type: 'date' },
    ];
    const pq: Record<string, unknown> = {};
    if (df) pq.createdAt = df;
    if (filters.paymentStatus) pq.status = filters.paymentStatus;
    if (filters.paymentMethod) pq.mode = filters.paymentMethod;
    const [pays, rfds] = await Promise.all([
      Payment.find(pq).populate('orderId', 'orderNumber orderType').populate('payerId', 'fullName').sort({ createdAt: -1 }).lean(),
      Refund.find({ status: { $in: ['processed', 'successful'] } }).lean(),
    ]);
    const rfdByPay = new Map(rfds.map((r) => [String(r.paymentId), r.amountPaise || 0]));
    rows = pays.map((p) => {
      const ord = p.orderId as unknown as { orderNumber?: string } | null;
      const payer = p.payerId as unknown as { fullName?: string } | null;
      return {
        paymentRef: p.paymentRef,
        orderNumber: ord?.orderNumber || '—',
        customerName: payer?.fullName || 'Customer',
        mode: p.mode,
        amountPaise: p.amountPaise,
        refundedPaise: rfdByPay.get(String(p._id)) || 0,
        status: p.status,
        createdAt: (p as any).createdAt,
      };
    });
    summaryItems = [
      ['Transactions Count', rows.length],
      ['Verified Volume (INR)', (pays.filter((p) => p.status === 'verified' || p.status === 'refunded').reduce((s, p) => s + p.amountPaise, 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'ret_sales' || reportKey === 'ws_revenue' || reportKey === 'sales_analytics') {
    const isWs = reportKey === 'ws_revenue';
    category = isWs ? 'wholesaler' : reportKey === 'sales_analytics' ? 'sales' : 'retailer';
    title = isWs ? 'Wholesaler B2B Revenue Report' : reportKey === 'sales_analytics' ? 'Sales Analytics Report' : 'Retailer Sales Report';
    titleHi = isWs ? 'होलसेलर B2B राजस्व रिपोर्ट' : reportKey === 'sales_analytics' ? 'बिक्री एनालिटिक्स रिपोर्ट' : 'रिटेलर बिक्री रिपोर्ट';
    columns = [
      { key: 'sellerId', label: 'Seller ID', labelHi: 'विक्रेता ID' },
      { key: 'sellerName', label: 'Seller Name', labelHi: 'विक्रेता नाम' },
      { key: 'city', label: 'City', labelHi: 'शहर' },
      { key: 'pincode', label: 'PIN', labelHi: 'पिन' },
      { key: 'ordersCount', label: 'Orders', labelHi: 'ऑर्डर', type: 'number' },
      { key: 'grossPaise', label: 'Gross Sales', labelHi: 'कुल बिक्री', type: 'currency_paise' },
      { key: 'discountPaise', label: 'Discounts', labelHi: 'छूट', type: 'currency_paise' },
      { key: 'netPaise', label: 'Net Sales', labelHi: 'शुद्ध बिक्री', type: 'currency_paise' },
      { key: 'avgOrderPaise', label: 'Avg Order', labelHi: 'औसत ऑर्डर', type: 'currency_paise' },
    ];
    const chExtra = isWs ? { orderType: 'b2b' } : reportKey === 'ret_sales' ? { orderType: 'b2c' } : {};
    const ords = await Order.find(orderFilter({ ...chExtra, status: { $nin: ['cancelled', 'rejected'] } })).lean();
    const [shops, wss] = await Promise.all([Shop.find().select('name city pincode').lean(), Wholesaler.find().select('companyName businessName city pincode').lean()]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wsMap = new Map(wss.map((w) => [String(w._id), w]));
    const grp = new Map<string, any>();
    for (const o of ords) {
      const sid = String(o.sellerId);
      const info = o.sellerType === 'shop' ? shopMap.get(sid) : wsMap.get(sid);
      const name = o.sellerType === 'shop' ? (info as any)?.name || 'Retailer' : (info as any)?.companyName || (info as any)?.businessName || 'Wholesaler';
      const cur = grp.get(sid) || { sellerId: sid, sellerName: name, city: (info as any)?.city || o.deliveryAddress?.city || '—', pincode: (info as any)?.pincode || '—', ordersCount: 0, grossPaise: 0, discountPaise: 0, netPaise: 0 };
      cur.ordersCount += 1;
      cur.grossPaise += o.totalPaise || 0;
      cur.discountPaise += o.discountPaise || 0;
      cur.netPaise += Math.max(0, (o.totalPaise || 0) - (o.discountPaise || 0));
      grp.set(sid, cur);
    }
    rows = Array.from(grp.values()).map((r) => ({ ...r, avgOrderPaise: Math.round(r.grossPaise / Math.max(1, r.ordersCount)) }));
    summaryItems = [
      ['Active Sellers', rows.length],
      ['Gross Sales (INR)', (rows.reduce((s, r) => s + Number(r.grossPaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'ws_orders') {
    category = 'wholesaler';
    title = 'Wholesaler B2B Purchase Orders Report';
    titleHi = 'होलसेलर B2B ऑर्डर रिपोर्ट';
    columns = [
      { key: 'orderNumber', label: 'PO / Order ID', labelHi: 'PO ID' },
      { key: 'retailerName', label: 'Retailer / Buyer', labelHi: 'रिटेलर' },
      { key: 'wholesalerName', label: 'Wholesaler', labelHi: 'होलसेलर' },
      { key: 'orderedQty', label: 'Ordered Qty', labelHi: 'मांगी मात्रा', type: 'number' },
      { key: 'acceptedQty', label: 'Accepted Qty', labelHi: 'स्वीकृत', type: 'number' },
      { key: 'deliveredQty', label: 'Delivered Qty', labelHi: 'डिलीवर', type: 'number' },
      { key: 'totalPaise', label: 'Order Total', labelHi: 'कुल राशि', type: 'currency_paise' },
      { key: 'status', label: 'Order Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'paymentStatus', label: 'Payment', labelHi: 'भुगतान', type: 'status' },
    ];
    const ords = await Order.find(orderFilter({ orderType: 'b2b' })).populate('buyerId', 'fullName').populate('sellerId', 'companyName businessName').sort({ createdAt: -1 }).lean();
    rows = ords.map((o) => {
      const buyer = o.buyerId as unknown as { fullName?: string } | null;
      const ws = o.sellerId as unknown as { companyName?: string; businessName?: string } | null;
      return {
        orderNumber: o.orderNumber,
        retailerName: buyer?.fullName || 'Business Buyer',
        wholesalerName: ws?.companyName || ws?.businessName || 'Wholesaler',
        orderedQty: (o.items || []).reduce((s, i) => s + (i.quantity || 0), 0),
        acceptedQty: (o.items || []).reduce((s, i) => s + (i.acceptedQty ?? i.quantity ?? 0), 0),
        deliveredQty: (o.items || []).reduce((s, i) => s + (i.deliveredQty ?? (o.status === 'delivered' ? i.quantity : 0)), 0),
        totalPaise: o.totalPaise,
        status: o.status,
        paymentStatus: o.paymentStatus,
      };
    });
    summaryItems = [['Total B2B Orders', rows.length]];
  } else if (reportKey === 'ret_commissions' || reportKey === 'ws_commissions' || reportKey === 'fin_commission' || reportKey === 'commission_analytics') {
    category = reportKey === 'ret_commissions' ? 'retailer' : reportKey === 'ws_commissions' ? 'wholesaler' : reportKey === 'commission_analytics' ? 'commissions' : 'financial';
    title = 'Authoritative Commission Ledger Report';
    titleHi = 'आधिकारिक कमीशन लेजर रिपोर्ट';
    columns = [
      { key: 'commissionRef', label: 'Commission Ref', labelHi: 'संदर्भ' },
      { key: 'orderNumber', label: 'Order #', labelHi: 'ऑर्डर #' },
      { key: 'channel', label: 'Channel', labelHi: 'चैनल' },
      { key: 'ruleCode', label: 'Rule', labelHi: 'नियम' },
      { key: 'grossPaise', label: 'Gross Comm.', labelHi: 'सकल कमीशन', type: 'currency_paise' },
      { key: 'reversedPaise', label: 'Reversed', labelHi: 'रिवर्स', type: 'currency_paise' },
      { key: 'netPaise', label: 'Net Comm.', labelHi: 'शुद्ध कमीशन', type: 'currency_paise' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'createdAt', label: 'Date', labelHi: 'तिथि', type: 'date' },
    ];
    const cq: Record<string, unknown> = {};
    if (df) cq.createdAt = df;
    if (reportKey === 'ret_commissions') cq.transactionType = 'b2c';
    else if (reportKey === 'ws_commissions') cq.transactionType = 'b2b';
    else if (filters.channel && filters.channel !== 'all') cq.transactionType = filters.channel;
    if (filters.commissionStatus) cq.status = filters.commissionStatus;

    const txs = await CommissionTransaction.find(cq).sort({ createdAt: -1 }).lean();
    rows = txs.map((c) => ({
      commissionRef: c.commissionRef,
      orderNumber: c.sourceOrderNumber,
      channel: c.transactionType.toUpperCase(),
      ruleCode: c.ruleCode,
      grossPaise: c.calculatedCommissionPaise,
      reversedPaise: c.reversedAmountPaise,
      netPaise: c.netCommissionPaise,
      status: c.status,
      createdAt: (c as any).createdAt,
    }));
    summaryItems = [
      ['Commission Records', rows.length],
      ['Net Commission (INR)', (txs.reduce((s, c) => s + (c.netCommissionPaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'ret_payouts' || reportKey === 'ws_payouts' || reportKey === 'fin_settlements' || reportKey === 'payout_analytics') {
    category = reportKey === 'ret_payouts' ? 'retailer' : reportKey === 'ws_payouts' ? 'wholesaler' : reportKey === 'payout_analytics' ? 'payouts' : 'financial';
    title = 'Payout & Settlement Report';
    titleHi = 'पेआउट व सेटलमेंट रिपोर्ट';
    columns = [
      { key: 'settlementRef', label: 'Payout Ref', labelHi: 'पेआउट संदर्भ' },
      { key: 'sellerType', label: 'Seller Type', labelHi: 'प्रकार' },
      { key: 'sellerName', label: 'Seller Name', labelHi: 'विक्रेता' },
      { key: 'grossPaise', label: 'Gross', labelHi: 'सकल', type: 'currency_paise' },
      { key: 'platformFeePaise', label: 'Commission', labelHi: 'कमीशन', type: 'currency_paise' },
      { key: 'refundDeductionPaise', label: 'Refund Adj.', labelHi: 'रिफंड कटौती', type: 'currency_paise' },
      { key: 'netPayablePaise', label: 'Net Payable', labelHi: 'शुद्ध देय', type: 'currency_paise' },
      { key: 'utrNumber', label: 'UTR Ref', labelHi: 'UTR संदर्भ' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'settledAt', label: 'Settled On', labelHi: 'निपटान तिथि', type: 'date' },
    ];
    const sq: Record<string, unknown> = {};
    if (df) sq.createdAt = df;
    if (reportKey === 'ret_payouts') sq.sellerType = 'shop';
    else if (reportKey === 'ws_payouts') sq.sellerType = 'wholesaler';
    if (filters.payoutStatus) sq.status = filters.payoutStatus;
    const stls = await Settlement.find(sq).sort({ createdAt: -1 }).lean();
    const [shops, wss] = await Promise.all([Shop.find().select('name').lean(), Wholesaler.find().select('companyName businessName').lean()]);
    const sMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wMap = new Map(wss.map((w) => [String(w._id), w.companyName || w.businessName || 'Wholesaler']));
    rows = stls.map((s) => ({
      settlementRef: s.settlementRef,
      sellerType: s.sellerType,
      sellerName: s.sellerType === 'shop' ? sMap.get(String(s.sellerId)) || 'Retailer' : wMap.get(String(s.sellerId)) || 'Wholesaler',
      grossPaise: s.grossPaise,
      platformFeePaise: s.platformFeePaise,
      refundDeductionPaise: s.refundDeductionPaise || 0,
      netPayablePaise: s.netPayablePaise,
      utrNumber: s.utrNumber || '—',
      status: s.status,
      settledAt: s.settledAt || (s as any).createdAt,
    }));
    summaryItems = [
      ['Settlement Batches', rows.length],
      ['Total Net Payable (INR)', (stls.reduce((s, x) => s + x.netPayablePaise, 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'ret_inventory' || reportKey === 'ws_inventory' || reportKey === 'inventory_analytics') {
    category = reportKey === 'ws_inventory' ? 'wholesaler' : reportKey === 'inventory_analytics' ? 'inventory' : 'retailer';
    title = reportKey === 'ws_inventory' ? 'Wholesaler Warehouse Inventory Report' : reportKey === 'inventory_analytics' ? 'Inventory Analytics Report' : 'Retailer Store Inventory Report';
    titleHi = reportKey === 'ws_inventory' ? 'होलसेलर वेयरहाउस इन्वेंटरी रिपोर्ट' : reportKey === 'inventory_analytics' ? 'इन्वेंटरी एनालिटिक्स रिपोर्ट' : 'रिटेलर स्टॉक इन्वेंटरी रिपोर्ट';
    columns = [
      { key: 'sellerName', label: 'Seller / Store', labelHi: 'विक्रेता' },
      { key: 'productName', label: 'Product', labelHi: 'उत्पाद' },
      { key: 'sku', label: 'SKU', labelHi: 'SKU' },
      { key: 'availableStock', label: 'Available Stock', labelHi: 'उपलब्ध स्टॉक', type: 'number' },
      { key: 'reservedStock', label: 'Reserved', labelHi: 'आरक्षित', type: 'number' },
      { key: 'lowStockStatus', label: 'Stock Health', labelHi: 'स्टॉक स्थिति', type: 'status' },
      { key: 'inventoryValuePaise', label: 'Inventory Value', labelHi: 'स्टॉक मूल्य', type: 'currency_paise' },
      { key: 'updatedAt', label: 'Last Updated', labelHi: 'अंतिम अपडेट', type: 'date' },
    ];
    const iq: Record<string, unknown> = {};
    if (reportKey === 'ret_inventory') iq.sellerType = 'shop';
    else if (reportKey === 'ws_inventory') iq.sellerType = 'wholesaler';
    const [invs, shops, wss] = await Promise.all([
      Inventory.find(iq).populate('productId', 'name sku sellingPricePaise masterProductId').sort({ updatedAt: -1 }).lean(),
      Shop.find().select('name').lean(),
      Wholesaler.find().select('companyName businessName').lean(),
    ]);
    const sMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wMap = new Map(wss.map((w) => [String(w._id), w.companyName || w.businessName || 'Wholesaler']));
    rows = invs.map((inv) => {
      const prod = inv.productId as unknown as { name?: string; sku?: string; sellingPricePaise?: number } | null;
      const isLow = (inv.availableStock || 0) <= (inv.lowStockThreshold || 10);
      return {
        sellerName: inv.sellerType === 'shop' ? sMap.get(String(inv.sellerId)) || 'Retailer' : wMap.get(String(inv.sellerId)) || 'Wholesaler',
        productName: prod?.name || 'Product',
        sku: prod?.sku || '—',
        availableStock: inv.availableStock || 0,
        reservedStock: inv.reservedStock || 0,
        lowStockStatus: inv.availableStock === 0 ? 'out_of_stock' : isLow ? 'low_stock' : 'in_stock',
        inventoryValuePaise: (inv.availableStock || 0) * (prod?.sellingPricePaise || 0),
        updatedAt: (inv as any).updatedAt,
      };
    });
    summaryItems = [
      ['Tracked Inventory SKUs', rows.length],
      ['Total Inventory Value (INR)', (rows.reduce((s, r) => s + Number(r.inventoryValuePaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'ws_credit') {
    category = 'wholesaler';
    title = 'Wholesaler B2B Credit Issued Report';
    titleHi = 'होलसेलर द्वारा जारी B2B क्रेडिट';
    columns = [
      { key: 'accountId', label: 'Credit Account ID', labelHi: 'खाता ID' },
      { key: 'wholesalerName', label: 'Wholesaler', labelHi: 'होलसेलर' },
      { key: 'retailerName', label: 'Retailer', labelHi: 'रिटेलर' },
      { key: 'creditLimitPaise', label: 'Credit Limit', labelHi: 'क्रेडिट सीमा', type: 'currency_paise' },
      { key: 'outstandingPaise', label: 'Outstanding', labelHi: 'बकाया', type: 'currency_paise' },
      { key: 'availablePaise', label: 'Available', labelHi: 'उपलब्ध', type: 'currency_paise' },
      { key: 'dueDate', label: 'Due Date', labelHi: 'देय तिथि', type: 'date' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
    ];
    const accts = await SupplierCreditAccount.find(filters.creditStatus ? { status: filters.creditStatus } : {})
      .populate('wholesalerId', 'companyName businessName')
      .populate('buyerId', 'fullName')
      .lean();
    rows = accts.map((a) => {
      const ws = a.wholesalerId as unknown as { companyName?: string; businessName?: string } | null;
      const b = a.buyerId as unknown as { fullName?: string } | null;
      return {
        accountId: String(a._id),
        wholesalerName: ws?.companyName || ws?.businessName || 'Wholesaler',
        retailerName: b?.fullName || 'Retailer',
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        availablePaise: Math.max(0, a.creditLimitPaise - a.outstandingPaise),
        dueDate: a.nextDueDate || null,
        status: a.status,
      };
    });
    summaryItems = [
      ['B2B Credit Accounts', rows.length],
      ['Total Outstanding (INR)', (rows.reduce((s, r) => s + Number(r.outstandingPaise || 0), 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'fin_gmv' || reportKey === 'fin_revenue' || reportKey === 'geographic_analytics') {
    category = reportKey === 'geographic_analytics' ? 'geographic' : 'financial';
    title = reportKey === 'fin_revenue' ? 'Platform Revenue Report (Excludes GMV)' : reportKey === 'geographic_analytics' ? 'Geographic Sales Report' : 'GMV Breakdown Report';
    titleHi = reportKey === 'fin_revenue' ? 'प्लेटफ़ॉर्म राजस्व रिपोर्ट' : reportKey === 'geographic_analytics' ? 'भौगोलिक बिक्री रिपोर्ट' : 'GMV विवरण रिपोर्ट';
    columns = [
      { key: 'city', label: 'City', labelHi: 'शहर' },
      { key: 'pincode', label: 'PIN Code', labelHi: 'पिन कोड' },
      { key: 'channel', label: 'Channel', labelHi: 'चैनल' },
      { key: 'orders', label: 'Orders', labelHi: 'ऑर्डर', type: 'number' },
      { key: 'gmvPaise', label: 'GMV', labelHi: 'GMV', type: 'currency_paise' },
      { key: 'commissionPaise', label: 'Platform Commission', labelHi: 'कमीशन राजस्व', type: 'currency_paise' },
      { key: 'taxPaise', label: 'GST Tax', labelHi: 'GST कर', type: 'currency_paise' },
    ];
    const ords = await Order.find(orderFilter({ status: { $nin: ['cancelled', 'rejected'] } })).lean();
    const grp = new Map<string, any>();
    for (const o of ords) {
      const c = o.deliveryAddress?.city || 'Other';
      const p = o.deliveryAddress?.pincode || '000000';
      const ch = o.orderType.toUpperCase();
      const k = `${c}:${p}:${ch}`;
      const cur = grp.get(k) || { city: c, pincode: p, channel: ch, orders: 0, gmvPaise: 0, commissionPaise: 0, taxPaise: 0 };
      cur.orders += 1;
      cur.gmvPaise += o.totalPaise || 0;
      cur.commissionPaise += o.platformFeePaise || 0;
      cur.taxPaise += o.taxPaise || 0;
      grp.set(k, cur);
    }
    rows = Array.from(grp.values()).sort((a, b) => b.gmvPaise - a.gmvPaise);
    summaryItems = [
      ['Total GMV (INR)', (ords.reduce((s, o) => s + o.totalPaise, 0) / 100).toFixed(2)],
      ['Platform Commission Revenue (INR)', (ords.reduce((s, o) => s + o.platformFeePaise, 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'fin_tax') {
    category = 'financial';
    title = 'GST Tax Report (CGST / SGST / IGST)';
    titleHi = 'GST कर रिपोर्ट (CGST / SGST / IGST)';
    columns = [
      { key: 'taxRef', label: 'Tax Ref', labelHi: 'कर संदर्भ' },
      { key: 'orderNumber', label: 'Order #', labelHi: 'ऑर्डर #' },
      { key: 'channel', label: 'Channel', labelHi: 'चैनल' },
      { key: 'cgstPaise', label: 'CGST', labelHi: 'CGST', type: 'currency_paise' },
      { key: 'sgstPaise', label: 'SGST', labelHi: 'SGST', type: 'currency_paise' },
      { key: 'igstPaise', label: 'IGST', labelHi: 'IGST', type: 'currency_paise' },
      { key: 'refundAdjustedTaxPaise', label: 'Refund Tax Rev.', labelHi: 'रिफंड समायोजन', type: 'currency_paise' },
      { key: 'netTaxPayablePaise', label: 'Net Tax Payable', labelHi: 'शुद्ध देय कर', type: 'currency_paise' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
    ];
    const txs = await TaxRecord.find(df ? { createdAt: df } : {}).sort({ createdAt: -1 }).lean();
    rows = txs.map((t) => ({
      taxRef: t.taxRef,
      orderNumber: t.orderNumber,
      channel: t.transactionType.toUpperCase(),
      cgstPaise: t.cgstPaise,
      sgstPaise: t.sgstPaise,
      igstPaise: t.igstPaise,
      refundAdjustedTaxPaise: t.refundAdjustedTaxPaise,
      netTaxPayablePaise: t.netTaxPayablePaise,
      status: t.reconciliationStatus,
    }));
    summaryItems = [
      ['Tax Records', rows.length],
      ['Net GST Payable (INR)', (txs.reduce((s, t) => s + t.netTaxPayablePaise, 0) / 100).toFixed(2)],
    ];
  } else if (reportKey === 'fin_refunds') {
    category = 'financial';
    title = 'Refunds Report';
    titleHi = 'रिफंड रिपोर्ट';
    columns = [
      { key: 'refundRef', label: 'Refund ID', labelHi: 'रिफंड ID' },
      { key: 'orderNumber', label: 'Order #', labelHi: 'ऑर्डर #' },
      { key: 'customerName', label: 'Customer', labelHi: 'ग्राहक' },
      { key: 'amountPaise', label: 'Refund Amount', labelHi: 'रिफंड राशि', type: 'currency_paise' },
      { key: 'reason', label: 'Reason', labelHi: 'कारण' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      { key: 'createdAt', label: 'Date', labelHi: 'तिथि', type: 'date' },
    ];
    const rfds = await Refund.find(df ? { createdAt: df } : {}).populate('orderId', 'orderNumber').populate('requesterId', 'fullName').sort({ createdAt: -1 }).lean();
    rows = rfds.map((r) => {
      const ord = r.orderId as unknown as { orderNumber?: string } | null;
      const reqUser = r.requesterId as unknown as { fullName?: string } | null;
      return {
        refundRef: r.refundRef,
        orderNumber: ord?.orderNumber || '—',
        customerName: reqUser?.fullName || 'Customer',
        amountPaise: r.amountPaise,
        reason: r.reason || '—',
        status: r.status,
        createdAt: (r as any).createdAt,
      };
    });
    summaryItems = [['Total Refunds', rows.length]];
  } else if (reportKey === 'fin_credit_exposure' || reportKey === 'fin_outstanding' || reportKey === 'credit_analytics') {
    category = reportKey === 'credit_analytics' ? 'credit' : 'financial';
    title = reportKey === 'fin_outstanding' ? 'Credit Outstanding & Ageing Buckets Report' : 'Multi-System Credit Exposure Report';
    titleHi = reportKey === 'fin_outstanding' ? 'बकाया व आयु (Ageing) रिपोर्ट' : 'मल्टी-सिस्टम क्रेडिट एक्सपोज़र रिपोर्ट';
    columns = [
      { key: 'system', label: 'Credit System', labelHi: 'क्रेडिट सिस्टम' },
      { key: 'accountRef', label: 'Account / Loan ID', labelHi: 'खाता ID' },
      { key: 'partyName', label: 'Counterparty', labelHi: 'पक्ष' },
      { key: 'limitPaise', label: 'Approved Limit', labelHi: 'स्वीकृत सीमा', type: 'currency_paise' },
      { key: 'outstandingPaise', label: 'Outstanding', labelHi: 'बकाया', type: 'currency_paise' },
      { key: 'dueDate', label: 'Due Date', labelHi: 'देय तिथि', type: 'date' },
      { key: 'ageingBucket', label: 'Ageing Bucket', labelHi: 'बकाया अवधि' },
      { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
    ];
    const [cr, rw, lnd] = await Promise.all([
      ShopkeeperCreditAccount.find().populate('customerId', 'fullName').populate('shopId', 'name').lean(),
      SupplierCreditAccount.find().populate('buyerId', 'fullName').populate('wholesalerId', 'companyName').lean(),
      LenderApplication.find().populate('applicantId', 'fullName').lean(),
    ]);
    rows = [
      ...cr.map((a) => ({
        system: 'Customer-Retailer',
        accountRef: String(a._id),
        partyName: `${(a.customerId as any)?.fullName || 'Customer'} -> ${(a.shopId as any)?.name || 'Shop'}`,
        limitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        dueDate: a.nextDueDate || null,
        ageingBucket: ageingBucket(a.nextDueDate, a.outstandingPaise),
        status: a.status,
      })),
      ...rw.map((a) => ({
        system: 'Retailer-Wholesaler',
        accountRef: String(a._id),
        partyName: `${(a.buyerId as any)?.fullName || 'Retailer'} -> ${(a.wholesalerId as any)?.companyName || 'Wholesaler'}`,
        limitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        dueDate: a.nextDueDate || null,
        ageingBucket: ageingBucket(a.nextDueDate, a.outstandingPaise),
        status: a.status,
      })),
      ...lnd.map((a) => ({
        system: 'Third-Party Lender',
        accountRef: a.applicationNumber,
        partyName: `${(a.applicantId as any)?.fullName || 'Applicant'} (${a.lenderCode})`,
        limitPaise: a.approvedLimitPaise,
        outstandingPaise: a.outstandingPaise,
        dueDate: a.repaymentSchedule?.[0]?.dueDate || null,
        ageingBucket: ageingBucket(a.repaymentSchedule?.[0]?.dueDate, a.outstandingPaise),
        status: a.status,
      })),
    ];
    summaryItems = [
      ['Customer-Retailer Outstanding (INR)', (cr.reduce((s, a) => s + a.outstandingPaise, 0) / 100).toFixed(2)],
      ['Retailer-Wholesaler Outstanding (INR)', (rw.reduce((s, a) => s + a.outstandingPaise, 0) / 100).toFixed(2)],
      ['Third-Party Lender Outstanding (INR)', (lnd.reduce((s, a) => s + a.outstandingPaise, 0) / 100).toFixed(2)],
    ];
  } else {
    throw new AppError(400, `Unsupported reportKey "${reportKey}"`, 'INVALID_REPORT_KEY');
  }

  if (filters.search) {
    const q = filters.search.toLowerCase();
    rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
  }

  const total = rows.length;
  const finalRows = options.paginate ? rows.slice((page - 1) * limit, page * limit) : rows;
  return {
    reportKey,
    title,
    titleHi,
    category,
    columns,
    rows: finalRows,
    summaryItems,
    total,
    page,
    limit,
    lastUpdated: new Date().toISOString(),
  };
}

// Whitelisted Custom Report Builder Fields (Zero arbitrary DB queries)
export const CUSTOM_REPORT_WHITELIST: Record<string, { reportKey: string; permission: string; fields: string[] }> = {
  orders: { reportKey: 'cust_orders', permission: 'reports.customer', fields: ['orderNumber', 'channel', 'customerName', 'sellerName', 'city', 'pincode', 'itemCount', 'totalPaise', 'paymentMode', 'paymentStatus', 'status', 'createdAt'] },
  customer: { reportKey: 'cust_registrations', permission: 'reports.customer', fields: ['customerId', 'fullName', 'city', 'pincode', 'verificationStatus', 'status', 'totalOrders', 'totalValuePaise', 'registeredAt'] },
  retailer: { reportKey: 'ret_sales', permission: 'reports.retailer', fields: ['sellerId', 'sellerName', 'city', 'pincode', 'ordersCount', 'grossPaise', 'discountPaise', 'netPaise', 'avgOrderPaise'] },
  wholesaler: { reportKey: 'ws_revenue', permission: 'reports.wholesaler', fields: ['sellerId', 'sellerName', 'city', 'pincode', 'ordersCount', 'grossPaise', 'discountPaise', 'netPaise', 'avgOrderPaise'] },
  financial: { reportKey: 'fin_gmv', permission: 'reports.financial', fields: ['city', 'pincode', 'channel', 'orders', 'gmvPaise', 'commissionPaise', 'taxPaise'] },
  payments: { reportKey: 'payment_analytics', permission: 'reports.financial', fields: ['paymentRef', 'orderNumber', 'customerName', 'mode', 'amountPaise', 'refundedPaise', 'status', 'createdAt'] },
  commissions: { reportKey: 'commission_analytics', permission: 'reports.financial', fields: ['commissionRef', 'orderNumber', 'channel', 'ruleCode', 'grossPaise', 'reversedPaise', 'netPaise', 'status', 'createdAt'] },
  payouts: { reportKey: 'payout_analytics', permission: 'reports.financial', fields: ['settlementRef', 'sellerType', 'sellerName', 'grossPaise', 'platformFeePaise', 'netPayablePaise', 'utrNumber', 'status'] },
  inventory: { reportKey: 'inventory_analytics', permission: 'reports.analytics', fields: ['sellerName', 'productName', 'sku', 'availableStock', 'reservedStock', 'lowStockStatus', 'inventoryValuePaise'] },
  credit: { reportKey: 'fin_credit_exposure', permission: 'reports.financial', fields: ['system', 'accountRef', 'partyName', 'limitPaise', 'outstandingPaise', 'ageingBucket', 'status'] },
  geographic: { reportKey: 'geographic_analytics', permission: 'reports.analytics', fields: ['city', 'pincode', 'channel', 'orders', 'gmvPaise', 'commissionPaise', 'taxPaise'] },
};

export async function runCustomReportBuilder(
  params: {
    category: string;
    selectedFields: string[];
    groupBy?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    filters: ReportFilters;
  },
  userPermissions: string[],
  isSuperAdmin: boolean
) {
  const spec = CUSTOM_REPORT_WHITELIST[params.category];
  if (!spec) throw new AppError(400, `Unsupported custom report category "${params.category}"`, 'INVALID_CATEGORY');
  if (!isSuperAdmin && !userPermissions.includes(spec.permission) && !userPermissions.includes('reports.view')) {
    throw new AppError(403, `Missing permission ${spec.permission} for category ${params.category}`, 'FORBIDDEN');
  }

  const safeFields = params.selectedFields.filter((f) => spec.fields.includes(f));
  if (safeFields.length === 0) throw new AppError(400, 'Select at least one authorized field', 'NO_FIELDS_SELECTED');

  const generated = await generateDynamicReport(spec.reportKey, params.filters, { paginate: false });
  const allowedCols = generated.columns.filter((c) => safeFields.includes(c.key));
  let resultRows = generated.rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const f of safeFields) out[f] = r[f];
    return out;
  });

  if (params.sortBy && safeFields.includes(params.sortBy)) {
    const key = params.sortBy;
    const dir = params.sortDir === 'asc' ? 1 : -1;
    resultRows = resultRows.sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }

  return {
    category: params.category,
    columns: allowedCols,
    rows: resultRows.slice(0, 200),
    total: resultRows.length,
    summaryItems: generated.summaryItems,
  };
}

export async function executeAndStoreExportJob(params: {
  reportKey: string;
  format: 'pdf' | 'csv' | 'xlsx';
  language?: 'en' | 'hi';
  filters: ReportFilters;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const settings = await getOrCreateReportSettings();
  await fs.mkdir(REPORTS_STORAGE_DIR, { recursive: true });
  const exportRef = generateRef('EXP');

  try {
    const dataset = await generateDynamicReport(params.reportKey, params.filters, {
      maskPii: Boolean(settings.maskSensitivePiiByDefault),
      paginate: false,
    });
    const limitedRows = dataset.rows.slice(0, settings.maxExportRows || 5000);
    const headers = dataset.columns.map((c) => (params.language === 'hi' ? c.labelHi : c.label));
    const matrix = limitedRows.map((r) =>
      dataset.columns.map((col) => {
        const val = r[col.key];
        if (col.type === 'currency_paise') return Number(((Number(val || 0)) / 100).toFixed(2));
        if (col.type === 'date' && val) return new Date(String(val)).toISOString().slice(0, 10);
        return typeof val === 'number' ? val : String(val ?? '—');
      })
    );

    const dateLabel = `${params.filters.from ? params.filters.from.toISOString().slice(0, 10) : 'All'} to ${params.filters.to ? params.filters.to.toISOString().slice(0, 10) : 'Now'}`;
    const filtersLabel = [params.filters.city && `City=${params.filters.city}`, params.filters.pincode && `PIN=${params.filters.pincode}`, params.filters.channel !== 'all' && `Channel=${params.filters.channel}`]
      .filter(Boolean)
      .join(', ') || 'None';

    let buffer: Buffer;
    let ext = params.format;
    if (params.format === 'csv') {
      buffer = buildCsvBuffer(headers, matrix);
    } else if (params.format === 'xlsx') {
      buffer = buildXlsxBuffer({
        title: dataset.title,
        summaryRows: [['Generated At', dataset.lastUpdated], ['Date Range', dateLabel], ['Filters', filtersLabel], ...dataset.summaryItems],
        headers,
        rows: matrix,
      });
    } else {
      buffer = buildPdfBuffer({
        title: dataset.title,
        category: dataset.category.toUpperCase(),
        dateRangeLabel: dateLabel,
        appliedFiltersLabel: filtersLabel,
        generatedAt: dataset.lastUpdated,
        summaryItems: dataset.summaryItems,
        headers,
        rows: matrix,
      });
    }

    const fileName = `rasahanhub-${params.reportKey}-${exportRef}.${ext}`;
    const filePath = path.join(REPORTS_STORAGE_DIR, fileName);
    await fs.writeFile(filePath, buffer);

    const job = await ReportExportJob.create({
      exportRef,
      reportKey: params.reportKey,
      reportName: params.language === 'hi' ? dataset.titleHi : dataset.title,
      category: dataset.category,
      format: params.format,
      language: params.language || 'en',
      filters: params.filters,
      requestedBy: new Types.ObjectId(String(params.actorId)),
      requestedByName: params.actorName,
      requestedAt: new Date(),
      completedAt: new Date(),
      status: 'completed',
      rowCount: limitedRows.length,
      fileSizeBytes: buffer.length,
      fileName,
      filePath,
      expiresAt: new Date(Date.now() + (settings.exportRetentionDays || 7) * 86400000),
    });

    await ReportAuditLog.create({
      action: 'REPORT_EXPORTED',
      reportKey: params.reportKey,
      format: params.format,
      filters: params.filters,
      actorId: new Types.ObjectId(String(params.actorId)),
      actorName: params.actorName,
      rowCount: limitedRows.length,
      summary: `Exported ${exportRef} (${params.format.toUpperCase()}, ${limitedRows.length} rows)`,
    });

    await publishDomainEvent({
      eventType: 'REPORT_EXPORT_COMPLETED',
      aggregateType: 'ReportExportJob',
      aggregateId: String(job._id),
      payload: { exportRef, reportKey: params.reportKey, format: params.format },
      targetRoles: ['super_admin', 'finance_manager', 'analyst'],
    });

    return { job: job.toObject(), buffer, fileName };
  } catch (err) {
    const failedJob = await ReportExportJob.create({
      exportRef,
      reportKey: params.reportKey,
      reportName: params.reportKey,
      category: 'general',
      format: params.format,
      language: params.language || 'en',
      filters: params.filters,
      requestedBy: new Types.ObjectId(String(params.actorId)),
      requestedByName: params.actorName,
      requestedAt: new Date(),
      status: 'failed',
      failureReason: (err as Error)?.message || 'Export generation error',
      expiresAt: new Date(Date.now() + 86400000),
    });
    await publishDomainEvent({
      eventType: 'REPORT_EXPORT_FAILED',
      aggregateType: 'ReportExportJob',
      aggregateId: String(failedJob._id),
      payload: { exportRef, error: failedJob.failureReason },
      targetRoles: ['super_admin', 'finance_manager'],
    });
    throw err;
  }
}

export async function runScheduledReportNow(scheduleId: string, actorId: Types.ObjectId | string, actorName: string) {
  const sched = await ScheduledReport.findById(scheduleId);
  if (!sched) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');

  const filters = parseReportFilters((sched.filters as Record<string, unknown>) || {});
  const { job } = await executeAndStoreExportJob({
    reportKey: sched.reportKey,
    format: sched.format as 'pdf' | 'csv' | 'xlsx',
    filters,
    actorId,
    actorName,
  });

  // Dispatch in-app notification + attempt email through configured notificationService (never fabricate email confirmation!)
  let deliveredCount = 0;
  for (const uid of sched.recipientUserIds || []) {
    await notificationService.dispatch({
      userId: uid,
      event: 'SCHEDULED_REPORT_READY',
      title: `Scheduled Report Ready: ${sched.name}`,
      message: `Export ${job.exportRef} (${sched.format.toUpperCase()}, ${job.rowCount} rows) generated.`,
    });
    deliveredCount += 1;
  }

  sched.lastRunAt = new Date();
  sched.lastDeliveryStatus = deliveredCount > 0 ? 'delivered' : 'unconfigured_mailer';
  sched.lastError = deliveredCount === 0 && (sched.recipientEmails || []).length > 0 ? 'External SMTP transport not configured; export saved in Export History.' : '';
  sched.executionHistory.push({
    runAt: new Date(),
    status: sched.lastDeliveryStatus,
    rowCount: job.rowCount,
    deliveredCount,
    error: sched.lastError,
  });
  await sched.save();

  await publishDomainEvent({
    eventType: 'SCHEDULED_REPORT_EXECUTED',
    aggregateType: 'ScheduledReport',
    aggregateId: String(sched._id),
    payload: { scheduleRef: sched.scheduleRef, status: sched.lastDeliveryStatus, exportRef: job.exportRef },
    targetRoles: ['super_admin', 'finance_manager'],
  });

  return { schedule: sched.toObject(), exportJob: job };
}
