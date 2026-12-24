import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { withTransactionOrFallback } from '../../config/db.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import { Category, Inventory, Product, StockMovement } from '../../models/Catalog.js';
import {
  InventoryBatch,
  StockAdjustmentRecord,
  StockInRecord,
  StockOutRecord,
  StockTransfer,
} from '../../models/WholesaleInventory.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  commitStockAdjustmentTx,
  dispatchStockTransferWorkflow,
  ensureDefaultWholesalerWarehouse,
  ensureInventoryDoc,
  executeStockAdjustmentWorkflow,
  executeStockInWorkflow,
  executeStockOutWorkflow,
  getInventorySettingsDoc,
  postInventoryLedgerEntry,
  receiveStockTransferWorkflow,
  syncBatchExpiryStatuses,
  syncProductStockAvailability,
  verifyPendingStockInRecord,
} from '../../services/wholesaleInventoryEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildXlsxBuffer } from '../../utils/reportExporters.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function istDayBounds(): { start: Date; end: Date } {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600000;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const start = new Date(Date.UTC(y, m, day) - 5.5 * 3600000);
  const end = new Date(start.getTime() + 86400000 - 1);
  return { start, end };
}

// 1. Inventory Dashboard — 15 real-time database metrics + filter options
router.get(
  '/',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await ensureDefaultWholesalerWarehouse(wId);
    await syncBatchExpiryStatuses(wId);

    const warehouseFilter = req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId)) ? String(req.query.warehouseId) : '';
    const productFilter = req.query.productId && Types.ObjectId.isValid(String(req.query.productId)) ? String(req.query.productId) : '';
    const categoryFilter = req.query.categoryId && Types.ObjectId.isValid(String(req.query.categoryId)) ? String(req.query.categoryId) : '';
    const brandFilter = req.query.brand ? String(req.query.brand).trim().toLowerCase() : '';
    const stockStatusFilter = req.query.stockStatus ? String(req.query.stockStatus).trim() : '';
    const batchStatusFilter = req.query.batchStatus ? String(req.query.batchStatus).trim() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;

    const prodQuery: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: wId };
    if (productFilter) prodQuery._id = new Types.ObjectId(productFilter);
    if (categoryFilter) prodQuery.categoryId = new Types.ObjectId(categoryFilter);

    const [products, inventories, warehouses, batches, pendingTransfers, settings] = await Promise.all([
      Product.find(prodQuery).populate('categoryId', 'name').lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      WholesalerWarehouse.find({ wholesalerId: wId }).sort({ isPrimary: -1, createdAt: 1 }).lean(),
      InventoryBatch.find({ wholesalerId: wId, ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}), ...(productFilter ? { productId: productFilter } : {}), ...(batchStatusFilter ? { status: batchStatusFilter } : {}) }).lean(),
      StockTransfer.countDocuments({ wholesalerId: wId, status: { $in: ['requested', 'approved', 'dispatched', 'in_transit'] } }),
      getInventorySettingsDoc(wId),
    ]);

    const filteredProducts = brandFilter
      ? products.filter((p) => (p.brand || '').toLowerCase() === brandFilter)
      : products;
    const allowedProdIds = new Set(filteredProducts.map((p) => String(p._id)));
    const prodMap = new Map(filteredProducts.map((p) => [String(p._id), p]));

    let totalStockQty = 0;
    let totalAvailableStock = 0;
    let totalReservedStock = 0;
    let totalWarehouseStock = 0;
    let totalStockValuePaise = 0;
    let reliableCostItemsCount = 0;
    let lowStockProducts = 0;
    let outOfStockProducts = 0;

    for (const inv of inventories) {
      if (!allowedProdIds.has(String(inv.productId))) continue;
      const prod = prodMap.get(String(inv.productId));
      const thresh = inv.lowStockThreshold ?? settings.defaultLowStockThreshold ?? 20;

      const whQty = warehouseFilter
        ? (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === warehouseFilter)?.qty ?? 0
        : (inv.warehouseStocks || []).reduce((s, ws) => s + (ws.qty || 0), 0);

      const effAvail = warehouseFilter ? whQty : inv.availableStock;
      if (stockStatusFilter === 'low_stock' && !(effAvail > 0 && effAvail <= thresh)) continue;
      if (stockStatusFilter === 'out_of_stock' && effAvail > 0) continue;
      if (stockStatusFilter === 'in_stock' && effAvail <= thresh) continue;

      totalStockQty += warehouseFilter ? whQty : inv.totalStock;
      totalAvailableStock += effAvail;
      totalReservedStock += warehouseFilter ? 0 : inv.reservedStock;
      totalWarehouseStock += whQty;

      // Reliable cost check: prefer batch purchasePricePaise average if present, else wholesalePricePaise ONLY when explicitly positive
      const unitCostPaise = prod?.wholesalePricePaise ?? prod?.sellingPricePaise ?? 0;
      if (unitCostPaise > 0 && effAvail > 0) {
        totalStockValuePaise += effAvail * unitCostPaise;
        reliableCostItemsCount += 1;
      }

      if (effAvail <= 0) outOfStockProducts += 1;
      else if (effAvail <= thresh) lowStockProducts += 1;
    }

    const nearExpiryProductIds = new Set(batches.filter((b) => b.status === 'near_expiry' && b.availableQty > 0).map((b) => String(b.productId)));
    const expiredProductIds = new Set(batches.filter((b) => b.status === 'expired' && (b.availableQty > 0 || b.expiredQty > 0)).map((b) => String(b.productId)));

    const { start: dayStart, end: dayEnd } = istDayBounds();
    const movementDateFilter =
      fromDate && !Number.isNaN(fromDate.getTime())
        ? { $gte: fromDate, ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}) }
        : { $gte: dayStart, $lte: dayEnd };

    const todayMovements = await StockMovement.find({
      sellerId: wId,
      createdAt: movementDateFilter,
      ...(warehouseFilter ? { warehouseId: new Types.ObjectId(warehouseFilter) } : {}),
      ...(productFilter ? { productId: new Types.ObjectId(productFilter) } : {}),
    })
      .select('type deltaQty qtyIn qtyOut')
      .lean();

    let todaysStockIn = 0;
    let todaysStockOut = 0;
    let todaysStockAdjustments = 0;
    for (const m of todayMovements) {
      if (m.type === 'stock_in' || m.type === 'return') todaysStockIn += m.qtyIn || Math.max(0, m.deltaQty);
      else if (m.type === 'stock_out' || m.type === 'sale') todaysStockOut += m.qtyOut || Math.abs(Math.min(0, m.deltaQty));
      else if (m.type === 'adjustment' || m.type === 'damaged' || m.type === 'expired') todaysStockAdjustments += 1;
    }

    const categories = await Category.find({
      _id: { $in: [...new Set(products.map((p) => p.categoryId).filter(Boolean))] },
    })
      .select('name')
      .lean();
    const brands = [...new Set(products.map((p) => p.brand).filter(Boolean))];

    return ok(res, {
      kpis: {
        totalProducts: filteredProducts.length,
        totalStockQuantity: totalStockQty,
        totalAvailableStock,
        totalReservedStock,
        totalWarehouseStock,
        totalStockValuePaise: reliableCostItemsCount > 0 ? totalStockValuePaise : null,
        lowStockProducts,
        outOfStockProducts,
        nearExpiryProducts: nearExpiryProductIds.size,
        expiredProducts: expiredProductIds.size,
        totalBatches: batches.length,
        pendingStockTransfers: pendingTransfers,
        todaysStockIn,
        todaysStockOut,
        todaysStockAdjustments,
      },
      filterOptions: {
        warehouses,
        categories,
        brands,
        products: products.map((p) => ({
          _id: p._id,
          name: p.name,
          sku: p.sku,
          unit: p.unit,
          variants: p.variants || [],
        })),
      },
      settings,
    });
  })
);

