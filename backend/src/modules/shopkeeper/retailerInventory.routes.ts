import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { Order, PosBill } from '../../models/Orders.js';
import {
  RetailerB2BPurchaseReceipt,
  RetailerStaffAuditLog,
} from '../../models/RetailerErp.js';
import {
  RetailerInventoryBatch,
  RetailerStockAdjustment,
  RetailerStockOut,
  RetailerStockReceipt,
  RetailerStockReservation,
  RetailerStockTransfer,
  RetailerWarehouse,
} from '../../models/RetailerInventory.js';
import {
  addRetailerStockIn,
  approveRetailerStockTransferWorkflow,
  classifyExpiryDays,
  createRetailerStockAdjustment,
  createRetailerStockTransferWorkflow,
  decideRetailerStockAdjustment,
  decideRetailerStockReceipt,
  dispatchRetailerStockTransferWorkflow,
  ensureDefaultRetailerWarehouse,
  getRetailerInventorySettingsDoc,
  receiveRetailerStockTransferWorkflow,
  reconcileRetailerInventoryFromBatches,
  recordRetailerStockOut,
  syncRetailerBatchExpiryStatuses,
} from '../../services/retailerInventoryService.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

function parseInventoryDateRange(preset: string, fromStr?: string, toStr?: string) {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  if (preset === 'today') return { start: startOfDay(now), end: endOfDay(now) };
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { start: startOfDay(y), end: endOfDay(y) };
  }
  if (preset === 'last_7_days') {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return { start: startOfDay(s), end: endOfDay(now) };
  }
  if (preset === 'this_month') {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfDay(now) };
  }
  if (preset === 'last_month') {
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (preset === 'this_year') {
    return { start: new Date(now.getFullYear(), 0, 1), end: endOfDay(now) };
  }
  if (preset === 'custom' && fromStr && toStr) {
    const f = new Date(fromStr);
    const t = new Date(toStr);
    if (!Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime())) {
      return { start: startOfDay(f), end: endOfDay(t) };
    }
  }
  const s30 = new Date(now);
  s30.setDate(s30.getDate() - 29);
  return { start: startOfDay(s30), end: endOfDay(now) };
}

async function computeIncomingQtyByProduct(shopId: Types.ObjectId, ownerId: Types.ObjectId) {
  const [openB2bOrders, grns, inTransitTransfers] = await Promise.all([
    Order.find({
      orderType: 'b2b',
      buyerId: ownerId,
      status: { $in: ['pending', 'accepted', 'confirmed', 'processing', 'packed', 'ready_for_dispatch', 'dispatched', 'partially_delivered'] },
    })
      .select('_id items')
      .lean(),
    RetailerB2BPurchaseReceipt.find({ shopId }).select('orderId items').lean(),
    RetailerStockTransfer.find({ shopId, status: { $in: ['dispatched', 'in_transit', 'partially_received'] } })
      .select('productId inTransitQty')
      .lean(),
  ]);

  const receivedByOrderProd = new Map<string, number>();
  for (const g of grns) {
    for (const gi of g.items || []) {
      const k = `${String(g.orderId)}::${String(gi.wholesalerProductId)}`;
      receivedByOrderProd.set(k, (receivedByOrderProd.get(k) || 0) + (gi.receivedQty || 0));
    }
  }

  // Also map masterProductId / sku to shop products
  const shopProds = await Product.find({ sellerType: 'shop', sellerId: shopId })
    .select('_id masterProductId sku name')
    .lean();
  const byMaster = new Map<string, Types.ObjectId>();
  const byName = new Map<string, Types.ObjectId>();
  for (const sp of shopProds) {
    if (sp.masterProductId) byMaster.set(String(sp.masterProductId), sp._id);
    byName.set(String(sp.name).toLowerCase(), sp._id);
  }

  const incomingByShopProd = new Map<string, number>();
  let totalIncomingPoUnits = 0;

  for (const ord of openB2bOrders) {
    for (const item of ord.items || []) {
      const rec = receivedByOrderProd.get(`${String(ord._id)}::${String(item.productId)}`) || 0;
      const pendingQty = Math.max(0, (item.quantity || 0) - rec);
      if (pendingQty <= 0) continue;
      totalIncomingPoUnits += pendingQty;
      const matchedId =
        (item.masterProductId && byMaster.get(String(item.masterProductId))) ||
        byName.get(String(item.name || '').toLowerCase());
      if (matchedId) {
        const key = String(matchedId);
        incomingByShopProd.set(key, (incomingByShopProd.get(key) || 0) + pendingQty);
      }
    }
  }

  for (const trf of inTransitTransfers) {
    const qty = trf.inTransitQty || 0;
    if (qty > 0) {
      const key = String(trf.productId);
      incomingByShopProd.set(key, (incomingByShopProd.get(key) || 0) + qty);
      totalIncomingPoUnits += qty;
    }
  }

  return { incomingByShopProd, totalIncomingPoUnits };
}

function escapeCsvCell(v: unknown): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

