import { ClientSession, Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { Wholesaler, WholesalerWarehouse } from '../models/Business.js';
import { Inventory, Product, StockMovement } from '../models/Catalog.js';
import {
  InventoryBatch,
  IInventoryBatch,
  IWholesalerInventorySettings,
  StockAdjustmentRecord,
  StockInRecord,
  StockOutRecord,
  StockTransfer,
  WholesalerInventorySettings,
} from '../models/WholesaleInventory.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

export async function getInventorySettingsDoc(
  wholesalerId: Types.ObjectId | string
): Promise<IWholesalerInventorySettings> {
  return WholesalerInventorySettings.findOneAndUpdate(
    { wholesalerId },
    { $setOnInsert: { wholesalerId } },
    { upsert: true, new: true }
  );
}

export async function ensureDefaultWholesalerWarehouse(wholesalerId: Types.ObjectId | string) {
  let wh = await WholesalerWarehouse.findOne({ wholesalerId, isPrimary: true }).lean();
  if (wh) return wh;
  wh = await WholesalerWarehouse.findOne({ wholesalerId, isActive: true }).lean();
  if (wh) return wh;

  const w = await Wholesaler.findById(wholesalerId).lean();
  if (!w) throw new AppError(404, 'Wholesaler account not found', 'WHOLESALER_NOT_FOUND');

  try {
    const created = await WholesalerWarehouse.create({
      wholesalerId: w._id,
      code: `${w.wholesalerCode || 'WH'}-01`,
      name: `${w.companyName} Main Godown`,
      address: w.warehouseAddress || w.address || 'Primary Warehouse',
      city: w.city || 'Bhopal',
      state: w.state || 'Madhya Pradesh',
      pincode: w.pincode || '462001',
      managerName: w.ownerDetails?.fullName || 'Warehouse Lead',
      managerMobile: w.mobile,
      capacityUnits: 25000,
      isPrimary: true,
      isActive: true,
    });
    return created.toObject();
  } catch {
    const retry = await WholesalerWarehouse.findOne({ wholesalerId }).lean();
    if (!retry) throw new AppError(500, 'Could not initialize default warehouse', 'WAREHOUSE_INIT_FAILED');
    return retry;
  }
}

function daysBetween(now: Date, future: Date): number {
  return Math.ceil((future.getTime() - now.getTime()) / 86400000);
}

export async function syncBatchExpiryStatuses(wholesalerId?: Types.ObjectId | string): Promise<{
  newlyExpiredCount: number;
  newlyNearExpiryCount: number;
}> {
  const now = new Date();
  const nearDays = 30;
  const nearCutoff = new Date(now.getTime() + nearDays * 86400000);
  const filterBase: Record<string, unknown> = wholesalerId ? { wholesalerId } : {};

  // 1. Depleted batches
  await InventoryBatch.updateMany(
    {
      ...filterBase,
      availableQty: { $lte: 0 },
      reservedQty: { $lte: 0 },
      status: { $in: ['active', 'near_expiry'] },
    },
    { $set: { status: 'depleted' } }
  );

  // 2. Expired batches (available > 0 or active/near_expiry past expiryDate)
  const toExpire = await InventoryBatch.find({
    ...filterBase,
    expiryDate: { $lte: now },
    status: { $in: ['active', 'near_expiry'] },
  }).lean();

  let newlyExpiredCount = 0;
  if (toExpire.length > 0) {
    await InventoryBatch.updateMany(
      { _id: { $in: toExpire.map((b) => b._id) } },
      { $set: { status: 'expired' } }
    );
    newlyExpiredCount = toExpire.length;

    const impactedProducts = new Set<string>();
    for (const b of toExpire) {
      impactedProducts.add(`${b.wholesalerId}::${b.productId}`);
      await Product.updateOne(
        { _id: b.productId, sellerId: b.wholesalerId },
        { $set: { expiryTrackingStatus: 'expired' } }
      );
      await publishDomainEvent({
        eventType: 'inventory_expiry_alert',
        aggregateType: 'InventoryBatch',
        aggregateId: String(b._id),
        targetRoles: ['wholesaler', 'super_admin'],
        payload: {
          wholesalerId: String(b.wholesalerId),
          productId: String(b.productId),
          batchId: String(b._id),
          batchNo: b.batchNo,
          status: 'expired',
        },
      }).catch(() => {});
    }

    // Recompute Inventory.expiredStock safely per impacted product
    for (const key of impactedProducts) {
      const [wId, pId] = key.split('::');
      const expBatches = await InventoryBatch.find({ wholesalerId: wId, productId: pId, status: 'expired' }).lean();
      const expQty = expBatches.reduce((sum, x) => sum + (x.availableQty || 0) + (x.expiredQty || 0), 0);
      await Inventory.updateOne({ sellerId: wId, productId: pId }, { $set: { expiredStock: expQty } });
    }
  }

  // 3. Near-expiry batches (1 to 30 days)
  const toNear = await InventoryBatch.find({
    ...filterBase,
    expiryDate: { $gt: now, $lte: nearCutoff },
    availableQty: { $gt: 0 },
    status: 'active',
  }).lean();

  let newlyNearExpiryCount = 0;
  if (toNear.length > 0) {
    await InventoryBatch.updateMany(
      { _id: { $in: toNear.map((b) => b._id) } },
      { $set: { status: 'near_expiry' } }
    );
    newlyNearExpiryCount = toNear.length;
    for (const b of toNear) {
      await Product.updateOne(
        { _id: b.productId, sellerId: b.wholesalerId, expiryTrackingStatus: { $ne: 'expired' } },
        { $set: { expiryTrackingStatus: 'near_expiry' } }
      );
      await publishDomainEvent({
        eventType: 'inventory_expiry_alert',
        aggregateType: 'InventoryBatch',
        aggregateId: String(b._id),
        targetRoles: ['wholesaler', 'super_admin'],
        payload: {
          wholesalerId: String(b.wholesalerId),
          productId: String(b.productId),
          batchId: String(b._id),
          batchNo: b.batchNo,
          status: 'near_expiry',
          daysRemaining: b.expiryDate ? daysBetween(now, b.expiryDate) : 0,
        },
      }).catch(() => {});
    }
  }

  return { newlyExpiredCount, newlyNearExpiryCount };
}

export async function syncProductStockAvailability(params: {
  wholesalerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  availableStock: number;
  lowStockThreshold: number;
  autoReactivateOnRestock?: boolean;
}) {
  const [product, ws] = await Promise.all([
    Product.findOne({ _id: params.productId, sellerId: params.wholesalerId }),
    Wholesaler.findById(params.wholesalerId).select('ownerId companyName').lean(),
  ]);
  if (!product) return;

  const isApproved = product.approvalStatus === 'approved' || product.moderationStatus === 'approved';
  if (params.availableStock <= 0 && product.status !== 'out_of_stock' && isApproved) {
    product.status = 'out_of_stock';
    product.isActive = false;
    await product.save();
    await publishDomainEvent({
      eventType: 'inventory_out_of_stock',
      aggregateType: 'Inventory',
      aggregateId: String(product._id),
      targetUserIds: ws?.ownerId ? [String(ws.ownerId)] : undefined,
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: { wholesalerId: String(params.wholesalerId), productId: String(product._id), sku: product.sku, availableStock: 0 },
    }).catch(() => {});
    if (ws?.ownerId) {
      await notificationService
        .dispatch({
          userId: String(ws.ownerId),
          event: 'PRODUCT_OUT_OF_STOCK',
          title: `Out of Stock: ${product.name}`,
          message: `SKU ${product.sku} reached 0 available stock.`,
          channels: ['in_app'],
          metadata: { productId: String(product._id) },
        })
        .catch(() => {});
    }
  } else if (params.availableStock > 0 && product.status === 'out_of_stock' && isApproved && params.autoReactivateOnRestock) {
    product.status = 'active';
    product.isActive = true;
    await product.save();
  } else if (params.availableStock > 0 && params.availableStock <= params.lowStockThreshold) {
    await publishDomainEvent({
      eventType: 'inventory_low_stock',
      aggregateType: 'Inventory',
      aggregateId: String(product._id),
      targetUserIds: ws?.ownerId ? [String(ws.ownerId)] : undefined,
      targetRoles: ['wholesaler', 'super_admin'],
      payload: {
        wholesalerId: String(params.wholesalerId),
        productId: String(product._id),
        sku: product.sku,
        availableStock: params.availableStock,
        lowStockThreshold: params.lowStockThreshold,
      },
    }).catch(() => {});
  }
}

export async function postInventoryLedgerEntry(params: {
  inventoryId: Types.ObjectId | string;
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  warehouseId?: Types.ObjectId | string;
  warehouseName?: string;
  batchId?: Types.ObjectId | string;
  batchNo?: string;
  expiryDate?: Date;
  type: 'stock_in' | 'stock_out' | 'reserve' | 'release' | 'sale' | 'return' | 'damaged' | 'expired' | 'adjustment' | 'transfer';
  movementType: string;
  deltaQty: number;
  previousQty: number;
  newQty: number;
  unit?: string;
  referenceType: string;
  referenceId: string;
  relatedOrderId?: Types.ObjectId | string;
  relatedTransferId?: Types.ObjectId | string;
  idempotencyKey?: string;
  notes?: string;
  createdBy: Types.ObjectId | string;
  staffMemberName?: string;
  session?: ClientSession | null;
}) {
  const [entry] = await StockMovement.create(
    [
      {
        ledgerEntryId: generateRef('LED'),
        transactionId: params.referenceId,
        inventoryId: params.inventoryId,
        sellerId: params.sellerId,
        productId: params.productId,
        variantId: params.variantId,
        warehouseId: params.warehouseId,
        warehouseName: params.warehouseName,
        batchId: params.batchId,
        batchNo: params.batchNo,
        expiryDate: params.expiryDate,
        type: params.type,
        movementType: params.movementType,
        deltaQty: params.deltaQty,
        qtyIn: params.deltaQty > 0 ? params.deltaQty : 0,
        qtyOut: params.deltaQty < 0 ? Math.abs(params.deltaQty) : 0,
        unit: params.unit,
        previousStock: params.previousQty,
        updatedStock: params.newQty,
        previousQty: params.previousQty,
        newQty: params.newQty,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        relatedOrderId: params.relatedOrderId,
        relatedTransferId: params.relatedTransferId,
        idempotencyKey: params.idempotencyKey,
        notes: params.notes,
        createdBy: params.createdBy,
        staffMemberName: params.staffMemberName,
      },
    ],
    { session: params.session ?? undefined }
  );
  return entry;
}

async function applyWarehouseBucketDelta(params: {
  inventoryId: Types.ObjectId;
  warehouseId: Types.ObjectId;
  warehouseName: string;
  deltaQty: number;
  session?: ClientSession | null;
}) {
  const inv = await Inventory.findById(params.inventoryId).session(params.session ?? null);
  if (!inv) throw new AppError(404, 'Inventory record not found', 'INVENTORY_NOT_FOUND');

  const list = inv.warehouseStocks || [];
  const bucket = list.find((w) => String(w.warehouseId) === String(params.warehouseId));
  const currentWhQty = bucket ? bucket.qty : 0;
  const nextWhQty = currentWhQty + params.deltaQty;
  if (nextWhQty < 0) {
    throw new AppError(
      400,
      `Insufficient warehouse stock in ${params.warehouseName} (available ${currentWhQty}, attempted ${Math.abs(params.deltaQty)})`,
      'INSUFFICIENT_WAREHOUSE_STOCK'
    );
  }
  if (bucket) {
    bucket.qty = nextWhQty;
    bucket.warehouseName = params.warehouseName;
  } else {
    list.push({ warehouseId: params.warehouseId, warehouseName: params.warehouseName, qty: nextWhQty });
  }
  inv.warehouseStocks = list;
  await inv.save({ session: params.session ?? undefined });
  return inv;
}

export async function ensureInventoryDoc(
  wholesalerId: Types.ObjectId | string,
  productId: Types.ObjectId | string,
  defaultThreshold = 20,
  session?: ClientSession | null
) {
  let inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: wholesalerId, productId }).session(session ?? null);
  if (!inv) {
    const [created] = await Inventory.create(
      [
        {
          sellerType: 'wholesaler',
          sellerId: wholesalerId,
          productId,
          totalStock: 0,
          reservedStock: 0,
          availableStock: 0,
          damagedStock: 0,
          expiredStock: 0,
          lowStockThreshold: defaultThreshold,
        },
      ],
      { session: session ?? undefined }
    );
    inv = created;
  }
  return inv;
}