// 2. Current Stock (Detailed, Paginated, Sortable & Searchable)
router.get(
  '/current-stock',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await syncBatchExpiryStatuses(wId);

    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const warehouseId = req.query.warehouseId ? String(req.query.warehouseId).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId).trim() : '';
    const stockStatus = req.query.stockStatus ? String(req.query.stockStatus).trim() : '';
    const sortBy = req.query.sortBy ? String(req.query.sortBy) : 'updated_desc';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const [products, inventories, batches, lastMovements, warehouses] = await Promise.all([
      Product.find({
        sellerType: 'wholesaler',
        sellerId: wId,
        ...(categoryId && Types.ObjectId.isValid(categoryId) ? { categoryId: new Types.ObjectId(categoryId) } : {}),
      })
        .populate('categoryId', 'name')
        .lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      InventoryBatch.find({ wholesalerId: wId, availableQty: { $gt: 0 } }).sort({ expiryDate: 1, createdAt: 1 }).lean(),
      StockMovement.aggregate([
        { $match: { sellerId: wId } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: '$productId',
            lastMovedAt: { $first: '$createdAt' },
            lastMovementType: { $first: '$movementType' },
            lastDeltaQty: { $first: '$deltaQty' },
            lastReferenceId: { $first: '$referenceId' },
          },
        },
      ]),
      WholesalerWarehouse.find({ wholesalerId: wId }).lean(),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const moveMap = new Map(lastMovements.map((m) => [String(m._id), m]));
    const whMap = new Map(warehouses.map((w) => [String(w._id), w]));

    let rows = products.map((p) => {
      const inv = invMap.get(String(p._id));
      const pBatches = batches.filter((b) => String(b.productId) === String(p._id) && (!warehouseId || String(b.warehouseId) === warehouseId));
      const whEntry = warehouseId && inv ? (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === warehouseId) : null;
      const totalStock = warehouseId ? (whEntry?.qty ?? 0) : (inv?.totalStock ?? 0);
      const availableStock = warehouseId ? (whEntry?.qty ?? 0) : (inv?.availableStock ?? 0);
      const reservedStock = warehouseId ? 0 : (inv?.reservedStock ?? 0);
      const damagedStock = inv?.damagedStock ?? 0;
      const expiredStock = inv?.expiredStock ?? 0;
      const threshold = inv?.lowStockThreshold ?? 20;
      const lastMv = moveMap.get(String(p._id));

      const derivedStockStatus =
        availableStock <= 0 ? 'out_of_stock' : availableStock <= threshold ? 'low_stock' : 'in_stock';
      const primaryWhName = warehouseId
        ? whMap.get(warehouseId)?.name || 'Warehouse'
        : (inv?.warehouseStocks || []).filter((ws) => ws.qty > 0).map((ws) => `${ws.warehouseName} (${ws.qty})`).join(', ') || 'Unassigned';

      return {
        productId: p._id,
        inventoryId: inv?._id,
        image: p.images?.[0] || '',
        name: p.name,
        sku: p.sku,
        barcode: p.barcode || '—',
        category: (p.categoryId as { name?: string } | undefined)?.name || 'General',
        variantsCount: p.variants?.length || 0,
        variantSummary: (p.variants || []).map((v) => v.label).join(', ') || 'Standard',
        warehouseSummary: primaryWhName,
        warehouseStocks: inv?.warehouseStocks || [],
        batchNumber: pBatches[0]?.batchNo || inv?.batches?.[inv.batches.length - 1]?.batchNo || '—',
        batchesCount: pBatches.length,
        totalStock,
        availableStock,
        reservedStock,
        damagedStock,
        expiredStock,
        unit: p.unit,
        lowStockThreshold: threshold,
        lastMovementAt: lastMv?.lastMovedAt || (inv as { updatedAt?: Date } | undefined)?.updatedAt || null,
        lastMovementLabel: lastMv ? `${lastMv.lastMovementType || 'Move'} (${lastMv.lastDeltaQty > 0 ? `+${lastMv.lastDeltaQty}` : lastMv.lastDeltaQty})` : 'No movements',
        stockStatus: derivedStockStatus,
        productStatus: p.status,
      };
    });

    if (search) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(search) ||
          r.sku.toLowerCase().includes(search) ||
          (r.barcode && r.barcode.toLowerCase().includes(search))
      );
    }
    if (stockStatus && stockStatus !== 'all') {
      rows = rows.filter((r) => r.stockStatus === stockStatus);
    }

    if (sortBy === 'qty_asc') rows.sort((a, b) => a.availableStock - b.availableStock);
    else if (sortBy === 'qty_desc') rows.sort((a, b) => b.availableStock - a.availableStock);
    else rows.sort((a, b) => new Date(b.lastMovementAt || 0).getTime() - new Date(a.lastMovementAt || 0).getTime());

    const total = rows.length;
    const items = rows.slice((page - 1) * limit, page * limit);

    return ok(res, {
      items,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

// Update product-wise low-stock threshold
router.patch(
  '/threshold/:productId',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ lowStockThreshold: z.number().int().min(0).max(100000) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const prod = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: actor.wholesaler._id }).lean();
    if (!prod) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

    const inv = await ensureInventoryDoc(actor.wholesaler._id, prod._id, req.body.lowStockThreshold);
    inv.lowStockThreshold = req.body.lowStockThreshold;
    await inv.save();
    return ok(res, inv, 'Low-stock threshold updated');
  })
);