export function createRetailerInventoryRouter() {
  const router = Router();
  router.use(requireRole('retail_shopkeeper'));

  async function resolveInvView(req: AuthenticatedRequest) {
    return resolveRetailerShopAccess(req.user!._id, ['inventory.view', 'inventory.manage', 'inventory.reports']);
  }

  // 1. OVERVIEW DASHBOARD (15 KPIs, 9 Charts, Presets & Custom Range, + backward-compat inventories/movements)
  router.get(
    '/overview',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const preset = String(req.query.preset || 'last_30_days');
      const { start, end } = parseInventoryDateRange(
        preset,
        req.query.from as string | undefined,
        req.query.to as string | undefined
      );

      await ensureDefaultRetailerWarehouse(shopId);
      await syncRetailerBatchExpiryStatuses(shopId);

      const [
        products,
        inventories,
        batches,
        movementsWindow,
        recentMovements,
        pendingReceiptsCount,
        pendingTransfersCount,
        b2cOrdersWindow,
        posBillsWindow,
        b2bOrdersWindow,
        grnsWindow,
        incomingInfo,
      ] = await Promise.all([
        Product.find({ sellerType: 'shop', sellerId: shopId })
          .populate('categoryId', 'name')
          .lean(),
        Inventory.find({ sellerId: shopId })
          .populate('productId', 'name sku brand unit packSize mrpPaise sellingPricePaise wholesalePricePaise')
          .lean(),
        RetailerInventoryBatch.find({ shopId }).lean(),
        StockMovement.find({ sellerId: shopId, createdAt: { $gte: start, $lte: end } })
          .sort({ createdAt: 1 })
          .lean(),
        StockMovement.find({ sellerId: shopId }).sort({ createdAt: -1 }).limit(100).lean(),
        RetailerStockReceipt.countDocuments({ shopId, status: { $in: ['draft', 'pending', 'partially_received'] } }),
        RetailerStockTransfer.countDocuments({
          shopId,
          status: { $in: ['draft', 'pending_approval', 'approved', 'dispatched', 'in_transit', 'partially_received'] },
        }),
        Order.find({
          sellerType: 'shop',
          sellerId: shopId,
          status: { $nin: ['cancelled', 'rejected'] },
          createdAt: { $gte: start, $lte: end },
        })
          .select('items createdAt totalPaise')
          .lean(),
        PosBill.find({ shopId, createdAt: { $gte: start, $lte: end } })
          .select('items createdAt totalPaise')
          .lean(),
        Order.find({
          orderType: 'b2b',
          buyerId: ctx.shop.ownerId,
          status: { $nin: ['cancelled', 'rejected'] },
          createdAt: { $gte: start, $lte: end },
        })
          .select('items createdAt totalPaise')
          .lean(),
        RetailerB2BPurchaseReceipt.find({ shopId, receivedAt: { $gte: start, $lte: end } }).lean(),
        computeIncomingQtyByProduct(shopId, ctx.shop.ownerId),
      ]);

      const invMap = new Map(
        inventories.map((i) => [
          String((i.productId as unknown as { _id?: Types.ObjectId })?._id || i.productId),
          i,
        ])
      );
      const batchByProd = new Map<string, typeof batches>();
      for (const b of batches) {
        const key = String(b.productId);
        if (!batchByProd.has(key)) batchByProd.set(key, []);
        batchByProd.get(key)!.push(b);
      }

      const now = new Date();
      let totalStockQty = 0;
      let availableStockQty = 0;
      let reservedStockQty = 0;
      let lowStockCount = 0;
      let outOfStockCount = 0;
      let totalStockValuePaise = 0;
      let totalIncomingFromProducts = 0;

      const catDistMap = new Map<string, { category: string; units: number; valuePaise: number; skus: number }>();
      const productStockRows: Array<{
        productId: string;
        name: string;
        sku: string;
        availableStock: number;
        totalStock: number;
        reorderLevel: number;
        valuePaise: number;
      }> = [];

      for (const p of products) {
        const inv = invMap.get(String(p._id));
        const total = inv?.totalStock ?? 0;
        const reserved = inv?.reservedStock ?? 0;
        const avail = inv?.availableStock ?? 0;
        const threshold = inv?.lowStockThreshold ?? 10;
        const incoming = incomingInfo.incomingByShopProd.get(String(p._id)) || 0;

        totalStockQty += total;
        availableStockQty += avail;
        reservedStockQty += reserved;
        totalIncomingFromProducts += incoming;

        if (avail <= 0) outOfStockCount += 1;
        else if (avail <= threshold) lowStockCount += 1;

        // Cost valuation: weighted average across active batches or product wholesalePricePaise
        const pBatches = (batchByProd.get(String(p._id)) || []).filter(
          (b) => b.remainingQty > 0 && b.status !== 'expired' && b.status !== 'quarantined' && b.purchasePricePaise !== undefined
        );
        let prodValPaise = 0;
        if (pBatches.length > 0) {
          prodValPaise = pBatches.reduce((sum, b) => sum + (b.remainingQty || 0) * (b.purchasePricePaise || 0), 0);
        } else if (typeof p.wholesalePricePaise === 'number' && p.wholesalePricePaise > 0) {
          prodValPaise = avail * p.wholesalePricePaise;
        }
        totalStockValuePaise += prodValPaise;

        const catName = ((p.categoryId as unknown as { name?: string })?.name) || 'Uncategorized';
        const catEntry = catDistMap.get(catName) || { category: catName, units: 0, valuePaise: 0, skus: 0 };
        catEntry.units += avail;
        catEntry.valuePaise += prodValPaise;
        catEntry.skus += 1;
        catDistMap.set(catName, catEntry);

        productStockRows.push({
          productId: String(p._id),
          name: p.name,
          sku: p.sku,
          availableStock: avail,
          totalStock: total,
          reorderLevel: threshold,
          valuePaise: prodValPaise,
        });
      }

      const expiringSoonProductIds = new Set<string>();
      const expiredProductIds = new Set<string>();
      const expiryCounts = {
        expired: 0,
        expiring_today: 0,
        expiring_3_days: 0,
        expiring_7_days: 0,
        expiring_15_days: 0,
        expiring_30_days: 0,
        safe: 0,
        no_expiry: 0,
      };
      for (const b of batches) {
        if ((b.remainingQty || 0) <= 0 && b.status !== 'expired') continue;
        const days = b.expiryDate ? Math.ceil((new Date(b.expiryDate).getTime() - now.getTime()) / 86400000) : null;
        const bucket = (b.status === 'expired' ? 'expired' : classifyExpiryDays(days)) as keyof typeof expiryCounts;
        expiryCounts[bucket] = (expiryCounts[bucket] || 0) + 1;
        if (bucket === 'expired') expiredProductIds.add(String(b.productId));
        else if (['expiring_today', 'expiring_3_days', 'expiring_7_days', 'expiring_15_days', 'expiring_30_days'].includes(bucket)) {
          expiringSoonProductIds.add(String(b.productId));
        }
      }

      // Movement daily aggregation for charts
      let totalStockInQty = 0;
      let totalStockOutQty = 0;
      const dailyMap = new Map<string, { date: string; stockIn: number; stockOut: number; adjustments: number; netDelta: number }>();
      for (const m of movementsWindow) {
        const dtKey = new Date((m as { createdAt?: Date }).createdAt || now).toISOString().slice(0, 10);
        const cur = dailyMap.get(dtKey) || { date: dtKey, stockIn: 0, stockOut: 0, adjustments: 0, netDelta: 0 };
        const qIn = m.qtyIn ?? (m.deltaQty > 0 ? m.deltaQty : 0);
        const qOut = m.qtyOut ?? (m.deltaQty < 0 ? Math.abs(m.deltaQty) : 0);
        if (m.type === 'stock_in' || m.type === 'return') totalStockInQty += qIn;
        if (['stock_out', 'sale', 'damaged', 'expired'].includes(m.type)) totalStockOutQty += qOut;
        if (m.type === 'adjustment') cur.adjustments += Math.abs(m.deltaQty || 0);
        cur.stockIn += qIn;
        cur.stockOut += qOut;
        cur.netDelta += m.deltaQty || 0;
        dailyMap.set(dtKey, cur);
      }

      // Daily B2C vs B2B chart series
      const b2cDaily = new Map<string, { date: string; salesUnits: number; revenuePaise: number }>();
      for (const o of b2cOrdersWindow) {
        const dKey = new Date((o as { createdAt?: Date }).createdAt || now).toISOString().slice(0, 10);
        const cur = b2cDaily.get(dKey) || { date: dKey, salesUnits: 0, revenuePaise: 0 };
        cur.salesUnits += (o.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
        cur.revenuePaise += o.totalPaise || 0;
        b2cDaily.set(dKey, cur);
      }
      for (const b of posBillsWindow) {
        const dKey = new Date((b as { createdAt?: Date }).createdAt || now).toISOString().slice(0, 10);
        const cur = b2cDaily.get(dKey) || { date: dKey, salesUnits: 0, revenuePaise: 0 };
        cur.salesUnits += (b.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
        cur.revenuePaise += b.totalPaise || 0;
        b2cDaily.set(dKey, cur);
      }

      const b2bDaily = new Map<string, { date: string; orderedUnits: number; receivedUnits: number }>();
      for (const o of b2bOrdersWindow) {
        const dKey = new Date((o as { createdAt?: Date }).createdAt || now).toISOString().slice(0, 10);
        const cur = b2bDaily.get(dKey) || { date: dKey, orderedUnits: 0, receivedUnits: 0 };
        cur.orderedUnits += (o.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
        b2bDaily.set(dKey, cur);
      }
      for (const g of grnsWindow) {
        const dKey = new Date(g.receivedAt || now).toISOString().slice(0, 10);
        const cur = b2bDaily.get(dKey) || { date: dKey, orderedUnits: 0, receivedUnits: 0 };
        cur.receivedUnits += g.totalAcceptedQty || 0;
        b2bDaily.set(dKey, cur);
      }

      // Valuation trend (cumulative movement net value approximation alongside closing valuation)
      const avgUnitCost = availableStockQty > 0 ? Math.round(totalStockValuePaise / availableStockQty) : 0;
      const dailyList = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
      const valuationTrends = dailyList.map((d) => ({
        date: d.date,
        netDeltaUnits: d.netDelta,
        estimatedValuePaise: Math.max(0, totalStockValuePaise + d.netDelta * avgUnitCost),
      }));

      return ok(res, {
        dateRange: { preset, start, end },
        kpis: {
          totalProducts: products.length,
          totalActiveSkus: products.filter((p) => p.isActive).length,
          totalStockQty,
          availableStockQty,
          reservedStockQty,
          incomingStockQty: incomingInfo.totalIncomingPoUnits || totalIncomingFromProducts,
          lowStockProducts: lowStockCount,
          outOfStockProducts: outOfStockCount,
          expiringSoonProducts: expiringSoonProductIds.size,
          expiredProducts: expiredProductIds.size,
          totalStockValuePaise,
          totalStockInQty,
          totalStockOutQty,
          pendingStockReceipts: pendingReceiptsCount,
          pendingStockTransfers: pendingTransfersCount,
        },
        charts: {
          stockMovementTrends: dailyList,
          dailyStockInVsOut: dailyList.map((d) => ({ date: d.date, stockIn: d.stockIn, stockOut: d.stockOut })),
          categoryStockDistribution: [...catDistMap.values()].sort((a, b) => b.units - a.units),
          topStockedProducts: [...productStockRows].sort((a, b) => b.availableStock - a.availableStock).slice(0, 8),
          lowStockProducts: [...productStockRows]
            .filter((x) => x.availableStock <= x.reorderLevel)
            .sort((a, b) => a.availableStock - b.availableStock)
            .slice(0, 10),
          expiryStatusDistribution: Object.entries(expiryCounts).map(([bucket, count]) => ({ bucket, count })),
          inventoryValuationTrends: valuationTrends,
          b2cSalesVsConsumption: [...b2cDaily.values()].sort((a, b) => a.date.localeCompare(b.date)),
          b2bPurchaseVsReceipts: [...b2bDaily.values()].sort((a, b) => a.date.localeCompare(b.date)),
        },
        // Backward compatibility for existing /shopkeeper/erp/inventory/overview consumers
        inventories,
        movements: recentMovements,
      });
    })
  );

  // 2. WAREHOUSES / STORAGE LOCATIONS
  router.get(
    '/warehouses',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      await ensureDefaultRetailerWarehouse(ctx.shop._id);
      const warehouses = await RetailerWarehouse.find({ shopId: ctx.shop._id })
        .sort({ isPrimary: -1, createdAt: 1 })
        .lean();
      return ok(res, warehouses);
    })
  );

  router.post(
    '/warehouses',
    validate(
      z.object({
        name: z.string().min(2).max(100),
        code: z.string().min(2).max(24).optional(),
        locationType: z.enum(['store_main', 'backroom', 'branch', 'warehouse', 'cold_storage']).default('backroom'),
        address: z.string().max(300).optional(),
        city: z.string().max(80).optional(),
        state: z.string().max(80).optional(),
        pincode: z.string().max(10).optional(),
        managerName: z.string().max(100).optional(),
        managerMobile: z.string().max(15).optional(),
        capacityUnits: z.number().int().min(1).default(5000),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      await ensureDefaultRetailerWarehouse(ctx.shop._id);
      const code = (req.body.code || `LOC-${Date.now().toString(36)}`).toUpperCase();
      const wh = await RetailerWarehouse.create({
        shopId: ctx.shop._id,
        ...req.body,
        code,
        isPrimary: false,
        isActive: true,
      });
      return ok(res, wh, 'Storage location added', 201);
    })
  );

  // 3. CURRENT STOCK (search, filter, sort, pagination, variant/batch/warehouse details)
  router.get(
    '/current-stock',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const search = String(req.query.search || '').trim().toLowerCase();
      const categoryId = String(req.query.categoryId || '').trim();
      const brand = String(req.query.brand || '').trim().toLowerCase();
      const warehouseId = String(req.query.warehouseId || '').trim();
      const stockStatus = String(req.query.stockStatus || '').trim();
      const batchNoFilter = String(req.query.batchNo || '').trim().toLowerCase();
      const sortBy = String(req.query.sortBy || 'updated_desc');

      await syncRetailerBatchExpiryStatuses(shopId);

      const [products, inventories, batches, incomingInfo] = await Promise.all([
        Product.find({ sellerType: 'shop', sellerId: shopId })
          .populate('categoryId', 'name slug')
          .lean(),
        Inventory.find({ sellerId: shopId }).lean(),
        RetailerInventoryBatch.find({ shopId }).lean(),
        computeIncomingQtyByProduct(shopId, ctx.shop.ownerId),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      const batchesByProd = new Map<string, typeof batches>();
      for (const b of batches) {
        const key = String(b.productId);
        if (!batchesByProd.has(key)) batchesByProd.set(key, []);
        batchesByProd.get(key)!.push(b);
      }

      let rows = products.map((p) => {
        const inv = invMap.get(String(p._id));
        const prodBatches = batchesByProd.get(String(p._id)) || [];
        const activeBatches = prodBatches.filter((b) => b.remainingQty > 0);
        const totalStock = inv?.totalStock ?? 0;
        const reservedStock = inv?.reservedStock ?? 0;
        const availableStock = inv?.availableStock ?? 0;
        const reorderLevel = inv?.lowStockThreshold ?? 10;
        const incomingStock = incomingInfo.incomingByShopProd.get(String(p._id)) || 0;
        const computedStatus =
          availableStock <= 0 ? 'out_of_stock' : availableStock <= reorderLevel ? 'low_stock' : 'in_stock';
        const warehouses = [
          ...new Set(
            activeBatches.map((b) => b.warehouseName).filter(Boolean)
          ),
        ];

        return {
          _id: String(p._id),
          inventoryId: inv ? String(inv._id) : null,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode || '',
          image: p.images?.[0] || '',
          categoryId: (p.categoryId as unknown as { _id?: Types.ObjectId })?._id
            ? String((p.categoryId as unknown as { _id: Types.ObjectId })._id)
            : String(p.categoryId || ''),
          categoryName: (p.categoryId as unknown as { name?: string })?.name || 'Uncategorized',
          brand: p.brand,
          variants: (p.variants || []).map((v) => ({
            variantId: v.variantId,
            label: v.label,
            sku: v.sku,
            unit: v.unit || p.unit,
            packSize: v.packSize || p.packSize,
            stockQty: v.stockQty ?? 0,
            status: v.status || 'active',
          })),
          unit: p.unit,
          packSize: p.packSize,
          totalStock,
          reservedStock,
          availableStock,
          incomingStock,
          damagedStock: inv?.damagedStock ?? 0,
          expiredStock: inv?.expiredStock ?? 0,
          reorderLevel,
          stockStatus: computedStatus,
          warehouses,
          warehouseStocks: inv?.warehouseStocks || [],
          batches: activeBatches,
          batchNumbers: activeBatches.map((b) => b.batchNo),
          sellingPricePaise: p.sellingPricePaise,
          wholesalePricePaise: p.wholesalePricePaise ?? null,
          lastUpdated: (inv as unknown as { updatedAt?: Date })?.updatedAt || (p as unknown as { updatedAt?: Date }).updatedAt,
        };
      });

      if (search) {
        rows = rows.filter(
          (r) =>
            r.name.toLowerCase().includes(search) ||
            r.sku.toLowerCase().includes(search) ||
            r.barcode.toLowerCase().includes(search) ||
            r.brand.toLowerCase().includes(search)
        );
      }
      if (categoryId) rows = rows.filter((r) => r.categoryId === categoryId);
      if (brand) rows = rows.filter((r) => r.brand.toLowerCase().includes(brand));
      if (stockStatus && stockStatus !== 'all') rows = rows.filter((r) => r.stockStatus === stockStatus);
      if (batchNoFilter) rows = rows.filter((r) => r.batchNumbers.some((b) => b.toLowerCase().includes(batchNoFilter)));
      if (warehouseId) {
        rows = rows.filter(
          (r) =>
            r.batches.some((b) => String(b.warehouseId) === warehouseId) ||
            r.warehouseStocks.some((w) => String(w.warehouseId) === warehouseId)
        );
      }

      if (sortBy === 'stock_asc') rows.sort((a, b) => a.availableStock - b.availableStock);
      else if (sortBy === 'stock_desc') rows.sort((a, b) => b.availableStock - a.availableStock);
      else if (sortBy === 'name_asc') rows.sort((a, b) => a.name.localeCompare(b.name));
      else rows.sort((a, b) => new Date(b.lastUpdated || 0).getTime() - new Date(a.lastUpdated || 0).getTime());

      const total = rows.length;
      const items = rows.slice(skip, skip + limit);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    })
  );

  // Update per-product reorder threshold
  router.patch(
    '/reorder-level/:productId',
    validate(z.object({ lowStockThreshold: z.number().int().min(0).max(100000) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const inv = await Inventory.findOneAndUpdate(
        { sellerId: ctx.shop._id, productId: req.params.productId },
        { $set: { lowStockThreshold: req.body.lowStockThreshold } },
        { new: true }
      );
      if (!inv) throw new AppError(404, 'Inventory record not found', 'NOT_FOUND');
      await reconcileRetailerInventoryFromBatches({
        shopId: ctx.shop._id,
        productId: String(req.params.productId),
        notifyOnThreshold: true,
      });
      return ok(res, inv, 'Reorder threshold updated');
    })
  );

  // 4. LOW STOCK & OUT OF STOCK
  router.get(
    '/low-stock',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const [inventories, receipts] = await Promise.all([
        Inventory.find({
          sellerId: shopId,
          $expr: { $and: [{ $gt: ['$availableStock', 0] }, { $lte: ['$availableStock', '$lowStockThreshold'] }] },
        })
          .populate('productId', 'name sku brand unit packSize categoryId wholesalePricePaise sellingPricePaise')
          .lean(),
        RetailerStockReceipt.find({ shopId, status: 'accepted' }).sort({ receivedAt: -1 }).lean(),
      ]);
      const lastReceiptMap = new Map<string, (typeof receipts)[number]>();
      for (const r of receipts) {
        if (!lastReceiptMap.has(String(r.productId))) lastReceiptMap.set(String(r.productId), r);
      }

      const items = inventories.map((i) => {
        const p = i.productId as unknown as {
          _id?: Types.ObjectId;
          name?: string;
          sku?: string;
          brand?: string;
          unit?: string;
          packSize?: string;
          categoryId?: Types.ObjectId;
        } | null;
        const lastRec = lastReceiptMap.get(String(p?._id || i.productId));
        const suggestedReorderQty = Math.max(10, (i.lowStockThreshold || 10) * 3 - i.availableStock);
        return {
          inventoryId: String(i._id),
          productId: String(p?._id || i.productId),
          name: p?.name || 'Product',
          sku: p?.sku || '—',
          brand: p?.brand || '',
          unit: p?.unit || 'pack',
          packSize: p?.packSize || '',
          categoryId: p?.categoryId ? String(p.categoryId) : '',
          currentStock: i.totalStock,
          reservedStock: i.reservedStock,
          availableStock: i.availableStock,
          reorderLevel: i.lowStockThreshold,
          suggestedReorderQty,
          lastPurchaseDate: lastRec?.receivedAt || null,
          preferredWholesaler: lastRec?.supplierName || null,
          preferredWholesalerId: lastRec?.wholesalerId ? String(lastRec.wholesalerId) : null,
          stockStatus: 'low_stock',
        };
      });
      items.sort((a, b) => a.availableStock - b.availableStock);
      return ok(res, items);
    })
  );

  router.get(
    '/out-of-stock',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const [inventories, receipts, lastSales, pendingPos] = await Promise.all([
        Inventory.find({ sellerId: shopId, availableStock: { $lte: 0 } })
          .populate('productId', 'name sku brand unit packSize status isActive')
          .lean(),
        RetailerStockReceipt.find({ shopId, status: 'accepted' }).sort({ receivedAt: -1 }).lean(),
        StockMovement.find({ sellerId: shopId, type: 'sale' }).sort({ createdAt: -1 }).limit(300).lean(),
        Order.find({
          orderType: 'b2b',
          buyerId: ctx.shop.ownerId,
          status: { $in: ['pending', 'accepted', 'processing', 'packed', 'dispatched', 'partially_delivered'] },
        })
          .select('orderNumber status items')
          .lean(),
      ]);

      const lastRecMap = new Map<string, (typeof receipts)[number]>();
      for (const r of receipts) {
        if (!lastRecMap.has(String(r.productId))) lastRecMap.set(String(r.productId), r);
      }
      const lastSaleMap = new Map<string, Date>();
      for (const s of lastSales) {
        if (!lastSaleMap.has(String(s.productId))) {
          lastSaleMap.set(String(s.productId), (s as { createdAt?: Date }).createdAt || new Date());
        }
      }

      const items = inventories.map((i) => {
        const p = i.productId as unknown as { _id?: Types.ObjectId; name?: string; sku?: string; unit?: string; packSize?: string; status?: string } | null;
        const prodId = String(p?._id || i.productId);
        const rec = lastRecMap.get(prodId);
        const matchingPo = pendingPos.find((po) =>
          (po.items || []).some((it) => String(it.name || '').toLowerCase() === String(p?.name || '').toLowerCase())
        );
        return {
          inventoryId: String(i._id),
          productId: prodId,
          name: p?.name || 'Product',
          sku: p?.sku || '—',
          unit: p?.unit || 'pack',
          packSize: p?.packSize || '',
          lastKnownStock: i.totalStock,
          reservedQty: i.reservedStock,
          outOfStockSince: (i as unknown as { updatedAt?: Date }).updatedAt || new Date(),
          lastSaleAt: lastSaleMap.get(prodId) || null,
          preferredWholesaler: rec?.supplierName || null,
          preferredWholesalerId: rec?.wholesalerId ? String(rec.wholesalerId) : null,
          replenishmentStatus: matchingPo ? `PO ${matchingPo.orderNumber} (${matchingPo.status})` : 'Needs Reorder',
          productStatus: p?.status || 'out_of_stock',
        };
      });
      return ok(res, items);
    })
  );

  // 5. ADD STOCK & STOCK IN MANAGEMENT
  router.get(
    '/stock-in',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const status = String(req.query.status || '').trim();
      const sourceType = String(req.query.sourceType || '').trim();

      const filter: Record<string, unknown> = { shopId: ctx.shop._id };
      if (status && status !== 'all') filter.status = status;
      if (sourceType && sourceType !== 'all') filter.sourceType = sourceType;

      const [items, total] = await Promise.all([
        RetailerStockReceipt.find(filter)
          .populate('productId', 'name sku unit packSize')
          .sort({ receivedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        RetailerStockReceipt.countDocuments(filter),
      ]);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    })
  );

  const stockInSchema = z.object({
    productId: z.string(),
    variantId: z.string().optional(),
    quantity: z.number().int().positive(),
    damagedQty: z.number().int().min(0).default(0),
    batchNo: z.string().min(2).max(60),
    manufacturingDate: z.string().optional(),
    expiryDate: z.string().optional(),
    purchasePricePaise: z.number().int().min(0).optional(),
    supplierName: z.string().max(150).optional(),
    wholesalerId: z.string().optional(),
    warehouseId: z.string().optional(),
    invoiceNumber: z.string().max(80).optional(),
    purchaseReference: z.string().max(80).optional(),
    sourceType: z.enum(['manual', 'b2b_purchase', 'customer_return', 'transfer_in', 'adjustment_increase', 'opening_stock']).default('manual'),
    status: z.enum(['draft', 'pending', 'accepted']).optional(),
    notes: z.string().max(400).optional(),
    documentUrl: z.string().max(400).optional(),
    idempotencyKey: z.string().max(120).optional(),
  });

  router.post(
    '/stock-in',
    validate(stockInSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, ['inventory.add', 'inventory.manage']);
      const result = await addRetailerStockIn({
        shopId: ctx.shop._id,
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
      });
      return ok(res, result, result.idempotentReplay ? 'Receipt already recorded (idempotent replay)' : 'Stock receipt recorded', 201);
    })
  );

  router.patch(
    '/stock-in/:receiptId/decide',
    validate(z.object({ decision: z.enum(['accept', 'reject']), reason: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const receipt = await decideRetailerStockReceipt({
        shopId: ctx.shop._id,
        receiptId: String(req.params.receiptId),
        decision: req.body.decision,
        reason: req.body.reason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
      });
      return ok(res, receipt, `Stock receipt ${req.body.decision}ed`);
    })
  );

  // 6. STOCK OUT MANAGEMENT
  router.get(
    '/stock-out',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const sourceType = String(req.query.sourceType || '').trim();
      const filter: Record<string, unknown> = { shopId: ctx.shop._id };
      if (sourceType && sourceType !== 'all') filter.sourceType = sourceType;

      const [items, total] = await Promise.all([
        RetailerStockOut.find(filter)
          .populate('productId', 'name sku unit packSize')
          .sort({ processedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        RetailerStockOut.countDocuments(filter),
      ]);
      return ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    })
  );

  router.post(
    '/stock-out',
    validate(
      z.object({
        productId: z.string(),
        variantId: z.string().optional(),
        quantity: z.number().int().positive(),
        warehouseId: z.string().optional(),
        batchId: z.string().optional(),
        sourceType: z.enum(['b2c_sale', 'b2b_issue', 'damaged', 'expired', 'manual_adjustment', 'transfer_out', 'supplier_return', 'other']).default('manual_adjustment'),
        reason: z.string().min(3).max(400),
        referenceId: z.string().max(80).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const resData = await recordRetailerStockOut({
        shopId: ctx.shop._id,
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
      });
      return ok(res, resData, resData.idempotentReplay ? 'Stock out already processed' : 'Stock reduction recorded', 201);
    })
  );

  // 7. STOCK ADJUSTMENTS
  router.get(
    '/adjustments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const status = String(req.query.status || '').trim();
      const filter: Record<string, unknown> = { shopId: ctx.shop._id };
      if (status && status !== 'all') filter.status = status;

      const items = await RetailerStockAdjustment.find(filter)
        .populate('productId', 'name sku unit packSize')
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();
      return ok(res, items);
    })
  );

  router.post(
    '/adjustments',
    validate(
      z.object({
        productId: z.string(),
        variantId: z.string().optional(),
        warehouseId: z.string().optional(),
        batchId: z.string().optional(),
        physicallyCountedStock: z.number().int().min(0),
        adjustmentType: z.enum(['increase', 'decrease', 'damaged', 'expired', 'missing', 'physical_count', 'data_correction']),
        reason: z.string().min(3).max(400),
        documentUrl: z.string().max(400).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, ['inventory.adjust', 'inventory.manage']);
      const resData = await createRetailerStockAdjustment({
        shopId: ctx.shop._id,
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
        isOwner: ctx.isOwner,
      });
      return ok(
        res,
        resData,
        resData.adjustment.status === 'pending_approval'
          ? 'High-value adjustment queued for Owner/Manager approval'
          : 'Stock adjustment reconciled in ledger',
        201
      );
    })
  );

  router.patch(
    '/adjustments/:adjustmentId/decide',
    validate(z.object({ decision: z.enum(['approve', 'reject']), rejectionReason: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      if (!ctx.isOwner && !['shop_owner', 'store_manager'].includes(ctx.roleCode)) {
        throw new AppError(403, 'Only Shop Owner or Store Manager can approve/reject stock adjustments', 'APPROVAL_FORBIDDEN');
      }
      const adj = await decideRetailerStockAdjustment({
        adjustmentId: String(req.params.adjustmentId),
        shopId: ctx.shop._id,
        decision: req.body.decision,
        rejectionReason: req.body.rejectionReason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, adj, `Stock adjustment ${req.body.decision}d`);
    })
  );

  // 8. STOCK TRANSFERS
  router.get(
    '/transfers',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const status = String(req.query.status || '').trim();
      const filter: Record<string, unknown> = { shopId: ctx.shop._id };
      if (status && status !== 'all') filter.status = status;
      const items = await RetailerStockTransfer.find(filter)
        .populate('productId', 'name sku unit packSize')
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();
      return ok(res, items);
    })
  );

  router.post(
    '/transfers',
    validate(
      z.object({
        sourceWarehouseId: z.string(),
        destinationWarehouseId: z.string(),
        productId: z.string(),
        variantId: z.string().optional(),
        batchId: z.string().optional(),
        requestedQty: z.number().int().positive(),
        notes: z.string().max(400).optional(),
        documentUrl: z.string().max(400).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const resData = await createRetailerStockTransferWorkflow({
        shopId: ctx.shop._id,
        ...req.body,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
        isOwner: ctx.isOwner,
      });
      return ok(res, resData, 'Stock transfer request created', 201);
    })
  );

  router.patch(
    '/transfers/:id/approve',
    validate(z.object({ decision: z.enum(['approve', 'reject']).default('approve'), approvedQty: z.number().int().positive().optional(), notes: z.string().max(300).optional() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const trf = await approveRetailerStockTransferWorkflow({
        shopId: ctx.shop._id,
        transferId: String(req.params.id),
        decision: req.body.decision,
        approvedQty: req.body.approvedQty,
        notes: req.body.notes,
        actorId: req.user!._id,
      });
      return ok(res, trf, `Transfer ${req.body.decision}d`);
    })
  );

  router.patch(
    '/transfers/:id/dispatch',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const trf = await dispatchRetailerStockTransferWorkflow({
        shopId: ctx.shop._id,
        transferId: String(req.params.id),
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, trf.transfer, 'Transfer dispatched & source stock marked in-transit');
    })
  );

  router.patch(
    '/transfers/:id/receive',
    validate(
      z.object({
        receivedQty: z.number().int().min(0),
        damagedQty: z.number().int().min(0).default(0),
        discrepancyNotes: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const trf = await receiveRetailerStockTransferWorkflow({
        shopId: ctx.shop._id,
        transferId: String(req.params.id),
        receivedQty: req.body.receivedQty,
        damagedQty: req.body.damagedQty,
        discrepancyNotes: req.body.discrepancyNotes,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
      return ok(res, trf.transfer, 'Transfer receipt reconciled at destination');
    })
  );

  // 9. BATCH MANAGEMENT
  router.get(
    '/batches',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      await syncRetailerBatchExpiryStatuses(shopId);

      const productId = String(req.query.productId || '').trim();
      const status = String(req.query.status || '').trim();
      const search = String(req.query.search || '').trim();
      const warehouseId = String(req.query.warehouseId || '').trim();

      const filter: Record<string, unknown> = { shopId };
      if (productId && Types.ObjectId.isValid(productId)) filter.productId = new Types.ObjectId(productId);
      if (warehouseId && Types.ObjectId.isValid(warehouseId)) filter.warehouseId = new Types.ObjectId(warehouseId);
      if (status && status !== 'all') filter.status = status;
      if (search) {
        const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ batchNo: rx }, { batchId: rx }, { sku: rx }, { supplierName: rx }];
      }

      const batches = await RetailerInventoryBatch.find(filter)
        .populate('productId', 'name sku unit packSize sellingPricePaise wholesalePricePaise')
        .sort({ expiryDate: 1, receiptDate: -1 })
        .limit(200)
        .lean();

      return ok(res, batches);
    })
  );

  router.patch(
    '/batches/:batchId/quarantine',
    validate(z.object({ quarantine: z.boolean(), reason: z.string().min(3).max(300) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const rawBatchParam = String(req.params.batchId);
      const batch = await RetailerInventoryBatch.findOne({
        $or: [
          ...(Types.ObjectId.isValid(rawBatchParam) ? [{ _id: rawBatchParam }] : []),
          { batchId: rawBatchParam },
        ],
        shopId: ctx.shop._id,
      });
      if (!batch) throw new AppError(404, 'Batch not found', 'NOT_FOUND');
      batch.status = req.body.quarantine ? 'quarantined' : batch.expiryDate && batch.expiryDate <= new Date() ? 'expired' : 'active';
      batch.quarantineReason = req.body.quarantine ? req.body.reason : undefined;
      batch.updatedBy = req.user!._id;
      await batch.save();
      await reconcileRetailerInventoryFromBatches({
        shopId: ctx.shop._id,
        productId: batch.productId,
        notifyOnThreshold: true,
      });
      return ok(res, batch, req.body.quarantine ? 'Batch quarantined & excluded from sale' : 'Batch quarantine lifted');
    })
  );

  router.post(
    '/batches/:batchId/dispose',
    validate(z.object({ reason: z.string().min(3).max(300).default('Expired/damaged batch disposal'), sourceType: z.enum(['expired', 'damaged']).default('expired') })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      const rawBatchParam = String(req.params.batchId);
      const batch = await RetailerInventoryBatch.findOne({
        $or: [
          ...(Types.ObjectId.isValid(rawBatchParam) ? [{ _id: rawBatchParam }] : []),
          { batchId: rawBatchParam },
        ],
        shopId: ctx.shop._id,
      });
      if (!batch) throw new AppError(404, 'Batch not found', 'NOT_FOUND');
      if (batch.remainingQty <= 0) throw new AppError(400, 'Batch already has zero remaining quantity', 'EMPTY_BATCH');

      const outRes = await recordRetailerStockOut({
        shopId: ctx.shop._id,
        productId: String(batch.productId),
        quantity: batch.remainingQty,
        batchId: String(batch._id),
        sourceType: req.body.sourceType,
        reason: req.body.reason,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode: ctx.roleCode,
      });
      return ok(res, outRes, 'Batch disposed and logged to movement history');
    })
  );

  // 10. EXPIRY TRACKING (7 exact server-computed buckets)
  router.get(
    '/expiry',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      await syncRetailerBatchExpiryStatuses(shopId);

      const categoryFilter = String(req.query.bucket || '').trim();
      const batches = await RetailerInventoryBatch.find({
        shopId,
        expiryDate: { $ne: null },
        $or: [{ remainingQty: { $gt: 0 } }, { status: 'expired' }],
      })
        .populate('productId', 'name sku unit packSize')
        .sort({ expiryDate: 1 })
        .lean();

      const now = new Date();
      const summary = {
        expired: 0,
        expiring_today: 0,
        expiring_3_days: 0,
        expiring_7_days: 0,
        expiring_15_days: 0,
        expiring_30_days: 0,
        safe: 0,
      };

      let items = batches.map((b) => {
        const daysRemaining = b.expiryDate
          ? Math.ceil((new Date(b.expiryDate).getTime() - now.getTime()) / 86400000)
          : null;
        const expiryBucket = (b.status === 'expired' ? 'expired' : classifyExpiryDays(daysRemaining)) as keyof typeof summary;
        if (expiryBucket in summary) summary[expiryBucket] += 1;
        return {
          ...b,
          daysRemaining,
          expiryBucket,
        };
      });

      if (categoryFilter && categoryFilter !== 'all') {
        items = items.filter((it) => it.expiryBucket === categoryFilter);
      }

      return ok(res, { items, summary, serverTimestamp: now.toISOString() });
    })
  );

  // 11. INVENTORY HISTORY & STOCK LEDGER (append-only)
  router.get(
    '/history',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const productId = String(req.query.productId || '').trim();
      const movementType = String(req.query.movementType || '').trim();
      const batchNo = String(req.query.batchNo || '').trim();
      const warehouseId = String(req.query.warehouseId || '').trim();
      const search = String(req.query.search || '').trim();
      const from = req.query.from ? new Date(String(req.query.from)) : null;
      const to = req.query.to ? new Date(String(req.query.to)) : null;

      const filter: Record<string, unknown> = { sellerId: ctx.shop._id };
      if (productId && Types.ObjectId.isValid(productId)) filter.productId = new Types.ObjectId(productId);
      if (warehouseId && Types.ObjectId.isValid(warehouseId)) filter.warehouseId = new Types.ObjectId(warehouseId);
      if (movementType && movementType !== 'all') filter.type = movementType;
      if (batchNo) filter.batchNo = new RegExp(batchNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (from && !Number.isNaN(from.getTime())) {
        filter.createdAt = { ...(filter.createdAt as Record<string, unknown> || {}), $gte: from };
      }
      if (to && !Number.isNaN(to.getTime())) {
        filter.createdAt = { ...(filter.createdAt as Record<string, unknown> || {}), $lte: to };
      }

      let query = StockMovement.find(filter)
        .populate('productId', 'name sku unit packSize')
        .sort({ createdAt: -1 });

      if (req.query.export === 'csv') {
        const allRows = await query.limit(1000).lean();
        const header = ['Movement ID', 'Product', 'SKU', 'Type', 'Delta Qty', 'Prev Stock', 'New Stock', 'Batch', 'Warehouse', 'Reference', 'Reason', 'Staff', 'Timestamp'];
        const lines = allRows.map((m) => {
          const p = m.productId as unknown as { name?: string; sku?: string } | null;
          return [
            m.ledgerEntryId,
            p?.name || 'Product',
            p?.sku || '',
            m.movementType || m.type,
            m.deltaQty,
            m.previousQty ?? m.previousStock ?? 0,
            m.newQty ?? m.updatedStock ?? 0,
            m.batchNo || '-',
            m.warehouseName || '-',
            m.referenceId || m.referenceType || '-',
            m.reason || m.notes || '-',
            m.staffMemberName || '-',
            new Date((m as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
          ].map(escapeCsvCell).join(',');
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="inventory-ledger-${Date.now()}.csv"`);
        return res.status(200).send(`\uFEFF${header.map(escapeCsvCell).join(',')}\n${lines.join('\n')}`);
      }

      const [rows, total] = await Promise.all([
        query.skip(skip).limit(limit).lean(),
        StockMovement.countDocuments(filter),
      ]);

      const filteredRows = search
        ? rows.filter((m) => {
            const p = m.productId as unknown as { name?: string; sku?: string } | null;
            const hay = `${m.ledgerEntryId} ${p?.name || ''} ${p?.sku || ''} ${m.batchNo || ''} ${m.referenceId || ''} ${m.reason || ''} ${m.notes || ''}`.toLowerCase();
            return hay.includes(search.toLowerCase());
          })
        : rows;

      return ok(res, { items: filteredRows, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    })
  );

  // 12. STOCK VALUATION (actual purchase cost records; flags incomplete cost data cleanly)
  router.get(
    '/valuation',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const [settings, inventories, batches] = await Promise.all([
        getRetailerInventorySettingsDoc(shopId),
        Inventory.find({ sellerId: shopId })
          .populate('productId', 'name sku unit packSize wholesalePricePaise sellingPricePaise mrpPaise')
          .lean(),
        RetailerInventoryBatch.find({ shopId, remainingQty: { $gt: 0 }, status: { $nin: ['expired', 'quarantined', 'rejected'] } })
          .populate('productId', 'name sku unit wholesalePricePaise')
          .sort({ receiptDate: 1 })
          .lean(),
      ]);

      let totalCostValuePaise = 0;
      let missingCostRecordsCount = 0;

      const batchRows = batches.map((b) => {
        const p = b.productId as unknown as { name?: string; sku?: string; wholesalePricePaise?: number } | null;
        const unitCost = b.purchasePricePaise ?? p?.wholesalePricePaise ?? null;
        const costComplete = typeof unitCost === 'number' && unitCost > 0;
        if (!costComplete) missingCostRecordsCount += 1;
        const totalVal = costComplete ? b.remainingQty * unitCost : 0;
        totalCostValuePaise += totalVal;
        return {
          batchId: b.batchId,
          batchNo: b.batchNo,
          productId: String((b.productId as unknown as { _id?: Types.ObjectId })?._id || b.productId),
          productName: p?.name || 'Product',
          sku: b.sku || p?.sku || '',
          warehouseName: b.warehouseName || 'Main Store',
          quantity: b.remainingQty,
          purchaseCostPaise: unitCost,
          totalStockValuePaise: totalVal,
          costComplete,
          valuationDate: b.receiptDate,
        };
      });

      // Include unbatched inventory rows that have no batches
      const batchedProdSet = new Set(batches.map((b) => String((b.productId as unknown as { _id?: Types.ObjectId })?._id || b.productId)));
      for (const inv of inventories) {
        const p = inv.productId as unknown as { _id?: Types.ObjectId; name?: string; sku?: string; wholesalePricePaise?: number } | null;
        const pId = String(p?._id || inv.productId);
        if (batchedProdSet.has(pId) || (inv.availableStock || 0) <= 0) continue;
        const unitCost = p?.wholesalePricePaise ?? null;
        const costComplete = typeof unitCost === 'number' && unitCost > 0;
        if (!costComplete) missingCostRecordsCount += 1;
        const totalVal = costComplete ? inv.availableStock * unitCost : 0;
        totalCostValuePaise += totalVal;
        batchRows.push({
          batchId: 'UNBATCHED',
          batchNo: 'OPENING',
          productId: pId,
          productName: p?.name || 'Product',
          sku: p?.sku || '',
          warehouseName: 'Main Store',
          quantity: inv.availableStock,
          purchaseCostPaise: unitCost,
          totalStockValuePaise: totalVal,
          costComplete,
          valuationDate: (inv as unknown as { updatedAt?: Date }).updatedAt || new Date(),
        });
      }

      return ok(res, {
        valuationMethod: settings.valuationMethod || 'weighted_average',
        totalCostValuePaise,
        missingCostRecordsCount,
        items: batchRows,
        asOf: new Date().toISOString(),
      });
    })
  );

  // 13. STOCK REPORTS
  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const shopId = ctx.shop._id;
      const preset = String(req.query.preset || 'last_30_days');
      const { start, end } = parseInventoryDateRange(
        preset,
        req.query.from as string | undefined,
        req.query.to as string | undefined
      );

      const [movements, products, inventories, activeReservations] = await Promise.all([
        StockMovement.find({ sellerId: shopId, createdAt: { $gte: start, $lte: end } })
          .populate('productId', 'name sku unit wholesalePricePaise sellingPricePaise')
          .lean(),
        Product.find({ sellerType: 'shop', sellerId: shopId }).lean(),
        Inventory.find({ sellerId: shopId }).lean(),
        RetailerStockReservation.countDocuments({ shopId, status: 'active' }),
      ]);

      const byProd = new Map<
        string,
        { productId: string; name: string; sku: string; stockIn: number; stockOut: number; salesUnits: number; expiredOrDamaged: number }
      >();
      for (const p of products) {
        byProd.set(String(p._id), {
          productId: String(p._id),
          name: p.name,
          sku: p.sku,
          stockIn: 0,
          stockOut: 0,
          salesUnits: 0,
          expiredOrDamaged: 0,
        });
      }

      for (const m of movements) {
        const pid = String((m.productId as unknown as { _id?: Types.ObjectId })?._id || m.productId);
        const row = byProd.get(pid);
        if (!row) continue;
        if (m.type === 'stock_in' || m.type === 'return') row.stockIn += m.qtyIn ?? Math.max(0, m.deltaQty);
        if (m.type === 'sale' || m.type === 'stock_out') {
          const q = m.qtyOut ?? Math.abs(m.deltaQty);
          row.stockOut += q;
          if (m.type === 'sale') row.salesUnits += q;
        }
        if (m.type === 'damaged' || m.type === 'expired') {
          row.expiredOrDamaged += m.qtyOut ?? Math.abs(m.deltaQty);
        }
      }

      const productPerformance = [...byProd.values()].sort((a, b) => b.salesUnits - a.salesUnits);
      const slowOrDeadStock = productPerformance.filter((r) => r.salesUnits === 0);

      if (req.query.export === 'csv') {
        const header = ['SKU', 'Product', 'Stock In', 'Stock Out', 'Sales Consumption', 'Damaged/Expired'];
        const rowsCsv = productPerformance.map((r) =>
          [r.sku, r.name, r.stockIn, r.stockOut, r.salesUnits, r.expiredOrDamaged].map(escapeCsvCell).join(',')
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="stock-report-${Date.now()}.csv"`);
        return res.status(200).send(`\uFEFF${header.map(escapeCsvCell).join(',')}\n${rowsCsv.join('\n')}`);
      }

      return ok(res, {
        period: { preset, start, end },
        summary: {
          totalMovements: movements.length,
          activeReservations,
          totalSkus: products.length,
          totalOnHand: inventories.reduce((s, i) => s + (i.totalStock || 0), 0),
          deadStockSkus: slowOrDeadStock.length,
        },
        fastMoving: productPerformance.slice(0, 15),
        slowOrDeadStock: slowOrDeadStock.slice(0, 20),
        productPerformance,
      });
    })
  );

  // 14. INVENTORY SETTINGS & AUDIT
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveInvView(req);
      const [settings, recentAuditLogs] = await Promise.all([
        getRetailerInventorySettingsDoc(ctx.shop._id),
        RetailerStaffAuditLog.find({ shopId: ctx.shop._id, module: 'inventory' }).sort({ createdAt: -1 }).limit(30).lean(),
      ]);
      return ok(res, { settings, recentAuditLogs });
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        defaultLowStockThreshold: z.number().int().min(0).max(10000).optional(),
        expiryAlertWindowsDays: z.array(z.number().int().min(1).max(365)).min(1).optional(),
        requireReceiptApproval: z.boolean().optional(),
        requireAdjustmentApprovalThreshold: z.number().int().min(1).max(100000).optional(),
        requireTransferApproval: z.boolean().optional(),
        allowNegativeStock: z.boolean().optional(),
        blockExpiredBatchSale: z.boolean().optional(),
        allocationPolicy: z.enum(['fefo', 'fifo']).optional(),
        valuationMethod: z.enum(['weighted_average', 'fifo']).optional(),
        autoMarkOutOfStock: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
      if (!ctx.isOwner && ctx.roleCode !== 'shop_owner' && ctx.roleCode !== 'store_manager') {
        throw new AppError(403, 'Only Shop Owner or Store Manager can modify inventory policy settings', 'SETTINGS_FORBIDDEN');
      }
      const settings = await getRetailerInventorySettingsDoc(ctx.shop._id);
      Object.assign(settings, req.body);
      // Enforce non-negative stock platform safety
      settings.allowNegativeStock = false;
      await settings.save();
      return ok(res, settings, 'Inventory settings updated');
    })
  );

  return router;
}
