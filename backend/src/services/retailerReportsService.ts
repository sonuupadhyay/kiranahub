import fs from 'fs/promises';
import path from 'path';
import { Types } from 'mongoose';
import { DeliveryPartner, IShop, Wholesaler } from '../models/Business.js';
import { Category, Inventory, Product, StockMovement } from '../models/Catalog.js';
import { CommissionReversal, CommissionTransaction } from '../models/CommissionManagement.js';
import { SupplierCreditRepayment } from '../models/CreditManagement.js';
import {
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
  SupplierCreditAccount,
} from '../models/Finance.js';
import { TaxRecord } from '../models/FinanceAccounting.js';
import { Order, PosBill } from '../models/Orders.js';
import { Notification } from '../models/Platform.js';
import {
  CustomReportTemplate,
  REPORT_CATEGORIES,
  ReportAuditLog,
  ReportExportJob,
  RetailerReportSettings,
  ScheduledReport,
} from '../models/ReportManagement.js';
import {
  RetailerB2BPurchaseReceipt,
  RetailerBankAccount,
  RetailerCustomerRelation,
  RetailerDeliveryAssignment,
  RetailerPayout,
} from '../models/RetailerErp.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../utils/reportExporters.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { getRetailerFinanceSnapshot, sanitizeBankAccountView } from './retailerFinanceService.js';

const IST_OFFSET_MS = 330 * 60 * 1000;
const RETAILER_REPORTS_DIR = path.resolve(process.cwd(), 'private_reports', 'retailer');

export const REPORT_DATE_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'last_3_months',
  'last_6_months',
  'this_year',
  'last_year',
  'custom',
] as const;

export type ReportDatePreset = (typeof REPORT_DATE_PRESETS)[number];

export interface RetailerReportContext {
  shopId: Types.ObjectId;
  shop: IShop;
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  canViewSensitive: boolean;
}

export function formatInrFromPaise(paise: number): string {
  const rupees = (Number(paise || 0) / 100).toFixed(2);
  const [intPart, decPart] = rupees.split('.');
  const formattedInt = Number(intPart).toLocaleString('en-IN');
  return `₹${formattedInt}.${decPart}`;
}