// 3. Add Stock & Stock In Workflows
const stockInPayloadSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().optional(),
  warehouseId: z.string().optional(),
  batchNo: z.string().max(64).optional(),
  manufacturingDate: z.string().optional(),
  expiryDate: z.string().optional(),
  quantity: z.number().int().min(1).max(10000000),
  unitCostPaise: z.number().int().min(0).optional(),
  sourceType: z.enum(['purchase_receipt', 'opening_inventory', 'manual_addition', 'return_receipt', 'warehouse_transfer']).default('manual_addition'),
  sourceRef: z.string().trim().max(120).optional(),
  supplierName: z.string().trim().max(120).optional(),
  entryDate: z.string().optional(),
  remarks: z.string().trim().max(500).optional(),
  documentUrl: z.string().trim().max(500).optional(),
  requireVerification: z.boolean().optional(),
  idempotencyKey: z.string().trim().max(120).optional(),
});

router.post(
  '/add-stock',
  authenticate,
  requireRole('wholesaler'),
  validate(stockInPayloadSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const result = await executeStockInWorkflow({
      ...req.body,
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
      isAddStockShortcut: true,
    });
    return ok(res, result, 'Stock added cleanly with auditable ledger entry', 201);
  })
);

router.get(
  '/stock-in',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.sourceType) filter.sourceType = String(req.query.sourceType);
    if (req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId))) filter.warehouseId = new Types.ObjectId(String(req.query.warehouseId));

    const items = await StockInRecord.find(filter)
      .populate('productId', 'name sku unit')
      .populate('warehouseId', 'name code')
      .sort({ entryDate: -1, createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/stock-in',
  authenticate,
  requireRole('wholesaler'),
  validate(stockInPayloadSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const result = await executeStockInWorkflow({
      ...req.body,
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, result, 'Stock-in receipt recorded', 201);
  })
);

router.patch(
  '/stock-in/:id/verify',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ decision: z.enum(['confirmed', 'rejected']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const out = await verifyPendingStockInRecord({
      recordId: String(req.params.id),
      wholesalerId: actor.wholesaler._id,
      decision: req.body.decision,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Stock-in receipt ${req.body.decision}`);
  })
);

// 4. Stock Adjustments & Maker-Checker Approval
router.get(
  '/adjustments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.status) filter.status = String(req.query.status);
    const items = await StockAdjustmentRecord.find(filter)
      .populate('productId', 'name sku unit')
      .populate('warehouseId', 'name code')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/adjustments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string().min(1),
      variantId: z.string().optional(),
      warehouseId: z.string().min(1),
      batchId: z.string().optional(),
      adjustmentType: z.enum(['increase', 'decrease', 'damaged', 'expired', 'missing', 'physical_count', 'other']),
      adjustmentQty: z.number().int().min(0),
      reason: z.string().trim().min(3).max(300),
      remarks: z.string().trim().max(500).optional(),
      evidenceUrl: z.string().trim().max(500).optional(),
      idempotencyKey: z.string().trim().max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const out = await executeStockAdjustmentWorkflow({
      ...req.body,
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, out && 'pendingApproval' in out && out.pendingApproval ? 'Adjustment queued for approval' : 'Stock adjustment posted to ledger', 201);
  })
);

router.patch(
  '/adjustments/:id/decision',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ decision: z.enum(['approved', 'rejected']), rejectionReason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const adj = await StockAdjustmentRecord.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!adj) throw new AppError(404, 'Adjustment record not found', 'NOT_FOUND');
    if (adj.status !== 'pending_approval') throw new AppError(400, `Adjustment is already ${adj.status}`, 'INVALID_STATUS');

    if (req.body.decision === 'rejected') {
      adj.status = 'rejected';
      adj.rejectionReason = req.body.rejectionReason || 'Rejected by supervisor';
      adj.approvedBy = actor.actorId;
      adj.approvedAt = new Date();
      await adj.save();
      return ok(res, { record: adj }, 'Adjustment rejected');
    }

    const [wh, product, settings] = await Promise.all([
      WholesalerWarehouse.findOne({ _id: adj.warehouseId, wholesalerId: actor.wholesaler._id }).lean(),
      Product.findOne({ _id: adj.productId, sellerId: actor.wholesaler._id }).lean(),
      getInventorySettingsDoc(actor.wholesaler._id),
    ]);
    if (!wh || !product) throw new AppError(404, 'Warehouse or product missing', 'NOT_FOUND');

    const out = await withTransactionOrFallback((session) =>
      commitStockAdjustmentTx({
        adjId: adj._id,
        wholesalerId: actor.wholesaler._id,
        actorId: actor.actorId,
        actorName: actor.actorName,
        wh,
        product,
        session,
      })
    );
    await syncProductStockAvailability({
      wholesalerId: actor.wholesaler._id,
      productId: product._id,
      availableStock: out.inventory.availableStock,
      lowStockThreshold: out.inventory.lowStockThreshold,
      autoReactivateOnRestock: settings.autoReactivateOnRestock,
    });
    return ok(res, out, 'Pending stock adjustment approved and posted');
  })
);

// 5. Stock Out Management
router.get(
  '/stock-out',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.sourceType) filter.sourceType = String(req.query.sourceType);
    const items = await StockOutRecord.find(filter)
      .populate('productId', 'name sku unit')
      .populate('warehouseId', 'name code')
      .sort({ entryDate: -1, createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/stock-out',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string().min(1),
      variantId: z.string().optional(),
      warehouseId: z.string().optional(),
      batchId: z.string().optional(),
      quantity: z.number().int().min(1).max(10000000),
      sourceType: z.enum(['b2b_order', 'order_fulfilment', 'damaged_removal', 'expired_disposal', 'manual_removal', 'warehouse_dispatch']),
      sourceRef: z.string().trim().min(2).max(120),
      reason: z.string().trim().min(3).max(400),
      entryDate: z.string().optional(),
      idempotencyKey: z.string().trim().max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const out = await executeStockOutWorkflow({
      ...req.body,
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, 'Stock-out recorded and deducted atomically', 201);
  })
);

// 6. Batch Management
router.get(
  '/batches',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncBatchExpiryStatuses(actor.wholesaler._id);
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);
    if (req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId))) filter.warehouseId = new Types.ObjectId(String(req.query.warehouseId));
    if (req.query.productId && Types.ObjectId.isValid(String(req.query.productId))) filter.productId = new Types.ObjectId(String(req.query.productId));

    const items = await InventoryBatch.find(filter)
      .populate('productId', 'name sku unit')
      .populate('warehouseId', 'name code')
      .sort({ expiryDate: 1, createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/batches',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string().min(1),
      variantId: z.string().optional(),
      warehouseId: z.string().min(1),
      batchNo: z.string().trim().min(2).max(60),
      manufacturingDate: z.string().optional(),
      expiryDate: z.string().optional(),
      initialQty: z.number().int().min(1),
      purchasePricePaise: z.number().int().min(0).optional(),
      stockReceiptRef: z.string().trim().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const cleanBatch = req.body.batchNo.trim().toUpperCase();
    const dup = await InventoryBatch.findOne({
      wholesalerId: actor.wholesaler._id,
      productId: req.body.productId,
      variantId: req.body.variantId || '',
      warehouseId: req.body.warehouseId,
      batchNo: cleanBatch,
    }).lean();
    if (dup) {
      throw new AppError(409, `Batch "${cleanBatch}" already exists for this product and warehouse`, 'DUPLICATE_BATCH');
    }

    const out = await executeStockInWorkflow({
      wholesalerId: actor.wholesaler._id,
      productId: req.body.productId,
      variantId: req.body.variantId,
      warehouseId: req.body.warehouseId,
      batchNo: cleanBatch,
      manufacturingDate: req.body.manufacturingDate,
      expiryDate: req.body.expiryDate,
      quantity: req.body.initialQty,
      unitCostPaise: req.body.purchasePricePaise,
      sourceType: 'opening_inventory',
      sourceRef: req.body.stockReceiptRef || generateRef('BATCH-INIT'),
      remarks: `Batch ${cleanBatch} created`,
      requireVerification: false,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'inventory_batch_created',
      aggregateType: 'InventoryBatch',
      aggregateId: String(out && 'batch' in out && out.batch?._id ? out.batch._id : ''),
      targetRoles: ['wholesaler', 'super_admin'],
      payload: { wholesalerId: String(actor.wholesaler._id), batchNo: cleanBatch },
    }).catch(() => {});

    return ok(res, out, 'Batch created and stocked cleanly', 201);
  })
);

router.patch(
  '/batches/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      manufacturingDate: z.string().nullable().optional(),
      expiryDate: z.string().nullable().optional(),
      status: z.enum(['active', 'quarantined', 'blocked']).optional(),
      quarantineReason: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const batch = await InventoryBatch.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!batch) throw new AppError(404, 'Batch not found', 'BATCH_NOT_FOUND');

    if (req.body.manufacturingDate !== undefined) batch.manufacturingDate = req.body.manufacturingDate ? new Date(req.body.manufacturingDate) : undefined;
    if (req.body.expiryDate !== undefined) batch.expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : undefined;
    if (batch.manufacturingDate && batch.expiryDate && batch.expiryDate <= batch.manufacturingDate) {
      throw new AppError(400, 'Expiry date must be after manufacturing date', 'EXPIRY_BEFORE_MFG');
    }
    if (req.body.status) batch.status = req.body.status;
    if (req.body.quarantineReason !== undefined) batch.quarantineReason = req.body.quarantineReason;
    batch.updatedBy = actor.actorId;
    await batch.save();
    await syncBatchExpiryStatuses(actor.wholesaler._id);

    await publishDomainEvent({
      eventType: 'inventory_batch_updated',
      aggregateType: 'InventoryBatch',
      aggregateId: String(batch._id),
      targetRoles: ['wholesaler', 'super_admin'],
      payload: { wholesalerId: String(actor.wholesaler._id), batchId: String(batch._id), status: batch.status },
    }).catch(() => {});

    return ok(res, batch, 'Batch updated cleanly');
  })
);

// 7. Expiry Management
router.get(
  '/expiry',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await syncBatchExpiryStatuses(actor.wholesaler._id);
    const settings = await getInventorySettingsDoc(actor.wholesaler._id);
    const bucket = req.query.window ? String(req.query.window) : 'all'; // 7 | 15 | 30 | 60 | expired | all

    const batches = await InventoryBatch.find({
      wholesalerId: actor.wholesaler._id,
      expiryDate: { $exists: true, $ne: null },
    })
      .populate('productId', 'name sku unit')
      .populate('warehouseId', 'name code')
      .sort({ expiryDate: 1 })
      .lean();

    const now = new Date();
    const mapped = batches.map((b) => {
      const daysRemaining = b.expiryDate ? Math.ceil((new Date(b.expiryDate).getTime() - now.getTime()) / 86400000) : null;
      return {
        ...b,
        daysRemaining,
        expiryBucket:
          daysRemaining === null
            ? 'none'
            : daysRemaining <= 0
              ? 'expired'
              : daysRemaining <= 7
                ? '7d'
                : daysRemaining <= 15
                  ? '15d'
                  : daysRemaining <= 30
                    ? '30d'
                    : daysRemaining <= 60
                      ? '60d'
                      : 'healthy',
      };
    });

    const filtered = mapped.filter((b) => {
      if (bucket === 'expired') return b.expiryBucket === 'expired' || b.status === 'expired';
      if (bucket === '7') return b.daysRemaining !== null && b.daysRemaining > 0 && b.daysRemaining <= 7;
      if (bucket === '15') return b.daysRemaining !== null && b.daysRemaining > 0 && b.daysRemaining <= 15;
      if (bucket === '30') return b.daysRemaining !== null && b.daysRemaining > 0 && b.daysRemaining <= 30;
      if (bucket === '60') return b.daysRemaining !== null && b.daysRemaining > 0 && b.daysRemaining <= 60;
      return true;
    });

    return ok(res, {
      items: filtered,
      windows: settings.expiryAlertWindowsDays || [7, 15, 30, 60],
      counts: {
        expired: mapped.filter((x) => x.expiryBucket === 'expired' || x.status === 'expired').length,
        in7Days: mapped.filter((x) => x.daysRemaining !== null && x.daysRemaining > 0 && x.daysRemaining <= 7).length,
        in15Days: mapped.filter((x) => x.daysRemaining !== null && x.daysRemaining > 0 && x.daysRemaining <= 15).length,
        in30Days: mapped.filter((x) => x.daysRemaining !== null && x.daysRemaining > 0 && x.daysRemaining <= 30).length,
        in60Days: mapped.filter((x) => x.daysRemaining !== null && x.daysRemaining > 0 && x.daysRemaining <= 60).length,
      },
    });
  })
);

router.post(
  '/expiry/:batchId/action',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ action: z.enum(['quarantine', 'dispose']), quantity: z.number().int().positive().optional(), reason: z.string().trim().min(3) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const batch = await InventoryBatch.findOne({ _id: req.params.batchId, wholesalerId: actor.wholesaler._id });
    if (!batch) throw new AppError(404, 'Batch not found', 'BATCH_NOT_FOUND');

    if (req.body.action === 'quarantine') {
      batch.status = 'quarantined';
      batch.quarantineReason = req.body.reason;
      await batch.save();
      return ok(res, batch, `Batch ${batch.batchNo} quarantined`);
    }

    const disposeQty = req.body.quantity || batch.availableQty;
    if (disposeQty <= 0) throw new AppError(400, 'No available quantity left to dispose in batch', 'ZERO_QTY');

    const out = await executeStockOutWorkflow({
      wholesalerId: actor.wholesaler._id,
      productId: String(batch.productId),
      variantId: batch.variantId,
      warehouseId: String(batch.warehouseId),
      batchId: String(batch._id),
      quantity: disposeQty,
      sourceType: 'expired_disposal',
      sourceRef: generateRef('EXP-DISP'),
      reason: req.body.reason,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Disposed ${disposeQty} units from batch ${batch.batchNo}`);
  })
);

// 8. Low Stock & Out-of-Stock Views
router.get(
  '/low-stock',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const [products, inventories] = await Promise.all([
      Product.find({ sellerType: 'wholesaler', sellerId: wId }).populate('categoryId', 'name').lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
    ]);
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const items = products
      .map((p) => {
        const inv = invMap.get(String(p._id));
        const avail = inv?.availableStock ?? 0;
        const thresh = inv?.lowStockThreshold ?? 20;
        const reserved = inv?.reservedStock ?? 0;
        const total = inv?.totalStock ?? 0;
        return {
          productId: p._id,
          name: p.name,
          sku: p.sku,
          category: (p.categoryId as { name?: string } | undefined)?.name || 'General',
          unit: p.unit,
          currentStock: total,
          reservedStock: reserved,
          availableStock: avail,
          lowStockThreshold: thresh,
          requiredReplenishmentQty: Math.max(0, thresh * 2 - avail),
          warehouseStocks: inv?.warehouseStocks || [],
          lastUpdated: (inv as { updatedAt?: Date } | undefined)?.updatedAt || (p as { updatedAt?: Date }).updatedAt,
        };
      })
      .filter((x) => x.availableStock > 0 && x.availableStock <= x.lowStockThreshold);

    return ok(res, items);
  })
);