// Execute Add Stock / Stock In (with verification gating & idempotency)
export async function executeStockInWorkflow(params: {
  wholesalerId: Types.ObjectId;
  productId: string;
  variantId?: string;
  warehouseId?: string;
  batchNo?: string;
  manufacturingDate?: string;
  expiryDate?: string;
  quantity: number;
  unitCostPaise?: number;
  sourceType: 'purchase_receipt' | 'opening_inventory' | 'manual_addition' | 'return_receipt' | 'warehouse_transfer';
  sourceRef?: string;
  supplierName?: string;
  entryDate?: string;
  remarks?: string;
  documentUrl?: string;
  requireVerification?: boolean;
  idempotencyKey?: string;
  actorId: Types.ObjectId;
  actorName: string;
  isAddStockShortcut?: boolean;
}) {
  if (params.idempotencyKey) {
    const dup = await StockInRecord.findOne({
      wholesalerId: params.wholesalerId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (dup) return { record: dup, deduplicated: true };
  }

  const product = await Product.findOne({
    _id: params.productId,
    sellerType: 'wholesaler',
    sellerId: params.wholesalerId,
  }).lean();
  if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

  const settings = await getInventorySettingsDoc(params.wholesalerId);
  const wh = params.warehouseId && Types.ObjectId.isValid(params.warehouseId)
    ? await WholesalerWarehouse.findOne({ _id: params.warehouseId, wholesalerId: params.wholesalerId }).lean()
    : await ensureDefaultWholesalerWarehouse(params.wholesalerId);
  if (!wh) throw new AppError(404, 'Selected warehouse not found for your wholesaler account', 'WAREHOUSE_NOT_FOUND');

  const mfgDate = params.manufacturingDate ? new Date(params.manufacturingDate) : undefined;
  const expDate = params.expiryDate ? new Date(params.expiryDate) : undefined;
  if (mfgDate && expDate && expDate <= mfgDate) {
    throw new AppError(400, 'Expiry date must be after manufacturing date', 'EXPIRY_BEFORE_MFG');
  }

  const resolvedBatchNo = (params.batchNo?.trim() || generateRef('BCH')).toUpperCase();
  const resolvedSourceRef =
    params.sourceRef?.trim() ||
    (params.sourceType === 'opening_inventory' ? generateRef('OPEN') : generateRef('RCV'));
  const pendingVer = params.requireVerification ?? settings.requireStockInVerification;
  const stockInId = generateRef('STKIN');

  const result = await withTransactionOrFallback(async (session) => {
    const invBefore = await ensureInventoryDoc(
      params.wholesalerId,
      product._id,
      settings.defaultLowStockThreshold,
      session
    );

    const status = pendingVer ? 'pending_verification' : 'confirmed';
    const [record] = await StockInRecord.create(
      [
        {
          stockInId,
          wholesalerId: params.wholesalerId,
          productId: product._id,
          variantId: params.variantId || '',
          warehouseId: wh._id,
          batchNo: resolvedBatchNo,
          manufacturingDate: mfgDate,
          expiryDate: expDate,
          quantity: params.quantity,
          unit: product.unit,
          unitCostPaise: params.unitCostPaise,
          sourceType: params.sourceType,
          sourceRef: resolvedSourceRef,
          supplierName: params.supplierName,
          entryDate: params.entryDate ? new Date(params.entryDate) : new Date(),
          remarks: params.remarks,
          documentUrl: params.documentUrl,
          status,
          verifiedBy: status === 'confirmed' ? params.actorId : undefined,
          verifiedAt: status === 'confirmed' ? new Date() : undefined,
          idempotencyKey: params.idempotencyKey,
          createdBy: params.actorId,
          createdByName: params.actorName,
        },
      ],
      { session: session ?? undefined }
    );

    if (status === 'pending_verification') {
      return { record, inventory: invBefore, batch: null, ledger: null };
    }

    return commitStockInRecordTx({
      recordId: record._id,
      wholesalerId: params.wholesalerId,
      actorId: params.actorId,
      actorName: params.actorName,
      settings,
      wh,
      product,
      session,
    });
  });

  if (result.ledger) {
    await syncProductStockAvailability({
      wholesalerId: params.wholesalerId,
      productId: product._id,
      availableStock: result.inventory.availableStock,
      lowStockThreshold: result.inventory.lowStockThreshold,
      autoReactivateOnRestock: settings.autoReactivateOnRestock,
    });
    await syncBatchExpiryStatuses(params.wholesalerId);

    const wDoc = await Wholesaler.findById(params.wholesalerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: params.isAddStockShortcut ? 'inventory_stock_added' : 'inventory_stock_in',
      aggregateType: 'Inventory',
      aggregateId: String(result.inventory._id),
      targetUserIds: wDoc?.ownerId ? [String(wDoc.ownerId)] : undefined,
      targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
      payload: {
        wholesalerId: String(params.wholesalerId),
        productId: String(product._id),
        warehouseId: String(wh._id),
        availableStock: result.inventory.availableStock,
        stockInId: result.record.stockInId,
      },
    }).catch(() => {});
    await publishDomainEvent({
      eventType: 'inventory_ledger_created',
      aggregateType: 'StockMovement',
      aggregateId: String(result.ledger._id),
      targetRoles: ['wholesaler', 'super_admin'],
      payload: {
        wholesalerId: String(params.wholesalerId),
        ledgerEntryId: result.ledger.ledgerEntryId,
        movementType: result.ledger.movementType,
      },
    }).catch(() => {});
  }

  return result;
}

async function commitStockInRecordTx(params: {
  recordId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  settings: IWholesalerInventorySettings;
  wh: { _id: Types.ObjectId; name: string };
  product: { _id: Types.ObjectId; unit: string; name: string };
  session: ClientSession | null;
}) {
  const record = await StockInRecord.findById(params.recordId).session(params.session ?? null);
  if (!record) throw new AppError(404, 'Stock-in record not found', 'NOT_FOUND');

  const invBefore = await ensureInventoryDoc(
    params.wholesalerId,
    params.product._id,
    params.settings.defaultLowStockThreshold,
    params.session
  );
  const prevQty = invBefore.availableStock;

  // Find or create normalized batch for product+variant+warehouse+batchNo
  let batch = await InventoryBatch.findOne({
    wholesalerId: params.wholesalerId,
    productId: params.product._id,
    variantId: record.variantId || '',
    warehouseId: params.wh._id,
    batchNo: record.batchNo,
  }).session(params.session ?? null);

  if (batch) {
    batch.initialQty += record.quantity;
    batch.availableQty += record.quantity;
    if (batch.status === 'depleted') batch.status = 'active';
    if (record.expiryDate && !batch.expiryDate) batch.expiryDate = record.expiryDate;
    if (record.manufacturingDate && !batch.manufacturingDate) batch.manufacturingDate = record.manufacturingDate;
    batch.lastMovedAt = new Date();
    batch.updatedBy = params.actorId;
    await batch.save({ session: params.session ?? undefined });
  } else {
    const now = new Date();
    const initialStatus =
      record.expiryDate && record.expiryDate <= now
        ? 'expired'
        : record.expiryDate && daysBetween(now, record.expiryDate) <= 30
          ? 'near_expiry'
          : 'active';
    const [createdBatch] = await InventoryBatch.create(
      [
        {
          wholesalerId: params.wholesalerId,
          productId: params.product._id,
          variantId: record.variantId || '',
          warehouseId: params.wh._id,
          batchNo: record.batchNo,
          manufacturingDate: record.manufacturingDate,
          expiryDate: record.expiryDate,
          initialQty: record.quantity,
          availableQty: record.quantity,
          reservedQty: 0,
          damagedQty: 0,
          expiredQty: 0,
          purchasePricePaise: record.unitCostPaise,
          stockReceiptRef: record.sourceRef,
          status: initialStatus,
          lastMovedAt: new Date(),
          createdBy: params.actorId,
        },
      ],
      { session: params.session ?? undefined }
    );
    batch = createdBatch;
  }

  record.batchId = batch._id;
  record.status = 'confirmed';
  record.verifiedBy = params.actorId;
  record.verifiedAt = new Date();
  await record.save({ session: params.session ?? undefined });

  const updatedInv = await Inventory.findOneAndUpdate(
    { _id: invBefore._id },
    {
      $inc: { totalStock: record.quantity, availableStock: record.quantity },
      $push: {
        batches: {
          batchNo: record.batchNo,
          qty: record.quantity,
          warehouseId: params.wh._id,
          expiryDate: record.expiryDate,
          purchasePricePaise: record.unitCostPaise,
          receivedAt: new Date(),
        },
      },
    },
    { new: true, session: params.session ?? undefined }
  );

  await applyWarehouseBucketDelta({
    inventoryId: invBefore._id,
    warehouseId: params.wh._id,
    warehouseName: params.wh.name,
    deltaQty: record.quantity,
    session: params.session,
  });

  const refreshedInv = (await Inventory.findById(invBefore._id).session(params.session ?? null)) || updatedInv!;
  const movementTypeLabel =
    record.sourceType === 'opening_inventory'
      ? 'Opening Stock'
      : record.sourceType === 'return_receipt'
        ? 'Return Receipt'
        : 'Stock In';

  const ledger = await postInventoryLedgerEntry({
    inventoryId: refreshedInv._id,
    sellerId: params.wholesalerId,
    productId: params.product._id,
    variantId: record.variantId,
    warehouseId: params.wh._id,
    warehouseName: params.wh.name,
    batchId: batch._id,
    batchNo: batch.batchNo,
    expiryDate: batch.expiryDate,
    type: record.sourceType === 'return_receipt' ? 'return' : 'stock_in',
    movementType: movementTypeLabel,
    deltaQty: record.quantity,
    previousQty: prevQty,
    newQty: refreshedInv.availableStock,
    unit: params.product.unit,
    referenceType: record.sourceType,
    referenceId: record.sourceRef,
    notes: record.remarks || `${movementTypeLabel} (${record.stockInId})`,
    createdBy: params.actorId,
    staffMemberName: params.actorName,
    session: params.session,
  });

  return { record, inventory: refreshedInv, batch, ledger };
}

export async function verifyPendingStockInRecord(params: {
  recordId: string;
  wholesalerId: Types.ObjectId;
  decision: 'confirmed' | 'rejected';
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const existing = await StockInRecord.findOne({ _id: params.recordId, wholesalerId: params.wholesalerId });
  if (!existing) throw new AppError(404, 'Stock-in record not found', 'NOT_FOUND');
  if (existing.status !== 'pending_verification') {
    throw new AppError(400, `Stock-in record is already ${existing.status}`, 'INVALID_STATUS');
  }
  if (params.decision === 'rejected') {
    existing.status = 'rejected';
    existing.verifiedBy = params.actorId;
    existing.verifiedAt = new Date();
    await existing.save();
    return { record: existing, rejected: true };
  }

  const [settings, wh, product] = await Promise.all([
    getInventorySettingsDoc(params.wholesalerId),
    WholesalerWarehouse.findOne({ _id: existing.warehouseId, wholesalerId: params.wholesalerId }).lean(),
    Product.findOne({ _id: existing.productId, sellerId: params.wholesalerId }).lean(),
  ]);
  if (!wh || !product) throw new AppError(404, 'Warehouse or product not found', 'NOT_FOUND');

  const out = await withTransactionOrFallback((session) =>
    commitStockInRecordTx({
      recordId: existing._id,
      wholesalerId: params.wholesalerId,
      actorId: params.actorId,
      actorName: params.actorName,
      settings,
      wh,
      product,
      session,
    })
  );
  await syncProductStockAvailability({
    wholesalerId: params.wholesalerId,
    productId: product._id,
    availableStock: out.inventory.availableStock,
    lowStockThreshold: out.inventory.lowStockThreshold,
    autoReactivateOnRestock: settings.autoReactivateOnRestock,
  });
  return out;
}

// Execute Controlled Stock Adjustment
export async function executeStockAdjustmentWorkflow(params: {
  wholesalerId: Types.ObjectId;
  productId: string;
  variantId?: string;
  warehouseId: string;
  batchId?: string;
  adjustmentType: 'increase' | 'decrease' | 'damaged' | 'expired' | 'missing' | 'physical_count' | 'other';
  adjustmentQty: number; // positive quantity to apply (or target qty when physical_count)
  reason: string;
  remarks?: string;
  evidenceUrl?: string;
  actorId: Types.ObjectId;
  actorName: string;
  idempotencyKey?: string;
}) {
  if (params.idempotencyKey) {
    const dup = await StockAdjustmentRecord.findOne({
      wholesalerId: params.wholesalerId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (dup) return { record: dup, deduplicated: true };
  }

  const [product, wh, settings] = await Promise.all([
    Product.findOne({ _id: params.productId, sellerType: 'wholesaler', sellerId: params.wholesalerId }).lean(),
    WholesalerWarehouse.findOne({ _id: params.warehouseId, wholesalerId: params.wholesalerId }).lean(),
    getInventorySettingsDoc(params.wholesalerId),
  ]);
  if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');
  if (!wh) throw new AppError(404, 'Warehouse does not belong to your wholesaler account', 'WAREHOUSE_NOT_FOUND');

  const inv = await ensureInventoryDoc(params.wholesalerId, product._id, settings.defaultLowStockThreshold);
  const whBucket = (inv.warehouseStocks || []).find((s) => String(s.warehouseId) === String(wh._id));
  const whCurrent = whBucket ? whBucket.qty : 0;

  let delta = params.adjustmentQty;
  if (params.adjustmentType === 'decrease' || params.adjustmentType === 'damaged' || params.adjustmentType === 'expired' || params.adjustmentType === 'missing') {
    delta = -Math.abs(params.adjustmentQty);
  } else if (params.adjustmentType === 'physical_count') {
    delta = params.adjustmentQty - whCurrent;
  } else {
    delta = Math.abs(params.adjustmentQty);
  }

  if (delta === 0) {
    throw new AppError(400, 'Adjustment produces zero stock change', 'ZERO_DELTA');
  }
  if (whCurrent + delta < 0 || inv.availableStock + delta < 0) {
    throw new AppError(
      400,
      `Negative stock prevented: warehouse available is ${whCurrent}, global available is ${inv.availableStock}`,
      'NEGATIVE_STOCK_PREVENTED'
    );
  }

  let batch: IInventoryBatch | null = null;
  if (params.batchId && Types.ObjectId.isValid(params.batchId)) {
    batch = await InventoryBatch.findOne({
      _id: params.batchId,
      wholesalerId: params.wholesalerId,
      productId: product._id,
      warehouseId: wh._id,
    });
    if (!batch) throw new AppError(404, 'Specified batch not found in selected warehouse', 'BATCH_NOT_FOUND');
    if (batch.availableQty + delta < 0) {
      throw new AppError(
        400,
        `Insufficient quantity in batch ${batch.batchNo} (available ${batch.availableQty})`,
        'INSUFFICIENT_BATCH_STOCK'
      );
    }
  }

  const requiresApproval = Math.abs(delta) > settings.requireAdjustmentApprovalThreshold;
  const adjustmentId = generateRef('ADJ');

  const out = await withTransactionOrFallback(async (session) => {
    const [adj] = await StockAdjustmentRecord.create(
      [
        {
          adjustmentId,
          wholesalerId: params.wholesalerId,
          productId: product._id,
          variantId: params.variantId,
          warehouseId: wh._id,
          batchId: batch?._id,
          batchNo: batch?.batchNo,
          adjustmentType: params.adjustmentType,
          previousQty: inv.availableStock,
          adjustmentQty: delta,
          newQty: inv.availableStock + delta,
          reason: params.reason,
          remarks: params.remarks,
          evidenceUrl: params.evidenceUrl,
          requiresApproval,
          status: requiresApproval ? 'pending_approval' : 'completed',
          requestedBy: params.actorId,
          requestedByName: params.actorName,
          approvedBy: requiresApproval ? undefined : params.actorId,
          approvedAt: requiresApproval ? undefined : new Date(),
          idempotencyKey: params.idempotencyKey,
        },
      ],
      { session: session ?? undefined }
    );

    if (requiresApproval) {
      return { record: adj, inventory: inv, ledger: null, pendingApproval: true };
    }

    return commitStockAdjustmentTx({
      adjId: adj._id,
      wholesalerId: params.wholesalerId,
      actorId: params.actorId,
      actorName: params.actorName,
      wh,
      product,
      session,
    });
  });

  if (out.ledger) {
    await syncProductStockAvailability({
      wholesalerId: params.wholesalerId,
      productId: product._id,
      availableStock: out.inventory.availableStock,
      lowStockThreshold: out.inventory.lowStockThreshold,
      autoReactivateOnRestock: settings.autoReactivateOnRestock,
    });
    const wDoc = await Wholesaler.findById(params.wholesalerId).select('ownerId').lean();
    await publishDomainEvent({
      eventType: 'inventory_stock_adjusted',
      aggregateType: 'Inventory',
      aggregateId: String(out.inventory._id),
      targetUserIds: wDoc?.ownerId ? [String(wDoc.ownerId)] : undefined,
      targetRoles: ['wholesaler', 'business_buyer', 'super_admin'],
      payload: {
        wholesalerId: String(params.wholesalerId),
        productId: String(product._id),
        adjustmentId,
        availableStock: out.inventory.availableStock,
      },
    }).catch(() => {});
  }

  return out;
}

export async function commitStockAdjustmentTx(params: {
  adjId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  wh: { _id: Types.ObjectId; name: string };
  product: { _id: Types.ObjectId; unit: string; name: string };
  session: ClientSession | null;
}) {
  const adj = await StockAdjustmentRecord.findById(params.adjId).session(params.session ?? null);
  if (!adj) throw new AppError(404, 'Adjustment not found', 'NOT_FOUND');

  const delta = adj.adjustmentQty;
  const invBefore = await Inventory.findOne({ sellerId: params.wholesalerId, productId: params.product._id }).session(params.session ?? null);
  if (!invBefore) throw new AppError(404, 'Inventory record not found', 'NOT_FOUND');

  const prevAvail = invBefore.availableStock;
  if (prevAvail + delta < 0 || invBefore.totalStock + delta < invBefore.reservedStock) {
    throw new AppError(400, 'Adjustment violates available or reserved stock constraints', 'NEGATIVE_STOCK_PREVENTED');
  }

  const incPayload: Record<string, number> = {
    totalStock: delta,
    availableStock: delta,
  };
  if (adj.adjustmentType === 'damaged') incPayload.damagedStock = Math.abs(delta);
  if (adj.adjustmentType === 'expired') incPayload.expiredStock = Math.abs(delta);

  const filter: Record<string, unknown> = { _id: invBefore._id };
  if (delta < 0) filter.availableStock = { $gte: Math.abs(delta) };

  const updatedInv = await Inventory.findOneAndUpdate(filter, { $inc: incPayload }, { new: true, session: params.session ?? undefined });
  if (!updatedInv) {
    throw new AppError(409, 'Concurrent stock modification prevented adjustment', 'NEGATIVE_STOCK_PREVENTED');
  }

  await applyWarehouseBucketDelta({
    inventoryId: updatedInv._id,
    warehouseId: params.wh._id,
    warehouseName: params.wh.name,
    deltaQty: delta,
    session: params.session,
  });

  if (adj.batchId) {
    const bFilter: Record<string, unknown> = { _id: adj.batchId, wholesalerId: params.wholesalerId };
    if (delta < 0) bFilter.availableQty = { $gte: Math.abs(delta) };
    const bInc: Record<string, number> = { availableQty: delta };
    if (adj.adjustmentType === 'damaged') bInc.damagedQty = Math.abs(delta);
    if (adj.adjustmentType === 'expired') bInc.expiredQty = Math.abs(delta);
    const updatedBatch = await InventoryBatch.findOneAndUpdate(
      bFilter,
      { $inc: bInc, $set: { lastMovedAt: new Date(), updatedBy: params.actorId } },
      { new: true, session: params.session ?? undefined }
    );
    if (!updatedBatch) throw new AppError(400, 'Batch available stock too low for adjustment', 'INSUFFICIENT_BATCH_STOCK');
    if (updatedBatch.availableQty <= 0 && updatedBatch.status !== 'expired') {
      updatedBatch.status = 'depleted';
      await updatedBatch.save({ session: params.session ?? undefined });
    }
  }

  const refreshed = (await Inventory.findById(updatedInv._id).session(params.session ?? null)) || updatedInv;
  adj.previousQty = prevAvail;
  adj.newQty = refreshed.availableStock;
  adj.status = 'completed';
  adj.approvedBy = params.actorId;
  adj.approvedAt = new Date();
  await adj.save({ session: params.session ?? undefined });

  const ledgerType =
    adj.adjustmentType === 'damaged' ? 'damaged' : adj.adjustmentType === 'expired' ? 'expired' : 'adjustment';
  const movementLabel =
    adj.adjustmentType === 'damaged' ? 'Damage Adjustment' : adj.adjustmentType === 'expired' ? 'Expiry Disposal' : 'Stock Adjustment';

  const ledger = await postInventoryLedgerEntry({
    inventoryId: refreshed._id,
    sellerId: params.wholesalerId,
    productId: params.product._id,
    variantId: adj.variantId,
    warehouseId: params.wh._id,
    warehouseName: params.wh.name,
    batchId: adj.batchId,
    batchNo: adj.batchNo,
    type: ledgerType,
    movementType: movementLabel,
    deltaQty: delta,
    previousQty: prevAvail,
    newQty: refreshed.availableStock,
    unit: params.product.unit,
    referenceType: adj.adjustmentType === 'damaged' ? 'DamageAdjustment' : 'StockAdjustment',
    referenceId: adj.adjustmentId,
    notes: `${adj.reason}${adj.remarks ? ` — ${adj.remarks}` : ''}`,
    createdBy: params.actorId,
    staffMemberName: params.actorName,
    session: params.session,
  });

  return { record: adj, inventory: refreshed, ledger, pendingApproval: false };
}

// Execute Controlled Stock Out
export async function executeStockOutWorkflow(params: {
  wholesalerId: Types.ObjectId;
  productId: string;
  variantId?: string;
  warehouseId?: string;
  batchId?: string;
  quantity: number;
  sourceType: 'b2b_order' | 'order_fulfilment' | 'damaged_removal' | 'expired_disposal' | 'manual_removal' | 'warehouse_dispatch';
  sourceRef: string;
  reason: string;
  entryDate?: string;
  actorId: Types.ObjectId;
  actorName: string;
  idempotencyKey?: string;
}) {
  if (!params.sourceRef?.trim()) {
    throw new AppError(400, 'Valid source transaction reference is required for Stock Out', 'SOURCE_REF_REQUIRED');
  }
  if (params.idempotencyKey) {
    const dup = await StockOutRecord.findOne({
      wholesalerId: params.wholesalerId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (dup) return { record: dup, deduplicated: true };
  }

  const [product, settings] = await Promise.all([
    Product.findOne({ _id: params.productId, sellerType: 'wholesaler', sellerId: params.wholesalerId }).lean(),
    getInventorySettingsDoc(params.wholesalerId),
  ]);
  if (!product) throw new AppError(404, 'Wholesaler product not found', 'PRODUCT_NOT_FOUND');

  const wh = params.warehouseId && Types.ObjectId.isValid(params.warehouseId)
    ? await WholesalerWarehouse.findOne({ _id: params.warehouseId, wholesalerId: params.wholesalerId }).lean()
    : await ensureDefaultWholesalerWarehouse(params.wholesalerId);
  if (!wh) throw new AppError(404, 'Warehouse not found', 'WAREHOUSE_NOT_FOUND');

  const stockOutId = generateRef('STKOUT');
  const out = await withTransactionOrFallback(async (session) => {
    let targetBatch: IInventoryBatch | null = null;
    if (params.batchId && Types.ObjectId.isValid(params.batchId)) {
      targetBatch = await InventoryBatch.findOne({
        _id: params.batchId,
        wholesalerId: params.wholesalerId,
        productId: product._id,
        warehouseId: wh._id,
      }).session(session ?? null);
      if (!targetBatch) throw new AppError(404, 'Batch not found in selected warehouse', 'BATCH_NOT_FOUND');
      const isDisposal = params.sourceType === 'expired_disposal' || params.sourceType === 'damaged_removal';
      if (!isDisposal && ['quarantined', 'blocked'].includes(targetBatch.status)) {
        throw new AppError(400, `Batch ${targetBatch.batchNo} is ${targetBatch.status} and cannot be dispatched`, 'BATCH_BLOCKED');
      }
      if (!isDisposal && settings.blockExpiredBatchSale && (targetBatch.status === 'expired' || (targetBatch.expiryDate && targetBatch.expiryDate <= new Date()))) {
        throw new AppError(400, `Batch ${targetBatch.batchNo} has expired and cannot be removed for sale/fulfilment`, 'BATCH_EXPIRED');
      }
      const bUpdated = await InventoryBatch.findOneAndUpdate(
        { _id: targetBatch._id, availableQty: { $gte: params.quantity } },
        {
          $inc: {
            availableQty: -params.quantity,
            ...(params.sourceType === 'damaged_removal' ? { damagedQty: params.quantity } : {}),
            ...(params.sourceType === 'expired_disposal' ? { expiredQty: params.quantity } : {}),
          },
          $set: { lastMovedAt: new Date(), updatedBy: params.actorId },
        },
        { new: true, session: session ?? undefined }
      );
      if (!bUpdated) {
        throw new AppError(400, `Insufficient available quantity in batch ${targetBatch.batchNo}`, 'INSUFFICIENT_BATCH_STOCK');
      }
      if (bUpdated.availableQty <= 0 && bUpdated.status !== 'expired') {
        bUpdated.status = 'depleted';
        await bUpdated.save({ session: session ?? undefined });
      }
      targetBatch = bUpdated;
    }

    const invBefore = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: params.wholesalerId, productId: product._id }).session(session ?? null);
    if (!invBefore || invBefore.availableStock < params.quantity) {
      throw new AppError(400, `Insufficient available stock (available ${invBefore?.availableStock ?? 0})`, 'INSUFFICIENT_STOCK');
    }

    const updatedInv = await Inventory.findOneAndUpdate(
      { _id: invBefore._id, availableStock: { $gte: params.quantity } },
      {
        $inc: {
          totalStock: -params.quantity,
          availableStock: -params.quantity,
          ...(params.sourceType === 'damaged_removal' ? { damagedStock: params.quantity } : {}),
          ...(params.sourceType === 'expired_disposal' ? { expiredStock: params.quantity } : {}),
        },
      },
      { new: true, session: session ?? undefined }
    );
    if (!updatedInv) throw new AppError(409, 'Concurrent stock out prevented negative stock', 'INSUFFICIENT_STOCK');

    await applyWarehouseBucketDelta({
      inventoryId: updatedInv._id,
      warehouseId: wh._id,
      warehouseName: wh.name,
      deltaQty: -params.quantity,
      session,
    });
    const refreshed = (await Inventory.findById(updatedInv._id).session(session ?? null)) || updatedInv;

    const [record] = await StockOutRecord.create(
      [
        {
          stockOutId,
          wholesalerId: params.wholesalerId,
          productId: product._id,
          variantId: params.variantId,
          warehouseId: wh._id,
          batchId: targetBatch?._id,
          batchNo: targetBatch?.batchNo,
          quantity: params.quantity,
          unit: product.unit,
          sourceType: params.sourceType,
          sourceRef: params.sourceRef.trim(),
          reason: params.reason,
          entryDate: params.entryDate ? new Date(params.entryDate) : new Date(),
          status: 'confirmed',
          idempotencyKey: params.idempotencyKey,
          processedBy: params.actorId,
          processedByName: params.actorName,
        },
      ],
      { session: session ?? undefined }
    );

    const ledgerType =
      params.sourceType === 'expired_disposal'
        ? 'expired'
        : params.sourceType === 'damaged_removal'
          ? 'damaged'
          : 'stock_out';
    const ledger = await postInventoryLedgerEntry({
      inventoryId: refreshed._id,
      sellerId: params.wholesalerId,
      productId: product._id,
      variantId: params.variantId,
      warehouseId: wh._id,
      warehouseName: wh.name,
      batchId: targetBatch?._id,
      batchNo: targetBatch?.batchNo,
      type: ledgerType,
      movementType: params.sourceType === 'expired_disposal' ? 'Expiry Disposal' : 'Stock Out',
      deltaQty: -params.quantity,
      previousQty: invBefore.availableStock,
      newQty: refreshed.availableStock,
      unit: product.unit,
      referenceType: params.sourceType,
      referenceId: params.sourceRef.trim(),
      notes: `${params.reason} (${stockOutId})`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    });

    return { record, inventory: refreshed, ledger };
  });

  await syncProductStockAvailability({
    wholesalerId: params.wholesalerId,
    productId: product._id,
    availableStock: out.inventory.availableStock,
    lowStockThreshold: out.inventory.lowStockThreshold,
  });

  const wDoc = await Wholesaler.findById(params.wholesalerId).select('ownerId').lean();
  await publishDomainEvent({
    eventType: 'inventory_stock_out',
    aggregateType: 'Inventory',
    aggregateId: String(out.inventory._id),
    targetUserIds: wDoc?.ownerId ? [String(wDoc.ownerId)] : undefined,
    targetRoles: ['wholesaler', 'business_buyer', 'retail_shopkeeper', 'super_admin'],
    payload: {
      wholesalerId: String(params.wholesalerId),
      productId: String(product._id),
      warehouseId: String(wh._id),
      availableStock: out.inventory.availableStock,
      stockOutId,
    },
  }).catch(() => {});

  return out;
}

// Execute Warehouse-to-Warehouse Transfer Lifecycle (Request -> Approve -> Dispatch -> Receive / Partial Receive)
export async function dispatchStockTransferWorkflow(params: {
  transferId: string;
  wholesalerId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const trf = await StockTransfer.findOne({ _id: params.transferId, wholesalerId: params.wholesalerId });
  if (!trf) throw new AppError(404, 'Stock transfer not found', 'NOT_FOUND');

  const settings = await getInventorySettingsDoc(params.wholesalerId);
  const allowedToDispatch = settings.requireTransferApproval
    ? trf.status === 'approved'
    : ['requested', 'approved', 'draft'].includes(trf.status);
  if (!allowedToDispatch) {
    throw new AppError(
      400,
      trf.status === 'dispatched' || trf.status === 'in_transit' || trf.status === 'completed'
        ? 'Transfer has already been dispatched'
        : `Transfer cannot be dispatched from "${trf.status}" status`,
      'INVALID_TRANSFER_STATE'
    );
  }

  const [srcWh, dstWh, product] = await Promise.all([
    WholesalerWarehouse.findOne({ _id: trf.sourceWarehouseId, wholesalerId: params.wholesalerId }).lean(),
    WholesalerWarehouse.findOne({ _id: trf.destinationWarehouseId, wholesalerId: params.wholesalerId }).lean(),
    Product.findOne({ _id: trf.productId, sellerId: params.wholesalerId }).lean(),
  ]);
  if (!srcWh || !dstWh || !product) throw new AppError(404, 'Warehouse or product missing', 'NOT_FOUND');

  const out = await withTransactionOrFallback(async (session) => {
    const invBefore = await Inventory.findOne({ sellerId: params.wholesalerId, productId: trf.productId }).session(session ?? null);
    if (!invBefore) throw new AppError(404, 'Product inventory not found', 'NOT_FOUND');

    const prevAvail = invBefore.availableStock;
    // Note: totalStock does NOT permanently vanish until discrepancy is confirmed or stays reserved/in-transit;
    // deduct from source warehouse bucket AND deduct availableStock while holding in-transit via reserved/in-transit
    const srcBucket = (invBefore.warehouseStocks || []).find((w) => String(w.warehouseId) === String(srcWh._id));
    if (!srcBucket || srcBucket.qty < trf.requestedQty) {
      throw new AppError(
        400,
        `Insufficient stock in source warehouse ${srcWh.name} (available ${srcBucket?.qty ?? 0})`,
        'INSUFFICIENT_WAREHOUSE_STOCK'
      );
    }

    if (trf.batchId) {
      const bUpdated = await InventoryBatch.findOneAndUpdate(
        { _id: trf.batchId, wholesalerId: params.wholesalerId, warehouseId: srcWh._id, availableQty: { $gte: trf.requestedQty } },
        { $inc: { availableQty: -trf.requestedQty }, $set: { lastMovedAt: new Date(), updatedBy: params.actorId } },
        { new: true, session: session ?? undefined }
      );
      if (!bUpdated) {
        throw new AppError(400, 'Insufficient source batch stock for transfer dispatch', 'INSUFFICIENT_BATCH_STOCK');
      }
      if (bUpdated.availableQty <= 0 && bUpdated.status !== 'expired') {
        bUpdated.status = 'depleted';
        await bUpdated.save({ session: session ?? undefined });
      }
    }

    await applyWarehouseBucketDelta({
      inventoryId: invBefore._id,
      warehouseId: srcWh._id,
      warehouseName: srcWh.name,
      deltaQty: -trf.requestedQty,
      session,
    });

    // Put in-transit quantity out of immediately sellable availableStock into reservedStock until received at destination
    const updatedInv = await Inventory.findOneAndUpdate(
      { _id: invBefore._id, availableStock: { $gte: trf.requestedQty } },
      { $inc: { availableStock: -trf.requestedQty, reservedStock: trf.requestedQty } },
      { new: true, session: session ?? undefined }
    );
    if (!updatedInv) {
      throw new AppError(409, 'Insufficient global available stock to dispatch transfer', 'INSUFFICIENT_STOCK');
    }

    trf.dispatchedQty = trf.requestedQty;
    trf.dispatchedAt = new Date();
    trf.dispatchedBy = params.actorId;
    trf.status = 'in_transit';
    await trf.save({ session: session ?? undefined });

    const ledger = await postInventoryLedgerEntry({
      inventoryId: updatedInv._id,
      sellerId: params.wholesalerId,
      productId: product._id,
      variantId: trf.variantId,
      warehouseId: srcWh._id,
      warehouseName: `${srcWh.name} -> ${dstWh.name}`,
      batchId: trf.batchId,
      batchNo: trf.batchNo,
      expiryDate: trf.expiryDate,
      type: 'transfer',
      movementType: 'Warehouse Transfer Out',
      deltaQty: -trf.requestedQty,
      previousQty: prevAvail,
      newQty: updatedInv.availableStock,
      unit: product.unit,
      referenceType: 'WarehouseTransfer',
      referenceId: trf.transferId,
      relatedTransferId: trf._id,
      notes: `Dispatched ${trf.requestedQty} from ${srcWh.code} to ${dstWh.code} (${trf.transferId})`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    });

    return { transfer: trf, inventory: updatedInv, ledger };
  });

  await publishDomainEvent({
    eventType: 'inventory_transfer_dispatched',
    aggregateType: 'StockTransfer',
    aggregateId: String(out.transfer._id),
    targetRoles: ['wholesaler', 'super_admin'],
    payload: { wholesalerId: String(params.wholesalerId), transferId: out.transfer.transferId, status: out.transfer.status },
  }).catch(() => {});

  return out;
}

export async function receiveStockTransferWorkflow(params: {
  transferId: string;
  wholesalerId: Types.ObjectId;
  receivedQty: number;
  discrepancyNotes?: string;
  actorId: Types.ObjectId;
  actorName: string;
}) {
  const trf = await StockTransfer.findOne({ _id: params.transferId, wholesalerId: params.wholesalerId });
  if (!trf) throw new AppError(404, 'Stock transfer not found', 'NOT_FOUND');

  if (!['dispatched', 'in_transit'].includes(trf.status)) {
    throw new AppError(
      400,
      ['received', 'partially_received', 'completed'].includes(trf.status)
        ? 'Transfer has already been received'
        : `Transfer must be dispatched/in-transit before receipt (current: ${trf.status})`,
      'INVALID_TRANSFER_STATE'
    );
  }
  if (params.receivedQty < 0 || params.receivedQty > trf.dispatchedQty) {
    throw new AppError(
      400,
      `Received quantity (${params.receivedQty}) cannot exceed dispatched quantity (${trf.dispatchedQty})`,
      'EXCEEDS_DISPATCHED_QTY'
    );
  }

  const [srcWh, dstWh, product] = await Promise.all([
    WholesalerWarehouse.findOne({ _id: trf.sourceWarehouseId, wholesalerId: params.wholesalerId }).lean(),
    WholesalerWarehouse.findOne({ _id: trf.destinationWarehouseId, wholesalerId: params.wholesalerId }).lean(),
    Product.findOne({ _id: trf.productId, sellerId: params.wholesalerId }).lean(),
  ]);
  if (!srcWh || !dstWh || !product) throw new AppError(404, 'Warehouse or product not found', 'NOT_FOUND');

  const discrepancyQty = Math.max(0, trf.dispatchedQty - params.receivedQty);

  const out = await withTransactionOrFallback(async (session) => {
    const invBefore = await Inventory.findOne({ sellerId: params.wholesalerId, productId: trf.productId }).session(session ?? null);
    if (!invBefore) throw new AppError(404, 'Product inventory not found', 'NOT_FOUND');
    const prevAvail = invBefore.availableStock;

    if (params.receivedQty > 0) {
      await applyWarehouseBucketDelta({
        inventoryId: invBefore._id,
        warehouseId: dstWh._id,
        warehouseName: dstWh.name,
        deltaQty: params.receivedQty,
        session,
      });

      // Preserve batch & expiry in destination warehouse
      const targetBatchNo = (trf.batchNo || generateRef('BCH')).toUpperCase();
      let dstBatch = await InventoryBatch.findOne({
        wholesalerId: params.wholesalerId,
        productId: product._id,
        variantId: trf.variantId || '',
        warehouseId: dstWh._id,
        batchNo: targetBatchNo,
      }).session(session ?? null);

      if (dstBatch) {
        dstBatch.initialQty += params.receivedQty;
        dstBatch.availableQty += params.receivedQty;
        if (dstBatch.status === 'depleted') dstBatch.status = 'active';
        dstBatch.lastMovedAt = new Date();
        await dstBatch.save({ session: session ?? undefined });
      } else {
        await InventoryBatch.create(
          [
            {
              wholesalerId: params.wholesalerId,
              productId: product._id,
              variantId: trf.variantId || '',
              warehouseId: dstWh._id,
              batchNo: targetBatchNo,
              expiryDate: trf.expiryDate,
              initialQty: params.receivedQty,
              availableQty: params.receivedQty,
              stockReceiptRef: trf.transferId,
              status: trf.expiryDate && trf.expiryDate <= new Date() ? 'expired' : 'active',
              lastMovedAt: new Date(),
              createdBy: params.actorId,
            },
          ],
          { session: session ?? undefined }
        );
      }
    }

    // Release dispatchedQty from reservedStock, restore receivedQty to availableStock, and permanently remove discrepancyQty from totalStock
    const updatedInv = await Inventory.findOneAndUpdate(
      { _id: invBefore._id, reservedStock: { $gte: trf.dispatchedQty } },
      {
        $inc: {
          reservedStock: -trf.dispatchedQty,
          availableStock: params.receivedQty,
          totalStock: -discrepancyQty,
          damagedStock: discrepancyQty,
        },
      },
      { new: true, session: session ?? undefined }
    );
    if (!updatedInv) {
      throw new AppError(409, 'Transfer reservation reconciliation conflict', 'TRANSFER_RECONCILE_ERROR');
    }

    trf.receivedQty = params.receivedQty;
    trf.discrepancyQty = discrepancyQty;
    trf.discrepancyNotes = params.discrepancyNotes;
    trf.receivedAt = new Date();
    trf.receivedBy = params.actorId;
    trf.status = discrepancyQty > 0 ? 'partially_received' : 'completed';
    await trf.save({ session: session ?? undefined });

    const inLedger = await postInventoryLedgerEntry({
      inventoryId: updatedInv._id,
      sellerId: params.wholesalerId,
      productId: product._id,
      variantId: trf.variantId,
      warehouseId: dstWh._id,
      warehouseName: dstWh.name,
      batchNo: trf.batchNo,
      expiryDate: trf.expiryDate,
      type: 'transfer',
      movementType: 'Warehouse Transfer In',
      deltaQty: params.receivedQty,
      previousQty: prevAvail,
      newQty: updatedInv.availableStock,
      unit: product.unit,
      referenceType: 'WarehouseTransfer',
      referenceId: trf.transferId,
      relatedTransferId: trf._id,
      notes: `Received ${params.receivedQty}/${trf.dispatchedQty} units at ${dstWh.code}${discrepancyQty > 0 ? ` (discrepancy: ${discrepancyQty})` : ''}`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    });

    if (discrepancyQty > 0) {
      await postInventoryLedgerEntry({
        inventoryId: updatedInv._id,
        sellerId: params.wholesalerId,
        productId: product._id,
        variantId: trf.variantId,
        warehouseId: srcWh._id,
        warehouseName: `${srcWh.name} -> ${dstWh.name}`,
        batchNo: trf.batchNo,
        type: 'damaged',
        movementType: 'Transfer Discrepancy',
        deltaQty: -discrepancyQty,
        previousQty: updatedInv.totalStock + discrepancyQty,
        newQty: updatedInv.totalStock,
        unit: product.unit,
        referenceType: 'WarehouseTransferDiscrepancy',
        referenceId: trf.transferId,
        relatedTransferId: trf._id,
        notes: params.discrepancyNotes || `Shortfall / loss of ${discrepancyQty} units in transfer ${trf.transferId}`,
        createdBy: params.actorId,
        staffMemberName: params.actorName,
        session,
      });
    }

    return { transfer: trf, inventory: updatedInv, ledger: inLedger };
  });

  await syncBatchExpiryStatuses(params.wholesalerId);
  await publishDomainEvent({
    eventType: discrepancyQty > 0 ? 'inventory_transfer_received' : 'inventory_transfer_completed',
    aggregateType: 'StockTransfer',
    aggregateId: String(out.transfer._id),
    targetRoles: ['wholesaler', 'super_admin'],
    payload: {
      wholesalerId: String(params.wholesalerId),
      transferId: out.transfer.transferId,
      status: out.transfer.status,
      discrepancyQty,
    },
  }).catch(() => {});

  return out;
}