export function maskPhoneNumber(mobile?: string | null): string {
  if (!mobile) return '—';
  const s = String(mobile).trim();
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-2)}`;
}

export function maskEmailAddress(email?: string | null): string {
  if (!email) return '—';
  const parts = String(email).split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function getIstParts(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
    h: shifted.getUTCHours(),
  };
}

function toIstDateKey(date: Date | string): string {
  const d = new Date(date);
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

function toIstMonthKey(date: Date | string): string {
  return toIstDateKey(date).slice(0, 7);
}

export function resolveRetailerReportWindow(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const now = new Date();
  const { y, m, d } = getIstParts(now);
  const todayStart = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const todayEnd = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  const preset = (params.preset || 'last_30_days') as ReportDatePreset;

  if (preset === 'today') {
    return { preset, from: todayStart, to: todayEnd, label: 'Today (IST)' };
  }
  if (preset === 'yesterday') {
    return {
      preset,
      from: new Date(todayStart.getTime() - 86400000),
      to: new Date(todayStart.getTime() - 1),
      label: 'Yesterday (IST)',
    };
  }
  if (preset === 'last_7_days') {
    return {
      preset,
      from: new Date(todayStart.getTime() - 6 * 86400000),
      to: todayEnd,
      label: 'Last 7 Days',
    };
  }
  if (preset === 'this_month') {
    return {
      preset,
      from: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: todayEnd,
      label: 'This Month',
    };
  }
  if (preset === 'last_month') {
    return {
      preset,
      from: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1),
      label: 'Last Month',
    };
  }
  if (preset === 'last_3_months') {
    return {
      preset,
      from: new Date(Date.UTC(y, m - 2, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: todayEnd,
      label: 'Last 3 Months',
    };
  }
  if (preset === 'last_6_months') {
    return {
      preset,
      from: new Date(Date.UTC(y, m - 5, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: todayEnd,
      label: 'Last 6 Months',
    };
  }
  if (preset === 'this_year') {
    return {
      preset,
      from: new Date(Date.UTC(y, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: todayEnd,
      label: `Year ${y}`,
    };
  }
  if (preset === 'last_year') {
    return {
      preset,
      from: new Date(Date.UTC(y - 1, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: new Date(Date.UTC(y, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1),
      label: `Year ${y - 1}`,
    };
  }
  if (preset === 'custom' && (params.startDate || params.endDate)) {
    const from = params.startDate
      ? new Date(`${params.startDate}T00:00:00+05:30`)
      : new Date(todayStart.getTime() - 29 * 86400000);
    const to = params.endDate ? new Date(`${params.endDate}T23:59:59.999+05:30`) : todayEnd;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'Invalid custom date range', 'INVALID_DATE_RANGE');
    }
    return {
      preset,
      from,
      to,
      label: `${toIstDateKey(from)} to ${toIstDateKey(to)}`,
    };
  }
  return {
    preset: 'last_30_days' as ReportDatePreset,
    from: new Date(todayStart.getTime() - 29 * 86400000),
    to: todayEnd,
    label: 'Last 30 Days',
  };
}

export async function emitRetailerReportEvent(
  shopId: Types.ObjectId | string,
  eventType: Extract<DomainEventType, `reports:${string}`>,
  payload: Record<string, unknown> = {}
) {
  try {
    await publishDomainEvent({
      eventType,
      aggregateType: 'shop_reports',
      aggregateId: String(shopId),
      payload: { shopId: String(shopId), ...payload },
    });
  } catch {
    // Non-fatal real-time emit
  }
}

export async function getOrCreateRetailerReportSettings(shopId: Types.ObjectId) {
  let doc = await RetailerReportSettings.findOne({ shopId });
  if (!doc) {
    doc = await RetailerReportSettings.create({ shopId });
  }
  return doc;
}

function getOrderCreatedAt(doc: unknown): Date {
  const raw = (doc as { createdAt?: Date | string } | null | undefined)?.createdAt;
  return raw ? new Date(raw) : new Date();
}

function isCancelledStatus(status?: string) {
  return status === 'cancelled' || status === 'rejected';
}

function isCompletedB2cStatus(status?: string) {
  return status === 'delivered' || status === 'partially_delivered' || status === 'completed';
}

function computeProductUnitCostLookup(
  inventories: Array<{
    productId: Types.ObjectId;
    batches?: Array<{ qty?: number; purchasePricePaise?: number }>;
  }>,
  grnReceipts: Array<{
    items?: Array<{
      shopProductId?: Types.ObjectId;
      wholesalerProductId?: Types.ObjectId;
      acceptedIntoShopQty?: number;
      costPricePaise?: number;
    }>;
  }>
) {
  const costMap = new Map<string, number>();

  for (const inv of inventories) {
    const pid = String(inv.productId);
    const validBatches = (inv.batches || []).filter(
      (b) => typeof b.purchasePricePaise === 'number' && b.purchasePricePaise > 0 && Number(b.qty || 0) > 0
    );
    if (validBatches.length > 0) {
      let totalQty = 0;
      let weightedCost = 0;
      for (const b of validBatches) {
        const q = Number(b.qty || 0);
        totalQty += q;
        weightedCost += q * Number(b.purchasePricePaise || 0);
      }
      if (totalQty > 0) {
        costMap.set(pid, Math.round(weightedCost / totalQty));
        continue;
      }
    }
    const fallbackBatches = (inv.batches || []).filter(
      (b) => typeof b.purchasePricePaise === 'number' && b.purchasePricePaise > 0
    );
    if (fallbackBatches.length > 0) {
      const avg = Math.round(
        fallbackBatches.reduce((sum, b) => sum + Number(b.purchasePricePaise || 0), 0) / fallbackBatches.length
      );
      if (avg > 0) costMap.set(pid, avg);
    }
  }

  // Fallback to verified GRN receipt costPricePaise ONLY when batch cost absent
  const grnAcc = new Map<string, { qty: number; sumCost: number }>();
  for (const grn of grnReceipts) {
    for (const item of grn.items || []) {
      const pid = item.shopProductId ? String(item.shopProductId) : '';
      const q = Number(item.acceptedIntoShopQty || 0);
      const cp = Number(item.costPricePaise || 0);
      if (pid && !costMap.has(pid) && q > 0 && cp > 0) {
        const cur = grnAcc.get(pid) || { qty: 0, sumCost: 0 };
        cur.qty += q;
        cur.sumCost += q * cp;
        grnAcc.set(pid, cur);
      }
    }
  }
  for (const [pid, acc] of grnAcc.entries()) {
    if (acc.qty > 0) costMap.set(pid, Math.round(acc.sumCost / acc.qty));
  }

  return costMap;
}

function getBatchAllocationUnitCost(item: {
  batchAllocations?: Array<{ qty?: number; unitCostPaise?: number }>;
}): number | null {
  const allocs = (item.batchAllocations || []).filter(
    (a) => typeof a.unitCostPaise === 'number' && a.unitCostPaise > 0 && Number(a.qty || 0) > 0
  );
  if (allocs.length === 0) return null;
  let qtySum = 0;
  let costSum = 0;
  for (const a of allocs) {
    const q = Number(a.qty || 0);
    qtySum += q;
    costSum += q * Number(a.unitCostPaise || 0);
  }
  return qtySum > 0 ? Math.round(costSum / qtySum) : null;
}

function buildAgeingBucket(dueDate?: Date | null, now = new Date()) {
  if (!dueDate) return 'not_yet_due' as const;
  const diffDays = Math.floor((now.getTime() - new Date(dueDate).getTime()) / 86400000);
  if (diffDays <= 0) return 'not_yet_due' as const;
  if (diffDays <= 30) return '1_30_days' as const;
  if (diffDays <= 60) return '31_60_days' as const;
  if (diffDays <= 90) return '61_90_days' as const;
  return 'over_90_days' as const;
}

// =========================================================================
// 1. REPORTS DASHBOARD (19 Cards + 11 Charts + 11 Date Presets)
// =========================================================================
export async function getReportsDashboard(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const now = new Date();
  const { y, m, d } = getIstParts(now);
  const todayStart = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const todayEnd = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const yearStart = new Date(Date.UTC(y - 1, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  const [
    b2cOrdersInWindow,
    b2cOrdersYearWindow,
    posBillsInWindow,
    posBillsYearWindow,
    b2bOrdersInWindow,
    inventories,
    shopProducts,
    grnReceipts,
    khataAccounts,
    khataTxnsInWindow,
    supplierCreditAccounts,
    financeSnap,
    categories,
    wholesalers,
  ] = await Promise.all([
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      createdAt: { $gte: yearStart, $lte: now },
    })
      .select('totalPaise status createdAt')
      .lean(),
    settings.includePosInSales
      ? PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: window.from, $lte: window.to } }).lean()
      : Promise.resolve([]),
    settings.includePosInSales
      ? PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: yearStart, $lte: now } })
          .select('totalPaise createdAt')
          .lean()
      : Promise.resolve([]),
    Order.find({
      orderType: 'b2b',
      buyerId: ctx.shop.ownerId,
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .select('totalPaise status paymentStatus createdAt sellerId')
      .lean(),
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    Product.find({ sellerType: 'shop', sellerId: ctx.shopId }).select('name sku categoryId sellingPricePaise mrpPaise').lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shopId }).select('items').lean(),
    ShopkeeperCreditAccount.find({ shopId: ctx.shopId }).lean(),
    ShopkeeperCreditTransaction.find({
      shopId: ctx.shopId,
      type: { $in: ['credit_sale', 'repayment', 'partial_repayment', 'full_repayment'] },
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
    SupplierCreditAccount.find({ buyerId: ctx.shop.ownerId }).lean(),
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: window.preset,
      startDate: params.startDate,
      endDate: params.endDate,
    }),
    Category.find().select('name').lean(),
    Wholesaler.find({ _id: { $in: [] } }).select('companyName businessName').lean(),
  ]);

  const wsIds = Array.from(new Set(supplierCreditAccounts.map((a) => String(a.wholesalerId))));
  const wsDocs = wsIds.length
    ? await Wholesaler.find({ _id: { $in: wsIds } }).select('companyName businessName').lean()
    : wholesalers;
  const wsNameMap = new Map(wsDocs.map((w) => [String(w._id), w.companyName || w.businessName || 'Wholesaler']));
  const catNameMap = new Map(categories.map((c) => [String(c._id), c.name]));
  const productMap = new Map(shopProducts.map((p) => [String(p._id), p]));
  const unitCostMap = computeProductUnitCostLookup(inventories, grnReceipts);

  const eligibleB2c = b2cOrdersInWindow.filter((o) => !isCancelledStatus(o.status));
  const cancelledB2c = b2cOrdersInWindow.filter((o) => isCancelledStatus(o.status));
  const completedB2c = eligibleB2c.filter((o) => isCompletedB2cStatus(o.status));

  const onlineGrossPaise = eligibleB2c.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const posGrossPaise = posBillsInWindow.reduce((s, p) => s + Number(p.totalPaise || 0), 0);
  const totalSalesRevenuePaise = onlineGrossPaise + posGrossPaise;
  const totalDiscountsPaise =
    eligibleB2c.reduce((s, o) => s + Number(o.discountPaise || 0), 0) +
    posBillsInWindow.reduce((s, p) => s + Number(p.discountPaise || 0), 0);
  const totalRefundsPaise = Number(financeSnap.kpis.totalRefundsPaise || 0);
  const netSalesRevenuePaise = Math.max(0, totalSalesRevenuePaise - totalRefundsPaise);

  const todaySalesPaise =
    b2cOrdersYearWindow
      .filter((o) => !isCancelledStatus(o.status) && getOrderCreatedAt(o) >= todayStart && getOrderCreatedAt(o) <= todayEnd)
      .reduce((s, o) => s + Number(o.totalPaise || 0), 0) +
    posBillsYearWindow
      .filter((p) => getOrderCreatedAt(p) >= todayStart && getOrderCreatedAt(p) <= todayEnd)
      .reduce((s, p) => s + Number(p.totalPaise || 0), 0);

  const monthlySalesPaise =
    b2cOrdersYearWindow
      .filter((o) => !isCancelledStatus(o.status) && getOrderCreatedAt(o) >= monthStart && getOrderCreatedAt(o) <= todayEnd)
      .reduce((s, o) => s + Number(o.totalPaise || 0), 0) +
    posBillsYearWindow
      .filter((p) => getOrderCreatedAt(p) >= monthStart && getOrderCreatedAt(p) <= todayEnd)
      .reduce((s, p) => s + Number(p.totalPaise || 0), 0);

  const totalEligibleOrders = eligibleB2c.length + posBillsInWindow.length;
  const averageOrderValuePaise =
    totalEligibleOrders > 0 ? Math.round(totalSalesRevenuePaise / totalEligibleOrders) : 0;

  // B2B wholesale spend (never mixed into B2C revenue)
  const totalB2bPurchasesPaise = b2bOrdersInWindow
    .filter((o) => !isCancelledStatus(o.status))
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);

  // Units sold & product/category aggregation
  let totalProductsSoldQty = 0;
  let verifiedCogsPaise = 0;
  let costCoveredLineCount = 0;
  let totalSoldLineCount = 0;

  const productPerfMap = new Map<
    string,
    { productId: string; name: string; sku: string; unitsSold: number; netSalesPaise: number }
  >();
  const categorySalesMap = new Map<string, { category: string; unitsSold: number; salesPaise: number }>();

  for (const order of eligibleB2c) {
    for (const item of order.items || []) {
      const qty = Math.max(0, Number(item.quantity || 0) - Number(item.cancelledQty || 0) - Number(item.returnedQty || 0));
      if (qty <= 0) continue;
      const lineRev = Math.round((Number(item.lineTotalPaise || 0) / Math.max(1, Number(item.quantity || 1))) * qty);
      totalProductsSoldQty += qty;

      const pid = String(item.productId);
      const pMeta = productMap.get(pid);
      const unitCost = getBatchAllocationUnitCost(item) ?? unitCostMap.get(pid) ?? null;
      totalSoldLineCount += 1;
      if (unitCost !== null) {
        costCoveredLineCount += 1;
        verifiedCogsPaise += unitCost * qty;
      }

      const pCur = productPerfMap.get(pid) || {
        productId: pid,
        name: item.name || pMeta?.name || 'Product',
        sku: item.sku || pMeta?.sku || '—',
        unitsSold: 0,
        netSalesPaise: 0,
      };
      pCur.unitsSold += qty;
      pCur.netSalesPaise += lineRev;
      productPerfMap.set(pid, pCur);

      const catName =
        item.categoryName ||
        (pMeta?.categoryId ? catNameMap.get(String(pMeta.categoryId)) : undefined) ||
        'Uncategorized';
      const cCur = categorySalesMap.get(catName) || { category: catName, unitsSold: 0, salesPaise: 0 };
      cCur.unitsSold += qty;
      cCur.salesPaise += lineRev;
      categorySalesMap.set(catName, cCur);
    }
  }

  for (const pos of posBillsInWindow) {
    for (const item of pos.items || []) {
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;
      const lineRev = Number(item.lineTotalPaise || 0);
      totalProductsSoldQty += qty;

      const pid = String(item.productId);
      const pMeta = productMap.get(pid);
      const unitCost = unitCostMap.get(pid) ?? null;
      totalSoldLineCount += 1;
      if (unitCost !== null) {
        costCoveredLineCount += 1;
        verifiedCogsPaise += unitCost * qty;
      }

      const pCur = productPerfMap.get(pid) || {
        productId: pid,
        name: item.name || pMeta?.name || 'POS Product',
        sku: pMeta?.sku || item.barcode || 'POS',
        unitsSold: 0,
        netSalesPaise: 0,
      };
      pCur.unitsSold += qty;
      pCur.netSalesPaise += lineRev;
      productPerfMap.set(pid, pCur);

      const catName = (pMeta?.categoryId ? catNameMap.get(String(pMeta.categoryId)) : undefined) || 'POS / Walk-in';
      const cCur = categorySalesMap.get(catName) || { category: catName, unitsSold: 0, salesPaise: 0 };
      cCur.unitsSold += qty;
      cCur.salesPaise += lineRev;
      categorySalesMap.set(catName, cCur);
    }
  }

  // Inventory stock valuation strictly from genuine cost basis
  let inventoryStockValuePaise = 0;
  let missingCostSkus = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const invBuckets = {
    in_stock: { count: 0, units: 0 },
    low_stock: { count: 0, units: 0 },
    out_of_stock: { count: 0, units: 0 },
    damaged: { count: 0, units: 0 },
    expired: { count: 0, units: 0 },
  };

  for (const inv of inventories) {
    const avail = Number(inv.availableStock || 0);
    const total = Number(inv.totalStock || 0);
    const thresh = Number(inv.lowStockThreshold || 10);
    const pid = String(inv.productId);
    const unitCost = unitCostMap.get(pid) ?? null;

    if (total > 0) {
      if (unitCost !== null) {
        inventoryStockValuePaise += total * unitCost;
      } else {
        missingCostSkus += 1;
      }
    }

    if (avail <= 0) {
      outOfStockCount += 1;
      invBuckets.out_of_stock.count += 1;
    } else if (avail <= thresh) {
      lowStockCount += 1;
      invBuckets.low_stock.count += 1;
      invBuckets.low_stock.units += avail;
    } else {
      invBuckets.in_stock.count += 1;
      invBuckets.in_stock.units += avail;
    }
    if (Number(inv.damagedStock || 0) > 0) {
      invBuckets.damaged.count += 1;
      invBuckets.damaged.units += Number(inv.damagedStock || 0);
    }
    if (Number(inv.expiredStock || 0) > 0) {
      invBuckets.expired.count += 1;
      invBuckets.expired.units += Number(inv.expiredStock || 0);
    }
  }

  const customerCreditOutstandingPaise = khataAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  const wholesalerCreditPayablePaise = supplierCreditAccounts.reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  const creditCollectedPaise = khataTxnsInWindow
    .filter(
      (t) =>
        ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) &&
        t.verificationStatus === 'verified' &&
        t.transactionStatus !== 'reversed'
    )
    .reduce((s, t) => s + Number(t.amountPaise || 0), 0);

  const platformCommissionPaise = Number(financeSnap.kpis.platformCommissionPaise || 0);
  const payoutsReceivedPaise = Number(financeSnap.kpis.completedPayoutPaise || 0);
  const pendingPayoutsPaise = Number(financeSnap.kpis.pendingPayoutPaise || 0) + Number(financeSnap.kpis.processingPayoutPaise || 0);
  const estimatedGrossProfitPaise = netSalesRevenuePaise - verifiedCogsPaise;
  const profitDataComplete = totalSoldLineCount === 0 || costCoveredLineCount === totalSoldLineCount;

  // --- Charts ---
  // 1. Daily Sales Trend + 5. B2B Purchases vs B2C Sales + 8. Customer Credit vs Collection + 11. Profit vs Expenses
  const dailyMap = new Map<
    string,
    {
      date: string;
      onlinePaise: number;
      posPaise: number;
      totalPaise: number;
      orders: number;
      b2bPurchasesPaise: number;
      creditIssuedPaise: number;
      collectedPaise: number;
      cogsPaise: number;
      commissionPaise: number;
    }
  >();

  const ensureDay = (dateKey: string) => {
    let row = dailyMap.get(dateKey);
    if (!row) {
      row = {
        date: dateKey,
        onlinePaise: 0,
        posPaise: 0,
        totalPaise: 0,
        orders: 0,
        b2bPurchasesPaise: 0,
        creditIssuedPaise: 0,
        collectedPaise: 0,
        cogsPaise: 0,
        commissionPaise: 0,
      };
      dailyMap.set(dateKey, row);
    }
    return row;
  };

  for (const o of eligibleB2c) {
    const dk = toIstDateKey(getOrderCreatedAt(o));
    const row = ensureDay(dk);
    const amt = Number(o.totalPaise || 0);
    row.onlinePaise += amt;
    row.totalPaise += amt;
    row.orders += 1;
    row.commissionPaise += (o.items || []).reduce((cs, it) => cs + Number(it.commissionPaise || 0), 0);
    for (const it of o.items || []) {
      const q = Math.max(0, Number(it.quantity || 0) - Number(it.cancelledQty || 0) - Number(it.returnedQty || 0));
      const uc = getBatchAllocationUnitCost(it) ?? unitCostMap.get(String(it.productId)) ?? 0;
      row.cogsPaise += q * uc;
    }
  }
  for (const p of posBillsInWindow) {
    const dk = toIstDateKey(getOrderCreatedAt(p));
    const row = ensureDay(dk);
    const amt = Number(p.totalPaise || 0);
    row.posPaise += amt;
    row.totalPaise += amt;
    row.orders += 1;
    for (const it of p.items || []) {
      const q = Number(it.quantity || 0);
      const uc = unitCostMap.get(String(it.productId)) ?? 0;
      row.cogsPaise += q * uc;
    }
  }
  for (const bo of b2bOrdersInWindow.filter((x) => !isCancelledStatus(x.status))) {
    const dk = toIstDateKey(getOrderCreatedAt(bo));
    ensureDay(dk).b2bPurchasesPaise += Number(bo.totalPaise || 0);
  }
  for (const kt of khataTxnsInWindow) {
    const dk = toIstDateKey(getOrderCreatedAt(kt));
    const row = ensureDay(dk);
    if (kt.type === 'credit_sale') row.creditIssuedPaise += Number(kt.amountPaise || 0);
    else if (kt.verificationStatus === 'verified' && kt.transactionStatus !== 'reversed') {
      row.collectedPaise += Number(kt.amountPaise || 0);
    }
  }

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // 2. Monthly Revenue Comparison (Current Year vs Previous Year 12 months)
  const monthPairs: Array<{ monthLabel: string; monthIndex: number; currentYearPaise: number; previousYearPaise: number }> = [];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthMap = new Map<string, number>();
  for (const o of b2cOrdersYearWindow) {
    if (isCancelledStatus(o.status)) continue;
    const mk = toIstMonthKey(getOrderCreatedAt(o));
    monthMap.set(mk, (monthMap.get(mk) || 0) + Number(o.totalPaise || 0));
  }
  for (const p of posBillsYearWindow) {
    const mk = toIstMonthKey(getOrderCreatedAt(p));
    monthMap.set(mk, (monthMap.get(mk) || 0) + Number(p.totalPaise || 0));
  }
  for (let i = 0; i < 12; i += 1) {
    const mStr = String(i + 1).padStart(2, '0');
    monthPairs.push({
      monthLabel: MONTH_NAMES[i],
      monthIndex: i + 1,
      currentYearPaise: monthMap.get(`${y}-${mStr}`) || 0,
      previousYearPaise: monthMap.get(`${y - 1}-${mStr}`) || 0,
    });
  }

  // 6. Payment Method Distribution
  const paymentMap = new Map<string, { method: string; orders: number; amountPaise: number }>();
  for (const o of eligibleB2c) {
    const method = o.paymentMode || 'cash';
    const cur = paymentMap.get(method) || { method, orders: 0, amountPaise: 0 };
    cur.orders += 1;
    cur.amountPaise += Number(o.totalPaise || 0);
    paymentMap.set(method, cur);
  }
  for (const p of posBillsInWindow) {
    const method = p.paymentMode || 'cash';
    const cur = paymentMap.get(method) || { method, orders: 0, amountPaise: 0 };
    cur.orders += 1;
    cur.amountPaise += Number(p.totalPaise || 0);
    paymentMap.set(method, cur);
  }
  const paymentMethodDistribution = Array.from(paymentMap.values()).map((r) => ({
    ...r,
    sharePct: totalSalesRevenuePaise > 0 ? Number(((r.amountPaise / totalSalesRevenuePaise) * 100).toFixed(1)) : 0,
  }));

  // 7. Order Status Distribution
  const statusMap = new Map<string, { status: string; count: number; amountPaise: number }>();
  for (const o of b2cOrdersInWindow) {
    const st = o.status || 'pending';
    const cur = statusMap.get(st) || { status: st, count: 0, amountPaise: 0 };
    cur.count += 1;
    cur.amountPaise += Number(o.totalPaise || 0);
    statusMap.set(st, cur);
  }

  // 9. Wholesaler Credit Utilization
  const wholesalerCreditUtilization = supplierCreditAccounts.map((acc) => {
    const limit = Number(acc.creditLimitPaise || 0);
    const used = Number(acc.outstandingPaise || 0);
    return {
      wholesalerId: String(acc.wholesalerId),
      wholesalerName: wsNameMap.get(String(acc.wholesalerId)) || 'Wholesaler',
      creditLimitPaise: limit,
      usedPaise: used,
      availablePaise: Math.max(0, limit - used),
    };
  });

  return {
    window: {
      preset: window.preset,
      from: window.from,
      to: window.to,
      label: window.label,
    },
    summaryCards: {
      totalSalesRevenuePaise,
      netSalesRevenuePaise,
      totalDiscountsPaise,
      totalRefundsPaise,
      todaySalesPaise,
      monthlySalesPaise,
      totalB2cOrders: b2cOrdersInWindow.length + posBillsInWindow.length,
      completedB2cOrders: completedB2c.length + posBillsInWindow.length,
      cancelledB2cOrders: cancelledB2c.length,
      averageOrderValuePaise,
      totalB2bPurchasesPaise,
      totalProductsSoldQty,
      inventoryStockValuePaise,
      inventoryValuationComplete: missingCostSkus === 0,
      missingCostSkus,
      lowStockOutOfStockCount: lowStockCount + outOfStockCount,
      lowStockCount,
      outOfStockCount,
      customerCreditOutstandingPaise,
      wholesalerCreditPayablePaise,
      creditCollectedPaise,
      platformCommissionPaise,
      payoutsReceivedPaise,
      pendingPayoutsPaise,
      estimatedGrossProfitPaise,
      profitDataComplete,
    },
    charts: {
      dailySalesTrend: dailySeries.map((r) => ({
        date: r.date,
        onlinePaise: r.onlinePaise,
        posPaise: r.posPaise,
        totalPaise: r.totalPaise,
        orders: r.orders,
      })),
      monthlyRevenueComparison: monthPairs,
      topSellingProducts: Array.from(productPerfMap.values())
        .sort((a, b) => b.netSalesPaise - a.netSalesPaise)
        .slice(0, 10),
      categoryWiseSales: Array.from(categorySalesMap.values())
        .sort((a, b) => b.salesPaise - a.salesPaise)
        .map((c) => ({
          ...c,
          sharePct: totalSalesRevenuePaise > 0 ? Number(((c.salesPaise / totalSalesRevenuePaise) * 100).toFixed(1)) : 0,
        })),
      b2bPurchasesVsB2cSales: dailySeries.map((r) => ({
        period: r.date,
        b2cSalesPaise: r.totalPaise,
        b2bPurchasesPaise: r.b2bPurchasesPaise,
      })),
      paymentMethodDistribution,
      orderStatusDistribution: Array.from(statusMap.values()),
      customerCreditVsCollection: dailySeries.map((r) => ({
        period: r.date,
        creditIssuedPaise: r.creditIssuedPaise,
        collectedPaise: r.collectedPaise,
      })),
      wholesalerCreditUtilization,
      inventoryHealthBreakdown: [
        { status: 'in_stock', label: 'In Stock', ...invBuckets.in_stock },
        { status: 'low_stock', label: 'Low Stock', ...invBuckets.low_stock },
        { status: 'out_of_stock', label: 'Out of Stock', ...invBuckets.out_of_stock },
        { status: 'damaged', label: 'Damaged', ...invBuckets.damaged },
        { status: 'expired', label: 'Expired', ...invBuckets.expired },
      ],
      profitVsExpensesTrend: dailySeries.map((r) => ({
        period: r.date,
        revenuePaise: r.totalPaise,
        cogsPaise: r.cogsPaise,
        commissionPaise: r.commissionPaise,
        grossProfitPaise: r.totalPaise - r.cogsPaise,
      })),
    },
  };
}

// =========================================================================
// 2. DAILY SALES REPORT
// =========================================================================
export async function getDailySalesReport(params: {
  ctx: RetailerReportContext;
  date?: string;
  paymentMethod?: string;
  orderStatus?: string;
  fulfillmentType?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const { y, m, d } = getIstParts(new Date());
  const defaultDate = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const selectedDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : defaultDate;

  const dayStart = new Date(`${selectedDate}T00:00:00+05:30`);
  const dayEnd = new Date(`${selectedDate}T23:59:59.999+05:30`);
  const prevStart = new Date(dayStart.getTime() - 86400000);
  const prevEnd = new Date(dayStart.getTime() - 1);

  const b2cFilter: Record<string, unknown> = {
    orderType: 'b2c',
    sellerType: 'shop',
    sellerId: ctx.shopId,
    createdAt: { $gte: dayStart, $lte: dayEnd },
  };
  if (params.paymentMethod && params.paymentMethod !== 'all') b2cFilter.paymentMode = params.paymentMethod;
  if (params.orderStatus && params.orderStatus !== 'all') b2cFilter.status = params.orderStatus;
  if (params.fulfillmentType && params.fulfillmentType !== 'all') b2cFilter.fulfillmentType = params.fulfillmentType;

  const posFilter: Record<string, unknown> = {
    shopId: ctx.shopId,
    createdAt: { $gte: dayStart, $lte: dayEnd },
  };
  if (params.paymentMethod && params.paymentMethod !== 'all') posFilter.paymentMode = params.paymentMethod;

  const [orders, posBills, prevOrders, prevPos, financeSnap] = await Promise.all([
    Order.find(b2cFilter).sort({ createdAt: -1 }).lean(),
    settings.includePosInSales && (!params.fulfillmentType || params.fulfillmentType === 'all' || params.fulfillmentType === 'pos_walkin')
      ? PosBill.find(posFilter).sort({ createdAt: -1 }).lean()
      : Promise.resolve([]),
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: prevStart, $lte: prevEnd },
    })
      .select('totalPaise')
      .lean(),
    settings.includePosInSales
      ? PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: prevStart, $lte: prevEnd } })
          .select('totalPaise')
          .lean()
      : Promise.resolve([]),
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: 'custom',
      startDate: selectedDate,
      endDate: selectedDate,
    }),
  ]);

  const eligibleOrders = orders.filter((o) => !isCancelledStatus(o.status));
  const cancelledOrders = orders.filter((o) => isCancelledStatus(o.status));

  const grossSalesPaise =
    eligibleOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0) +
    posBills.reduce((s, p) => s + Number(p.totalPaise || 0), 0);
  const discountsPaise =
    eligibleOrders.reduce((s, o) => s + Number(o.discountPaise || 0), 0) +
    posBills.reduce((s, p) => s + Number(p.discountPaise || 0), 0);
  const taxPaise =
    eligibleOrders.reduce((s, o) => s + Number(o.taxPaise || 0), 0) +
    posBills.reduce((s, p) => s + Number(p.taxPaise || 0), 0);
  const refundPaise = Number(financeSnap.kpis.totalRefundsPaise || 0);
  const netSalesPaise = Math.max(0, grossSalesPaise - refundPaise);
  const orderCount = eligibleOrders.length + posBills.length;
  const averageOrderValuePaise = orderCount > 0 ? Math.round(grossSalesPaise / orderCount) : 0;

  const prevDaySalesPaise =
    prevOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0) +
    prevPos.reduce((s, p) => s + Number(p.totalPaise || 0), 0);
  const vsPreviousDayPct =
    prevDaySalesPaise > 0 ? Number((((grossSalesPaise - prevDaySalesPaise) / prevDaySalesPaise) * 100).toFixed(1)) : grossSalesPaise > 0 ? 100 : 0;

  let cashSalesPaise = 0;
  let upiSalesPaise = 0;
  let onlineSalesPaise = 0;
  let creditSalesPaise = 0;

  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    orders: 0,
    salesPaise: 0,
  }));

  const bumpPaymentAndHour = (mode: string, amt: number, dt: Date) => {
    if (mode === 'cash') cashSalesPaise += amt;
    else if (mode === 'upi') upiSalesPaise += amt;
    else if (mode === 'shopkeeper_credit') creditSalesPaise += amt;
    else onlineSalesPaise += amt;

    const hr = getIstParts(dt).h;
    if (hourlyBuckets[hr]) {
      hourlyBuckets[hr].orders += 1;
      hourlyBuckets[hr].salesPaise += amt;
    }
  };

  for (const o of eligibleOrders) bumpPaymentAndHour(o.paymentMode, Number(o.totalPaise || 0), getOrderCreatedAt(o));
  for (const p of posBills) bumpPaymentAndHour(p.paymentMode, Number(p.totalPaise || 0), getOrderCreatedAt(p));

  const buyerIds = Array.from(new Set(eligibleOrders.map((o) => String(o.buyerId))));
  const users = buyerIds.length
    ? await User.find({ _id: { $in: buyerIds } }).select('fullName mobile').lean()
    : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const maskPii = !ctx.canViewSensitive || settings.maskCustomerPii;

  const transactions = [
    ...orders.map((o) => {
      const cust = userMap.get(String(o.buyerId));
      return {
        id: String(o._id),
        reference: o.orderNumber,
        channel: 'online_b2c' as const,
        createdAt: getOrderCreatedAt(o),
        customerName: cust?.fullName || 'Customer',
        customerMobile: maskPii ? maskPhoneNumber(cust?.mobile) : cust?.mobile || '—',
        status: o.status,
        paymentMode: o.paymentMode,
        paymentStatus: o.paymentStatus,
        fulfillmentType: o.fulfillmentType,
        subtotalPaise: Number(o.subtotalPaise || 0),
        discountPaise: Number(o.discountPaise || 0),
        taxPaise: Number(o.taxPaise || 0),
        totalPaise: Number(o.totalPaise || 0),
      };
    }),
    ...posBills.map((p) => ({
      id: String(p._id),
      reference: p.billNumber,
      channel: 'pos_walkin' as const,
      createdAt: getOrderCreatedAt(p),
      customerName: p.customerName || 'Walk-in Customer',
      customerMobile: maskPii ? maskPhoneNumber(p.customerMobile) : p.customerMobile || '—',
      status: 'completed',
      paymentMode: p.paymentMode,
      paymentStatus: 'paid',
      fulfillmentType: 'store_pickup',
      subtotalPaise: Number(p.subtotalPaise || 0),
      discountPaise: Number(p.discountPaise || 0),
      taxPaise: Number(p.taxPaise || 0),
      totalPaise: Number(p.totalPaise || 0),
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    selectedDate,
    summary: {
      grossSalesPaise,
      netSalesPaise,
      discountsPaise,
      refundPaise,
      taxPaise,
      orderCount,
      cancelledCount: cancelledOrders.length,
      averageOrderValuePaise,
      previousDaySalesPaise: prevDaySalesPaise,
      vsPreviousDayPct,
      cashSalesPaise,
      upiSalesPaise,
      onlineSalesPaise,
      creditSalesPaise,
    },
    hourlyBreakdown: hourlyBuckets,
    transactions,
  };
}

// =========================================================================
// 3. MONTHLY SALES REPORT (B2B Purchases strictly separated from Revenue)
// =========================================================================
export async function getMonthlySalesReport(params: {
  ctx: RetailerReportContext;
  year?: number;
  month?: number;
  paymentMethod?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const nowParts = getIstParts(new Date());
  const year = params.year && params.year >= 2020 ? Number(params.year) : nowParts.y;
  const month = params.month && params.month >= 1 && params.month <= 12 ? Number(params.month) : nowParts.m + 1;

  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const monthEnd = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1);
  const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1);

  const b2cYearQuery: Record<string, unknown> = {
    orderType: 'b2c',
    sellerType: 'shop',
    sellerId: ctx.shopId,
    createdAt: { $gte: yearStart, $lte: yearEnd },
  };
  if (params.paymentMethod && params.paymentMethod !== 'all') b2cYearQuery.paymentMode = params.paymentMethod;

  const posYearQuery: Record<string, unknown> = {
    shopId: ctx.shopId,
    createdAt: { $gte: yearStart, $lte: yearEnd },
  };
  if (params.paymentMethod && params.paymentMethod !== 'all') posYearQuery.paymentMode = params.paymentMethod;

  const [b2cYearOrders, posYearBills, b2bMonthOrders, financeSnap] = await Promise.all([
    Order.find(b2cYearQuery).lean(),
    settings.includePosInSales ? PosBill.find(posYearQuery).lean() : Promise.resolve([]),
    Order.find({
      orderType: 'b2b',
      buyerId: ctx.shop.ownerId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: monthStart, $lte: monthEnd },
    })
      .select('totalPaise')
      .lean(),
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: 'custom',
      startDate: toIstDateKey(monthStart),
      endDate: toIstDateKey(monthEnd),
    }),
  ]);

  const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlySeries = MONTH_LABELS.map((label, idx) => ({
    month: idx + 1,
    monthKey: `${year}-${String(idx + 1).padStart(2, '0')}`,
    label,
    grossSalesPaise: 0,
    discountsPaise: 0,
    taxPaise: 0,
    orders: 0,
  }));

  const daysInSelectedMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dailyBreakdown = Array.from({ length: daysInSelectedMonth }, (_, i) => ({
    day: i + 1,
    date: `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`,
    orders: 0,
    grossSalesPaise: 0,
  }));

  const catTotals = new Map<string, { category: string; salesPaise: number; units: number }>();

  for (const o of b2cYearOrders) {
    if (isCancelledStatus(o.status)) continue;
    const dt = getOrderCreatedAt(o);
    const parts = getIstParts(dt);
    const mIdx = parts.m;
    if (monthlySeries[mIdx]) {
      monthlySeries[mIdx].grossSalesPaise += Number(o.totalPaise || 0);
      monthlySeries[mIdx].discountsPaise += Number(o.discountPaise || 0);
      monthlySeries[mIdx].taxPaise += Number(o.taxPaise || 0);
      monthlySeries[mIdx].orders += 1;
    }
    if (mIdx === month - 1) {
      const dBucket = dailyBreakdown[parts.d - 1];
      if (dBucket) {
        dBucket.orders += 1;
        dBucket.grossSalesPaise += Number(o.totalPaise || 0);
      }
      for (const it of o.items || []) {
        const q = Math.max(0, Number(it.quantity || 0) - Number(it.cancelledQty || 0) - Number(it.returnedQty || 0));
        if (q <= 0) continue;
        const cat = it.categoryName || 'General';
        const cur = catTotals.get(cat) || { category: cat, salesPaise: 0, units: 0 };
        cur.units += q;
        cur.salesPaise += Number(it.lineTotalPaise || 0);
        catTotals.set(cat, cur);
      }
    }
  }

  for (const p of posYearBills) {
    const dt = getOrderCreatedAt(p);
    const parts = getIstParts(dt);
    const mIdx = parts.m;
    if (monthlySeries[mIdx]) {
      monthlySeries[mIdx].grossSalesPaise += Number(p.totalPaise || 0);
      monthlySeries[mIdx].discountsPaise += Number(p.discountPaise || 0);
      monthlySeries[mIdx].taxPaise += Number(p.taxPaise || 0);
      monthlySeries[mIdx].orders += 1;
    }
    if (mIdx === month - 1) {
      const dBucket = dailyBreakdown[parts.d - 1];
      if (dBucket) {
        dBucket.orders += 1;
        dBucket.grossSalesPaise += Number(p.totalPaise || 0);
      }
      const cur = catTotals.get('POS Walk-in') || { category: 'POS Walk-in', salesPaise: 0, units: 0 };
      for (const it of p.items || []) cur.units += Number(it.quantity || 0);
      cur.salesPaise += Number(p.totalPaise || 0);
      catTotals.set('POS Walk-in', cur);
    }
  }

  const currentMonthBucket = monthlySeries[month - 1];
  const prevMonthBucket = month > 1 ? monthlySeries[month - 2] : null;
  const momGrowthPct =
    prevMonthBucket && prevMonthBucket.grossSalesPaise > 0
      ? Number(
          (
            ((currentMonthBucket.grossSalesPaise - prevMonthBucket.grossSalesPaise) /
              prevMonthBucket.grossSalesPaise) *
            100
          ).toFixed(1)
        )
      : currentMonthBucket.grossSalesPaise > 0
      ? 100
      : 0;

  const activeMonths = monthlySeries.filter((x) => x.grossSalesPaise > 0);
  const bestMonth = activeMonths.length
    ? [...activeMonths].sort((a, b) => b.grossSalesPaise - a.grossSalesPaise)[0]
    : null;
  const lowestMonth = activeMonths.length
    ? [...activeMonths].sort((a, b) => a.grossSalesPaise - b.grossSalesPaise)[0]
    : null;

  const refundPaise = Number(financeSnap.kpis.totalRefundsPaise || 0);
  const b2bPurchasesExcludedPaise = b2bMonthOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);

  return {
    year,
    month,
    monthKey: currentMonthBucket.monthKey,
    summary: {
      grossSalesPaise: currentMonthBucket.grossSalesPaise,
      netSalesPaise: Math.max(0, currentMonthBucket.grossSalesPaise - refundPaise),
      discountsPaise: currentMonthBucket.discountsPaise,
      taxPaise: currentMonthBucket.taxPaise,
      refundPaise,
      orders: currentMonthBucket.orders,
      previousMonthSalesPaise: prevMonthBucket ? prevMonthBucket.grossSalesPaise : 0,
      momGrowthPct,
      bestMonth,
      lowestMonth,
      b2bPurchasesExcludedPaise,
    },
    monthlySeries,
    dailyBreakdown,
    categoryBreakdown: Array.from(catTotals.values()).sort((a, b) => b.salesPaise - a.salesPaise),
  };
}

// =========================================================================
// 4. PRODUCT SALES REPORT (Historical order-item snapshots, zero mutation)
// =========================================================================
export async function getProductSalesReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  category?: string;
  sortBy?: 'units_sold' | 'revenue' | 'profit_margin' | 'highest_returned';
  page?: number;
  limit?: number;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const windowDurationMs = Math.max(86400000, window.to.getTime() - window.from.getTime());
  const prevFrom = new Date(window.from.getTime() - windowDurationMs);
  const prevTo = new Date(window.from.getTime() - 1);

  const [b2cOrders, prevB2cOrders, posBills, shopProducts, inventories, grnReceipts, categories] = await Promise.all([
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: prevFrom, $lte: prevTo },
    })
      .select('items')
      .lean(),
    settings.includePosInSales
      ? PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: window.from, $lte: window.to } }).lean()
      : Promise.resolve([]),
    Product.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shopId }).select('items').lean(),
    Category.find().select('name').lean(),
  ]);

  const catMap = new Map(categories.map((c) => [String(c._id), c.name]));
  const prodCatalogMap = new Map(shopProducts.map((p) => [String(p._id), p]));
  const unitCostMap = computeProductUnitCostLookup(inventories, grnReceipts);

  const prevUnitsMap = new Map<string, number>();
  for (const po of prevB2cOrders) {
    for (const it of po.items || []) {
      const pid = String(it.productId);
      const q = Math.max(0, Number(it.quantity || 0) - Number(it.cancelledQty || 0) - Number(it.returnedQty || 0));
      prevUnitsMap.set(pid, (prevUnitsMap.get(pid) || 0) + q);
    }
  }

  type ProdAcc = {
    productId: string;
    name: string;
    sku: string;
    category: string;
    grossUnits: number;
    returnedQty: number;
    cancelledQty: number;
    netUnitsSold: number;
    grossSalesPaise: number;
    discountPaise: number;
    taxPaise: number;
    netSalesPaise: number;
    avgHistoricalUnitPricePaise: number;
    verifiedCogsPaise: number;
    costCoverageUnits: number;
    estimatedProfitPaise: number | null;
    marginPct: number | null;
    previousPeriodUnits: number;
    trendDeltaPct: number;
  };

  const aggMap = new Map<string, ProdAcc>();
  const ensureProd = (pid: string, name: string, sku: string, catName: string) => {
    let row = aggMap.get(pid);
    if (!row) {
      row = {
        productId: pid,
        name,
        sku,
        category: catName,
        grossUnits: 0,
        returnedQty: 0,
        cancelledQty: 0,
        netUnitsSold: 0,
        grossSalesPaise: 0,
        discountPaise: 0,
        taxPaise: 0,
        netSalesPaise: 0,
        avgHistoricalUnitPricePaise: 0,
        verifiedCogsPaise: 0,
        costCoverageUnits: 0,
        estimatedProfitPaise: null,
        marginPct: null,
        previousPeriodUnits: prevUnitsMap.get(pid) || 0,
        trendDeltaPct: 0,
      };
      aggMap.set(pid, row);
    }
    return row;
  };

  for (const o of b2cOrders) {
    const orderCancelled = isCancelledStatus(o.status);
    for (const it of o.items || []) {
      const pid = String(it.productId);
      const pCat = prodCatalogMap.get(pid);
      const catName =
        it.categoryName || (pCat?.categoryId ? catMap.get(String(pCat.categoryId)) : undefined) || 'General';
      const row = ensureProd(pid, it.name || pCat?.name || 'Product', it.sku || pCat?.sku || '—', catName);

      const orderedQty = Number(it.quantity || 0);
      const retQty = Number(it.returnedQty || 0);
      const cancQty = orderCancelled ? orderedQty : Number(it.cancelledQty || 0);
      const netQty = Math.max(0, orderedQty - cancQty - retQty);

      row.grossUnits += orderedQty;
      row.returnedQty += retQty;
      row.cancelledQty += cancQty;
      row.netUnitsSold += netQty;

      if (!orderCancelled && netQty > 0) {
        const unitPriceHist = Number(it.unitPricePaise || 0);
        const grossLine = unitPriceHist > 0 ? unitPriceHist * netQty : Number(it.lineTotalPaise || 0);
        const ratio = netQty / Math.max(1, orderedQty);
        const netLine = Math.round(Number(it.lineTotalPaise || 0) * ratio);
        row.grossSalesPaise += grossLine;
        row.discountPaise += Math.round(Number(it.discountPaise || 0) * ratio);
        row.taxPaise += Math.round(Number(it.taxPaise || 0) * ratio);
        row.netSalesPaise += netLine;

        const unitCost = getBatchAllocationUnitCost(it) ?? unitCostMap.get(pid) ?? null;
        if (unitCost !== null) {
          row.costCoverageUnits += netQty;
          row.verifiedCogsPaise += unitCost * netQty;
        }
      }
    }
  }

  for (const pos of posBills) {
    for (const it of pos.items || []) {
      const pid = String(it.productId);
      const pCat = prodCatalogMap.get(pid);
      const catName = (pCat?.categoryId ? catMap.get(String(pCat.categoryId)) : undefined) || 'POS / Walk-in';
      const row = ensureProd(pid, it.name || pCat?.name || 'POS Item', pCat?.sku || it.barcode || 'POS', catName);
      const q = Math.max(0, Number(it.quantity || 0));
      row.grossUnits += q;
      row.netUnitsSold += q;
      row.grossSalesPaise += Number(it.unitPricePaise || 0) * q || Number(it.lineTotalPaise || 0);
      row.taxPaise += Number(it.taxPaise || 0);
      row.netSalesPaise += Number(it.lineTotalPaise || 0);
      const uc = unitCostMap.get(pid) ?? null;
      if (uc !== null) {
        row.costCoverageUnits += q;
        row.verifiedCogsPaise += uc * q;
      }
    }
  }

  let rows = Array.from(aggMap.values()).map((r) => {
    r.avgHistoricalUnitPricePaise = r.netUnitsSold > 0 ? Math.round(r.grossSalesPaise / r.netUnitsSold) : 0;
    if (r.netUnitsSold > 0 && r.costCoverageUnits === r.netUnitsSold) {
      r.estimatedProfitPaise = r.netSalesPaise - r.verifiedCogsPaise;
      r.marginPct = r.netSalesPaise > 0 ? Number(((r.estimatedProfitPaise / r.netSalesPaise) * 100).toFixed(1)) : 0;
    }
    r.trendDeltaPct =
      r.previousPeriodUnits > 0
        ? Number((((r.netUnitsSold - r.previousPeriodUnits) / r.previousPeriodUnits) * 100).toFixed(1))
        : r.netUnitsSold > 0
        ? 100
        : 0;
    return r;
  });

  if (params.search) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }
  if (params.category && params.category !== 'all') {
    const cat = params.category.trim().toLowerCase();
    rows = rows.filter((r) => r.category.toLowerCase() === cat);
  }

  const sortBy = params.sortBy || 'revenue';
  rows.sort((a, b) => {
    if (sortBy === 'units_sold') return b.netUnitsSold - a.netUnitsSold;
    if (sortBy === 'highest_returned') return b.returnedQty - a.returnedQty;
    if (sortBy === 'profit_margin') return (b.marginPct ?? -9999) - (a.marginPct ?? -9999);
    return b.netSalesPaise - a.netSalesPaise;
  });

  const soldProductIds = new Set(Array.from(aggMap.keys()));
  const noSalesProducts = shopProducts
    .filter((p) => !soldProductIds.has(String(p._id)))
    .map((p) => ({
      productId: String(p._id),
      name: p.name,
      sku: p.sku,
      category: p.categoryId ? catMap.get(String(p.categoryId)) || 'General' : 'General',
      sellingPricePaise: Number(p.sellingPricePaise || 0),
    }));

  const decliningProducts = Array.from(aggMap.values())
    .filter((r) => r.previousPeriodUnits > 0 && r.netUnitsSold < r.previousPeriodUnits)
    .sort((a, b) => a.trendDeltaPct - b.trendDeltaPct)
    .slice(0, 10);

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || settings.defaultPageSize || 25)));
  const total = rows.length;
  const paginatedRows = rows.slice((page - 1) * limit, page * limit);

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    highlights: {
      bestSelling: [...rows].sort((a, b) => b.netUnitsSold - a.netUnitsSold)[0] || null,
      lowestSelling: [...rows].filter((r) => r.netUnitsSold > 0).sort((a, b) => a.netUnitsSold - b.netUnitsSold)[0] || null,
      mostReturned: [...rows].filter((r) => r.returnedQty > 0).sort((a, b) => b.returnedQty - a.returnedQty)[0] || null,
      noSalesCount: noSalesProducts.length,
      decliningCount: decliningProducts.length,
    },
    noSalesProducts: noSalesProducts.slice(0, 50),
    decliningProducts,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    rows: paginatedRows,
  };
}

// =========================================================================
// 5. CUSTOMER SALES REPORT (Integrated with CRM + Strict Masking)
// =========================================================================
export async function getCustomerSalesReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  segment?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const [relations, allShopOrders, allShopCredit] = await Promise.all([
    RetailerCustomerRelation.find({ shopId: ctx.shopId }).lean(),
    Order.find({ orderType: 'b2c', sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    ShopkeeperCreditAccount.find({ shopId: ctx.shopId }).lean(),
  ]);

  const customerIdsSet = new Set<string>();
  for (const r of relations) customerIdsSet.add(String(r.customerId));
  for (const o of allShopOrders) customerIdsSet.add(String(o.buyerId));
  for (const c of allShopCredit) customerIdsSet.add(String(c.customerId));

  const custIds = Array.from(customerIdsSet);
  const users = custIds.length ? await User.find({ _id: { $in: custIds } }).select('fullName mobile email').lean() : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const relationMap = new Map(relations.map((r) => [String(r.customerId), r]));
  const creditMap = new Map(allShopCredit.map((c) => [String(c.customerId), c]));

  const maskPii = !ctx.canViewSensitive || settings.maskCustomerPii;
  const dormantCutoff = new Date(Date.now() - 30 * 86400000);

  const customerAgg = new Map<
    string,
    {
      customerId: string;
      name: string;
      mobile: string;
      email: string;
      ordersInWindow: number;
      spendInWindowPaise: number;
      lifetimeOrders: number;
      lifetimeSpendPaise: number;
      creditOutstandingPaise: number;
      creditLimitPaise: number;
      lastOrderAt: Date | null;
      segment: 'high_value' | 'repeat' | 'new' | 'dormant' | 'active';
      tags: string[];
    }
  >();

  for (const cid of custIds) {
    const u = userMap.get(cid);
    const rel = relationMap.get(cid);
    const cr = creditMap.get(cid);
    customerAgg.set(cid, {
      customerId: cid,
      name: u?.fullName || 'Customer',
      mobile: maskPii ? maskPhoneNumber(u?.mobile) : u?.mobile || '—',
      email: maskPii ? maskEmailAddress(u?.email) : u?.email || '—',
      ordersInWindow: 0,
      spendInWindowPaise: 0,
      lifetimeOrders: 0,
      lifetimeSpendPaise: 0,
      creditOutstandingPaise: Number(cr?.outstandingPaise || 0),
      creditLimitPaise: Number(cr?.creditLimitPaise || 0),
      lastOrderAt: rel?.latestOrderAt || null,
      segment: 'new',
      tags: rel?.tags || [],
    });
  }

  for (const o of allShopOrders) {
    if (isCancelledStatus(o.status)) continue;
    const cid = String(o.buyerId);
    const acc = customerAgg.get(cid);
    if (!acc) continue;
    const dt = getOrderCreatedAt(o);
    acc.lifetimeOrders += 1;
    acc.lifetimeSpendPaise += Number(o.totalPaise || 0);
    if (!acc.lastOrderAt || dt > acc.lastOrderAt) acc.lastOrderAt = dt;
    if (dt >= window.from && dt <= window.to) {
      acc.ordersInWindow += 1;
      acc.spendInWindowPaise += Number(o.totalPaise || 0);
    }
  }

  let rows = Array.from(customerAgg.values()).map((c) => {
    if (c.lastOrderAt && c.lastOrderAt < dormantCutoff) c.segment = 'dormant';
    else if (c.lifetimeSpendPaise >= 500000) c.segment = 'high_value';
    else if (c.lifetimeOrders >= 2) c.segment = 'repeat';
    else if (c.lifetimeOrders === 1) c.segment = 'new';
    else c.segment = 'active';
    return c;
  });

  if (params.segment && params.segment !== 'all') {
    rows = rows.filter((r) => r.segment === params.segment);
  }
  if (params.search) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) => r.name.toLowerCase().includes(q) || r.mobile.toLowerCase().includes(q)
    );
  }

  rows.sort((a, b) => b.spendInWindowPaise - a.spendInWindowPaise || b.lifetimeSpendPaise - a.lifetimeSpendPaise);

  const summary = {
    totalCustomers: customerAgg.size,
    newCustomers: Array.from(customerAgg.values()).filter((r) => r.segment === 'new').length,
    repeatCustomers: Array.from(customerAgg.values()).filter((r) => r.segment === 'repeat').length,
    highValueCustomers: Array.from(customerAgg.values()).filter((r) => r.segment === 'high_value').length,
    dormantCustomers: Array.from(customerAgg.values()).filter((r) => r.segment === 'dormant').length,
    totalWindowSpendPaise: rows.reduce((s, r) => s + r.spendInWindowPaise, 0),
    piiMasked: maskPii,
  };

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || settings.defaultPageSize || 25)));
  const total = rows.length;

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    summary,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    rows: rows.slice((page - 1) * limit, page * limit),
  };
}

// =========================================================================
// 6. INVENTORY REPORT (Honest Cost Valuation — NEVER uses sellingPrice as cost)
// =========================================================================
export async function getInventoryReport(params: {
  ctx: RetailerReportContext;
  view?: 'all' | 'low_stock' | 'out_of_stock' | 'dead_stock' | 'fast_moving' | 'ageing' | 'movements';
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const view = params.view || 'all';
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);

  const [inventories, shopProducts, grnReceipts, recentOrders, recentPos, movements] = await Promise.all([
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    Product.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shopId }).select('items').lean(),
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: thirtyDaysAgo },
    })
      .select('items')
      .lean(),
    PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: thirtyDaysAgo } }).select('items').lean(),
    StockMovement.find({ sellerId: ctx.shopId }).sort({ createdAt: -1 }).limit(150).lean(),
  ]);

  const productMap = new Map(shopProducts.map((p) => [String(p._id), p]));
  const unitCostMap = computeProductUnitCostLookup(inventories, grnReceipts);

  const velocity30dMap = new Map<string, number>();
  for (const o of recentOrders) {
    for (const it of o.items || []) {
      const q = Math.max(0, Number(it.quantity || 0) - Number(it.cancelledQty || 0) - Number(it.returnedQty || 0));
      velocity30dMap.set(String(it.productId), (velocity30dMap.get(String(it.productId)) || 0) + q);
    }
  }
  for (const p of recentPos) {
    for (const it of p.items || []) {
      velocity30dMap.set(String(it.productId), (velocity30dMap.get(String(it.productId)) || 0) + Number(it.quantity || 0));
    }
  }

  let verifiedCostValuationPaise = 0;
  let retailSalesValuePaise = 0;
  let missingCostCount = 0;
  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalUnits = 0;
  let reservedUnits = 0;
  let damagedUnits = 0;

  const ageingBuckets = {
    age_0_30_units: 0,
    age_31_60_units: 0,
    age_61_90_units: 0,
    age_90_plus_units: 0,
  };

  let items = inventories.map((inv) => {
    const pid = String(inv.productId);
    const prod = productMap.get(pid);
    const total = Number(inv.totalStock || 0);
    const avail = Number(inv.availableStock || 0);
    const reserved = Number(inv.reservedStock || 0);
    const damaged = Number(inv.damagedStock || 0);
    const thresh = Number(inv.lowStockThreshold || 10);
    const verifiedCostPaise = unitCostMap.get(pid) ?? null;
    const sellingPricePaise = Number(prod?.sellingPricePaise || 0);

    totalUnits += total;
    reservedUnits += reserved;
    damagedUnits += damaged;
    retailSalesValuePaise += total * sellingPricePaise;

    if (total > 0) {
      if (verifiedCostPaise !== null) {
        verifiedCostValuationPaise += total * verifiedCostPaise;
      } else {
        missingCostCount += 1;
      }
    }

    let stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock' = 'in_stock';
    if (avail <= 0) {
      stockStatus = 'out_of_stock';
      outOfStockCount += 1;
    } else if (avail <= thresh) {
      stockStatus = 'low_stock';
      lowStockCount += 1;
    } else {
      inStockCount += 1;
    }

    let oldestBatchAgeDays = 0;
    for (const b of inv.batches || []) {
      const q = Number(b.qty || 0);
      if (q <= 0) continue;
      const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(b.receivedAt || now).getTime()) / 86400000));
      if (ageDays > oldestBatchAgeDays) oldestBatchAgeDays = ageDays;
      if (ageDays <= 30) ageingBuckets.age_0_30_units += q;
      else if (ageDays <= 60) ageingBuckets.age_31_60_units += q;
      else if (ageDays <= 90) ageingBuckets.age_61_90_units += q;
      else ageingBuckets.age_90_plus_units += q;
    }

    const soldLast30d = velocity30dMap.get(pid) || 0;
    const isDeadStock = total > 0 && soldLast30d === 0;
    const isFastMoving = soldLast30d >= 5;

    return {
      inventoryId: String(inv._id),
      productId: pid,
      name: prod?.name || 'Product',
      sku: prod?.sku || '—',
      totalStock: total,
      availableStock: avail,
      reservedStock: reserved,
      damagedStock: damaged,
      expiredStock: Number(inv.expiredStock || 0),
      lowStockThreshold: thresh,
      stockStatus,
      verifiedUnitCostPaise: verifiedCostPaise,
      costValuationPaise: verifiedCostPaise !== null ? total * verifiedCostPaise : null,
      costValuationComplete: total === 0 || verifiedCostPaise !== null,
      sellingPricePaise,
      retailValuePaise: total * sellingPricePaise,
      soldLast30d,
      isDeadStock,
      isFastMoving,
      oldestBatchAgeDays,
    };
  });

  if (view === 'low_stock') items = items.filter((i) => i.stockStatus === 'low_stock');
  else if (view === 'out_of_stock') items = items.filter((i) => i.stockStatus === 'out_of_stock');
  else if (view === 'dead_stock') items = items.filter((i) => i.isDeadStock);
  else if (view === 'fast_moving') items = items.filter((i) => i.isFastMoving).sort((a, b) => b.soldLast30d - a.soldLast30d);
  else if (view === 'ageing') items = items.sort((a, b) => b.oldestBatchAgeDays - a.oldestBatchAgeDays);

  if (params.search) {
    const q = params.search.trim().toLowerCase();
    items = items.filter((i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q));
  }

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || settings.defaultPageSize || 25)));
  const total = items.length;

  return {
    view,
    summary: {
      totalSkus: inventories.length,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      totalUnits,
      reservedUnits,
      damagedUnits,
      verifiedCostValuationPaise,
      retailSalesValuePaise,
      valuationComplete: missingCostCount === 0,
      missingCostSkus: missingCostCount,
      ageingBuckets,
    },
    movements: movements.map((m) => ({
      id: String(m._id),
      ledgerEntryId: m.ledgerEntryId,
      productId: String(m.productId),
      productName: productMap.get(String(m.productId))?.name || 'Product',
      type: m.type,
      deltaQty: m.deltaQty,
      previousStock: m.previousStock,
      updatedStock: m.updatedStock,
      reason: m.reason || m.notes || '',
      createdAt: (m as unknown as { createdAt?: Date }).createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    rows: items.slice((page - 1) * limit, page * limit),
  };
}

// =========================================================================
// 7. B2B PURCHASES REPORT (Strictly separated from B2C sales revenue)
// =========================================================================
export async function getB2bPurchasesReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const query: Record<string, unknown> = {
    orderType: 'b2b',
    buyerId: ctx.shop.ownerId,
    createdAt: { $gte: window.from, $lte: window.to },
  };
  if (params.status && params.status !== 'all') query.status = params.status;

  const [b2bOrders, grnReceipts] = await Promise.all([
    Order.find(query).sort({ createdAt: -1 }).lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shopId }).lean(),
  ]);

  const wsIds = Array.from(new Set(b2bOrders.map((o) => String(o.sellerId))));
  const wsDocs = wsIds.length ? await Wholesaler.find({ _id: { $in: wsIds } }).select('companyName businessName city').lean() : [];
  const wsMap = new Map(wsDocs.map((w) => [String(w._id), w]));

  const grnByOrder = new Map<
    string,
    { receivedQty: number; damagedQty: number; missingQty: number; rejectedQty: number; grnNumbers: string[] }
  >();
  for (const g of grnReceipts) {
    const oid = String(g.orderId);
    const cur = grnByOrder.get(oid) || { receivedQty: 0, damagedQty: 0, missingQty: 0, rejectedQty: 0, grnNumbers: [] };
    cur.receivedQty += Number(g.totalAcceptedQty || 0);
    cur.damagedQty += Number(g.totalDamagedQty || 0);
    cur.missingQty += Number(g.totalMissingQty || 0);
    cur.rejectedQty += Number(g.totalRejectedQty || 0);
    cur.grnNumbers.push(g.grnNumber);
    grnByOrder.set(oid, cur);
  }

  let rows = b2bOrders.map((o) => {
    const ws = wsMap.get(String(o.sellerId));
    const orderedQty = (o.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
    const dispatchedQty = (o.items || []).reduce((s, it) => s + Number(it.dispatchedQty || 0), 0);
    const grn = grnByOrder.get(String(o._id));
    const receivedQty = grn ? grn.receivedQty : (o.items || []).reduce((s, it) => s + Number(it.deliveredQty || 0), 0);

    return {
      orderId: String(o._id),
      orderNumber: o.orderNumber,
      wholesalerId: String(o.sellerId),
      wholesalerName: ws?.companyName || ws?.businessName || 'Wholesaler',
      createdAt: getOrderCreatedAt(o),
      status: o.status,
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      orderedQty,
      dispatchedQty,
      receivedQty,
      damagedQty: grn?.damagedQty || 0,
      pendingQty: Math.max(0, orderedQty - receivedQty),
      grnNumbers: grn?.grnNumbers || [],
      subtotalPaise: Number(o.subtotalPaise || 0),
      taxPaise: Number(o.taxPaise || 0),
      totalPaise: Number(o.totalPaise || 0),
    };
  });

  if (params.search) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) => r.orderNumber.toLowerCase().includes(q) || r.wholesalerName.toLowerCase().includes(q)
    );
  }

  const eligibleRows = rows.filter((r) => !isCancelledStatus(r.status));
  const summary = {
    excludedFromSalesRevenue: true,
    totalOrders: rows.length,
    eligibleOrders: eligibleRows.length,
    cancelledOrders: rows.length - eligibleRows.length,
    totalPurchaseSpendPaise: eligibleRows.reduce((s, r) => s + r.totalPaise, 0),
    totalTaxPaidPaise: eligibleRows.reduce((s, r) => s + r.taxPaise, 0),
    totalOrderedQty: eligibleRows.reduce((s, r) => s + r.orderedQty, 0),
    totalDispatchedQty: eligibleRows.reduce((s, r) => s + r.dispatchedQty, 0),
    totalReceivedGrnQty: eligibleRows.reduce((s, r) => s + r.receivedQty, 0),
    totalDamagedQty: eligibleRows.reduce((s, r) => s + r.damagedQty, 0),
  };

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || settings.defaultPageSize || 25)));
  const total = rows.length;

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    summary,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    rows: rows.slice((page - 1) * limit, page * limit),
  };
}

// =========================================================================
// 8. B2C ORDERS REPORT (Searchable, paginated, integrated with Module 7)
// =========================================================================
export async function getB2cOrdersReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  paymentMode?: string;
  paymentStatus?: string;
  fulfillmentType?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const query: Record<string, unknown> = {
    orderType: 'b2c',
    sellerType: 'shop',
    sellerId: ctx.shopId,
    createdAt: { $gte: window.from, $lte: window.to },
  };
  if (params.status && params.status !== 'all') query.status = params.status;
  if (params.paymentMode && params.paymentMode !== 'all') query.paymentMode = params.paymentMode;
  if (params.paymentStatus && params.paymentStatus !== 'all') query.paymentStatus = params.paymentStatus;
  if (params.fulfillmentType && params.fulfillmentType !== 'all') query.fulfillmentType = params.fulfillmentType;

  const [orders, assignments, partners] = await Promise.all([
    Order.find(query).sort({ createdAt: -1 }).lean(),
    RetailerDeliveryAssignment.find({ shopId: ctx.shopId }).select('orderId status deliveryPartnerId').lean(),
    DeliveryPartner.find({ shopId: ctx.shopId }).select('fullName').lean(),
  ]);

  const buyerIds = Array.from(new Set(orders.map((o) => String(o.buyerId))));
  const users = buyerIds.length ? await User.find({ _id: { $in: buyerIds } }).select('fullName mobile').lean() : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const partnerMap = new Map(partners.map((p) => [String(p._id), p.fullName]));
  const assignMap = new Map(assignments.map((a) => [String(a.orderId), a]));
  const maskPii = !ctx.canViewSensitive || settings.maskCustomerPii;

  let rows = orders.map((o) => {
    const cust = userMap.get(String(o.buyerId));
    const dlv = assignMap.get(String(o._id));
    return {
      orderId: String(o._id),
      orderNumber: o.orderNumber,
      createdAt: getOrderCreatedAt(o),
      customerName: cust?.fullName || 'Customer',
      customerMobile: maskPii ? maskPhoneNumber(cust?.mobile) : cust?.mobile || '—',
      itemCount: (o.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0),
      status: o.status,
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      fulfillmentType: o.fulfillmentType,
      deliveryPartner: dlv?.deliveryPartnerId ? partnerMap.get(String(dlv.deliveryPartnerId)) || 'Assigned Rider' : '—',
      deliveryAssignmentStatus: dlv?.status || 'unassigned',
      subtotalPaise: Number(o.subtotalPaise || 0),
      discountPaise: Number(o.discountPaise || 0),
      deliveryFeePaise: Number(o.deliveryFeePaise || 0),
      taxPaise: Number(o.taxPaise || 0),
      totalPaise: Number(o.totalPaise || 0),
    };
  });

  if (params.search) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.orderNumber.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerMobile.toLowerCase().includes(q)
    );
  }

  const eligible = rows.filter((r) => !isCancelledStatus(r.status));
  const summary = {
    totalOrders: rows.length,
    eligibleOrders: eligible.length,
    deliveredOrders: rows.filter((r) => isCompletedB2cStatus(r.status)).length,
    cancelledOrders: rows.length - eligible.length,
    grossValuePaise: eligible.reduce((s, r) => s + r.totalPaise, 0),
    totalDeliveryFeePaise: eligible.reduce((s, r) => s + r.deliveryFeePaise, 0),
  };

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || settings.defaultPageSize || 25)));
  const total = rows.length;

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    summary,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    rows: rows.slice((page - 1) * limit, page * limit),
  };
}

// =========================================================================
// 9. CREDIT OUTSTANDING REPORT (Strictly separated Customer vs Wholesaler)
// =========================================================================
export async function getCreditOutstandingReport(params: {
  ctx: RetailerReportContext;
  ledgerType?: 'all' | 'customer' | 'wholesaler';
  ageingBucket?: string;
  search?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const now = new Date();
  const maskPii = !ctx.canViewSensitive || settings.maskCustomerPii;

  const [khataAccounts, khataObligations, supplierAccounts] = await Promise.all([
    ShopkeeperCreditAccount.find({ shopId: ctx.shopId }).lean(),
    ShopkeeperRepaymentObligation.find({ shopId: ctx.shopId, status: { $in: ['open', 'partial', 'overdue'] } }).lean(),
    SupplierCreditAccount.find({ buyerId: ctx.shop.ownerId }).lean(),
  ]);

  const custIds = Array.from(new Set(khataAccounts.map((a) => String(a.customerId))));
  const wsIds = Array.from(new Set(supplierAccounts.map((a) => String(a.wholesalerId))));

  const [custUsers, wsDocs] = await Promise.all([
    custIds.length ? User.find({ _id: { $in: custIds } }).select('fullName mobile').lean() : Promise.resolve([]),
    wsIds.length ? Wholesaler.find({ _id: { $in: wsIds } }).select('companyName businessName mobile ownerDetails').lean() : Promise.resolve([]),
  ]);

  const custMap = new Map(custUsers.map((u) => [String(u._id), u]));
  const wsMap = new Map(wsDocs.map((w) => [String(w._id), w]));

  const custObsByAccount = new Map<string, typeof khataObligations>();
  for (const ob of khataObligations) {
    const aid = String(ob.accountId);
    const list = custObsByAccount.get(aid) || [];
    list.push(ob);
    custObsByAccount.set(aid, list);
  }

  const initAgeing = () => ({
    not_yet_due: 0,
    '1_30_days': 0,
    '31_60_days': 0,
    '61_90_days': 0,
    over_90_days: 0,
  });

  const customerAgeing = initAgeing();
  let customerRows = khataAccounts.map((acc) => {
    const user = custMap.get(String(acc.customerId));
    const outstanding = Number(acc.outstandingPaise || 0);
    const obs = custObsByAccount.get(String(acc._id)) || [];

    const rowAgeing = initAgeing();
    let allocatedObsPaise = 0;
    for (const ob of obs) {
      const rem = Number(ob.remainingPaise || 0);
      allocatedObsPaise += rem;
      const b = buildAgeingBucket(ob.dueDate, now);
      rowAgeing[b] += rem;
      customerAgeing[b] += rem;
    }
    const unallocated = Math.max(0, outstanding - allocatedObsPaise);
    if (unallocated > 0) {
      const b = buildAgeingBucket(acc.nextDueDate, now);
      rowAgeing[b] += unallocated;
      customerAgeing[b] += unallocated;
    }
    const primaryBucket =
      rowAgeing.over_90_days > 0
        ? 'over_90_days'
        : rowAgeing['61_90_days'] > 0
        ? '61_90_days'
        : rowAgeing['31_60_days'] > 0
        ? '31_60_days'
        : rowAgeing['1_30_days'] > 0
        ? '1_30_days'
        : 'not_yet_due';

    return {
      ledgerType: 'customer_receivable' as const,
      accountId: String(acc._id),
      partyId: String(acc.customerId),
      partyName: user?.fullName || 'Customer',
      partyContact: maskPii ? maskPhoneNumber(user?.mobile) : user?.mobile || '—',
      creditLimitPaise: Number(acc.creditLimitPaise || 0),
      outstandingPaise: outstanding,
      availableCreditPaise: Math.max(0, Number(acc.creditLimitPaise || 0) - outstanding),
      overduePaise:
        rowAgeing['1_30_days'] + rowAgeing['31_60_days'] + rowAgeing['61_90_days'] + rowAgeing.over_90_days,
      nextDueDate: acc.nextDueDate || null,
      ageingBucket: primaryBucket,
      ageingBreakdown: rowAgeing,
      status: acc.facilityStatus || acc.status,
    };
  });

  const wholesalerAgeing = initAgeing();
  let wholesalerRows = supplierAccounts.map((acc) => {
    const ws = wsMap.get(String(acc.wholesalerId));
    const outstanding = Number(acc.outstandingPaise || 0);
    const bucket = buildAgeingBucket(acc.nextDueDate, now);
    if (outstanding > 0) wholesalerAgeing[bucket] += outstanding;
    return {
      ledgerType: 'wholesaler_payable' as const,
      accountId: String(acc._id),
      partyId: String(acc.wholesalerId),
      partyName: ws?.companyName || ws?.businessName || 'Wholesaler',
      partyContact: ws?.mobile || ws?.ownerDetails?.mobile || '—',
      creditLimitPaise: Number(acc.creditLimitPaise || 0),
      outstandingPaise: outstanding,
      availableCreditPaise: Math.max(0, Number(acc.creditLimitPaise || 0) - outstanding),
      overduePaise: bucket === 'not_yet_due' ? 0 : outstanding,
      nextDueDate: acc.nextDueDate || null,
      ageingBucket: bucket,
      status: acc.status,
    };
  });

  if (params.ageingBucket && params.ageingBucket !== 'all') {
    customerRows = customerRows.filter((r) => r.ageingBucket === params.ageingBucket);
    wholesalerRows = wholesalerRows.filter((r) => r.ageingBucket === params.ageingBucket);
  }
  if (params.search) {
    const q = params.search.trim().toLowerCase();
    customerRows = customerRows.filter((r) => r.partyName.toLowerCase().includes(q));
    wholesalerRows = wholesalerRows.filter((r) => r.partyName.toLowerCase().includes(q));
  }

  return {
    ledgerType: params.ledgerType || 'all',
    summary: {
      customerReceivableTotalPaise: customerRows.reduce((s, r) => s + r.outstandingPaise, 0),
      customerOverduePaise: customerRows.reduce((s, r) => s + r.overduePaise, 0),
      customerAgeing,
      wholesalerPayableTotalPaise: wholesalerRows.reduce((s, r) => s + r.outstandingPaise, 0),
      wholesalerOverduePaise: wholesalerRows.reduce((s, r) => s + r.overduePaise, 0),
      wholesalerAgeing,
    },
    customerReceivables: params.ledgerType === 'wholesaler' ? [] : customerRows,
    wholesalerPayables: params.ledgerType === 'customer' ? [] : wholesalerRows,
  };
}

// =========================================================================
// 10. CREDIT COLLECTION REPORT (Only verified repayments counted as collected)
// =========================================================================
export async function getCreditCollectionReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  status?: 'all' | 'verified' | 'pending_verification' | 'rejected' | 'reversed';
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  const maskPii = !ctx.canViewSensitive || settings.maskCustomerPii;

  const [khataTxns, b2bRepayments] = await Promise.all([
    ShopkeeperCreditTransaction.find({
      shopId: ctx.shopId,
      type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] },
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
    SupplierCreditRepayment.find({
      buyerId: ctx.shop.ownerId,
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const custIds = Array.from(new Set(khataTxns.map((t) => String(t.customerId))));
  const users = custIds.length ? await User.find({ _id: { $in: custIds } }).select('fullName mobile').lean() : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  let rows = khataTxns.map((t) => {
    const cust = userMap.get(String(t.customerId));
    const isReversed = t.transactionStatus === 'reversed';
    const effectiveStatus = isReversed ? 'reversed' : t.verificationStatus || 'verified';
    return {
      transactionId: String(t._id),
      transactionRef: t.transactionRef,
      customerId: String(t.customerId),
      customerName: cust?.fullName || 'Customer',
      customerMobile: maskPii ? maskPhoneNumber(cust?.mobile) : cust?.mobile || '—',
      repaymentKind: t.type,
      amountPaise: Number(t.amountPaise || 0),
      paymentMethod: t.paymentMethod || 'cash',
      paymentReference: t.paymentReference || '—',
      verificationStatus: effectiveStatus,
      countedAsCollected: effectiveStatus === 'verified',
      createdAt: getOrderCreatedAt(t),
    };
  });

  if (params.status && params.status !== 'all') {
    rows = rows.filter((r) => r.verificationStatus === params.status);
  }

  const verifiedCollectedPaise = rows
    .filter((r) => r.countedAsCollected)
    .reduce((s, r) => s + r.amountPaise, 0);
  const pendingVerificationPaise = rows
    .filter((r) => r.verificationStatus === 'pending_verification')
    .reduce((s, r) => s + r.amountPaise, 0);
  const failedOrReversedPaise = rows
    .filter((r) => r.verificationStatus === 'rejected' || r.verificationStatus === 'reversed')
    .reduce((s, r) => s + r.amountPaise, 0);

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    summary: {
      verifiedCollectedPaise,
      verifiedCount: rows.filter((r) => r.countedAsCollected).length,
      pendingVerificationPaise,
      pendingCount: rows.filter((r) => r.verificationStatus === 'pending_verification').length,
      failedOrReversedPaise,
      failedCount: rows.filter((r) => r.verificationStatus === 'rejected' || r.verificationStatus === 'reversed').length,
      wholesalerRepaymentsVerifiedPaise: b2bRepayments
        .filter((r) => r.verificationStatus === 'verified')
        .reduce((s, r) => s + Number(r.amountPaidPaise || 0), 0),
      wholesalerRepaymentsPendingPaise: b2bRepayments
        .filter((r) => r.verificationStatus === 'pending_verification')
        .reduce((s, r) => s + Number(r.amountPaidPaise || 0), 0),
    },
    rows,
  };
}

// =========================================================================
// 11. COMMISSION REPORT (Reconciled with Module 12 Finance & Commission)
// =========================================================================
export async function getCommissionReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const [financeSnap, txns, reversals] = await Promise.all([
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: window.preset,
      startDate: params.startDate,
      endDate: params.endDate,
    }),
    CommissionTransaction.find({
      sellerType: 'shop',
      sellerId: ctx.shopId,
      transactionType: 'b2c',
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
    CommissionReversal.find({
      sellerType: 'shop',
      sellerId: ctx.shopId,
      transactionType: 'b2c',
      approvalStatus: 'approved',
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const grossCommissionPaise = Number(financeSnap.kpis.calculatedCommissionPaise || 0);
  const reversedCommissionPaise = Number(financeSnap.kpis.reversedCommissionPaise || 0);
  const netCommissionPaise = Number(financeSnap.kpis.platformCommissionPaise || 0);

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    reconciledWithFinanceModule: true,
    summary: {
      grossCommissionPaise,
      reversedCommissionPaise,
      netCommissionPaise,
      transactionCount: txns.length,
      reversalCount: reversals.length,
    },
    rows: txns.map((t) => ({
      transactionId: String(t._id),
      orderNumber: t.sourceOrderNumber || String(t.sourceOrderId || ''),
      commissionableBasePaise: Number(t.eligibleBasePaise || 0),
      commissionRatePct: Number((Number(t.rateBps || 0) / 100).toFixed(2)),
      commissionAmountPaise: Number(t.netCommissionPaise ?? t.calculatedCommissionPaise ?? 0),
      taxOnCommissionPaise: 0,
      status: t.status,
      createdAt: getOrderCreatedAt(t),
    })),
    reversals: reversals.map((r) => ({
      reversalId: String(r._id),
      orderNumber: r.orderNumber || '—',
      reversedAmountPaise: Number(r.reversalAmountPaise || 0),
      reason: r.reason || 'Order refund/cancellation',
      createdAt: getOrderCreatedAt(r as unknown as { createdAt?: Date }),
    })),
  };
}

// =========================================================================
// 12. PAYOUT REPORT (Reconciled with Module 12 + Masked Bank Details)
// =========================================================================
export async function getPayoutReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
  status?: 'all' | 'pending' | 'approved' | 'processing' | 'paid' | 'failed';
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const [financeSnap, payouts, settlements, bankAccounts] = await Promise.all([
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: window.preset,
      startDate: params.startDate,
      endDate: params.endDate,
    }),
    RetailerPayout.find({ shopId: ctx.shopId, createdAt: { $gte: window.from, $lte: window.to } })
      .sort({ createdAt: -1 })
      .lean(),
    Settlement.find({ beneficiaryType: 'shop', beneficiaryId: ctx.shopId, createdAt: { $gte: window.from, $lte: window.to } })
      .sort({ createdAt: -1 })
      .lean(),
    RetailerBankAccount.find({ shopId: ctx.shopId }).lean(),
  ]);

  const bankMap = new Map(
    bankAccounts.map((b) => [String(b._id), sanitizeBankAccountView(b as unknown as Record<string, unknown>)])
  );

  let rows = [
    ...payouts.map((p) => {
      const bank = p.bankAccountId ? bankMap.get(String(p.bankAccountId)) : undefined;
      return {
        payoutId: String(p._id),
        payoutRef: p.payoutId,
        source: 'retailer_payout' as const,
        amountPaise: Number(p.amountPaise || 0),
        grossPaise: Number(p.grossPaise || 0),
        deductionsPaise: Number(p.commissionPaise || 0) + Number(p.taxDeductionPaise || 0) + Number(p.refundDeductionPaise || 0),
        status: p.status as string,
        bankName: p.bankName || (bank as { bankName?: string } | undefined)?.bankName || 'Verified Bank',
        maskedAccountNumber: p.bankAccountMasked || bank?.accountNumberMasked || '****',
        utrReference: p.utrNumber || '—',
        createdAt: getOrderCreatedAt(p),
        settledAt: p.paidAt || null,
      };
    }),
    ...settlements.map((s) => ({
      payoutId: String(s._id),
      payoutRef: s.settlementRef || String(s._id),
      source: 'platform_settlement' as const,
      amountPaise: Number(s.netPayablePaise || 0),
      grossPaise: Number(s.grossPaise || 0),
      deductionsPaise: Number(s.platformFeePaise || 0) + Number(s.taxDeductionPaise || 0),
      status: s.status === 'settled' ? 'paid' : s.status,
      bankName: 'Primary Settlement Bank',
      maskedAccountNumber: s.bankAccountMasked || '****',
      utrReference: s.utrNumber || '—',
      createdAt: getOrderCreatedAt(s),
      settledAt: s.settledAt || null,
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  if (params.status && params.status !== 'all') {
    rows = rows.filter((r) => r.status === params.status);
  }

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    reconciledWithFinanceModule: true,
    summary: {
      totalSettledPaidPaise: Number(financeSnap.kpis.completedPayoutPaise || 0),
      pendingPayoutsPaise: Number(financeSnap.kpis.pendingPayoutPaise || 0) + Number(financeSnap.kpis.processingPayoutPaise || 0),
      availableToWithdrawPaise: Number(financeSnap.kpis.availableForSettlementPaise || 0),
      failedPayoutsPaise: rows.filter((r) => r.status === 'failed').reduce((s, r) => s + r.amountPaise, 0),
      totalCount: rows.length,
    },
    rows,
  };
}

// =========================================================================
// 13. PROFIT & LOSS REPORT (Transparent Methodology, No Double Counting)
// =========================================================================
export async function getProfitAndLossReport(params: {
  ctx: RetailerReportContext;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { ctx } = params;
  const settings = await getOrCreateRetailerReportSettings(ctx.shopId);
  const window = resolveRetailerReportWindow({
    preset: params.preset || settings.defaultDateRange,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const [b2cOrders, posBills, b2bOrders, inventories, grnReceipts, financeSnap, taxRecords] = await Promise.all([
    Order.find({
      orderType: 'b2c',
      sellerType: 'shop',
      sellerId: ctx.shopId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
    settings.includePosInSales
      ? PosBill.find({ shopId: ctx.shopId, createdAt: { $gte: window.from, $lte: window.to } }).lean()
      : Promise.resolve([]),
    Order.find({
      orderType: 'b2b',
      buyerId: ctx.shop.ownerId,
      status: { $nin: ['cancelled', 'rejected'] },
      createdAt: { $gte: window.from, $lte: window.to },
    })
      .select('totalPaise')
      .lean(),
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shopId }).lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shopId }).select('items').lean(),
    getRetailerFinanceSnapshot({
      shop: ctx.shop,
      preset: window.preset,
      startDate: params.startDate,
      endDate: params.endDate,
    }),
    TaxRecord.find({
      sellerId: ctx.shopId,
      transactionType: { $in: ['b2c', 'platform'] },
      createdAt: { $gte: window.from, $lte: window.to },
    }).lean(),
  ]);

  const unitCostMap = computeProductUnitCostLookup(inventories, grnReceipts);

  const grossOnlineSalesPaise = b2cOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const grossPosSalesPaise = posBills.reduce((s, p) => s + Number(p.totalPaise || 0), 0);
  const grossSalesRevenuePaise = grossOnlineSalesPaise + grossPosSalesPaise;
  const discountsAndCouponsPaise =
    b2cOrders.reduce((s, o) => s + Number(o.discountPaise || 0), 0) +
    posBills.reduce((s, p) => s + Number(p.discountPaise || 0), 0);
  const refundsAndReturnsPaise = Number(financeSnap.kpis.totalRefundsPaise || 0);
  const deliveryChargesCollectedPaise = b2cOrders.reduce((s, o) => s + Number(o.deliveryFeePaise || 0), 0);

  const netSalesRevenuePaise = Math.max(0, grossSalesRevenuePaise - refundsAndReturnsPaise);

  // Genuine COGS calculation from verified cost price ONLY (never fallback to sellingPrice)
  let verifiedCogsPaise = 0;
  let totalUnitsSold = 0;
  let unitsWithVerifiedCost = 0;

  for (const o of b2cOrders) {
    for (const it of o.items || []) {
      const q = Math.max(0, Number(it.quantity || 0) - Number(it.cancelledQty || 0) - Number(it.returnedQty || 0));
      if (q <= 0) continue;
      totalUnitsSold += q;
      const uc = getBatchAllocationUnitCost(it) ?? unitCostMap.get(String(it.productId)) ?? null;
      if (uc !== null) {
        unitsWithVerifiedCost += q;
        verifiedCogsPaise += uc * q;
      }
    }
  }
  for (const p of posBills) {
    for (const it of p.items || []) {
      const q = Math.max(0, Number(it.quantity || 0));
      if (q <= 0) continue;
      totalUnitsSold += q;
      const uc = unitCostMap.get(String(it.productId)) ?? null;
      if (uc !== null) {
        unitsWithVerifiedCost += q;
        verifiedCogsPaise += uc * q;
      }
    }
  }

  const cogsCoveragePct =
    totalUnitsSold > 0 ? Number(((unitsWithVerifiedCost / totalUnitsSold) * 100).toFixed(1)) : 100;
  const costDataIncomplete = totalUnitsSold > 0 && unitsWithVerifiedCost < totalUnitsSold;

  const grossProfitPaise = netSalesRevenuePaise - verifiedCogsPaise;
  const platformCommissionNetPaise = Number(financeSnap.kpis.platformCommissionPaise || 0);
  const taxGstPaise =
    taxRecords.length > 0
      ? taxRecords.reduce((s, t) => s + Number(t.totalTaxPaise || 0), 0)
      : b2cOrders.reduce((s, o) => s + Number(o.taxPaise || 0), 0) +
        posBills.reduce((s, p) => s + Number(p.taxPaise || 0), 0);

  // Explicit honesty: KiranaHub Retailer ERP currently tracks platform commissions & taxes, not store-level OpEx (Rent/Salaries/Electricity)
  const operatingExpensesPaise = 0;
  const expenseLedgerAvailable = false;
  const estimatedNetContributionBeforeOpExPaise = grossProfitPaise - platformCommissionNetPaise;

  // Excluded from P&L expenses to prevent double-counting
  const b2bPurchasesExcludedPaise = b2bOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const payoutsSettledExcludedPaise = Number(financeSnap.kpis.completedPayoutPaise || 0);

  return {
    window: { preset: window.preset, from: window.from, to: window.to, label: window.label },
    methodology: {
      revenueScope: 'Recognized B2C online orders (non-cancelled) + POS bills minus verified refunds',
      cogsScope: 'Weighted batch purchase cost / GRN cost for sold units (never uses selling price as cost)',
      costDataIncomplete,
      cogsCoveragePct,
      expenseLedgerAvailable,
      missingExpenseCategories: ['Store Rent', 'Utilities & Electricity', 'Staff Payroll', 'Packaging & Misc OpEx'],
      excludedNonOpExItems: {
        b2bPurchasesExcludedPaise,
        payoutsSettledExcludedPaise,
        note: 'B2B stock purchases and bank payouts are excluded from operating expenses to avoid double counting with COGS and recognized revenue.',
      },
    },
    statement: [
      { lineKey: 'gross_online_sales', label: 'Gross B2C Online Sales', category: 'revenue', amountPaise: grossOnlineSalesPaise },
      { lineKey: 'gross_pos_sales', label: 'Gross Walk-in POS Sales', category: 'revenue', amountPaise: grossPosSalesPaise },
      { lineKey: 'gross_revenue', label: 'Total Gross Sales Revenue', category: 'subtotal', amountPaise: grossSalesRevenuePaise },
      { lineKey: 'discounts_applied', label: 'Discounts & Coupons Given (Informational inside Net Total)', category: 'info', amountPaise: discountsAndCouponsPaise },
      { lineKey: 'refunds_returns', label: 'Less: Verified Refunds & Returns', category: 'deduction', amountPaise: -refundsAndReturnsPaise },
      { lineKey: 'net_sales_revenue', label: 'Net Sales Revenue', category: 'subtotal', amountPaise: netSalesRevenuePaise },
      {
        lineKey: 'verified_cogs',
        label: costDataIncomplete
          ? `Less: Verified Cost of Goods Sold (${cogsCoveragePct}% unit cost coverage)`
          : 'Less: Cost of Goods Sold (COGS)',
        category: 'cogs',
        amountPaise: -verifiedCogsPaise,
      },
      {
        lineKey: 'gross_profit',
        label: costDataIncomplete ? 'Estimated Gross Profit (Incomplete Cost Data)' : 'Gross Profit',
        category: 'subtotal',
        amountPaise: grossProfitPaise,
      },
      { lineKey: 'platform_commission', label: 'Less: Net Platform Commission', category: 'expense', amountPaise: -platformCommissionNetPaise },
      { lineKey: 'tax_gst_info', label: 'GST / Tax Collected (Pass-through Informational)', category: 'info', amountPaise: taxGstPaise },
      { lineKey: 'delivery_charges_info', label: 'Delivery Charges Collected (Included in Gross)', category: 'info', amountPaise: deliveryChargesCollectedPaise },
      {
        lineKey: 'operating_expenses',
        label: 'Less: Store Operating Expenses (External Ledger Not Tracked)',
        category: 'incomplete_flag',
        amountPaise: -operatingExpensesPaise,
      },
      {
        lineKey: 'net_operating_contribution',
        label:
          costDataIncomplete || !expenseLedgerAvailable
            ? 'Estimated Net Contribution (Before Unrecorded Store OpEx)'
            : 'Net Profit / Loss',
        category: 'total',
        amountPaise: estimatedNetContributionBeforeOpExPaise,
      },
    ],
    summary: {
      grossSalesRevenuePaise,
      netSalesRevenuePaise,
      verifiedCogsPaise,
      cogsCoveragePct,
      costDataIncomplete,
      grossProfitPaise,
      platformCommissionNetPaise,
      taxGstPaise,
      operatingExpensesPaise,
      expenseLedgerAvailable,
      estimatedNetContributionBeforeOpExPaise,
      b2bPurchasesExcludedPaise,
      payoutsSettledExcludedPaise,
    },
  };
}

// =========================================================================
// 14. CUSTOM REPORTS ENGINE + TEMPLATES
// =========================================================================
export async function listRetailerCustomTemplates(shopId: Types.ObjectId) {
  return CustomReportTemplate.find({ shopId }).sort({ updatedAt: -1 }).lean();
}

export async function createRetailerCustomTemplate(params: {
  ctx: RetailerReportContext;
  name: string;
  description?: string;
  category: string;
  selectedFields: string[];
  filters?: Record<string, unknown>;
  groupBy?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}) {
  if (!REPORT_CATEGORIES.includes(params.category as (typeof REPORT_CATEGORIES)[number])) {
    throw new AppError(400, 'Invalid report category', 'INVALID_CATEGORY');
  }
  const tpl = await CustomReportTemplate.create({
    templateRef: generateRef('RTPL'),
    shopId: params.ctx.shopId,
    name: params.name.trim(),
    description: params.description || '',
    category: params.category,
    reportKey: params.category,
    selectedFields: params.selectedFields,
    filters: params.filters || {},
    groupBy: params.groupBy || 'none',
    sortBy: params.sortBy || '',
    sortDir: params.sortDir || 'desc',
    createdBy: params.ctx.actorId,
    createdByName: params.ctx.actorName,
  });
  return tpl;
}

export async function deleteRetailerCustomTemplate(shopId: Types.ObjectId, id: string) {
  const doc = await CustomReportTemplate.findOneAndDelete({ _id: id, shopId });
  if (!doc) throw new AppError(404, 'Custom report template not found', 'TEMPLATE_NOT_FOUND');
  return doc;
}

export async function buildDatasetForReportKey(params: {
  ctx: RetailerReportContext;
  reportKey: string;
  filters?: Record<string, unknown>;
}): Promise<{
  title: string;
  category: string;
  dateRangeLabel: string;
  appliedFiltersLabel: string;
  summaryItems: Array<[string, string | number]>;
  headers: string[];
  rows: Array<Array<string | number>>;
  rawObjects: Array<Record<string, unknown>>;
}> {
  const f = params.filters || {};
  const preset = typeof f.preset === 'string' ? f.preset : undefined;
  const startDate = typeof f.startDate === 'string' ? f.startDate : undefined;
  const endDate = typeof f.endDate === 'string' ? f.endDate : undefined;
  const filterTags: string[] = [];
  for (const [k, v] of Object.entries(f)) {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') filterTags.push(`${k}=${String(v)}`);
  }
  const appliedFiltersLabel = filterTags.length ? filterTags.join(', ') : 'Default';

  switch (params.reportKey) {
    case 'daily_sales': {
      const data = await getDailySalesReport({
        ctx: params.ctx,
        date: typeof f.date === 'string' ? f.date : undefined,
        paymentMethod: typeof f.paymentMethod === 'string' ? f.paymentMethod : undefined,
        orderStatus: typeof f.orderStatus === 'string' ? f.orderStatus : undefined,
        fulfillmentType: typeof f.fulfillmentType === 'string' ? f.fulfillmentType : undefined,
      });
      return {
        title: `Daily Sales Report (${data.selectedDate})`,
        category: 'daily_sales',
        dateRangeLabel: data.selectedDate,
        appliedFiltersLabel,
        summaryItems: [
          ['Gross Sales', formatInrFromPaise(data.summary.grossSalesPaise)],
          ['Net Sales', formatInrFromPaise(data.summary.netSalesPaise)],
          ['Orders', data.summary.orderCount],
          ['AOV', formatInrFromPaise(data.summary.averageOrderValuePaise)],
        ],
        headers: ['Reference', 'Channel', 'Customer', 'Contact', 'Status', 'Payment', 'Total (INR)', 'Timestamp'],
        rows: data.transactions.map((t) => [
          t.reference,
          t.channel,
          t.customerName,
          t.customerMobile,
          t.status,
          t.paymentMode,
          formatInrFromPaise(t.totalPaise),
          toIstDateKey(t.createdAt),
        ]),
        rawObjects: data.transactions as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'monthly_sales': {
      const data = await getMonthlySalesReport({
        ctx: params.ctx,
        year: f.year ? Number(f.year) : undefined,
        month: f.month ? Number(f.month) : undefined,
        paymentMethod: typeof f.paymentMethod === 'string' ? f.paymentMethod : undefined,
      });
      return {
        title: `Monthly Sales Report (${data.monthKey})`,
        category: 'monthly_sales',
        dateRangeLabel: data.monthKey,
        appliedFiltersLabel,
        summaryItems: [
          ['Gross Sales', formatInrFromPaise(data.summary.grossSalesPaise)],
          ['Net Sales', formatInrFromPaise(data.summary.netSalesPaise)],
          ['MoM Growth %', `${data.summary.momGrowthPct}%`],
          ['B2B Purchases Excluded', formatInrFromPaise(data.summary.b2bPurchasesExcludedPaise)],
        ],
        headers: ['Month', 'Month Key', 'Orders', 'Gross Sales (INR)', 'Discounts (INR)', 'Tax (INR)'],
        rows: data.monthlySeries.map((m) => [
          m.label,
          m.monthKey,
          m.orders,
          formatInrFromPaise(m.grossSalesPaise),
          formatInrFromPaise(m.discountsPaise),
          formatInrFromPaise(m.taxPaise),
        ]),
        rawObjects: data.monthlySeries as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'product_sales': {
      const data = await getProductSalesReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        search: typeof f.search === 'string' ? f.search : undefined,
        category: typeof f.category === 'string' ? f.category : undefined,
        limit: 5000,
      });
      return {
        title: 'Product Sales Report',
        category: 'product_sales',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['SKUs Sold', data.pagination.total],
          ['Zero Sales SKUs', data.highlights.noSalesCount],
          ['Declining SKUs', data.highlights.decliningCount],
        ],
        headers: ['Product', 'SKU', 'Category', 'Net Units Sold', 'Returned Qty', 'Hist. Avg Unit Price', 'Net Sales (INR)', 'Margin %'],
        rows: data.rows.map((r) => [
          r.name,
          r.sku,
          r.category,
          r.netUnitsSold,
          r.returnedQty,
          formatInrFromPaise(r.avgHistoricalUnitPricePaise),
          formatInrFromPaise(r.netSalesPaise),
          r.marginPct === null ? 'Cost Missing' : `${r.marginPct}%`,
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'customer_sales': {
      const data = await getCustomerSalesReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        segment: typeof f.segment === 'string' ? f.segment : undefined,
        search: typeof f.search === 'string' ? f.search : undefined,
        limit: 5000,
      });
      return {
        title: 'Customer Sales Report',
        category: 'customer_sales',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Total Customers', data.summary.totalCustomers],
          ['Window Spend', formatInrFromPaise(data.summary.totalWindowSpendPaise)],
          ['PII Masked', data.summary.piiMasked ? 'Yes' : 'No'],
        ],
        headers: ['Customer Name', 'Contact', 'Segment', 'Window Orders', 'Window Spend (INR)', 'Lifetime Spend (INR)', 'Khata Outstanding (INR)'],
        rows: data.rows.map((r) => [
          r.name,
          r.mobile,
          r.segment,
          r.ordersInWindow,
          formatInrFromPaise(r.spendInWindowPaise),
          formatInrFromPaise(r.lifetimeSpendPaise),
          formatInrFromPaise(r.creditOutstandingPaise),
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'inventory': {
      const data = await getInventoryReport({
        ctx: params.ctx,
        view: (typeof f.view === 'string' ? f.view : 'all') as 'all',
        search: typeof f.search === 'string' ? f.search : undefined,
        limit: 5000,
      });
      return {
        title: 'Inventory Valuation & Stock Report',
        category: 'inventory',
        dateRangeLabel: 'Current Snapshot',
        appliedFiltersLabel,
        summaryItems: [
          ['Total SKUs', data.summary.totalSkus],
          ['Low/Out SKUs', data.summary.lowStockCount + data.summary.outOfStockCount],
          ['Verified Cost Value', formatInrFromPaise(data.summary.verifiedCostValuationPaise)],
          ['Valuation Status', data.summary.valuationComplete ? 'Complete' : `Incomplete (${data.summary.missingCostSkus} SKUs missing cost)`],
        ],
        headers: ['Product', 'SKU', 'Total', 'Available', 'Reserved', 'Status', 'Verified Unit Cost', 'Cost Value (INR)', '30d Sold'],
        rows: data.rows.map((r) => [
          r.name,
          r.sku,
          r.totalStock,
          r.availableStock,
          r.reservedStock,
          r.stockStatus,
          r.verifiedUnitCostPaise !== null ? formatInrFromPaise(r.verifiedUnitCostPaise) : 'Missing Cost',
          r.costValuationPaise !== null ? formatInrFromPaise(r.costValuationPaise) : 'Incomplete',
          r.soldLast30d,
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'b2b_purchases': {
      const data = await getB2bPurchasesReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        status: typeof f.status === 'string' ? f.status : undefined,
        search: typeof f.search === 'string' ? f.search : undefined,
        limit: 5000,
      });
      return {
        title: 'B2B Wholesale Purchases Report (Excluded from Sales Revenue)',
        category: 'b2b_purchases',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Total POs', data.summary.totalOrders],
          ['B2B Spend', formatInrFromPaise(data.summary.totalPurchaseSpendPaise)],
          ['Ordered Qty', data.summary.totalOrderedQty],
          ['GRN Received Qty', data.summary.totalReceivedGrnQty],
        ],
        headers: ['PO Number', 'Wholesaler', 'Status', 'Payment', 'Ordered Qty', 'Dispatched Qty', 'Received GRN Qty', 'Total (INR)'],
        rows: data.rows.map((r) => [
          r.orderNumber,
          r.wholesalerName,
          r.status,
          r.paymentMode,
          r.orderedQty,
          r.dispatchedQty,
          r.receivedQty,
          formatInrFromPaise(r.totalPaise),
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'b2c_orders': {
      const data = await getB2cOrdersReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        status: typeof f.status === 'string' ? f.status : undefined,
        paymentMode: typeof f.paymentMode === 'string' ? f.paymentMode : undefined,
        fulfillmentType: typeof f.fulfillmentType === 'string' ? f.fulfillmentType : undefined,
        search: typeof f.search === 'string' ? f.search : undefined,
        limit: 5000,
      });
      return {
        title: 'B2C Customer Orders Report',
        category: 'b2c_orders',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Total Orders', data.summary.totalOrders],
          ['Delivered', data.summary.deliveredOrders],
          ['Gross Order Value', formatInrFromPaise(data.summary.grossValuePaise)],
        ],
        headers: ['Order #', 'Customer', 'Contact', 'Status', 'Payment', 'Fulfillment', 'Items', 'Total (INR)', 'Date'],
        rows: data.rows.map((r) => [
          r.orderNumber,
          r.customerName,
          r.customerMobile,
          r.status,
          r.paymentMode,
          r.fulfillmentType,
          r.itemCount,
          formatInrFromPaise(r.totalPaise),
          toIstDateKey(r.createdAt),
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'credit_outstanding': {
      const data = await getCreditOutstandingReport({
        ctx: params.ctx,
        ledgerType: (typeof f.ledgerType === 'string' ? f.ledgerType : 'all') as 'all',
        ageingBucket: typeof f.ageingBucket === 'string' ? f.ageingBucket : undefined,
        search: typeof f.search === 'string' ? f.search : undefined,
      });
      const combined = [...data.customerReceivables, ...data.wholesalerPayables];
      return {
        title: 'Credit Outstanding & Ageing Report (Receivables vs Payables Separated)',
        category: 'credit_outstanding',
        dateRangeLabel: 'As of Today (IST)',
        appliedFiltersLabel,
        summaryItems: [
          ['Customer Receivables', formatInrFromPaise(data.summary.customerReceivableTotalPaise)],
          ['Customer Overdue', formatInrFromPaise(data.summary.customerOverduePaise)],
          ['Wholesaler Payables', formatInrFromPaise(data.summary.wholesalerPayableTotalPaise)],
        ],
        headers: ['Ledger Type', 'Party Name', 'Contact', 'Credit Limit', 'Outstanding', 'Overdue', 'Ageing Bucket', 'Status'],
        rows: combined.map((r) => [
          r.ledgerType,
          r.partyName,
          r.partyContact,
          formatInrFromPaise(r.creditLimitPaise),
          formatInrFromPaise(r.outstandingPaise),
          formatInrFromPaise(r.overduePaise),
          r.ageingBucket,
          r.status,
        ]),
        rawObjects: combined as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'credit_collection': {
      const data = await getCreditCollectionReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        status: (typeof f.status === 'string' ? f.status : 'all') as 'all',
      });
      return {
        title: 'Credit Collection Report (Verified Repayments Only)',
        category: 'credit_collection',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Verified Collected', formatInrFromPaise(data.summary.verifiedCollectedPaise)],
          ['Pending Verification', formatInrFromPaise(data.summary.pendingVerificationPaise)],
          ['Rejected / Reversed', formatInrFromPaise(data.summary.failedOrReversedPaise)],
        ],
        headers: ['Ref', 'Customer', 'Contact', 'Kind', 'Method', 'Amount (INR)', 'Verification Status', 'Counted?'],
        rows: data.rows.map((r) => [
          r.transactionRef,
          r.customerName,
          r.customerMobile,
          r.repaymentKind,
          r.paymentMethod,
          formatInrFromPaise(r.amountPaise),
          r.verificationStatus,
          r.countedAsCollected ? 'Yes' : 'No',
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'commission': {
      const data = await getCommissionReport({ ctx: params.ctx, preset, startDate, endDate });
      return {
        title: 'Platform Commission Report',
        category: 'commission',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Gross Commission', formatInrFromPaise(data.summary.grossCommissionPaise)],
          ['Approved Reversals', formatInrFromPaise(data.summary.reversedCommissionPaise)],
          ['Net Commission', formatInrFromPaise(data.summary.netCommissionPaise)],
        ],
        headers: ['Order #', 'Commissionable Base', 'Rate %', 'Commission (INR)', 'Tax on Comm.', 'Status', 'Date'],
        rows: data.rows.map((r) => [
          r.orderNumber,
          formatInrFromPaise(r.commissionableBasePaise),
          `${r.commissionRatePct}%`,
          formatInrFromPaise(r.commissionAmountPaise),
          formatInrFromPaise(r.taxOnCommissionPaise),
          r.status,
          toIstDateKey(r.createdAt),
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'payouts':
    case 'payouts_ledger':
    case 'settlements': {
      const data = await getPayoutReport({
        ctx: params.ctx,
        preset,
        startDate,
        endDate,
        status: (typeof f.status === 'string' ? f.status : 'all') as 'all',
      });
      return {
        title: 'Finance & Payout Settlement Report',
        category: 'payouts_ledger',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Settled Paid', formatInrFromPaise(data.summary.totalSettledPaidPaise)],
          ['Pending Payouts', formatInrFromPaise(data.summary.pendingPayoutsPaise)],
          ['Available to Withdraw', formatInrFromPaise(data.summary.availableToWithdrawPaise)],
        ],
        headers: ['Payout Ref', 'Source', 'Bank', 'Account', 'Gross', 'Deductions', 'Net Payout (INR)', 'Status', 'UTR'],
        rows: data.rows.map((r) => [
          r.payoutRef,
          r.source,
          r.bankName,
          r.maskedAccountNumber,
          formatInrFromPaise(r.grossPaise),
          formatInrFromPaise(r.deductionsPaise),
          formatInrFromPaise(r.amountPaise),
          r.status,
          r.utrReference,
        ]),
        rawObjects: data.rows as unknown as Array<Record<string, unknown>>,
      };
    }
    case 'profit_loss': {
      const data = await getProfitAndLossReport({ ctx: params.ctx, preset, startDate, endDate });
      return {
        title: 'Profit & Loss Statement',
        category: 'profit_loss',
        dateRangeLabel: data.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Net Sales Revenue', formatInrFromPaise(data.summary.netSalesRevenuePaise)],
          ['Verified COGS', formatInrFromPaise(data.summary.verifiedCogsPaise)],
          ['Net Platform Commission', formatInrFromPaise(data.summary.platformCommissionNetPaise)],
          ['Estimated Net Contribution', formatInrFromPaise(data.summary.estimatedNetContributionBeforeOpExPaise)],
        ],
        headers: ['Line Key', 'Particulars', 'Category', 'Amount (INR)'],
        rows: data.statement.map((s) => [s.lineKey, s.label, s.category, formatInrFromPaise(s.amountPaise)]),
        rawObjects: data.statement as unknown as Array<Record<string, unknown>>,
      };
    }
    default: {
      const dash = await getReportsDashboard({ ctx: params.ctx, preset, startDate, endDate });
      return {
        title: 'Retailer Reports Executive Overview',
        category: 'sales',
        dateRangeLabel: dash.window.label,
        appliedFiltersLabel,
        summaryItems: [
          ['Total Sales', formatInrFromPaise(dash.summaryCards.totalSalesRevenuePaise)],
          ['Net Sales', formatInrFromPaise(dash.summaryCards.netSalesRevenuePaise)],
          ['B2B Purchases', formatInrFromPaise(dash.summaryCards.totalB2bPurchasesPaise)],
          ['Net Contribution', formatInrFromPaise(dash.summaryCards.estimatedGrossProfitPaise)],
        ],
        headers: ['Date', 'Online B2C (INR)', 'Walk-in POS (INR)', 'Total Sales (INR)', 'Orders'],
        rows: dash.charts.dailySalesTrend.map((d) => [
          d.date,
          formatInrFromPaise(d.onlinePaise),
          formatInrFromPaise(d.posPaise),
          formatInrFromPaise(d.totalPaise),
          d.orders,
        ]),
        rawObjects: dash.charts.dailySalesTrend as unknown as Array<Record<string, unknown>>,
      };
    }
  }
}

export async function runCustomRetailerReport(params: {
  ctx: RetailerReportContext;
  reportKey: string;
  selectedFields?: string[];
  filters?: Record<string, unknown>;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  groupBy?: string;
}) {
  const dataset = await buildDatasetForReportKey({
    ctx: params.ctx,
    reportKey: params.reportKey,
    filters: params.filters,
  });

  const availableFields = dataset.rawObjects.length ? Object.keys(dataset.rawObjects[0]) : [];
  const chosenFields =
    params.selectedFields && params.selectedFields.length > 0
      ? params.selectedFields.filter((f) => availableFields.includes(f) || availableFields.length === 0)
      : availableFields;

  let records = [...dataset.rawObjects];
  if (params.sortBy && chosenFields.includes(params.sortBy)) {
    const dir = params.sortDir === 'asc' ? 1 : -1;
    records.sort((a, b) => {
      const av = a[params.sortBy!];
      const bv = b[params.sortBy!];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }

  let groupedSummary: Array<{ groupKey: string; count: number }> = [];
  if (params.groupBy && params.groupBy !== 'none') {
    const gMap = new Map<string, number>();
    for (const r of records) {
      const k = String(r[params.groupBy] ?? 'Other');
      gMap.set(k, (gMap.get(k) || 0) + 1);
    }
    groupedSummary = Array.from(gMap.entries()).map(([groupKey, count]) => ({ groupKey, count }));
  }

  return {
    title: dataset.title,
    reportKey: params.reportKey,
    dateRangeLabel: dataset.dateRangeLabel,
    availableFields,
    selectedFields: chosenFields,
    summaryItems: dataset.summaryItems,
    groupedSummary,
    totalRows: records.length,
    rows: records.slice(0, 500),
  };
}

// =========================================================================
// 15 & 16. UNIFIED EXPORTS (CSV / XLSX / PDF) + EXPORT HISTORY AUDIT
// =========================================================================
export async function generateRetailerReportExport(params: {
  ctx: RetailerReportContext;
  reportKey: string;
  format: 'csv' | 'xlsx' | 'pdf';
  language?: 'en' | 'hi';
  filters?: Record<string, unknown>;
  selectedFields?: string[];
}) {
  const settings = await getOrCreateRetailerReportSettings(params.ctx.shopId);
  let dataset = await buildDatasetForReportKey({
    ctx: params.ctx,
    reportKey: params.reportKey,
    filters: params.filters,
  });

  if (params.selectedFields && params.selectedFields.length > 0 && dataset.rawObjects.length > 0) {
    const valid = params.selectedFields.filter((f) => f in dataset.rawObjects[0]);
    if (valid.length > 0) {
      dataset = {
        ...dataset,
        headers: valid,
        rows: dataset.rawObjects.map((o) => valid.map((k) => {
          const val = o[k];
          if (k.toLowerCase().endsWith('paise') && typeof val === 'number') return formatInrFromPaise(val);
          return typeof val === 'string' || typeof val === 'number' ? val : String(val ?? '—');
        })),
      };
    }
  }

  const maxRows = Number(settings.maxExportRows || 10000);
  const cappedRows = dataset.rows.slice(0, maxRows);
  const exportRef = generateRef('REXP');
  const safeSlug = params.reportKey.replace(/[^a-z0-9_-]/gi, '_');
  const fileName = `${safeSlug}_${exportRef}.${params.format}`;
  const shopDir = path.join(RETAILER_REPORTS_DIR, String(params.ctx.shopId));
  await fs.mkdir(shopDir, { recursive: true });
  const filePath = path.join(shopDir, fileName);

  const generatedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

  let buf: Buffer;
  if (params.format === 'csv') {
    buf = buildCsvBuffer(dataset.headers, cappedRows);
  } else if (params.format === 'xlsx') {
    buf = buildXlsxBuffer({
      title: `${params.ctx.shop.name} — ${dataset.title}`,
      summaryRows: dataset.summaryItems,
      headers: dataset.headers,
      rows: cappedRows,
    });
  } else {
    buf = await buildPdfBuffer({
      title: dataset.title,
      platformName: `RashanHub — ${params.ctx.shop.name}`,
      category: dataset.category,
      dateRangeLabel: dataset.dateRangeLabel,
      appliedFiltersLabel: dataset.appliedFiltersLabel,
      generatedAt: `${generatedAt} IST`,
      summaryItems: dataset.summaryItems,
      headers: dataset.headers,
      rows: cappedRows,
    });
  }

  await fs.writeFile(filePath, buf);
  const retentionDays = Number(settings.exportRetentionDays || 14);
  const expiresAt = new Date(Date.now() + retentionDays * 86400000);

  const job = await ReportExportJob.create({
    exportRef,
    shopId: params.ctx.shopId,
    reportKey: params.reportKey,
    reportName: dataset.title,
    category: REPORT_CATEGORIES.includes(dataset.category as (typeof REPORT_CATEGORIES)[number])
      ? dataset.category
      : 'custom',
    format: params.format,
    language: params.language || 'en',
    filters: params.filters || {},
    requestedBy: params.ctx.actorId,
    requestedByName: params.ctx.actorName,
    requestedAt: new Date(),
    completedAt: new Date(),
    status: 'completed',
    rowCount: cappedRows.length,
    fileSizeBytes: buf.length,
    fileName,
    filePath,
    downloadToken: generateRef('DL'),
    expiresAt,
  });

  await ReportAuditLog.create({
    shopId: params.ctx.shopId,
    action: 'export_generated',
    reportKey: params.reportKey,
    format: params.format,
    filters: params.filters || {},
    actorId: params.ctx.actorId,
    actorName: params.ctx.actorName,
    rowCount: cappedRows.length,
    summary: `Exported ${dataset.title} as ${params.format.toUpperCase()} (${cappedRows.length} rows)`,
  });

  return { job, buffer: buf, fileName };
}

export async function listRetailerExportHistory(shopId: Types.ObjectId, limit = 50) {
  const [exports, audits] = await Promise.all([
    ReportExportJob.find({ shopId }).sort({ createdAt: -1 }).limit(limit).lean(),
    ReportAuditLog.find({ shopId }).sort({ createdAt: -1 }).limit(limit).lean(),
  ]);
  return { exports, audits };
}

export async function readRetailerExportFile(shopId: Types.ObjectId, exportId: string) {
  const job = await ReportExportJob.findOne({ _id: exportId, shopId }).select('+filePath').lean();
  if (!job) throw new AppError(404, 'Export job not found', 'EXPORT_NOT_FOUND');
  if (job.expiresAt && new Date(job.expiresAt) < new Date()) {
    throw new AppError(410, 'Export file has expired', 'EXPORT_EXPIRED');
  }
  const buffer = await fs.readFile(job.filePath || '');
  return { job, buffer };
}

// =========================================================================
// 17. SCHEDULED REPORTS (With Duplicate Guard & In-App Notification Fallback)
// =========================================================================
function computeScheduleBucketKey(cadence: string, now = new Date()): string {
  const dk = toIstDateKey(now);
  if (cadence === 'daily') return dk;
  if (cadence === 'monthly') return dk.slice(0, 7);
  if (cadence === 'financial_year') return `FY-${getIstParts(now).y}`;
  // weekly bucket
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  const startOfYear = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d.getTime() - startOfYear.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

export async function listRetailerScheduledReports(shopId: Types.ObjectId) {
  return ScheduledReport.find({ shopId }).sort({ createdAt: -1 }).lean();
}

export async function createRetailerScheduledReport(params: {
  ctx: RetailerReportContext;
  name: string;
  reportKey: string;
  format: 'csv' | 'xlsx' | 'pdf';
  cadence: 'daily' | 'weekly' | 'monthly' | 'financial_year' | 'custom';
  deliveryTime?: string;
  recipientEmails?: string[];
  filters?: Record<string, unknown>;
}) {
  const category = REPORT_CATEGORIES.includes(params.reportKey as (typeof REPORT_CATEGORIES)[number])
    ? params.reportKey
    : 'custom';
  const nextRunAt = new Date(Date.now() + 86400000);
  const sched = await ScheduledReport.create({
    scheduleRef: generateRef('RSCH'),
    shopId: params.ctx.shopId,
    name: params.name.trim(),
    reportKey: params.reportKey,
    category,
    filters: params.filters || {},
    format: params.format,
    cadence: params.cadence,
    deliveryTime: params.deliveryTime || '08:00',
    timezone: 'Asia/Kolkata',
    recipientUserIds: [params.ctx.actorId],
    recipientEmails: params.recipientEmails || [],
    isEnabled: true,
    nextRunAt,
    createdBy: params.ctx.actorId,
    createdByName: params.ctx.actorName,
  });
  return sched;
}

export async function executeRetailerScheduledReport(params: {
  ctx: RetailerReportContext;
  scheduleId: string;
  force?: boolean;
}) {
  const sched = await ScheduledReport.findOne({ _id: params.scheduleId, shopId: params.ctx.shopId });
  if (!sched) throw new AppError(404, 'Scheduled report not found', 'SCHEDULE_NOT_FOUND');

  const bucketKey = computeScheduleBucketKey(sched.cadence);
  if (!params.force && sched.lastScheduledBucketKey === bucketKey) {
    return {
      skippedDuplicate: true,
      bucketKey,
      schedule: sched,
      message: `Already executed for cadence window ${bucketKey}`,
    };
  }

  const { job } = await generateRetailerReportExport({
    ctx: params.ctx,
    reportKey: sched.reportKey,
    format: sched.format as 'csv' | 'xlsx' | 'pdf',
    filters: (sched.filters as Record<string, unknown>) || {},
  });

  // Deliver notification in-app (truthfully report unconfigured_mailer when SMTP email transport is absent)
  const mailerConfigured = Boolean(process.env.SMTP_HOST);
  const deliveryStatus = mailerConfigured ? 'delivered' : 'unconfigured_mailer';

  await Notification.create({
    userId: params.ctx.actorId,
    event: 'SCHEDULED_REPORT_EXECUTED',
    category: 'system',
    title: `Scheduled Report Ready: ${sched.name}`,
    message: `${job.reportName} (${job.format.toUpperCase()}, ${job.rowCount} rows) generated and archived.${
      mailerConfigured ? '' : ' Email SMTP not configured; stored safely in Export History.'
    }`,
    channel: 'in_app',
    entityType: 'scheduled_report',
    entityId: String(sched._id),
    metadata: { scheduleId: String(sched._id), exportJobId: String(job._id), reportKey: sched.reportKey },
  });

  sched.lastRunAt = new Date();
  sched.lastScheduledBucketKey = bucketKey;
  sched.lastDeliveryStatus = deliveryStatus;
  sched.nextRunAt = new Date(Date.now() + (sched.cadence === 'daily' ? 86400000 : sched.cadence === 'monthly' ? 30 * 86400000 : 7 * 86400000));
  sched.executionHistory.push({
    runAt: new Date(),
    status: deliveryStatus,
    rowCount: job.rowCount,
    deliveredCount: 1,
    exportJobId: job._id,
    error: '',
  });
  await sched.save();

  return {
    skippedDuplicate: false,
    bucketKey,
    deliveryStatus,
    exportJob: job,
    schedule: sched,
  };
}