router.get(
  '/out-of-stock',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const [products, inventories, lastOuts] = await Promise.all([
      Product.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      StockMovement.aggregate([
        { $match: { sellerId: wId, qtyOut: { $gt: 0 } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$productId', lastOutRef: { $first: '$referenceId' }, lastOutAt: { $first: '$createdAt' }, prevQty: { $first: '$previousQty' } } },
      ]),
    ]);
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const outMap = new Map(lastOuts.map((o) => [String(o._id), o]));

    const items = products
      .filter((p) => (invMap.get(String(p._id))?.availableStock ?? 0) <= 0)
      .map((p) => {
        const inv = invMap.get(String(p._id));
        const lo = outMap.get(String(p._id));
        return {
          productId: p._id,
          name: p.name,
          sku: p.sku,
          unit: p.unit,
          variantsCount: p.variants?.length || 0,
          reservedStock: inv?.reservedStock ?? 0,
          availableStock: inv?.availableStock ?? 0,
          productStatus: p.status,
          isProductInactive: p.status === 'inactive',
          lastAvailableQty: lo?.prevQty ?? 0,
          lastStockOutRef: lo?.lastOutRef || '—',
          lastUpdated: lo?.lastOutAt || (inv as { updatedAt?: Date } | undefined)?.updatedAt || (p as { updatedAt?: Date }).updatedAt,
          warehouseStocks: inv?.warehouseStocks || [],
        };
      });
    return ok(res, items);
  })
);

// 9. Warehouse-Wise Stock
router.get(
  '/warehouses',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await ensureDefaultWholesalerWarehouse(wId);
    const [warehouses, inventories, batches] = await Promise.all([
      WholesalerWarehouse.find({ wholesalerId: wId }).sort({ isPrimary: -1, createdAt: 1 }).lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      InventoryBatch.find({ wholesalerId: wId }).lean(),
    ]);

    const enriched = warehouses.map((w) => {
      let totalQty = 0;
      let productsStored = 0;
      let lowStockCount = 0;
      let outOfStockCount = 0;
      for (const inv of inventories) {
        const b = (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === String(w._id));
        if (b) {
          if (b.qty > 0) productsStored += 1;
          totalQty += b.qty;
          if (b.qty <= 0) outOfStockCount += 1;
          else if (b.qty <= (inv.lowStockThreshold || 20)) lowStockCount += 1;
        }
      }
      const whBatches = batches.filter((bt) => String(bt.warehouseId) === String(w._id));
      return {
        ...w,
        productsStored,
        totalQuantity: totalQty,
        lowStockCount,
        outOfStockCount,
        nearExpiryBatchesCount: whBatches.filter((bt) => bt.status === 'near_expiry').length,
      };
    });
    return ok(res, enriched);
  })
);

router.get(
  '/warehouse/:warehouseId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const wh = await WholesalerWarehouse.findOne({ _id: req.params.warehouseId, wholesalerId: wId }).lean();
    if (!wh) throw new AppError(404, 'Warehouse not found', 'WAREHOUSE_NOT_FOUND');

    const [inventories, products, batches, movements] = await Promise.all([
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: wId }).populate('categoryId', 'name').lean(),
      InventoryBatch.find({ wholesalerId: wId, warehouseId: wh._id }).sort({ expiryDate: 1 }).lean(),
      StockMovement.find({ sellerId: wId, warehouseId: wh._id }).populate('productId', 'name sku').sort({ createdAt: -1 }).limit(80).lean(),
    ]);
    const prodMap = new Map(products.map((p) => [String(p._id), p]));

    const items = inventories.map((inv) => {
      const p = prodMap.get(String(inv.productId));
      const whBucket = (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === String(wh._id));
      const whQty = whBucket?.qty ?? 0;
      return {
        productId: inv.productId,
        name: p?.name || 'Product',
        sku: p?.sku || '—',
        unit: p?.unit || 'pack',
        category: (p?.categoryId as { name?: string } | undefined)?.name || 'General',
        warehouseQty: whQty,
        globalAvailableStock: inv.availableStock,
        globalReservedStock: inv.reservedStock,
        damagedStock: inv.damagedStock,
        lowStockThreshold: inv.lowStockThreshold,
        batches: batches.filter((b) => String(b.productId) === String(inv.productId)),
      };
    });

    return ok(res, { warehouse: wh, items, batches, movements });
  })
);

// 10. Warehouse-to-Warehouse Stock Transfers
router.get(
  '/transfers',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);
    const items = await StockTransfer.find(filter)
      .populate('productId', 'name sku unit')
      .populate('sourceWarehouseId', 'name code')
      .populate('destinationWarehouseId', 'name code')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/transfers',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      sourceWarehouseId: z.string().min(1),
      destinationWarehouseId: z.string().min(1),
      productId: z.string().min(1),
      variantId: z.string().optional(),
      batchId: z.string().optional(),
      requestedQty: z.number().int().min(1),
      expectedArrivalDate: z.string().optional(),
      reason: z.string().trim().max(300).optional(),
      remarks: z.string().trim().max(500).optional(),
      saveAsDraft: z.boolean().default(false),
      idempotencyKey: z.string().trim().max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const wId = actor.wholesaler._id;
    if (req.body.idempotencyKey) {
      const existing = await StockTransfer.findOne({ wholesalerId: wId, idempotencyKey: req.body.idempotencyKey }).lean();
      if (existing) return ok(res, existing, `Stock transfer ${existing.transferId} already created`);
    }
    if (req.body.sourceWarehouseId === req.body.destinationWarehouseId) {
      throw new AppError(400, 'Source and destination warehouses cannot be the same', 'SAME_WAREHOUSE');
    }

    const [srcWh, dstWh, product, inv, settings] = await Promise.all([
      WholesalerWarehouse.findOne({ _id: req.body.sourceWarehouseId, wholesalerId: wId }).lean(),
      WholesalerWarehouse.findOne({ _id: req.body.destinationWarehouseId, wholesalerId: wId }).lean(),
      Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: wId }).lean(),
      Inventory.findOne({ sellerType: 'wholesaler', sellerId: wId, productId: req.body.productId }).lean(),
      getInventorySettingsDoc(wId),
    ]);
    if (!srcWh || !dstWh) throw new AppError(404, 'Both warehouses must belong to your wholesaler account', 'WAREHOUSE_NOT_FOUND');
    if (!product || !inv) throw new AppError(404, 'Product inventory not found', 'PRODUCT_NOT_FOUND');

    const srcQty = (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === String(srcWh._id))?.qty ?? 0;
    if (srcQty < req.body.requestedQty) {
      throw new AppError(400, `Insufficient stock in ${srcWh.name} (available ${srcQty})`, 'INSUFFICIENT_WAREHOUSE_STOCK');
    }

    let batch = null;
    if (req.body.batchId && Types.ObjectId.isValid(req.body.batchId)) {
      batch = await InventoryBatch.findOne({
        _id: req.body.batchId,
        wholesalerId: wId,
        productId: product._id,
        warehouseId: srcWh._id,
      }).lean();
      if (!batch || batch.availableQty < req.body.requestedQty) {
        throw new AppError(400, 'Selected source batch lacks requested transfer quantity', 'INSUFFICIENT_BATCH_STOCK');
      }
    }

    const status = req.body.saveAsDraft ? 'draft' : settings.requireTransferApproval ? 'requested' : 'approved';
    const transfer = await StockTransfer.create({
      transferId: generateRef('TRF'),
      wholesalerId: wId,
      sourceWarehouseId: srcWh._id,
      destinationWarehouseId: dstWh._id,
      productId: product._id,
      variantId: req.body.variantId,
      batchId: batch?._id,
      batchNo: batch?.batchNo,
      expiryDate: batch?.expiryDate,
      requestedQty: req.body.requestedQty,
      expectedArrivalDate: req.body.expectedArrivalDate ? new Date(req.body.expectedArrivalDate) : undefined,
      reason: req.body.reason || 'Warehouse stock rebalancing',
      remarks: req.body.remarks,
      status,
      idempotencyKey: req.body.idempotencyKey,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
      approvedBy: status === 'approved' ? actor.actorId : undefined,
    });

    await publishDomainEvent({
      eventType: status === 'approved' ? 'inventory_transfer_approved' : 'inventory_transfer_requested',
      aggregateType: 'StockTransfer',
      aggregateId: String(transfer._id),
      targetRoles: ['wholesaler', 'super_admin'],
      payload: { wholesalerId: String(wId), transferId: transfer.transferId, status },
    }).catch(() => {});

    return ok(res, transfer, `Stock transfer ${transfer.transferId} created (${status})`, 201);
  })
);

router.patch(
  '/transfers/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ status: z.enum(['requested', 'approved', 'rejected', 'cancelled']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, req.body.status === 'approved' ? 'approve' : 'manage_inventory');
    const trf = await StockTransfer.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!trf) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    if (['dispatched', 'in_transit', 'partially_received', 'received', 'completed'].includes(trf.status)) {
      throw new AppError(400, `Cannot change status once transfer is ${trf.status}`, 'INVALID_TRANSFER_STATE');
    }
    trf.status = req.body.status;
    if (req.body.status === 'approved') trf.approvedBy = actor.actorId;
    await trf.save();
    if (req.body.status === 'approved') {
      await publishDomainEvent({
        eventType: 'inventory_transfer_approved',
        aggregateType: 'StockTransfer',
        aggregateId: String(trf._id),
        targetRoles: ['wholesaler', 'super_admin'],
        payload: { wholesalerId: String(actor.wholesaler._id), transferId: trf.transferId },
      }).catch(() => {});
    }
    return ok(res, trf, `Transfer status updated to ${trf.status}`);
  })
);

router.post(
  '/transfers/:id/dispatch',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const out = await dispatchStockTransferWorkflow({
      transferId: String(req.params.id),
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Transfer ${out.transfer.transferId} dispatched (source deducted, awaiting receipt)`);
  })
);

router.post(
  '/transfers/:id/receive',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ receivedQty: z.number().int().min(0), discrepancyNotes: z.string().trim().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const out = await receiveStockTransferWorkflow({
      transferId: String(req.params.id),
      wholesalerId: actor.wholesaler._id,
      receivedQty: req.body.receivedQty,
      discrepancyNotes: req.body.discrepancyNotes,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Transfer ${out.transfer.transferId} received (${out.transfer.status})`);
  })
);

// 11. Auditable Append-Only Inventory Ledger & Movement History + CSV / Excel Export
router.get(
  '/ledger',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const filter: Record<string, unknown> = { sellerId: wId };

    if (req.query.productId && Types.ObjectId.isValid(String(req.query.productId))) filter.productId = new Types.ObjectId(String(req.query.productId));
    if (req.query.warehouseId && Types.ObjectId.isValid(String(req.query.warehouseId))) filter.warehouseId = new Types.ObjectId(String(req.query.warehouseId));
    if (req.query.batchId && Types.ObjectId.isValid(String(req.query.batchId))) filter.batchId = new Types.ObjectId(String(req.query.batchId));
    if (req.query.type && req.query.type !== 'all') filter.type = String(req.query.type);
    if (req.query.referenceType) filter.referenceType = String(req.query.referenceType);
    if (req.query.referenceId) filter.referenceId = new RegExp(String(req.query.referenceId).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (req.query.staff) filter.staffMemberName = new RegExp(String(req.query.staff).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (req.query.from || req.query.to) {
      const range: Record<string, Date> = {};
      if (req.query.from) range.$gte = new Date(String(req.query.from));
      if (req.query.to) range.$lte = new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`);
      filter.createdAt = range;
    }

    let items = await StockMovement.find(filter)
      .populate('productId', 'name sku unit')
      .sort({ createdAt: -1 })
      .limit(300)
      .lean();

    if (req.query.sku) {
      const sq = String(req.query.sku).trim().toLowerCase();
      items = items.filter((m) => ((m.productId as { sku?: string } | undefined)?.sku || '').toLowerCase().includes(sq));
    }

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = [
        'Ledger Entry ID',
        'Transaction ID',
        'Date',
        'Product',
        'SKU',
        'Warehouse',
        'Batch No',
        'Movement Type',
        'Source Type',
        'Source Ref',
        'Qty In',
        'Qty Out',
        'Previous Qty',
        'New Qty',
        'Unit',
        'Performed By',
        'Remarks',
      ];
      const rows = items.map((m) => {
        const p = m.productId as { name?: string; sku?: string; unit?: string } | undefined;
        return [
          m.ledgerEntryId || String(m._id),
          m.transactionId || m.referenceId || '',
          new Date((m as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
          p?.name || '',
          p?.sku || '',
          m.warehouseName || '',
          m.batchNo || '',
          m.movementType || m.type,
          m.referenceType || '',
          m.referenceId || '',
          String(m.qtyIn ?? (m.deltaQty > 0 ? m.deltaQty : 0)),
          String(m.qtyOut ?? (m.deltaQty < 0 ? Math.abs(m.deltaQty) : 0)),
          String(m.previousQty ?? m.previousStock ?? ''),
          String(m.newQty ?? m.updatedStock ?? ''),
          m.unit || p?.unit || '',
          m.staffMemberName || '',
          m.notes || '',
        ];
      });

      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({
          title: 'Wholesaler Inventory Ledger',
          summaryRows: [['Total Ledger Entries', rows.length]],
          headers,
          rows,
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-inventory-ledger.xlsx"');
        return res.status(200).send(buf);
      }

      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-inventory-ledger.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, items);
  })
);

// 12. Inventory Settings
router.get(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const settings = await getInventorySettingsDoc(actor.wholesaler._id);
    return ok(res, settings);
  })
);

router.put(
  '/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      defaultLowStockThreshold: z.number().int().min(0).max(100000).optional(),
      expiryAlertWindowsDays: z.array(z.number().int().min(1).max(365)).min(1).max(8).optional(),
      requireStockInVerification: z.boolean().optional(),
      requireAdjustmentApprovalThreshold: z.number().int().min(0).max(1000000).optional(),
      blockExpiredBatchSale: z.boolean().optional(),
      requireTransferApproval: z.boolean().optional(),
      autoReactivateOnRestock: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const doc = await getInventorySettingsDoc(actor.wholesaler._id);
    Object.assign(doc, req.body);
    await doc.save();

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_INVENTORY_SETTINGS_UPDATED',
      resourceType: 'WholesalerInventorySettings',
      resourceId: String(doc._id),
      details: req.body,
      req,
    });
    return ok(res, doc, 'Inventory settings saved');
  })
);

export default router;
