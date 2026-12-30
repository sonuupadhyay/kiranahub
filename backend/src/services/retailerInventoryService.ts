import { ClientSession, Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { Shop, Wholesaler } from '../models/Business.js';
import { Inventory, Product, StockMovement } from '../models/Catalog.js';
import { CatalogueSettings } from '../models/EnterpriseGovernance.js';
import {
  IOrder,
} from '../models/Orders.js';
import {
  RetailerB2BPurchaseReceipt,
  RetailerStaffAuditLog,
} from '../models/RetailerErp.js';
import {
  IRetailerInventoryBatch,
  IRetailerInventorySettings,
  IRetailerStockAdjustment,
  IRetailerStockTransfer,
  RetailerInventoryBatch,
  RetailerInventorySettings,
  RetailerStockAdjustment,
  RetailerStockInSource,
  RetailerStockOut,
  RetailerStockOutSource,
  RetailerStockReceipt,
  RetailerStockReservation,
  RetailerStockTransfer,
  RetailerWarehouse,
} from '../models/RetailerInventory.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

export async function getRetailerInventorySettingsDoc(
  shopId: Types.ObjectId | string
): Promise<IRetailerInventorySettings> {
  const [settings, globalCat] = await Promise.all([
    RetailerInventorySettings.findOneAndUpdate(
      { shopId },
      { $setOnInsert: { shopId } },
      { upsert: true, new: true }
    ),
    CatalogueSettings.findOne({ key: 'default' }).lean(),
  ]);
  if (globalCat) {
    if (
      typeof globalCat.retailerAdjustmentApprovalThresholdUnits === 'number' &&
      settings.requireAdjustmentApprovalThreshold > globalCat.retailerAdjustmentApprovalThresholdUnits
    ) {
      settings.requireAdjustmentApprovalThreshold = globalCat.retailerAdjustmentApprovalThresholdUnits;
    }
  }
  return settings;
}

export async function ensureDefaultRetailerWarehouse(
  shopId: Types.ObjectId | string,
  session?: ClientSession | null
) {
  const wh = await RetailerWarehouse.findOne({ shopId, isPrimary: true })
    .session(session ?? null)
    .lean();
  if (wh) return wh;

  const shop = await Shop.findById(shopId).session(session ?? null).lean();
  if (!shop) throw new AppError(404, 'Retailer store not found', 'SHOP_NOT_FOUND');

  try {
    const [created] = await RetailerWarehouse.create(
      [
        {
          shopId: shop._id,
          code: `${shop.retailerCode || 'STORE'}-MAIN`,
          name: `${shop.name} Main Store`,
          locationType: 'store_main',
          address: shop.address,
          city: shop.city || 'Bhopal',
          state: shop.state || 'Madhya Pradesh',
          pincode: shop.pincode || '462001',
          managerName: shop.name,
          managerMobile: shop.mobile,
          capacityUnits: 15000,
          isPrimary: true,
          isActive: true,
        },
      ],
      { session: session ?? undefined }
    );
    return created.toObject();
  } catch {
    const retry = await RetailerWarehouse.findOne({ shopId }).lean();
    if (!retry) throw new AppError(500, 'Could not initialize store warehouse location', 'WAREHOUSE_INIT_FAILED');
    return retry;
  }
}

async function resolveWarehouseForShop(
  shopId: Types.ObjectId | string,
  warehouseId?: string,
  session?: ClientSession | null
) {
  if (warehouseId && Types.ObjectId.isValid(warehouseId)) {
    const wh = await RetailerWarehouse.findOne({ _id: warehouseId, shopId, isActive: true })
      .session(session ?? null)
      .lean();
    if (!wh) throw new AppError(404, 'Storage location / warehouse not found for your store', 'WAREHOUSE_NOT_FOUND');
    return wh;
  }
  return ensureDefaultRetailerWarehouse(shopId, session);
}

function getEffectiveExpiryWarningWindowDays(
  settings: Pick<IRetailerInventorySettings, 'expiryAlertWindowsDays'>,
  globalDefaultDays?: number
): number {
  const configuredMax = Array.isArray(settings.expiryAlertWindowsDays) && settings.expiryAlertWindowsDays.length
    ? Math.max(...settings.expiryAlertWindowsDays)
    : globalDefaultDays || 30;
  return Math.max(1, configuredMax);
}

export function classifyExpiryDays(daysRemaining: number | null): string {
  if (daysRemaining === null) return 'no_expiry';
  if (daysRemaining <= 0) return 'expired';
  if (daysRemaining <= 1) return 'expiring_today';
  if (daysRemaining <= 3) return 'expiring_3_days';
  if (daysRemaining <= 7) return 'expiring_7_days';
  if (daysRemaining <= 15) return 'expiring_15_days';
  if (daysRemaining <= 30) return 'expiring_30_days';
  return 'safe';
}

export async function emitRetailerInventoryEvents(params: {
  shopId: Types.ObjectId | string;
  ownerId?: Types.ObjectId | string;
  productId?: Types.ObjectId | string;
  eventTypes: Array<
    | 'inventory:stock-in'
    | 'inventory:stock-out'
    | 'inventory:stock-updated'
    | 'inventory:stock-adjusted'
    | 'inventory:low-stock'
    | 'inventory:out-of-stock'
    | 'inventory:batch-created'
    | 'inventory:batch-updated'
    | 'inventory:expiry-warning'
    | 'inventory:expired'
    | 'inventory:transfer-created'
    | 'inventory:transfer-dispatched'
    | 'inventory:transfer-received'
    | 'inventory:receipt-accepted'
    | 'inventory:receipt-rejected'
    | 'inventory:history-updated'
  >;
  payload?: Record<string, unknown>;
  includeCustomers?: boolean;
}) {
  let ownerId = params.ownerId ? String(params.ownerId) : '';
  if (!ownerId) {
    const sh = await Shop.findById(params.shopId).select('ownerId').lean();
    if (sh?.ownerId) ownerId = String(sh.ownerId);
  }
  const targetRoles = params.includeCustomers
    ? ['retail_shopkeeper', 'super_admin', 'admin', 'customer']
    : ['retail_shopkeeper', 'super_admin', 'admin'];
  const targetUserIds = ownerId ? [ownerId] : undefined;

  await Promise.all(
    params.eventTypes.map((evt) =>
      publishDomainEvent({
        eventType: evt,
        aggregateType: 'Inventory',
        aggregateId: String(params.productId || params.shopId),
        payload: {
          shopId: String(params.shopId),
          productId: params.productId ? String(params.productId) : undefined,
          ...(params.payload || {}),
        },
        targetRoles,
        targetUserIds,
      }).catch(() => {})
    )
  );
}

async function logRetailerInventoryAudit(params: {
  shopId: Types.ObjectId | string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details?: Record<string, unknown>;
}) {
  await RetailerStaffAuditLog.create({
    shopId: params.shopId,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode || 'shop_owner',
    action: params.action,
    module: 'inventory',
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    details: params.details || {},
  }).catch(() => {});
}

export async function postRetailerStockLedgerEntry(params: {
  inventoryId: Types.ObjectId | string;
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  warehouseId?: Types.ObjectId | string;
  warehouseName?: string;
  batchId?: Types.ObjectId | string;
  batchNo?: string;
  expiryDate?: Date;
  type:
    | 'stock_in'
    | 'stock_out'
    | 'reserve'
    | 'release'
    | 'sale'
    | 'return'
    | 'damaged'
    | 'expired'
    | 'adjustment'
    | 'transfer';
  movementType: string;
  deltaQty: number;
  previousQty: number;
  newQty: number;
  unit?: string;
  referenceType: string;
  referenceId: string;
  relatedOrderId?: Types.ObjectId | string;
  relatedTransferId?: Types.ObjectId | string;
  reason?: string;
  notes?: string;
  idempotencyKey?: string;
  createdBy: Types.ObjectId | string;
  staffMemberName?: string;
  approvedBy?: Types.ObjectId | string;
  approvedByName?: string;
  session?: ClientSession | null;
}) {
  const qtyIn = params.deltaQty > 0 ? params.deltaQty : 0;
  const qtyOut = params.deltaQty < 0 ? Math.abs(params.deltaQty) : 0;
  const [doc] = await StockMovement.create(
    [
      {
        ledgerEntryId: generateRef('STK'),
        transactionId: params.referenceId || generateRef('TXN'),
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
        qtyIn,
        qtyOut,
        unit: params.unit,
        previousStock: params.previousQty,
        updatedStock: params.newQty,
        previousQty: params.previousQty,
        newQty: params.newQty,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        relatedOrderId: params.relatedOrderId,
        relatedTransferId: params.relatedTransferId,
        reason: params.reason,
        notes: params.notes,
        idempotencyKey: params.idempotencyKey,
        createdBy: params.createdBy,
        staffMemberName: params.staffMemberName,
        approvedBy: params.approvedBy,
        approvedByName: params.approvedByName,
      },
    ],
    { session: params.session ?? undefined }
  );
  return doc;
}

/**
 * Reconciles canonical Inventory document & Product availability from active RetailerInventoryBatch rows
 * whenever batch tracking exists for the product. Excludes expired & quarantined batches from availableStock.
 */
export async function reconcileRetailerInventoryFromBatches(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  session?: ClientSession | null;
  notifyOnThreshold?: boolean;
}) {
  const { shopId, productId, session } = params;
  const [batches, inv, prod, settings] = await Promise.all([
    RetailerInventoryBatch.find({ shopId, productId }).session(session ?? null).lean(),
    Inventory.findOne({ sellerId: shopId, productId }).session(session ?? null),
    Product.findOne({ _id: productId, sellerId: shopId }).session(session ?? null),
    getRetailerInventorySettingsDoc(shopId),
  ]);
  if (!inv) return null;

  if (batches.length > 0) {
    const now = new Date();
    const whMap = new Map<string, { warehouseId: Types.ObjectId; warehouseName: string; qty: number }>();
    let totalOnHand = 0;
    let totalReserved = 0;
    let totalAvailable = 0;
    let totalExpired = 0;
    const summaryBatches: Array<{
      batchNo: string;
      qty: number;
      warehouseId?: Types.ObjectId;
      expiryDate?: Date;
      purchasePricePaise?: number;
      receivedAt: Date;
    }> = [];

    for (const b of batches) {
      const isExpired =
        b.status === 'expired' ||
        (Boolean(b.expiryDate) && new Date(b.expiryDate!).getTime() <= now.getTime());
      const isQuarantined = b.status === 'quarantined' || b.status === 'rejected';
      totalOnHand += Math.max(0, b.remainingQty || 0);
      totalReserved += Math.max(0, b.reservedQty || 0);
      if (isExpired) {
        totalExpired += Math.max(0, b.remainingQty || 0) + Math.max(0, b.expiredQty || 0);
      } else if (!isQuarantined) {
        const sellable = Math.max(0, (b.remainingQty || 0) - (b.reservedQty || 0));
        totalAvailable += sellable;
        const wKey = String(b.warehouseId);
        const cur = whMap.get(wKey) || {
          warehouseId: b.warehouseId,
          warehouseName: b.warehouseName || 'Store Warehouse',
          qty: 0,
        };
        cur.qty += b.remainingQty || 0;
        whMap.set(wKey, cur);
      } else {
        totalExpired += Math.max(0, b.expiredQty || 0);
      }
      if ((b.remainingQty || 0) > 0) {
        summaryBatches.push({
          batchNo: b.batchNo,
          qty: b.remainingQty,
          warehouseId: b.warehouseId,
          expiryDate: b.expiryDate,
          purchasePricePaise: b.purchasePricePaise,
          receivedAt: b.receiptDate || new Date(),
        });
      }
    }

    inv.totalStock = totalOnHand;
    inv.reservedStock = totalReserved;
    inv.availableStock = totalAvailable;
    inv.expiredStock = Math.max(inv.expiredStock || 0, totalExpired);
    inv.warehouseStocks = [...whMap.values()];
    inv.batches = summaryBatches;
    await inv.save({ session: session ?? undefined });

    // Sync variant stocks if product has variants tracked in batches
    if (prod && Array.isArray(prod.variants) && prod.variants.length > 0) {
      let touchedVariants = false;
      for (const v of prod.variants) {
        const vBatches = batches.filter((b) => String(b.variantId || '') === String(v.variantId || ''));
        if (vBatches.length > 0) {
          const vAvail = vBatches.reduce((sum, b) => {
            const exp = b.status === 'expired' || (Boolean(b.expiryDate) && new Date(b.expiryDate!).getTime() <= now.getTime());
            if (exp || b.status === 'quarantined' || b.status === 'rejected') return sum;
            return sum + Math.max(0, (b.remainingQty || 0) - (b.reservedQty || 0));
          }, 0);
          v.stockQty = vAvail;
          v.status = vAvail <= 0 ? 'out_of_stock' : v.status === 'out_of_stock' ? 'active' : v.status;
          touchedVariants = true;
        }
      }
      if (touchedVariants) {
        await prod.save({ session: session ?? undefined });
      }
    }
  }

  // Sync product stock status & emit threshold notifications when requested
  if (prod) {
    const threshold = inv.lowStockThreshold ?? settings.defaultLowStockThreshold ?? 10;
    const isApproved = prod.moderationStatus === 'approved' || prod.approvalStatus === 'approved';
    if (inv.availableStock <= 0 && settings.autoMarkOutOfStock !== false && prod.status !== 'out_of_stock' && isApproved) {
      prod.status = 'out_of_stock';
      await prod.save({ session: session ?? undefined });
      if (params.notifyOnThreshold) {
        const shop = await Shop.findById(shopId).select('ownerId name').lean();
        if (shop?.ownerId) {
          await notificationService
            .dispatch({
              userId: String(shop.ownerId),
              event: 'RETAILER_OUT_OF_STOCK',
              category: 'system',
              entityType: 'Product',
              entityId: String(prod._id),
              title: `Out of Stock: ${prod.name}`,
              titleHi: `स्टॉक समाप्त: ${prod.name}`,
              message: `${prod.name} (${prod.sku}) now has 0 available units for sale.`,
              messageHi: `${prod.name} (${prod.sku}) का बिक्री योग्य स्टॉक समाप्त हो गया है।`,
              dedupeKey: `ret_oos_${shopId}_${prod._id}_${new Date().toISOString().slice(0, 10)}`,
            })
            .catch(() => {});
        }
        await emitRetailerInventoryEvents({
          shopId,
          productId: prod._id,
          eventTypes: ['inventory:out-of-stock', 'inventory:stock-updated'],
          payload: { sku: prod.sku, availableStock: 0 },
          includeCustomers: true,
        });
      }
    } else if (inv.availableStock > 0 && prod.status === 'out_of_stock' && isApproved) {
      prod.status = 'active';
      await prod.save({ session: session ?? undefined });
      if (params.notifyOnThreshold) {
        await emitRetailerInventoryEvents({
          shopId,
          productId: prod._id,
          eventTypes: ['inventory:stock-updated'],
          payload: { sku: prod.sku, availableStock: inv.availableStock, status: 'active' },
          includeCustomers: true,
        });
      }
    } else if (params.notifyOnThreshold && inv.availableStock > 0 && inv.availableStock <= threshold) {
      const shop = await Shop.findById(shopId).select('ownerId').lean();
      if (shop?.ownerId) {
        await notificationService
          .dispatch({
            userId: String(shop.ownerId),
            event: 'RETAILER_LOW_STOCK',
            category: 'system',
            entityType: 'Product',
            entityId: String(prod._id),
            title: `Low Stock Alert: ${prod.name}`,
            titleHi: `कम स्टॉक चेतावनी: ${prod.name}`,
            message: `${prod.name} (${prod.sku}) has only ${inv.availableStock} ${prod.unit} remaining (threshold: ${threshold}).`,
            messageHi: `${prod.name} (${prod.sku}) में केवल ${inv.availableStock} ${prod.unit} शेष हैं (न्यूनतम सीमा: ${threshold})।`,
            dedupeKey: `ret_low_${shopId}_${prod._id}_${new Date().toISOString().slice(0, 10)}`,
          })
          .catch(() => {});
      }
      await emitRetailerInventoryEvents({
        shopId,
        productId: prod._id,
        eventTypes: ['inventory:low-stock', 'inventory:stock-updated'],
        payload: { sku: prod.sku, availableStock: inv.availableStock, lowStockThreshold: threshold },
      });
    }
  }

  return inv;
}

/**
 * Updates expired and near-expiry statuses on RetailerInventoryBatch using server clock,
 * strips expired stock out of sellable Inventory.availableStock, and emits alerts.
 */
export async function syncRetailerBatchExpiryStatuses(
  shopId?: Types.ObjectId | string,
  productId?: Types.ObjectId | string
): Promise<{ newlyExpiredCount: number; newlyNearExpiryCount: number }> {
  const now = new Date();
  const baseFilter: Record<string, unknown> = {};
  if (shopId) baseFilter.shopId = shopId;
  if (productId) baseFilter.productId = productId;

  const [settings, globalCat] = await Promise.all([
    shopId ? getRetailerInventorySettingsDoc(shopId) : Promise.resolve(null),
    CatalogueSettings.findOne({ key: 'default' }).lean(),
  ]);
  const nearDays = settings
    ? getEffectiveExpiryWarningWindowDays(settings, globalCat?.defaultExpiryWarningDays)
    : globalCat?.defaultExpiryWarningDays || 30;
  const nearCutoff = new Date(now.getTime() + nearDays * 86400000);

  // Depleted
  await RetailerInventoryBatch.updateMany(
    {
      ...baseFilter,
      remainingQty: { $lte: 0 },
      reservedQty: { $lte: 0 },
      status: { $in: ['active', 'partially_consumed', 'expiring_soon'] },
    },
    { $set: { status: 'depleted' } }
  );

  // Expired
  const toExpire = await RetailerInventoryBatch.find({
    ...baseFilter,
    expiryDate: { $lte: now },
    status: { $in: ['active', 'partially_consumed', 'expiring_soon'] },
  }).lean();

  let newlyExpiredCount = 0;
  if (toExpire.length > 0) {
    await RetailerInventoryBatch.updateMany(
      { _id: { $in: toExpire.map((b) => b._id) } },
      { $set: { status: 'expired' } }
    );
    newlyExpiredCount = toExpire.length;

    const impacted = new Set<string>();
    for (const b of toExpire) {
      impacted.add(`${b.shopId}::${b.productId}`);
      await Product.updateOne(
        { _id: b.productId, sellerId: b.shopId },
        { $set: { expiryTrackingStatus: 'expired' } }
      );
      await emitRetailerInventoryEvents({
        shopId: b.shopId,
        productId: b.productId,
        eventTypes: ['inventory:expired', 'inventory:batch-updated', 'inventory:stock-updated'],
        payload: { batchId: b.batchId, batchNo: b.batchNo, status: 'expired' },
        includeCustomers: true,
      });
    }

    for (const key of impacted) {
      const [sId, pId] = key.split('::');
      await reconcileRetailerInventoryFromBatches({ shopId: sId, productId: pId, notifyOnThreshold: true });
      const sh = await Shop.findById(sId).select('ownerId').lean();
      if (sh?.ownerId) {
        await notificationService
          .dispatch({
            userId: String(sh.ownerId),
            event: 'RETAILER_BATCH_EXPIRED',
            category: 'system',
            entityType: 'Inventory',
            entityId: String(pId),
            title: 'Expired Batch Quarantined from Sale',
            titleHi: 'एक्सपायर्ड बैच बिक्री से हटाया गया',
            message: 'One or more store batches reached their expiry date and have been excluded from sellable stock.',
            messageHi: 'एक या अधिक बैच की एक्सपायरी तिथि समाप्त हो गई है और उन्हें बिक्री योग्य स्टॉक से हटा दिया गया है।',
            dedupeKey: `ret_exp_${sId}_${pId}_${new Date().toISOString().slice(0, 10)}`,
          })
          .catch(() => {});
      }
    }
  }

  // Expiring soon
  const toNear = await RetailerInventoryBatch.find({
    ...baseFilter,
    expiryDate: { $gt: now, $lte: nearCutoff },
    remainingQty: { $gt: 0 },
    status: { $in: ['active', 'partially_consumed'] },
  }).lean();

  let newlyNearExpiryCount = 0;
  if (toNear.length > 0) {
    await RetailerInventoryBatch.updateMany(
      { _id: { $in: toNear.map((b) => b._id) } },
      { $set: { status: 'expiring_soon' } }
    );
    newlyNearExpiryCount = toNear.length;
    for (const b of toNear) {
      await Product.updateOne(
        { _id: b.productId, sellerId: b.shopId, expiryTrackingStatus: { $ne: 'expired' } },
        { $set: { expiryTrackingStatus: 'near_expiry' } }
      );
      await emitRetailerInventoryEvents({
        shopId: b.shopId,
        productId: b.productId,
        eventTypes: ['inventory:expiry-warning', 'inventory:batch-updated'],
        payload: { batchId: b.batchId, batchNo: b.batchNo, expiryDate: b.expiryDate },
      });
    }
  }

  return { newlyExpiredCount, newlyNearExpiryCount };
}

/**
 * Ensures any pre-existing unbatched Inventory qty (legacy or seeded products)
 * is safely represented when the retailer starts adding batch-level transactions.
 */
async function ensureOpeningBatchForLegacyInventory(params: {
  shopId: Types.ObjectId | string;
  product: InstanceType<typeof Product>;
  inv: InstanceType<typeof Inventory>;
  warehouseId: Types.ObjectId;
  warehouseName: string;
  actorId: Types.ObjectId | string;
  session?: ClientSession | null;
}) {
  const { shopId, product, inv, warehouseId, warehouseName, actorId, session } = params;
  const existingCount = await RetailerInventoryBatch.countDocuments({
    shopId,
    productId: product._id,
  }).session(session ?? null);

  if (existingCount === 0 && (inv.totalStock > 0 || (inv.batches && inv.batches.length > 0))) {
    const batches = inv.batches || [];
    if (batches.length > 0) {
      let sumBatch = 0;
      for (const b of batches) {
        if ((b.qty || 0) <= 0) continue;
        sumBatch += b.qty;
        const exp = b.expiryDate && new Date(b.expiryDate) <= new Date();
        await RetailerInventoryBatch.create(
          [
            {
              batchId: generateRef('RBATCH'),
              batchNo: String(b.batchNo || `OPEN-${String(product._id).slice(-5)}`).toUpperCase(),
              shopId,
              productId: product._id,
              variantId: '',
              sku: product.sku,
              warehouseId,
              warehouseName,
              expiryDate: b.expiryDate,
              receivedQty: b.qty,
              remainingQty: b.qty,
              reservedQty: 0,
              purchasePricePaise: b.purchasePricePaise ?? product.wholesalePricePaise,
              receiptDate: b.receivedAt || new Date(),
              status: exp ? 'expired' : 'active',
              createdBy: actorId,
            },
          ],
          { session: session ?? undefined }
        );
      }
      const leftover = Math.max(0, inv.totalStock - sumBatch);
      if (leftover > 0) {
        await RetailerInventoryBatch.create(
          [
            {
              batchId: generateRef('RBATCH'),
              batchNo: `OPEN-${String(product._id).slice(-5)}`,
              shopId,
              productId: product._id,
              variantId: '',
              sku: product.sku,
              warehouseId,
              warehouseName,
              receivedQty: leftover,
              remainingQty: leftover,
              reservedQty: inv.reservedStock || 0,
              purchasePricePaise: product.wholesalePricePaise,
              receiptDate: new Date(),
              status: 'active',
              createdBy: actorId,
            },
          ],
          { session: session ?? undefined }
        );
      }
    } else {
      await RetailerInventoryBatch.create(
        [
          {
            batchId: generateRef('RBATCH'),
            batchNo: `OPEN-${String(product._id).slice(-5)}`,
            shopId,
            productId: product._id,
            variantId: '',
            sku: product.sku,
            warehouseId,
            warehouseName,
            receivedQty: inv.totalStock,
            remainingQty: inv.totalStock,
            reservedQty: inv.reservedStock || 0,
            purchasePricePaise: product.wholesalePricePaise,
            receiptDate: new Date(),
            status: 'active',
            createdBy: actorId,
          },
        ],
        { session: session ?? undefined }
      );
    }
  }
}

export async function addRetailerStockIn(params: {
  shopId: Types.ObjectId | string;
  productId: string;
  variantId?: string;
  quantity: number;
  damagedQty?: number;
  batchNo: string;
  manufacturingDate?: string | Date;
  expiryDate?: string | Date;
  purchasePricePaise?: number;
  supplierName?: string;
  wholesalerId?: string;
  warehouseId?: string;
  invoiceNumber?: string;
  purchaseReference?: string;
  sourceType?: RetailerStockInSource;
  status?: 'draft' | 'pending' | 'accepted';
  notes?: string;
  documentUrl?: string;
  idempotencyKey?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode?: string;
}) {
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new AppError(400, 'Receipt quantity must be greater than zero', 'INVALID_QUANTITY');
  }
  const damagedQty = Math.max(0, Math.floor(params.damagedQty || 0));
  if (damagedQty > params.quantity) {
    throw new AppError(400, 'Damaged quantity cannot exceed received quantity', 'INVALID_QUANTITY');
  }
  const acceptedQty = params.quantity - damagedQty;
  const cleanBatch = params.batchNo.trim().toUpperCase();
  if (!cleanBatch) throw new AppError(400, 'Batch number is required', 'BATCH_REQUIRED');

  const mfgDate = params.manufacturingDate ? new Date(params.manufacturingDate) : undefined;
  const expDate = params.expiryDate ? new Date(params.expiryDate) : undefined;
  if (expDate && Number.isNaN(expDate.getTime())) {
    throw new AppError(400, 'Invalid expiry date', 'INVALID_EXPIRY_DATE');
  }
  if (mfgDate && Number.isNaN(mfgDate.getTime())) {
    throw new AppError(400, 'Invalid manufacturing date', 'INVALID_MFG_DATE');
  }
  if (mfgDate && expDate && expDate <= mfgDate) {
    throw new AppError(400, 'Expiry date must be after manufacturing date', 'INVALID_EXPIRY_RANGE');
  }
  if (expDate && expDate <= new Date()) {
    throw new AppError(400, 'Cannot add already expired stock as active inventory', 'EXPIRED_BATCH_REJECTED');
  }
  if (params.purchasePricePaise !== undefined && params.purchasePricePaise < 0) {
    throw new AppError(400, 'Purchase price must be valid', 'INVALID_PURCHASE_PRICE');
  }

  if (params.idempotencyKey) {
    const replay = await RetailerStockReceipt.findOne({
      shopId: params.shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (replay) {
      return { receipt: replay, idempotentReplay: true };
    }
  }

  const product = await Product.findOne({ _id: params.productId, sellerType: 'shop', sellerId: params.shopId });
  if (!product) {
    throw new AppError(404, 'Product does not belong to your store catalogue', 'PRODUCT_NOT_FOUND');
  }

  let variantLabel: string | undefined;
  const cleanVariantId = params.variantId ? params.variantId.trim() : '';
  if (cleanVariantId) {
    const v = (product.variants || []).find((x) => x.variantId === cleanVariantId);
    if (!v) throw new AppError(404, 'Selected product variant not found', 'VARIANT_NOT_FOUND');
    variantLabel = v.label;
  }

  const settings = await getRetailerInventorySettingsDoc(params.shopId);
  const effectiveStatus =
    params.status === 'draft'
      ? 'draft'
      : params.status === 'pending' || (settings.requireReceiptApproval && params.status !== 'accepted')
      ? 'pending'
      : 'accepted';

  const result = await withTransactionOrFallback(async (session) => {
    const wh = await resolveWarehouseForShop(params.shopId, params.warehouseId, session);
    let inv = await Inventory.findOne({ sellerId: params.shopId, productId: product._id }).session(session ?? null);
    if (!inv) {
      const [createdInv] = await Inventory.create(
        [
          {
            sellerType: 'shop',
            sellerId: params.shopId,
            productId: product._id,
            totalStock: 0,
            reservedStock: 0,
            availableStock: 0,
            damagedStock: 0,
            expiredStock: 0,
            lowStockThreshold: settings.defaultLowStockThreshold || 10,
          },
        ],
        { session: session ?? undefined }
      );
      inv = createdInv;
    }

    await ensureOpeningBatchForLegacyInventory({
      shopId: params.shopId,
      product,
      inv,
      warehouseId: wh._id as Types.ObjectId,
      warehouseName: wh.name,
      actorId: params.actorId,
      session,
    });

    // Batch uniqueness validation if product+variant+warehouse already has this batch with different supplier/expiry/cost
    let batchDoc = await RetailerInventoryBatch.findOne({
      shopId: params.shopId,
      productId: product._id,
      variantId: cleanVariantId,
      warehouseId: wh._id,
      batchNo: cleanBatch,
    }).session(session ?? null);

    const receiptId = generateRef('RCPT');

    if (effectiveStatus !== 'accepted') {
      const [pendingReceipt] = await RetailerStockReceipt.create(
        [
          {
            receiptId,
            shopId: params.shopId,
            sourceType: params.sourceType || 'manual',
            productId: product._id,
            variantId: cleanVariantId,
            variantLabel,
            sku: product.sku,
            quantityOrdered: params.quantity,
            quantityReceived: params.quantity,
            quantityDamaged: damagedQty,
            quantityAccepted: acceptedQty,
            unit: product.unit,
            batchNo: cleanBatch,
            manufacturingDate: mfgDate,
            expiryDate: expDate,
            purchasePricePaise: params.purchasePricePaise,
            supplierName: params.supplierName,
            wholesalerId: params.wholesalerId && Types.ObjectId.isValid(params.wholesalerId) ? params.wholesalerId : undefined,
            invoiceNumber: params.invoiceNumber,
            purchaseReference: params.purchaseReference,
            warehouseId: wh._id,
            warehouseName: wh.name,
            status: effectiveStatus,
            notes: params.notes,
            documentUrl: params.documentUrl,
            idempotencyKey: params.idempotencyKey,
            receivedBy: params.actorId,
            receivedByName: params.actorName,
            receivedAt: new Date(),
          },
        ],
        { session: session ?? undefined }
      );
      return { receipt: pendingReceipt.toObject(), batch: null, inv, createdBatch: false };
    }

    const prevAvail = inv.availableStock;
    let createdBatch = false;

    if (batchDoc) {
      if (expDate && batchDoc.expiryDate && Math.abs(expDate.getTime() - new Date(batchDoc.expiryDate).getTime()) > 86400000) {
        throw new AppError(
          409,
          `Batch ${cleanBatch} already exists in ${wh.name} with a different expiry date. Use a unique batch number.`,
          'BATCH_CONFLICT'
        );
      }
      if (
        params.purchasePricePaise !== undefined &&
        batchDoc.purchasePricePaise !== undefined &&
        batchDoc.purchasePricePaise !== params.purchasePricePaise
      ) {
        throw new AppError(
          409,
          `Batch ${cleanBatch} already exists with a different purchase cost. Use a distinct batch number to preserve cost traceability.`,
          'BATCH_COST_CONFLICT'
        );
      }
      batchDoc.receivedQty += acceptedQty;
      batchDoc.remainingQty += acceptedQty;
      batchDoc.damagedQty += damagedQty;
      if (batchDoc.status === 'depleted' && batchDoc.remainingQty > 0) {
        batchDoc.status = 'active';
      }
      batchDoc.lastMovedAt = new Date();
      batchDoc.updatedBy = new Types.ObjectId(String(params.actorId));
      await batchDoc.save({ session: session ?? undefined });
    } else {
      const warnDays = getEffectiveExpiryWarningWindowDays(settings);
      const isNear = Boolean(expDate && expDate.getTime() <= Date.now() + warnDays * 86400000);
      const [newBatch] = await RetailerInventoryBatch.create(
        [
          {
            batchId: generateRef('RBATCH'),
            batchNo: cleanBatch,
            shopId: params.shopId,
            productId: product._id,
            variantId: cleanVariantId,
            variantLabel,
            sku: product.sku,
            warehouseId: wh._id,
            warehouseName: wh.name,
            supplierName: params.supplierName,
            wholesalerId: params.wholesalerId && Types.ObjectId.isValid(params.wholesalerId) ? params.wholesalerId : undefined,
            purchaseReference: params.purchaseReference || params.invoiceNumber,
            stockReceiptRef: receiptId,
            manufacturingDate: mfgDate,
            expiryDate: expDate,
            receivedQty: acceptedQty,
            remainingQty: acceptedQty,
            reservedQty: 0,
            damagedQty,
            purchasePricePaise: params.purchasePricePaise,
            receiptDate: new Date(),
            status: isNear ? 'expiring_soon' : 'active',
            lastMovedAt: new Date(),
            createdBy: params.actorId,
          },
        ],
        { session: session ?? undefined }
      );
      batchDoc = newBatch;
      createdBatch = true;
    }

    const [receipt] = await RetailerStockReceipt.create(
      [
        {
          receiptId,
          shopId: params.shopId,
          sourceType: params.sourceType || 'manual',
          productId: product._id,
          variantId: cleanVariantId,
          variantLabel,
          sku: product.sku,
          quantityOrdered: params.quantity,
          quantityReceived: params.quantity,
          quantityDamaged: damagedQty,
          quantityAccepted: acceptedQty,
          unit: product.unit,
          batchId: batchDoc._id,
          batchNo: cleanBatch,
          manufacturingDate: mfgDate,
          expiryDate: expDate,
          purchasePricePaise: params.purchasePricePaise,
          supplierName: params.supplierName,
          wholesalerId: params.wholesalerId && Types.ObjectId.isValid(params.wholesalerId) ? params.wholesalerId : undefined,
          invoiceNumber: params.invoiceNumber,
          purchaseReference: params.purchaseReference,
          warehouseId: wh._id,
          warehouseName: wh.name,
          status: 'accepted',
          notes: params.notes,
          documentUrl: params.documentUrl,
          idempotencyKey: params.idempotencyKey,
          receivedBy: params.actorId,
          receivedByName: params.actorName,
          receivedAt: new Date(),
          acceptedBy: params.actorId,
          acceptedAt: new Date(),
        },
      ],
      { session: session ?? undefined }
    );

    if (params.purchasePricePaise !== undefined && params.purchasePricePaise > 0) {
      product.wholesalePricePaise = params.purchasePricePaise;
      await product.save({ session: session ?? undefined });
    }
    if (damagedQty > 0) {
      inv.damagedStock = (inv.damagedStock || 0) + damagedQty;
      await inv.save({ session: session ?? undefined });
    }

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: product._id,
      session,
      notifyOnThreshold: true,
    });

    if (acceptedQty > 0) {
      await postRetailerStockLedgerEntry({
        inventoryId: inv._id,
        sellerId: params.shopId,
        productId: product._id,
        variantId: cleanVariantId || undefined,
        warehouseId: wh._id as Types.ObjectId,
        warehouseName: wh.name,
        batchId: batchDoc._id,
        batchNo: cleanBatch,
        expiryDate: expDate,
        type: 'stock_in',
        movementType:
          params.sourceType === 'opening_stock'
            ? 'Opening Stock'
            : params.sourceType === 'b2b_purchase'
            ? 'B2B Receipt'
            : 'Stock In',
        deltaQty: acceptedQty,
        previousQty: prevAvail,
        newQty: updatedInv?.availableStock ?? prevAvail + acceptedQty,
        unit: product.unit,
        referenceType: 'StockReceipt',
        referenceId: receiptId,
        reason: params.notes || `Stock receipt ${receiptId}`,
        notes: params.notes,
        idempotencyKey: `IN_${receiptId}`,
        createdBy: params.actorId,
        staffMemberName: params.actorName,
        approvedBy: params.actorId,
        approvedByName: params.actorName,
        session,
      });
    }

    return {
      receipt: receipt.toObject(),
      batch: batchDoc.toObject(),
      inv: updatedInv || inv,
      createdBatch,
    };
  });

  await logRetailerInventoryAudit({
    shopId: params.shopId,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode,
    action: effectiveStatus === 'accepted' ? 'STOCK_RECEIPT_ACCEPTED' : 'STOCK_RECEIPT_CREATED',
    resourceType: 'RetailerStockReceipt',
    resourceId: result.receipt.receiptId,
    details: { productId: params.productId, qty: acceptedQty, batchNo: cleanBatch, status: effectiveStatus },
  });

  if (effectiveStatus === 'accepted') {
    await emitRetailerInventoryEvents({
      shopId: params.shopId,
      productId: product._id,
      eventTypes: [
        'inventory:stock-in',
        'inventory:receipt-accepted',
        'inventory:stock-updated',
        'inventory:history-updated',
        result.createdBatch ? 'inventory:batch-created' : 'inventory:batch-updated',
      ],
      payload: { receiptId: result.receipt.receiptId, batchNo: cleanBatch, availableStock: result.inv.availableStock },
      includeCustomers: true,
    });
  }

  return { ...result, idempotentReplay: false };
}

export async function decideRetailerStockReceipt(params: {
  shopId: Types.ObjectId | string;
  receiptId: string;
  decision: 'accept' | 'reject';
  reason?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode?: string;
}) {
  const receipt = await RetailerStockReceipt.findOne({
    $or: [
      ...(Types.ObjectId.isValid(params.receiptId) ? [{ _id: params.receiptId }] : []),
      { receiptId: params.receiptId },
    ],
    shopId: params.shopId,
  });
  if (!receipt) throw new AppError(404, 'Stock receipt not found', 'RECEIPT_NOT_FOUND');
  if (!['draft', 'pending', 'partially_received', 'received'].includes(receipt.status)) {
    throw new AppError(409, `Receipt is already ${receipt.status}`, 'RECEIPT_ALREADY_PROCESSED');
  }

  if (params.decision === 'reject') {
    if (!params.reason?.trim()) throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
    receipt.status = 'rejected';
    receipt.rejectionReason = params.reason.trim();
    receipt.acceptedBy = new Types.ObjectId(String(params.actorId));
    receipt.acceptedAt = new Date();
    await receipt.save();

    await emitRetailerInventoryEvents({
      shopId: params.shopId,
      productId: receipt.productId,
      eventTypes: ['inventory:receipt-rejected'],
      payload: { receiptId: receipt.receiptId, reason: receipt.rejectionReason },
    });
    return receipt.toObject();
  }

  // Accept pending/draft receipt -> credit batch & inventory atomically
  const acceptedQty = receipt.quantityAccepted || Math.max(0, receipt.quantityReceived - (receipt.quantityDamaged || 0));
  await withTransactionOrFallback(async (session) => {
    const prod = await Product.findOne({ _id: receipt.productId, sellerId: params.shopId }).session(session ?? null);
    if (!prod) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
    let inv = await Inventory.findOne({ sellerId: params.shopId, productId: prod._id }).session(session ?? null);
    if (!inv) {
      const [created] = await Inventory.create(
        [{ sellerType: 'shop', sellerId: params.shopId, productId: prod._id, totalStock: 0, reservedStock: 0, availableStock: 0 }],
        { session: session ?? undefined }
      );
      inv = created;
    }

    await ensureOpeningBatchForLegacyInventory({
      shopId: params.shopId,
      product: prod,
      inv,
      warehouseId: receipt.warehouseId,
      warehouseName: receipt.warehouseName || 'Main Store',
      actorId: params.actorId,
      session,
    });

    const prevAvail = inv.availableStock;
    let batchDoc = await RetailerInventoryBatch.findOne({
      shopId: params.shopId,
      productId: prod._id,
      variantId: receipt.variantId || '',
      warehouseId: receipt.warehouseId,
      batchNo: receipt.batchNo,
    }).session(session ?? null);

    if (batchDoc) {
      batchDoc.receivedQty += acceptedQty;
      batchDoc.remainingQty += acceptedQty;
      batchDoc.damagedQty += receipt.quantityDamaged || 0;
      if (batchDoc.status === 'depleted' && batchDoc.remainingQty > 0) batchDoc.status = 'active';
      batchDoc.lastMovedAt = new Date();
      await batchDoc.save({ session: session ?? undefined });
    } else {
      const [createdB] = await RetailerInventoryBatch.create(
        [
          {
            batchId: generateRef('RBATCH'),
            batchNo: receipt.batchNo,
            shopId: params.shopId,
            productId: prod._id,
            variantId: receipt.variantId || '',
            variantLabel: receipt.variantLabel,
            sku: prod.sku,
            warehouseId: receipt.warehouseId,
            warehouseName: receipt.warehouseName,
            supplierName: receipt.supplierName,
            wholesalerId: receipt.wholesalerId,
            purchaseReference: receipt.purchaseReference,
            stockReceiptRef: receipt.receiptId,
            manufacturingDate: receipt.manufacturingDate,
            expiryDate: receipt.expiryDate,
            receivedQty: acceptedQty,
            remainingQty: acceptedQty,
            damagedQty: receipt.quantityDamaged || 0,
            purchasePricePaise: receipt.purchasePricePaise,
            receiptDate: new Date(),
            status: 'active',
            lastMovedAt: new Date(),
            createdBy: params.actorId,
          },
        ],
        { session: session ?? undefined }
      );
      batchDoc = createdB;
    }

    receipt.batchId = batchDoc._id;
    receipt.status = 'accepted';
    receipt.acceptedBy = new Types.ObjectId(String(params.actorId));
    receipt.acceptedAt = new Date();
    await receipt.save({ session: session ?? undefined });

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: prod._id,
      session,
      notifyOnThreshold: true,
    });

    if (acceptedQty > 0) {
      await postRetailerStockLedgerEntry({
        inventoryId: inv._id,
        sellerId: params.shopId,
        productId: prod._id,
        variantId: receipt.variantId || undefined,
        warehouseId: receipt.warehouseId,
        warehouseName: receipt.warehouseName,
        batchId: batchDoc._id,
        batchNo: receipt.batchNo,
        expiryDate: receipt.expiryDate,
        type: 'stock_in',
        movementType: receipt.sourceType === 'b2b_purchase' ? 'B2B Receipt' : 'Stock In',
        deltaQty: acceptedQty,
        previousQty: prevAvail,
        newQty: updatedInv?.availableStock ?? prevAvail + acceptedQty,
        unit: prod.unit,
        referenceType: 'StockReceipt',
        referenceId: receipt.receiptId,
        reason: receipt.notes || `Accepted receipt ${receipt.receiptId}`,
        idempotencyKey: `IN_${receipt.receiptId}`,
        createdBy: params.actorId,
        staffMemberName: params.actorName,
        approvedBy: params.actorId,
        approvedByName: params.actorName,
        session,
      });
    }
  });

  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: receipt.productId,
    eventTypes: ['inventory:stock-in', 'inventory:receipt-accepted', 'inventory:stock-updated', 'inventory:history-updated'],
    payload: { receiptId: receipt.receiptId, batchNo: receipt.batchNo },
    includeCustomers: true,
  });
  return receipt.toObject();
}

export async function recordRetailerStockOut(params: {
  shopId: Types.ObjectId | string;
  productId: string;
  variantId?: string;
  quantity: number;
  warehouseId?: string;
  batchId?: string;
  sourceType: RetailerStockOutSource;
  reason: string;
  referenceId?: string;
  relatedOrderId?: Types.ObjectId | string;
  idempotencyKey?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode?: string;
}) {
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new AppError(400, 'Stock out quantity must be greater than zero', 'INVALID_QUANTITY');
  }
  if (!params.reason || params.reason.trim().length < 3) {
    throw new AppError(400, 'A valid reason is required for every stock reduction', 'REASON_REQUIRED');
  }
  if (params.idempotencyKey) {
    const existingOut = await RetailerStockOut.findOne({
      shopId: params.shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (existingOut) return { stockOut: existingOut, idempotentReplay: true };
  }

  await syncRetailerBatchExpiryStatuses(params.shopId, params.productId);

  const product = await Product.findOne({ _id: params.productId, sellerType: 'shop', sellerId: params.shopId });
  if (!product) throw new AppError(404, 'Product not found for your store', 'PRODUCT_NOT_FOUND');

  const outRes = await withTransactionOrFallback(async (session) => {
    const inv = await Inventory.findOne({ sellerId: params.shopId, productId: product._id }).session(session ?? null);
    if (!inv) throw new AppError(404, 'Inventory record not found', 'INVENTORY_NOT_FOUND');

    const defaultWh = await resolveWarehouseForShop(params.shopId, params.warehouseId, session);
    await ensureOpeningBatchForLegacyInventory({
      shopId: params.shopId,
      product,
      inv,
      warehouseId: defaultWh._id as Types.ObjectId,
      warehouseName: defaultWh.name,
      actorId: params.actorId,
      session,
    });

    const cleanVariantId = params.variantId ? params.variantId.trim() : '';
    let selectedBatch: InstanceType<typeof RetailerInventoryBatch> | null = null;
    if (params.batchId) {
      selectedBatch = await RetailerInventoryBatch.findOne({
        $or: [
          ...(Types.ObjectId.isValid(params.batchId) ? [{ _id: params.batchId }] : []),
          { batchId: params.batchId },
          { batchNo: params.batchId.toUpperCase() },
        ],
        shopId: params.shopId,
        productId: product._id,
      }).session(session ?? null);
      if (!selectedBatch) throw new AppError(404, 'Specified batch not found', 'BATCH_NOT_FOUND');
    }

    const now = new Date();
    const isExpiredDisposition = params.sourceType === 'expired';
    const isDamagedDisposition = params.sourceType === 'damaged';

    let consumedBatches: Array<{ batch: IRetailerInventoryBatch; take: number }> = [];
    if (selectedBatch) {
      const availInBatch = isExpiredDisposition
        ? selectedBatch.remainingQty
        : Math.max(0, selectedBatch.remainingQty - selectedBatch.reservedQty);
      if (availInBatch < params.quantity) {
        throw new AppError(409, `Insufficient quantity in batch ${selectedBatch.batchNo}`, 'INSUFFICIENT_STOCK');
      }
      if (!isExpiredDisposition && !isDamagedDisposition && selectedBatch.expiryDate && selectedBatch.expiryDate <= now) {
        throw new AppError(400, `Batch ${selectedBatch.batchNo} is expired and cannot be issued for normal stock out`, 'EXPIRED_BATCH');
      }
      const bUpd = await RetailerInventoryBatch.findOneAndUpdate(
        { _id: selectedBatch._id, remainingQty: { $gte: params.quantity } },
        {
          $inc: {
            remainingQty: -params.quantity,
            ...(isDamagedDisposition ? { damagedQty: params.quantity } : {}),
            ...(isExpiredDisposition ? { expiredQty: params.quantity } : {}),
          },
          $set: { lastMovedAt: new Date(), updatedBy: params.actorId },
        },
        { new: true, session: session ?? undefined }
      );
      if (!bUpd) throw new AppError(409, 'Concurrent batch update conflict', 'CONFLICT');
      if (bUpd.remainingQty <= 0 && bUpd.reservedQty <= 0 && bUpd.status !== 'expired' && bUpd.status !== 'quarantined') {
        bUpd.status = 'depleted';
        await bUpd.save({ session: session ?? undefined });
      }
      consumedBatches.push({ batch: bUpd, take: params.quantity });
    } else {
      const batchFilter: Record<string, unknown> = {
        shopId: params.shopId,
        productId: product._id,
        ...(params.warehouseId ? { warehouseId: defaultWh._id } : {}),
        ...(cleanVariantId ? { variantId: cleanVariantId } : {}),
        status: isExpiredDisposition
          ? 'expired'
          : { $in: ['active', 'partially_consumed', 'expiring_soon'] },
        remainingQty: { $gt: 0 },
      };
      const eligibleBatches = await RetailerInventoryBatch.find(batchFilter)
        .sort({ expiryDate: 1, receiptDate: 1 })
        .session(session ?? null);

      const totalFreeAvailable = eligibleBatches.reduce(
        (sum, b) => sum + (isExpiredDisposition ? b.remainingQty : Math.max(0, b.remainingQty - b.reservedQty)),
        0
      );
      if (totalFreeAvailable < params.quantity) {
        throw new AppError(
          409,
          `Insufficient eligible stock (requested ${params.quantity}, available ${totalFreeAvailable} ${product.unit})`,
          'INSUFFICIENT_STOCK'
        );
      }

      let remainingToTake = params.quantity;
      for (const b of eligibleBatches) {
        if (remainingToTake <= 0) break;
        const freeQty = isExpiredDisposition ? b.remainingQty : Math.max(0, b.remainingQty - b.reservedQty);
        if (freeQty <= 0) continue;
        const take = Math.min(freeQty, remainingToTake);
        const bUpd = await RetailerInventoryBatch.findOneAndUpdate(
          {
            _id: b._id,
            remainingQty: { $gte: take },
            ...(!isExpiredDisposition ? { $expr: { $gte: [{ $subtract: ['$remainingQty', '$reservedQty'] }, take] } } : {}),
          },
          {
            $inc: {
              remainingQty: -take,
              ...(isDamagedDisposition ? { damagedQty: take } : {}),
              ...(isExpiredDisposition ? { expiredQty: take } : {}),
            },
            $set: { lastMovedAt: new Date(), updatedBy: params.actorId },
          },
          { new: true, session: session ?? undefined }
        );
        if (!bUpd) continue;
        consumedBatches.push({ batch: bUpd, take });
        remainingToTake -= take;
      }
      if (remainingToTake > 0) {
        // Compensate any partial batch decrements (critical on standalone non-replica MongoDB)
        for (const cb of consumedBatches) {
          await RetailerInventoryBatch.updateOne(
            { _id: cb.batch._id },
            {
              $inc: {
                remainingQty: cb.take,
                ...(isDamagedDisposition ? { damagedQty: -cb.take } : {}),
                ...(isExpiredDisposition ? { expiredQty: -cb.take } : {}),
              },
            },
            { session: session ?? undefined }
          ).catch(() => {});
        }
        throw new AppError(409, `Insufficient eligible stock (short by ${remainingToTake} ${product.unit})`, 'INSUFFICIENT_STOCK');
      }
      for (const cb of consumedBatches) {
        if (
          cb.batch.remainingQty <= 0 &&
          cb.batch.reservedQty <= 0 &&
          cb.batch.status !== 'expired' &&
          cb.batch.status !== 'quarantined'
        ) {
          await RetailerInventoryBatch.updateOne(
            { _id: cb.batch._id },
            { $set: { status: 'depleted' } },
            { session: session ?? undefined }
          );
        }
      }
    }

    const prevAvail = inv.availableStock;
    if (isDamagedDisposition) inv.damagedStock = (inv.damagedStock || 0) + params.quantity;
    if (isExpiredDisposition) inv.expiredStock = Math.max(0, inv.expiredStock || 0);
    await inv.save({ session: session ?? undefined });

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: product._id,
      session,
      notifyOnThreshold: true,
    });

    const stockOutId = generateRef('SOUT');
    const firstBatch = consumedBatches[0]?.batch;
    const [stockOut] = await RetailerStockOut.create(
      [
        {
          stockOutId,
          shopId: params.shopId,
          productId: product._id,
          variantId: cleanVariantId,
          sku: product.sku,
          warehouseId: firstBatch?.warehouseId || defaultWh._id,
          warehouseName: firstBatch?.warehouseName || defaultWh.name,
          batchId: firstBatch?._id,
          batchNo: firstBatch?.batchNo,
          quantity: params.quantity,
          unit: product.unit,
          sourceType: params.sourceType,
          reason: params.reason.trim(),
          referenceOrderId: params.relatedOrderId,
          referenceId: params.referenceId || stockOutId,
          status: 'confirmed',
          idempotencyKey: params.idempotencyKey,
          processedBy: params.actorId,
          processedByName: params.actorName,
          processedAt: new Date(),
        },
      ],
      { session: session ?? undefined }
    );

    const ledgerType =
      params.sourceType === 'damaged'
        ? 'damaged'
        : params.sourceType === 'expired'
        ? 'expired'
        : params.sourceType === 'b2c_sale'
        ? 'sale'
        : 'stock_out';

    await postRetailerStockLedgerEntry({
      inventoryId: inv._id,
      sellerId: params.shopId,
      productId: product._id,
      variantId: cleanVariantId || undefined,
      warehouseId: firstBatch?.warehouseId || (defaultWh._id as Types.ObjectId),
      warehouseName: firstBatch?.warehouseName || defaultWh.name,
      batchId: firstBatch?._id,
      batchNo: firstBatch?.batchNo,
      type: ledgerType,
      movementType:
        params.sourceType === 'damaged'
          ? 'Damaged Stock'
          : params.sourceType === 'expired'
          ? 'Expired Stock'
          : params.sourceType === 'supplier_return'
          ? 'Supplier Return'
          : params.sourceType === 'b2c_sale'
          ? 'B2C Sale'
          : 'Stock Out',
      deltaQty: -params.quantity,
      previousQty: prevAvail,
      newQty: updatedInv?.availableStock ?? Math.max(0, prevAvail - params.quantity),
      unit: product.unit,
      referenceType: 'StockOut',
      referenceId: stockOutId,
      relatedOrderId: params.relatedOrderId,
      reason: params.reason.trim(),
      notes: params.reason.trim(),
      idempotencyKey: `OUT_${stockOutId}`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    });

    return { stockOut: stockOut.toObject(), inv: updatedInv || inv };
  });

  await logRetailerInventoryAudit({
    shopId: params.shopId,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode,
    action: 'STOCK_OUT_RECORDED',
    resourceType: 'RetailerStockOut',
    resourceId: outRes.stockOut.stockOutId,
    details: { productId: params.productId, qty: params.quantity, sourceType: params.sourceType },
  });

  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: product._id,
    eventTypes: ['inventory:stock-out', 'inventory:stock-updated', 'inventory:history-updated', 'inventory:batch-updated'],
    payload: { stockOutId: outRes.stockOut.stockOutId, availableStock: outRes.inv.availableStock },
    includeCustomers: true,
  });

  return { ...outRes, idempotentReplay: false };
}

export async function createRetailerStockAdjustment(params: {
  shopId: Types.ObjectId | string;
  productId: string;
  variantId?: string;
  warehouseId?: string;
  batchId?: string;
  physicallyCountedStock: number;
  adjustmentType: IRetailerStockAdjustment['adjustmentType'];
  reason: string;
  documentUrl?: string;
  idempotencyKey?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode: string;
  isOwner: boolean;
}) {
  if (!Number.isInteger(params.physicallyCountedStock) || params.physicallyCountedStock < 0) {
    throw new AppError(400, 'Physically counted stock must be zero or positive', 'INVALID_COUNT');
  }
  if (!params.reason || params.reason.trim().length < 3) {
    throw new AppError(400, 'Reason is required for stock adjustments', 'REASON_REQUIRED');
  }
  if (params.idempotencyKey) {
    const replay = await RetailerStockAdjustment.findOne({
      shopId: params.shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (replay) return { adjustment: replay, idempotentReplay: true };
  }

  const product = await Product.findOne({ _id: params.productId, sellerType: 'shop', sellerId: params.shopId });
  if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');

  const settings = await getRetailerInventorySettingsDoc(params.shopId);
  const wh = await resolveWarehouseForShop(params.shopId, params.warehouseId);
  let inv = await Inventory.findOne({ sellerId: params.shopId, productId: product._id });
  if (!inv) {
    inv = await Inventory.create({
      sellerType: 'shop',
      sellerId: params.shopId,
      productId: product._id,
      totalStock: 0,
      reservedStock: 0,
      availableStock: 0,
      lowStockThreshold: settings.defaultLowStockThreshold || 10,
    });
  }
  await ensureOpeningBatchForLegacyInventory({
    shopId: params.shopId,
    product,
    inv,
    warehouseId: wh._id as Types.ObjectId,
    warehouseName: wh.name,
    actorId: params.actorId,
  });

  let batchDoc: InstanceType<typeof RetailerInventoryBatch> | null = null;
  if (params.batchId) {
    batchDoc = await RetailerInventoryBatch.findOne({
      $or: [
        ...(Types.ObjectId.isValid(params.batchId) ? [{ _id: params.batchId }] : []),
        { batchId: params.batchId },
      ],
      shopId: params.shopId,
      productId: product._id,
    });
    if (!batchDoc) throw new AppError(404, 'Selected batch not found', 'BATCH_NOT_FOUND');
  } else {
    batchDoc = await RetailerInventoryBatch.findOne({
      shopId: params.shopId,
      productId: product._id,
      warehouseId: wh._id,
      status: { $nin: ['rejected'] },
    }).sort({ createdAt: 1 });
  }

  const currentRecordedStock = batchDoc ? batchDoc.remainingQty : inv.totalStock;
  const differenceQty = params.physicallyCountedStock - currentRecordedStock;
  if (differenceQty === 0) {
    throw new AppError(400, 'Physically counted stock matches current recorded stock (0 difference)', 'NO_ADJUSTMENT_NEEDED');
  }

  const thresholdUnits = settings.requireAdjustmentApprovalThreshold || 100;
  const needsApproval = !params.isOwner && Math.abs(differenceQty) >= thresholdUnits;

  const adjustmentId = generateRef('ADJ');
  const adjDoc = await RetailerStockAdjustment.create({
    adjustmentId,
    shopId: params.shopId,
    productId: product._id,
    variantId: params.variantId || '',
    warehouseId: batchDoc?.warehouseId || wh._id,
    warehouseName: batchDoc?.warehouseName || wh.name,
    batchId: batchDoc?._id,
    batchNo: batchDoc?.batchNo,
    adjustmentType: params.adjustmentType,
    currentRecordedStock,
    physicallyCountedStock: params.physicallyCountedStock,
    differenceQty,
    reason: params.reason.trim(),
    documentUrl: params.documentUrl,
    requiresApproval: needsApproval,
    status: needsApproval ? 'pending_approval' : 'completed',
    requestedBy: params.actorId,
    requestedByName: params.actorName,
    approvedBy: needsApproval ? undefined : params.actorId,
    approvedByName: needsApproval ? undefined : params.actorName,
    approvedAt: needsApproval ? undefined : new Date(),
    idempotencyKey: params.idempotencyKey,
  });

  if (needsApproval) {
    const shop = await Shop.findById(params.shopId).select('ownerId').lean();
    if (shop?.ownerId) {
      await notificationService
        .dispatch({
          userId: String(shop.ownerId),
          event: 'STOCK_ADJUSTMENT_APPROVAL_NEEDED',
          category: 'system',
          entityType: 'RetailerStockAdjustment',
          entityId: String(adjDoc._id),
          title: `Stock Adjustment Approval Needed (${adjustmentId})`,
          titleHi: `स्टॉक समायोजन स्वीकृति आवश्यक (${adjustmentId})`,
          message: `${params.actorName} requested a ${differenceQty > 0 ? '+' : ''}${differenceQty} unit adjustment for ${product.name}.`,
          messageHi: `${params.actorName} ने ${product.name} के लिए ${differenceQty > 0 ? '+' : ''}${differenceQty} यूनिट समायोजन का अनुरोध किया है।`,
        })
        .catch(() => {});
    }
    return { adjustment: adjDoc.toObject(), idempotentReplay: false };
  }

  await commitApprovedAdjustment({
    adjDoc,
    product,
    actorId: params.actorId,
    actorName: params.actorName,
  });

  await logRetailerInventoryAudit({
    shopId: params.shopId,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode,
    action: 'STOCK_ADJUSTMENT_COMMITTED',
    resourceType: 'RetailerStockAdjustment',
    resourceId: adjustmentId,
    details: { productId: params.productId, differenceQty, adjustmentType: params.adjustmentType },
  });

  return { adjustment: adjDoc.toObject(), idempotentReplay: false };
}

async function commitApprovedAdjustment(params: {
  adjDoc: InstanceType<typeof RetailerStockAdjustment>;
  product: InstanceType<typeof Product>;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const { adjDoc, product, actorId, actorName } = params;
  await withTransactionOrFallback(async (session) => {
    const inv = await Inventory.findOne({ sellerId: adjDoc.shopId, productId: product._id }).session(session ?? null);
    if (!inv) throw new AppError(404, 'Inventory record not found', 'INVENTORY_NOT_FOUND');

    const prevAvail = inv.availableStock;
    const diff = adjDoc.differenceQty;

    if (adjDoc.batchId) {
      const b = await RetailerInventoryBatch.findById(adjDoc.batchId).session(session ?? null);
      if (!b) throw new AppError(404, 'Referenced batch not found', 'BATCH_NOT_FOUND');
      const nextRemaining = b.remainingQty + diff;
      if (nextRemaining < b.reservedQty) {
        throw new AppError(409, 'Adjusted batch stock cannot fall below active reserved quantity', 'RESERVED_CONFLICT');
      }
      b.remainingQty = nextRemaining;
      if (diff > 0 && b.status === 'depleted') b.status = 'active';
      if (nextRemaining === 0 && b.reservedQty === 0) b.status = 'depleted';
      if (adjDoc.adjustmentType === 'damaged' && diff < 0) b.damagedQty += Math.abs(diff);
      if (adjDoc.adjustmentType === 'expired' && diff < 0) {
        b.expiredQty += Math.abs(diff);
        inv.expiredStock = (inv.expiredStock || 0) + Math.abs(diff);
      }
      b.lastMovedAt = new Date();
      b.updatedBy = new Types.ObjectId(String(actorId));
      await b.save({ session: session ?? undefined });
    } else {
      // Create opening/adjustment batch if positive
      if (diff < 0) throw new AppError(409, 'Batch is required for negative stock adjustment', 'BATCH_REQUIRED');
      const [newB] = await RetailerInventoryBatch.create(
        [
          {
            batchId: generateRef('RBATCH'),
            batchNo: `ADJ-${Date.now().toString(36).toUpperCase()}`,
            shopId: adjDoc.shopId,
            productId: product._id,
            variantId: adjDoc.variantId || '',
            sku: product.sku,
            warehouseId: adjDoc.warehouseId,
            warehouseName: adjDoc.warehouseName,
            receivedQty: diff,
            remainingQty: diff,
            purchasePricePaise: product.wholesalePricePaise,
            receiptDate: new Date(),
            status: 'active',
            createdBy: actorId,
          },
        ],
        { session: session ?? undefined }
      );
      adjDoc.batchId = newB._id;
      adjDoc.batchNo = newB.batchNo;
    }

    if (adjDoc.adjustmentType === 'damaged' && diff < 0) {
      inv.damagedStock = (inv.damagedStock || 0) + Math.abs(diff);
      await inv.save({ session: session ?? undefined });
    }

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: adjDoc.shopId,
      productId: product._id,
      session,
      notifyOnThreshold: true,
    });

    await postRetailerStockLedgerEntry({
      inventoryId: inv._id,
      sellerId: adjDoc.shopId,
      productId: product._id,
      variantId: adjDoc.variantId || undefined,
      warehouseId: adjDoc.warehouseId,
      warehouseName: adjDoc.warehouseName,
      batchId: adjDoc.batchId,
      batchNo: adjDoc.batchNo,
      type: adjDoc.adjustmentType === 'damaged' ? 'damaged' : adjDoc.adjustmentType === 'expired' ? 'expired' : 'adjustment',
      movementType: diff >= 0 ? 'Stock Adjustment Increase' : 'Stock Adjustment Decrease',
      deltaQty: diff,
      previousQty: prevAvail,
      newQty: updatedInv?.availableStock ?? Math.max(0, prevAvail + diff),
      unit: product.unit,
      referenceType: 'StockAdjustment',
      referenceId: adjDoc.adjustmentId,
      reason: adjDoc.reason,
      notes: `${adjDoc.adjustmentType}: ${adjDoc.reason}`,
      idempotencyKey: `ADJ_${adjDoc.adjustmentId}`,
      createdBy: adjDoc.requestedBy,
      staffMemberName: adjDoc.requestedByName,
      approvedBy: actorId,
      approvedByName: actorName,
      session,
    });

    adjDoc.status = 'completed';
    adjDoc.approvedBy = new Types.ObjectId(String(actorId));
    adjDoc.approvedByName = actorName;
    adjDoc.approvedAt = new Date();
    await adjDoc.save({ session: session ?? undefined });
  });

  await emitRetailerInventoryEvents({
    shopId: adjDoc.shopId,
    productId: product._id,
    eventTypes: ['inventory:stock-adjusted', 'inventory:stock-updated', 'inventory:history-updated', 'inventory:batch-updated'],
    payload: { adjustmentId: adjDoc.adjustmentId, differenceQty: adjDoc.differenceQty },
    includeCustomers: true,
  });
}

export async function decideRetailerStockAdjustment(params: {
  adjustmentId: string;
  shopId?: Types.ObjectId | string;
  decision: 'approve' | 'reject';
  rejectionReason?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const filter: Record<string, unknown> = {
    $or: [
      ...(Types.ObjectId.isValid(params.adjustmentId) ? [{ _id: params.adjustmentId }] : []),
      { adjustmentId: params.adjustmentId },
    ],
  };
  if (params.shopId) filter.shopId = params.shopId;

  const adjDoc = await RetailerStockAdjustment.findOne(filter);
  if (!adjDoc) throw new AppError(404, 'Stock adjustment request not found', 'NOT_FOUND');
  if (adjDoc.status !== 'pending_approval') {
    throw new AppError(409, `Adjustment is already ${adjDoc.status}`, 'ALREADY_PROCESSED');
  }

  if (params.decision === 'reject') {
    adjDoc.status = 'rejected';
    adjDoc.rejectionReason = params.rejectionReason || 'Rejected by approver';
    adjDoc.approvedBy = new Types.ObjectId(String(params.actorId));
    adjDoc.approvedByName = params.actorName;
    adjDoc.approvedAt = new Date();
    await adjDoc.save();
    return adjDoc.toObject();
  }

  const product = await Product.findOne({ _id: adjDoc.productId, sellerId: adjDoc.shopId });
  if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
  await commitApprovedAdjustment({
    adjDoc,
    product,
    actorId: params.actorId,
    actorName: params.actorName,
  });
  return adjDoc.toObject();
}

export async function createRetailerStockTransferWorkflow(params: {
  shopId: Types.ObjectId | string;
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  productId: string;
  variantId?: string;
  batchId?: string;
  requestedQty: number;
  notes?: string;
  documentUrl?: string;
  idempotencyKey?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode?: string;
  isOwner?: boolean;
}) {
  if (!Number.isInteger(params.requestedQty) || params.requestedQty <= 0) {
    throw new AppError(400, 'Transfer quantity must be positive', 'INVALID_QUANTITY');
  }
  if (params.sourceWarehouseId === params.destinationWarehouseId) {
    throw new AppError(400, 'Source and destination storage locations must be different', 'SAME_WAREHOUSE');
  }
  if (params.idempotencyKey) {
    const replay = await RetailerStockTransfer.findOne({
      shopId: params.shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (replay) return { transfer: replay, idempotentReplay: true };
  }

  const [srcWh, dstWh, prod, settings] = await Promise.all([
    resolveWarehouseForShop(params.shopId, params.sourceWarehouseId),
    resolveWarehouseForShop(params.shopId, params.destinationWarehouseId),
    Product.findOne({ _id: params.productId, sellerType: 'shop', sellerId: params.shopId }).lean(),
    getRetailerInventorySettingsDoc(params.shopId),
  ]);
  if (!prod) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');

  let batchDoc: IRetailerInventoryBatch | null = null;
  if (params.batchId) {
    batchDoc = await RetailerInventoryBatch.findOne({
      $or: [
        ...(Types.ObjectId.isValid(params.batchId) ? [{ _id: params.batchId }] : []),
        { batchId: params.batchId },
      ],
      shopId: params.shopId,
      productId: prod._id,
      warehouseId: srcWh._id,
    });
  } else {
    batchDoc = await RetailerInventoryBatch.findOne({
      shopId: params.shopId,
      productId: prod._id,
      warehouseId: srcWh._id,
      status: { $in: ['active', 'partially_consumed', 'expiring_soon'] },
      remainingQty: { $gte: params.requestedQty },
    }).sort({ expiryDate: 1, receiptDate: 1 });
  }

  if (!batchDoc) {
    throw new AppError(409, `No eligible batch with ${params.requestedQty} available units found in ${srcWh.name}`, 'INSUFFICIENT_SOURCE_STOCK');
  }
  const availInBatch = Math.max(0, batchDoc.remainingQty - (batchDoc.reservedQty || 0));
  if (availInBatch < params.requestedQty) {
    throw new AppError(409, `Only ${availInBatch} free units available in batch ${batchDoc.batchNo}`, 'INSUFFICIENT_SOURCE_STOCK');
  }
  if (batchDoc.status === 'expired' || batchDoc.status === 'quarantined' || (batchDoc.expiryDate && batchDoc.expiryDate <= new Date())) {
    throw new AppError(400, 'Cannot transfer expired or quarantined stock', 'INELIGIBLE_BATCH');
  }

  const autoApprove = !settings.requireTransferApproval || params.isOwner;
  const transferId = generateRef('TRF');
  const trf = await RetailerStockTransfer.create({
    transferId,
    shopId: params.shopId,
    sourceWarehouseId: srcWh._id,
    sourceWarehouseName: srcWh.name,
    destinationWarehouseId: dstWh._id,
    destinationWarehouseName: dstWh.name,
    productId: prod._id,
    variantId: params.variantId || batchDoc.variantId || '',
    batchId: batchDoc._id,
    batchNo: batchDoc.batchNo,
    expiryDate: batchDoc.expiryDate,
    purchasePricePaise: batchDoc.purchasePricePaise,
    requestedQty: params.requestedQty,
    approvedQty: autoApprove ? params.requestedQty : 0,
    status: autoApprove ? 'approved' : 'pending_approval',
    notes: params.notes,
    documentUrl: params.documentUrl,
    idempotencyKey: params.idempotencyKey,
    requestedBy: params.actorId,
    requestedByName: params.actorName,
    approvedBy: autoApprove ? params.actorId : undefined,
  });

  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: prod._id,
    eventTypes: ['inventory:transfer-created'],
    payload: { transferId: trf.transferId, status: trf.status },
  });

  return { transfer: trf.toObject(), idempotentReplay: false };
}

export async function approveRetailerStockTransferWorkflow(params: {
  shopId: Types.ObjectId | string;
  transferId: string;
  decision: 'approve' | 'reject';
  approvedQty?: number;
  notes?: string;
  actorId: Types.ObjectId | string;
}) {
  const trf = await RetailerStockTransfer.findOne({
    $or: [
      ...(Types.ObjectId.isValid(params.transferId) ? [{ _id: params.transferId }] : []),
      { transferId: params.transferId },
    ],
    shopId: params.shopId,
  });
  if (!trf) throw new AppError(404, 'Stock transfer not found', 'NOT_FOUND');
  if (!['draft', 'pending_approval'].includes(trf.status)) {
    throw new AppError(409, `Transfer is in "${trf.status}" status`, 'INVALID_TRANSFER_STATE');
  }
  if (params.decision === 'reject') {
    trf.status = 'rejected';
    if (params.notes) trf.notes = params.notes;
    trf.approvedBy = new Types.ObjectId(String(params.actorId));
    await trf.save();
    return trf.toObject();
  }
  trf.approvedQty = params.approvedQty ? Math.min(trf.requestedQty, params.approvedQty) : trf.requestedQty;
  trf.status = 'approved';
  trf.approvedBy = new Types.ObjectId(String(params.actorId));
  await trf.save();
  return trf.toObject();
}

export async function dispatchRetailerStockTransferWorkflow(params: {
  shopId: Types.ObjectId | string;
  transferId: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const trf = await RetailerStockTransfer.findOne({
    $or: [
      ...(Types.ObjectId.isValid(params.transferId) ? [{ _id: params.transferId }] : []),
      { transferId: params.transferId },
    ],
    shopId: params.shopId,
  });
  if (!trf) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
  if (['dispatched', 'in_transit', 'partially_received', 'received'].includes(trf.status)) {
    return { transfer: trf.toObject(), idempotentReplay: true };
  }
  if (trf.status !== 'approved') {
    throw new AppError(400, `Transfer must be approved before dispatch (current: ${trf.status})`, 'INVALID_TRANSFER_STATE');
  }

  const dispatchQty = trf.approvedQty || trf.requestedQty;
  await withTransactionOrFallback(async (session) => {
    const prod = await Product.findOne({ _id: trf.productId, sellerId: params.shopId }).session(session ?? null);
    const inv = await Inventory.findOne({ sellerId: params.shopId, productId: trf.productId }).session(session ?? null);
    if (!prod || !inv) throw new AppError(404, 'Product inventory not found', 'INVENTORY_NOT_FOUND');

    const prevAvail = inv.availableStock;
    const bUpd = await RetailerInventoryBatch.findOneAndUpdate(
      {
        _id: trf.batchId,
        shopId: params.shopId,
        $expr: { $gte: [{ $subtract: ['$remainingQty', '$reservedQty'] }, dispatchQty] },
      },
      { $inc: { remainingQty: -dispatchQty }, $set: { lastMovedAt: new Date(), updatedBy: params.actorId } },
      { new: true, session: session ?? undefined }
    );
    if (!bUpd) {
      throw new AppError(409, 'Source warehouse batch lacks free stock to dispatch', 'INSUFFICIENT_SOURCE_STOCK');
    }

    trf.dispatchedQty = dispatchQty;
    trf.inTransitQty = dispatchQty;
    trf.status = 'in_transit';
    trf.dispatchedAt = new Date();
    trf.dispatchedBy = new Types.ObjectId(String(params.actorId));
    await trf.save({ session: session ?? undefined });

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: trf.productId,
      session,
    });

    await postRetailerStockLedgerEntry({
      inventoryId: inv._id,
      sellerId: params.shopId,
      productId: trf.productId,
      variantId: trf.variantId || undefined,
      warehouseId: trf.sourceWarehouseId,
      warehouseName: trf.sourceWarehouseName,
      batchId: trf.batchId,
      batchNo: trf.batchNo,
      expiryDate: trf.expiryDate,
      type: 'transfer',
      movementType: 'Stock Transfer Out',
      deltaQty: -dispatchQty,
      previousQty: prevAvail,
      newQty: updatedInv?.availableStock ?? prevAvail,
      unit: prod.unit,
      referenceType: 'StockTransferDispatch',
      referenceId: trf.transferId,
      relatedTransferId: trf._id,
      reason: `Dispatched to ${trf.destinationWarehouseName || 'Destination'} (In Transit)`,
      idempotencyKey: `TRF_OUT_${trf.transferId}`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    });
  });

  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: trf.productId,
    eventTypes: ['inventory:transfer-dispatched', 'inventory:stock-out', 'inventory:stock-updated', 'inventory:history-updated'],
    payload: { transferId: trf.transferId, dispatchedQty: trf.dispatchedQty, inTransitQty: trf.inTransitQty },
  });
  return { transfer: trf.toObject(), idempotentReplay: false };
}

export async function receiveRetailerStockTransferWorkflow(params: {
  shopId: Types.ObjectId | string;
  transferId: string;
  receivedQty: number;
  damagedQty?: number;
  discrepancyNotes?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  if (!Number.isInteger(params.receivedQty) || params.receivedQty < 0) {
    throw new AppError(400, 'Received quantity must be zero or positive', 'INVALID_QUANTITY');
  }
  const damagedQty = Math.max(0, Math.floor(params.damagedQty || 0));

  const trf = await RetailerStockTransfer.findOne({
    $or: [
      ...(Types.ObjectId.isValid(params.transferId) ? [{ _id: params.transferId }] : []),
      { transferId: params.transferId },
    ],
    shopId: params.shopId,
  });
  if (!trf) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
  if (trf.status === 'received') {
    return { transfer: trf.toObject(), idempotentReplay: true };
  }
  if (!['dispatched', 'in_transit', 'partially_received'].includes(trf.status)) {
    throw new AppError(400, `Transfer must be dispatched/in_transit before receipt (current: ${trf.status})`, 'INVALID_TRANSFER_STATE');
  }

  const remainingInTransit = Math.max(0, trf.dispatchedQty - trf.receivedQty - trf.damagedQty);
  if (params.receivedQty + damagedQty > remainingInTransit) {
    throw new AppError(
      400,
      `Received (${params.receivedQty}) + Damaged (${damagedQty}) cannot exceed remaining in-transit quantity (${remainingInTransit})`,
      'EXCEEDS_IN_TRANSIT'
    );
  }

  await withTransactionOrFallback(async (session) => {
    const prod = await Product.findOne({ _id: trf.productId, sellerId: params.shopId }).session(session ?? null);
    const inv = await Inventory.findOne({ sellerId: params.shopId, productId: trf.productId }).session(session ?? null);
    if (!prod || !inv) throw new AppError(404, 'Product inventory not found', 'INVENTORY_NOT_FOUND');
    const prevAvail = inv.availableStock;

    const batchNo = (trf.batchNo || `TRF-${trf.transferId.slice(-5)}`).toUpperCase();
    let dstBatch = await RetailerInventoryBatch.findOne({
      shopId: params.shopId,
      productId: trf.productId,
      variantId: trf.variantId || '',
      warehouseId: trf.destinationWarehouseId,
      batchNo,
    }).session(session ?? null);

    if (params.receivedQty > 0) {
      if (dstBatch) {
        dstBatch.receivedQty += params.receivedQty;
        dstBatch.remainingQty += params.receivedQty;
        dstBatch.damagedQty += damagedQty;
        if (dstBatch.status === 'depleted') dstBatch.status = 'active';
        dstBatch.lastMovedAt = new Date();
        await dstBatch.save({ session: session ?? undefined });
      } else {
        const [createdDst] = await RetailerInventoryBatch.create(
          [
            {
              batchId: generateRef('RBATCH'),
              batchNo,
              shopId: params.shopId,
              productId: trf.productId,
              variantId: trf.variantId || '',
              sku: prod.sku,
              warehouseId: trf.destinationWarehouseId,
              warehouseName: trf.destinationWarehouseName,
              stockReceiptRef: trf.transferId,
              expiryDate: trf.expiryDate,
              receivedQty: params.receivedQty,
              remainingQty: params.receivedQty,
              damagedQty,
              purchasePricePaise: trf.purchasePricePaise,
              receiptDate: new Date(),
              status: 'active',
              lastMovedAt: new Date(),
              createdBy: params.actorId,
            },
          ],
          { session: session ?? undefined }
        );
        dstBatch = createdDst;
      }
    }

    if (damagedQty > 0) {
      inv.damagedStock = (inv.damagedStock || 0) + damagedQty;
      await inv.save({ session: session ?? undefined });
    }

    trf.receivedQty += params.receivedQty;
    trf.damagedQty += damagedQty;
    trf.inTransitQty = Math.max(0, trf.dispatchedQty - trf.receivedQty - trf.damagedQty);
    trf.discrepancyQty = Math.max(0, trf.dispatchedQty - trf.receivedQty);
    if (params.discrepancyNotes) trf.discrepancyNotes = params.discrepancyNotes;
    trf.status = trf.inTransitQty === 0 ? 'received' : 'partially_received';
    trf.receivedAt = new Date();
    trf.receivedBy = new Types.ObjectId(String(params.actorId));
    await trf.save({ session: session ?? undefined });

    const updatedInv = await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: trf.productId,
      session,
    });

    if (params.receivedQty > 0) {
      await postRetailerStockLedgerEntry({
        inventoryId: inv._id,
        sellerId: params.shopId,
        productId: trf.productId,
        variantId: trf.variantId || undefined,
        warehouseId: trf.destinationWarehouseId,
        warehouseName: trf.destinationWarehouseName,
        batchId: dstBatch?._id,
        batchNo,
        expiryDate: trf.expiryDate,
        type: 'transfer',
        movementType: 'Stock Transfer In',
        deltaQty: params.receivedQty,
        previousQty: prevAvail,
        newQty: updatedInv?.availableStock ?? prevAvail + params.receivedQty,
        unit: prod.unit,
        referenceType: 'StockTransferReceipt',
        referenceId: trf.transferId,
        relatedTransferId: trf._id,
        reason: `Received at ${trf.destinationWarehouseName || 'Destination'}${damagedQty ? ` (${damagedQty} damaged)` : ''}`,
        idempotencyKey: `TRF_IN_${trf.transferId}_${trf.receivedQty}`,
        createdBy: params.actorId,
        staffMemberName: params.actorName,
        session,
      });
    }
  });

  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: trf.productId,
    eventTypes: ['inventory:transfer-received', 'inventory:stock-in', 'inventory:stock-updated', 'inventory:history-updated'],
    payload: { transferId: trf.transferId, receivedQty: trf.receivedQty, status: trf.status },
  });
  return { transfer: trf.toObject(), idempotentReplay: false };
}

/**
 * Concurrency-safe, FEFO/FIFO B2C reservation hook for Retailer orders.
 */
export async function allocateAndReserveRetailerStock(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  orderNumber: string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  session?: ClientSession | null;
}) {
  const { shopId, productId, variantId, qty, orderNumber, session } = params;
  const cleanVariantId = variantId ? String(variantId).trim() : '';
  const idemKey = `RES:${orderNumber}:${String(productId)}:${cleanVariantId}`;

  const existingRes = await RetailerStockReservation.find({
    shopId,
    orderNumber,
    productId,
    variantId: cleanVariantId,
    status: 'active',
  })
    .session(session ?? null)
    .lean();
  if (existingRes.length > 0) {
    const inv = await Inventory.findOne({ sellerId: shopId, productId }).session(session ?? null);
    return {
      inventory: inv!,
      allocations: existingRes.map((r) => ({
        batchId: r.batchId,
        batchNo: r.batchNo || 'DEFAULT',
        warehouseId: r.warehouseId,
        qty: r.qty,
        unitCostPaise: r.unitCostPaise,
      })),
    };
  }

  // First ensure expired batches are excluded before reservation check
  await syncRetailerBatchExpiryStatuses(shopId, productId);

  const settings = await getRetailerInventorySettingsDoc(shopId);
  const now = new Date();

  // Check if batched tracking exists for this shop + product
  const totalBatches = await RetailerInventoryBatch.countDocuments({
    shopId,
    productId,
    ...(cleanVariantId ? { variantId: cleanVariantId } : {}),
  }).session(session ?? null);

  const allocations: Array<{
    batchId?: Types.ObjectId;
    batchNo: string;
    warehouseId?: Types.ObjectId;
    qty: number;
    expiryDate?: Date;
    unitCostPaise?: number;
  }> = [];

  if (totalBatches > 0) {
    const sortOrder: Record<string, 1 | -1> =
      settings.allocationPolicy === 'fifo'
        ? { receiptDate: 1, createdAt: 1 }
        : { expiryDate: 1, receiptDate: 1 };

    const eligibleBatches = await RetailerInventoryBatch.find({
      shopId,
      productId,
      ...(cleanVariantId ? { variantId: cleanVariantId } : {}),
      status: { $in: ['active', 'partially_consumed', 'expiring_soon'] },
      $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gt: now } }],
      $expr: { $gt: [{ $subtract: ['$remainingQty', '$reservedQty'] }, 0] },
    })
      .sort(sortOrder)
      .session(session ?? null);

    // Move null-expiry batches after dated batches during FEFO
    if (settings.allocationPolicy !== 'fifo') {
      eligibleBatches.sort((a, b) => {
        const ae = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
        const be = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
        if (ae !== be) return ae - be;
        return new Date(a.receiptDate).getTime() - new Date(b.receiptDate).getTime();
      });
    }

    let left = qty;
    const lockedBatchUpdates: Array<{ id: Types.ObjectId; take: number }> = [];
    for (const batch of eligibleBatches) {
      if (left <= 0) break;
      const free = Math.max(0, batch.remainingQty - (batch.reservedQty || 0));
      if (free <= 0) continue;
      const take = Math.min(free, left);
      const locked = await RetailerInventoryBatch.findOneAndUpdate(
        {
          _id: batch._id,
          status: { $in: ['active', 'partially_consumed', 'expiring_soon'] },
          $expr: { $gte: [{ $subtract: ['$remainingQty', '$reservedQty'] }, take] },
        },
        { $inc: { reservedQty: take }, $set: { lastMovedAt: now } },
        { new: true, session: session ?? undefined }
      );
      if (!locked) continue;
      lockedBatchUpdates.push({ id: locked._id, take });
      allocations.push({
        batchId: locked._id,
        batchNo: locked.batchNo,
        warehouseId: locked.warehouseId,
        qty: take,
        expiryDate: locked.expiryDate,
        unitCostPaise: locked.purchasePricePaise,
      });
      left -= take;
    }

    if (left > 0) {
      // Roll back partial batch reservations in non-transaction mode
      for (const l of lockedBatchUpdates) {
        await RetailerInventoryBatch.updateOne({ _id: l.id, reservedQty: { $gte: l.take } }, { $inc: { reservedQty: -l.take } }).catch(() => {});
      }
      throw new AppError(409, 'Insufficient non-expired available stock for one or more items', 'INSUFFICIENT_STOCK');
    }

    for (let idx = 0; idx < allocations.length; idx++) {
      const a = allocations[idx];
      await RetailerStockReservation.create(
        [
          {
            reservationRef: generateRef('RSV'),
            shopId,
            productId,
            variantId: cleanVariantId,
            warehouseId: a.warehouseId,
            batchId: a.batchId,
            batchNo: a.batchNo,
            orderId: params.orderId,
            orderNumber,
            qty: a.qty,
            unitCostPaise: a.unitCostPaise,
            status: 'active',
            idempotencyKey: `${idemKey}:${idx}`,
            createdBy: params.actorId,
          },
        ],
        { session: session ?? undefined }
      );
    }
  }

  // Atomic canonical Inventory reservation
  const updatedInv = await Inventory.findOneAndUpdate(
    {
      sellerId: shopId,
      productId,
      availableStock: { $gte: qty },
    },
    {
      $inc: {
        reservedStock: qty,
        availableStock: -qty,
      },
    },
    { new: true, session: session ?? undefined }
  );

  if (!updatedInv) {
    // Compensate batch reservations if canonical Inventory atomic guard failed
    for (const a of allocations) {
      if (a.batchId) {
        await RetailerInventoryBatch.updateOne({ _id: a.batchId, reservedQty: { $gte: a.qty } }, { $inc: { reservedQty: -a.qty } }).catch(() => {});
      }
    }
    await RetailerStockReservation.deleteMany({ shopId, orderNumber, productId, variantId: cleanVariantId }).catch(() => {});
    throw new AppError(409, 'Insufficient available stock for one or more items', 'INSUFFICIENT_STOCK');
  }

  await postRetailerStockLedgerEntry({
    inventoryId: updatedInv._id,
    sellerId: shopId,
    productId,
    variantId: cleanVariantId || undefined,
    warehouseId: allocations[0]?.warehouseId,
    batchId: allocations[0]?.batchId,
    batchNo: allocations.map((a) => `${a.batchNo}:${a.qty}`).join(', ') || undefined,
    type: 'reserve',
    movementType: 'Order Reservation',
    deltaQty: -qty,
    previousQty: updatedInv.availableStock + qty,
    newQty: updatedInv.availableStock,
    referenceType: params.referenceType,
    referenceId: orderNumber,
    relatedOrderId: params.orderId,
    idempotencyKey: `MV_RES_${orderNumber}_${String(productId)}_${cleanVariantId}`,
    createdBy: params.actorId,
    staffMemberName: params.actorName,
    session,
  }).catch(() => {});

  return { inventory: updatedInv, allocations };
}

export async function commitRetailerReservedStock(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  orderNumber: string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  session?: ClientSession | null;
}) {
  const { shopId, productId, variantId, qty, orderNumber, session } = params;
  const cleanVariantId = variantId ? String(variantId).trim() : '';
  const commitIdem = `COMMIT:${orderNumber}:${String(productId)}:${cleanVariantId}`;

  const alreadyOut = await RetailerStockOut.findOne({ shopId, idempotencyKey: commitIdem })
    .session(session ?? null)
    .lean();
  if (alreadyOut) return;

  const activeReservations = await RetailerStockReservation.find({
    shopId,
    orderNumber,
    productId,
    status: 'active',
  }).session(session ?? null);

  let defaultWhId: Types.ObjectId | undefined;
  let firstBatchId: Types.ObjectId | undefined;
  let firstBatchNo: string | undefined;

  for (const resv of activeReservations) {
    if (resv.batchId) {
      const bUpd = await RetailerInventoryBatch.findOneAndUpdate(
        { _id: resv.batchId, reservedQty: { $gte: resv.qty }, remainingQty: { $gte: resv.qty } },
        {
          $inc: { reservedQty: -resv.qty, remainingQty: -resv.qty },
          $set: { lastMovedAt: new Date() },
        },
        { new: true, session: session ?? undefined }
      );
      if (bUpd) {
        if (!firstBatchId) {
          firstBatchId = bUpd._id;
          firstBatchNo = bUpd.batchNo;
          defaultWhId = bUpd.warehouseId;
        }
        if (bUpd.remainingQty <= 0 && bUpd.reservedQty <= 0 && bUpd.status !== 'expired') {
          bUpd.status = 'depleted';
          await bUpd.save({ session: session ?? undefined });
        } else if (bUpd.remainingQty < bUpd.receivedQty && bUpd.status === 'active') {
          bUpd.status = 'partially_consumed';
          await bUpd.save({ session: session ?? undefined });
        }
      }
    }
    resv.status = 'committed';
    resv.committedAt = new Date();
    await resv.save({ session: session ?? undefined });
  }

  const updatedInv = await Inventory.findOneAndUpdate(
    {
      sellerId: shopId,
      productId,
      reservedStock: { $gte: qty },
      totalStock: { $gte: qty },
    },
    {
      $inc: {
        reservedStock: -qty,
        totalStock: -qty,
      },
    },
    { new: true, session: session ?? undefined }
  );

  if (updatedInv) {
    const wh =
      (defaultWhId ? await RetailerWarehouse.findById(defaultWhId).lean() : null) ||
      (await ensureDefaultRetailerWarehouse(shopId, session));
    const prod = await Product.findById(productId).select('sku unit').session(session ?? null).lean();

    await RetailerStockOut.create(
      [
        {
          stockOutId: generateRef('SOUT'),
          shopId,
          productId,
          variantId: cleanVariantId,
          sku: prod?.sku || 'SKU',
          warehouseId: wh._id,
          warehouseName: wh.name,
          batchId: firstBatchId,
          batchNo: firstBatchNo,
          quantity: qty,
          unit: prod?.unit || 'pack',
          sourceType: 'b2c_sale',
          reason: `B2C order fulfillment (${orderNumber})`,
          referenceOrderId: params.orderId,
          referenceId: orderNumber,
          status: 'confirmed',
          idempotencyKey: commitIdem,
          processedBy: params.actorId,
          processedByName: params.actorName || 'Retailer',
          processedAt: new Date(),
        },
      ],
      { session: session ?? undefined }
    );

    await postRetailerStockLedgerEntry({
      inventoryId: updatedInv._id,
      sellerId: shopId,
      productId,
      variantId: cleanVariantId || undefined,
      warehouseId: wh._id as Types.ObjectId,
      warehouseName: wh.name,
      batchId: firstBatchId,
      batchNo: firstBatchNo,
      type: 'sale',
      movementType: 'B2C Sale',
      deltaQty: -qty,
      previousQty: updatedInv.totalStock + qty,
      newQty: updatedInv.totalStock,
      unit: prod?.unit || 'pack',
      referenceType: params.referenceType,
      referenceId: orderNumber,
      relatedOrderId: params.orderId,
      idempotencyKey: `MV_SALE_${orderNumber}_${String(productId)}_${cleanVariantId}`,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    }).catch(() => {});

    await reconcileRetailerInventoryFromBatches({
      shopId,
      productId,
      session,
      notifyOnThreshold: true,
    });
  }
}

export async function releaseRetailerReservedStock(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: string;
  qty: number;
  orderId?: Types.ObjectId | string;
  orderNumber: string;
  actorId: Types.ObjectId | string;
  actorName?: string;
  referenceType: string;
  session?: ClientSession | null;
}) {
  const { shopId, productId, variantId, qty, orderNumber, session } = params;
  const cleanVariantId = variantId ? String(variantId).trim() : '';
  const relIdem = `MV_REL_${orderNumber}_${String(productId)}_${cleanVariantId}`;

  const existingMv = await StockMovement.findOne({ sellerId: shopId, idempotencyKey: relIdem })
    .session(session ?? null)
    .lean();
  if (existingMv) return;

  const activeReservations = await RetailerStockReservation.find({
    shopId,
    orderNumber,
    productId,
    status: 'active',
  }).session(session ?? null);

  for (const resv of activeReservations) {
    if (resv.batchId) {
      await RetailerInventoryBatch.updateOne(
        { _id: resv.batchId, reservedQty: { $gte: resv.qty } },
        { $inc: { reservedQty: -resv.qty }, $set: { lastMovedAt: new Date() } },
        { session: session ?? undefined }
      );
    }
    resv.status = 'released';
    resv.releasedAt = new Date();
    await resv.save({ session: session ?? undefined });
  }

  const updatedInv = await Inventory.findOneAndUpdate(
    {
      sellerId: shopId,
      productId,
      reservedStock: { $gte: qty },
    },
    {
      $inc: {
        reservedStock: -qty,
        availableStock: qty,
      },
    },
    { new: true, session: session ?? undefined }
  );

  if (updatedInv) {
    await postRetailerStockLedgerEntry({
      inventoryId: updatedInv._id,
      sellerId: shopId,
      productId,
      variantId: cleanVariantId || undefined,
      type: 'release',
      movementType: 'Reservation Release',
      deltaQty: qty,
      previousQty: updatedInv.availableStock - qty,
      newQty: updatedInv.availableStock,
      referenceType: params.referenceType,
      referenceId: orderNumber,
      relatedOrderId: params.orderId,
      idempotencyKey: relIdem,
      createdBy: params.actorId,
      staffMemberName: params.actorName,
      session,
    }).catch(() => {});

    await reconcileRetailerInventoryFromBatches({
      shopId,
      productId,
      session,
      notifyOnThreshold: true,
    });
  }
}

export async function receiveB2BOrderIntoRetailerInventory(params: {
  shopId: Types.ObjectId | string;
  order: IOrder;
  createMissingShopProducts: boolean;
  notes?: string;
  warehouseId?: string;
  idempotencyKey?: string;
  useMarketplaceStatuses?: boolean;
  items: Array<{
    wholesalerProductId: string;
    receivedQty?: number;
    acceptedQty?: number;
    damagedQty: number;
    missingQty?: number;
    rejectedQty?: number;
    batchNo?: string;
    expiryDate?: string;
  }>;
  actorId: Types.ObjectId | string;
  actorName: string;
  roleCode: string;
}) {
  const { shopId, order, actorId, actorName, roleCode } = params;
  if (['cancelled', 'rejected'].includes(order.status)) {
    throw new AppError(400, `Cannot receive goods for ${order.status} order`, 'INVALID_ORDER_STATE');
  }

  if (params.idempotencyKey) {
    const existingGrnByKey = await RetailerB2BPurchaseReceipt.findOne({
      shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (existingGrnByKey) return { grn: existingGrnByKey, idempotentReplay: true };

    const replayReceipt = await RetailerStockReceipt.findOne({
      shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (replayReceipt) {
      const existingGrn = await RetailerB2BPurchaseReceipt.findOne({
        shopId,
        orderId: order._id,
        grnNumber: replayReceipt.grnNumber,
      }).lean();
      if (existingGrn) return { grn: existingGrn, idempotentReplay: true };
    }
  }

  const priorGrns = await RetailerB2BPurchaseReceipt.find({ shopId, orderId: order._id }).lean();
  const alreadyReceivedByWholesalerProduct = new Map<string, number>();
  for (const prev of priorGrns) {
    for (const pi of prev.items) {
      const key = String(pi.wholesalerProductId);
      alreadyReceivedByWholesalerProduct.set(
        key,
        (alreadyReceivedByWholesalerProduct.get(key) || 0) + (pi.acceptedIntoShopQty || 0) + (pi.damagedQty || 0) + (pi.rejectedQty || 0)
      );
    }
  }

  const wsDoc = await Wholesaler.findById(order.sellerId).select('companyName').lean();
  const supplierName = wsDoc?.companyName || 'Approved Wholesaler';
  const wh = await resolveWarehouseForShop(shopId, params.warehouseId);
  const grnNumber = generateRef('GRN');
  const grnItems = [];
  let totalAcceptedQty = 0;
  let totalDamagedQty = 0;
  let totalMissingQty = 0;
  let totalRejectedQty = 0;
  let discrepancyReported = false;
  const touchedProductIds: Types.ObjectId[] = [];

  for (const lineInput of params.items) {
    const orderLine = order.items.find((i) => String(i.productId) === String(lineInput.wholesalerProductId));
    if (!orderLine) {
      throw new AppError(400, `Product ${lineInput.wholesalerProductId} is not part of PO ${order.orderNumber}`, 'INVALID_PO_ITEM');
    }
    const prevReceived = alreadyReceivedByWholesalerProduct.get(String(orderLine.productId)) || 0;
    const remainingOrdered = Math.max(0, orderLine.quantity - prevReceived);

    const damagedQty = Math.max(0, Math.floor(lineInput.damagedQty || 0));
    const missingQty = Math.max(0, Math.floor(lineInput.missingQty || 0));
    const rejectedQty = Math.max(0, Math.floor(lineInput.rejectedQty || 0));

    let acceptedQty: number;
    let physicalReceivedQty: number;
    if (typeof lineInput.acceptedQty === 'number') {
      acceptedQty = Math.max(0, Math.floor(lineInput.acceptedQty));
      physicalReceivedQty = acceptedQty + damagedQty + rejectedQty;
    } else {
      physicalReceivedQty = Math.max(0, Math.floor(lineInput.receivedQty || 0));
      if (damagedQty + rejectedQty > physicalReceivedQty) {
        throw new AppError(400, `Damaged + rejected qty exceeds received qty for ${orderLine.name}`, 'INVALID_QUANTITY');
      }
      acceptedQty = Math.max(0, physicalReceivedQty - damagedQty - rejectedQty);
    }

    if (physicalReceivedQty <= 0 && missingQty <= 0) {
      throw new AppError(400, `Received or missing quantity for ${orderLine.name} must be greater than zero`, 'INVALID_QUANTITY');
    }
    if (physicalReceivedQty > remainingOrdered) {
      throw new AppError(
        409,
        `Cannot receive ${physicalReceivedQty} units of ${orderLine.name}; only ${remainingOrdered} ordered units remain unreceived.`,
        'EXCEEDS_ORDERED_QTY'
      );
    }
    if ((orderLine.dispatchedQty || 0) > 0) {
      const remainingDispatched = Math.max(0, (orderLine.dispatchedQty || 0) - prevReceived);
      if (physicalReceivedQty > remainingDispatched) {
        throw new AppError(
          409,
          `Cannot receive ${physicalReceivedQty} units of ${orderLine.name}; only ${remainingDispatched} dispatched units remain unreceived.`,
          'EXCEEDS_DISPATCHED_QTY'
        );
      }
    }
    if (damagedQty > 0 || missingQty > 0 || rejectedQty > 0 || prevReceived + physicalReceivedQty < orderLine.quantity) {
      discrepancyReported = true;
    }
    totalAcceptedQty += acceptedQty;
    totalDamagedQty += damagedQty;
    totalMissingQty += missingQty;
    totalRejectedQty += rejectedQty;

    const wsProd = await Product.findById(orderLine.productId).lean();
    let shopProd = wsProd
      ? await Product.findOne({
          sellerType: 'shop',
          sellerId: shopId,
          $or: [
            ...(wsProd.masterProductId ? [{ masterProductId: wsProd.masterProductId }] : []),
            { sku: `${wsProd.sku}` },
            { name: wsProd.name },
          ],
        })
      : null;

    if (!shopProd && wsProd && params.createMissingShopProducts && acceptedQty > 0) {
      const defaultMrp = Math.max(wsProd.mrpPaise || orderLine.unitPricePaise, Math.round(orderLine.unitPricePaise * 1.15));
      const defaultSelling = Math.max(orderLine.unitPricePaise, Math.round(defaultMrp * 0.95));
      shopProd = await Product.create({
        masterProductId: wsProd.masterProductId,
        sellerType: 'shop',
        sellerId: shopId,
        categoryId: wsProd.categoryId,
        name: wsProd.name,
        nameI18n: wsProd.nameI18n,
        slug: `${wsProd.slug}-ret-${Date.now().toString(36)}`,
        description: wsProd.description,
        brand: wsProd.brand,
        sku: `${wsProd.sku}-${String(shopId).slice(-4).toUpperCase()}`,
        barcode: wsProd.barcode,
        images: wsProd.images,
        unit: wsProd.unit,
        packSize: wsProd.packSize,
        packagingType: wsProd.packagingType,
        gstBps: wsProd.gstBps,
        mrpPaise: defaultMrp,
        sellingPricePaise: defaultSelling,
        wholesalePricePaise: orderLine.unitPricePaise,
        moderationStatus: 'approved',
        approvalStatus: 'approved',
        status: 'active',
        isActive: true,
      });
    }

    const batchNo = (lineInput.batchNo?.trim() || `GRN-${order.orderNumber.slice(-5)}-${priorGrns.length + 1}`).toUpperCase();
    // Strictly add ONLY acceptedQty into usable stock; damaged/missing/rejected NEVER inflate available inventory
    const stockInUnits = acceptedQty + damagedQty;
    if (shopProd && stockInUnits > 0) {
      touchedProductIds.push(shopProd._id);
      await addRetailerStockIn({
        shopId,
        productId: String(shopProd._id),
        quantity: stockInUnits,
        damagedQty,
        batchNo,
        expiryDate: lineInput.expiryDate,
        purchasePricePaise: orderLine.unitPricePaise,
        supplierName,
        wholesalerId: String(order.sellerId),
        warehouseId: String(wh._id),
        invoiceNumber: order.invoiceNumber,
        purchaseReference: order.orderNumber,
        sourceType: 'b2b_purchase',
        status: 'accepted',
        notes: params.notes || `B2B GRN ${grnNumber} (${order.orderNumber})`,
        idempotencyKey: params.idempotencyKey ? `${params.idempotencyKey}:${String(orderLine.productId)}` : undefined,
        actorId,
        actorName,
        roleCode,
      });
      // Link grnNumber on latest receipt
      await RetailerStockReceipt.updateOne(
        { shopId, productId: shopProd._id, batchNo, purchaseReference: order.orderNumber },
        { $set: { grnNumber } }
      );
    }

    grnItems.push({
      wholesalerProductId: orderLine.productId,
      shopProductId: shopProd?._id,
      name: orderLine.name,
      sku: orderLine.sku,
      orderedQty: orderLine.quantity,
      receivedQty: physicalReceivedQty,
      damagedQty,
      missingQty,
      rejectedQty,
      acceptedIntoShopQty: acceptedQty,
      batchNo,
      expiryDate: lineInput.expiryDate ? new Date(lineInput.expiryDate) : undefined,
      costPricePaise: orderLine.unitPricePaise,
    });
  }

  // Check cumulative B2B fulfillment across all GRNs including current
  const cumulativeByProd = new Map<string, number>();
  for (const g of priorGrns) {
    for (const gi of g.items) {
      cumulativeByProd.set(
        String(gi.wholesalerProductId),
        (cumulativeByProd.get(String(gi.wholesalerProductId)) || 0) + (gi.acceptedIntoShopQty || 0) + (gi.damagedQty || 0) + (gi.rejectedQty || 0)
      );
    }
  }
  for (const gi of grnItems) {
    cumulativeByProd.set(
      String(gi.wholesalerProductId),
      (cumulativeByProd.get(String(gi.wholesalerProductId)) || 0) + (gi.acceptedIntoShopQty || 0) + (gi.damagedQty || 0) + (gi.rejectedQty || 0)
    );
  }
  const fullyReceived = order.items.every(
    (oi) => (cumulativeByProd.get(String(oi.productId)) || 0) >= oi.quantity
  );
  for (const oi of order.items) {
    oi.deliveredQty = cumulativeByProd.get(String(oi.productId)) || 0;
  }

  const grn = await RetailerB2BPurchaseReceipt.create({
    grnNumber,
    shopId,
    orderId: order._id,
    orderNumber: order.orderNumber,
    wholesalerId: order.sellerId,
    warehouseId: wh._id,
    receivedBy: actorId,
    receivedByName: actorName,
    grnType: fullyReceived && totalDamagedQty === 0 && totalMissingQty === 0 && totalRejectedQty === 0 ? 'full' : 'partial',
    idempotencyKey: params.idempotencyKey,
    items: grnItems,
    totalAcceptedQty,
    totalDamagedQty,
    totalMissingQty,
    totalRejectedQty,
    discrepancyReported,
    notes: params.notes,
    receivedAt: new Date(),
  });

  const prevStatus = order.status;
  if (params.useMarketplaceStatuses) {
    order.status = fullyReceived && totalDamagedQty === 0 && totalMissingQty === 0 && totalRejectedQty === 0 ? 'received' : 'partially_received';
  } else {
    order.status = fullyReceived && totalDamagedQty === 0 ? 'delivered' : 'partially_delivered';
  }
  order.statusHistory.push({
    previousStatus: prevStatus,
    status: order.status,
    timestamp: new Date(),
    updatedBy: new Types.ObjectId(String(actorId)),
    actorName,
    note: `Retailer recorded GRN ${grnNumber} (${totalAcceptedQty} accepted, ${totalDamagedQty} damaged, ${totalMissingQty} missing, ${totalRejectedQty} rejected)`,
  });
  order.goodsReceipt = {
    confirmedAt: new Date(),
    shortQtyNotes: discrepancyReported ? params.notes || 'Shortage/partial delivery noted in GRN' : undefined,
    damagedNotes: totalDamagedQty > 0 ? `${totalDamagedQty} damaged unit(s) noted in GRN` : undefined,
    claimStatus: discrepancyReported ? 'reported' : 'none',
  };
  await order.save();

  await logRetailerInventoryAudit({
    shopId,
    actorId,
    actorName,
    roleCode,
    action: 'B2B_GRN_RECEIVED',
    resourceType: 'RetailerB2BPurchaseReceipt',
    resourceId: String(grn._id),
    details: { grnNumber, orderNumber: order.orderNumber, totalAcceptedQty, totalDamagedQty, touchedProductIds: touchedProductIds.map(String) },
  });

  return { grn: grn.toObject(), idempotentReplay: false };
}

export async function consumeRetailerPosStock(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  billNumber: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const totalBatches = await RetailerInventoryBatch.countDocuments({
    shopId: params.shopId,
    productId: params.productId,
  });
  if (totalBatches > 0) {
    await recordRetailerStockOut({
      shopId: params.shopId,
      productId: String(params.productId),
      quantity: params.qty,
      sourceType: 'b2c_sale',
      reason: `POS counter sale (${params.billNumber})`,
      referenceId: params.billNumber,
      idempotencyKey: `POS_${params.billNumber}_${String(params.productId)}`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
    return;
  }

  const updatedInv = await Inventory.findOneAndUpdate(
    { sellerId: params.shopId, productId: params.productId, availableStock: { $gte: params.qty } },
    { $inc: { availableStock: -params.qty, totalStock: -params.qty } },
    { new: true }
  );
  if (!updatedInv) {
    throw new AppError(409, 'Insufficient available stock for POS item', 'INSUFFICIENT_STOCK');
  }
  await postRetailerStockLedgerEntry({
    inventoryId: updatedInv._id,
    sellerId: params.shopId,
    productId: params.productId,
    type: 'sale',
    movementType: 'B2C Sale',
    deltaQty: -params.qty,
    previousQty: updatedInv.availableStock + params.qty,
    newQty: updatedInv.availableStock,
    referenceType: 'PosBill',
    referenceId: params.billNumber,
    idempotencyKey: `MV_POS_${params.billNumber}_${String(params.productId)}`,
    createdBy: params.actorId,
    staffMemberName: params.actorName,
  });
  await emitRetailerInventoryEvents({
    shopId: params.shopId,
    productId: params.productId,
    eventTypes: ['inventory:stock-out', 'inventory:stock-updated', 'inventory:history-updated'],
    payload: { billNumber: params.billNumber, availableStock: updatedInv.availableStock },
    includeCustomers: true,
  });
}

export async function restockRetailerReturn(params: {
  shopId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  returnRef: string;
  orderNumber: string;
  conditionVerified: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  session?: ClientSession | null;
}) {
  const idem = `RET_IN_${params.returnRef}_${String(params.productId)}`;
  const existing = await StockMovement.findOne({ sellerId: params.shopId, idempotencyKey: idem })
    .session(params.session ?? null)
    .lean();
  if (existing) return;

  const inv = await Inventory.findOne({ sellerId: params.shopId, productId: params.productId }).session(params.session ?? null);
  if (!inv) return;

  const now = new Date();
  const wh = await ensureDefaultRetailerWarehouse(params.shopId, params.session);
  const nonExpiredBatch = await RetailerInventoryBatch.findOne({
    shopId: params.shopId,
    productId: params.productId,
    status: { $in: ['active', 'partially_consumed', 'depleted', 'expiring_soon'] },
    $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gt: now } }],
  })
    .sort({ expiryDate: -1 })
    .session(params.session ?? null);

  if (nonExpiredBatch) {
    nonExpiredBatch.remainingQty += params.qty;
    if (nonExpiredBatch.status === 'depleted') nonExpiredBatch.status = 'active';
    nonExpiredBatch.lastMovedAt = now;
    await nonExpiredBatch.save({ session: params.session ?? undefined });
    await reconcileRetailerInventoryFromBatches({
      shopId: params.shopId,
      productId: params.productId,
      session: params.session,
      notifyOnThreshold: true,
    });
  } else {
    inv.totalStock += params.qty;
    inv.availableStock += params.qty;
    await inv.save({ session: params.session ?? undefined });
  }

  const prod = await Product.findById(params.productId).select('sku unit').session(params.session ?? null).lean();
  await RetailerStockReceipt.create(
    [
      {
        receiptId: generateRef('RCPT'),
        shopId: params.shopId,
        sourceType: 'customer_return',
        productId: params.productId,
        sku: prod?.sku || 'SKU',
        quantityReceived: params.qty,
        quantityDamaged: 0,
        quantityAccepted: params.qty,
        unit: prod?.unit || 'pack',
        batchId: nonExpiredBatch?._id,
        batchNo: nonExpiredBatch?.batchNo || `RET-${params.returnRef.slice(-5)}`,
        purchaseReference: params.orderNumber,
        warehouseId: nonExpiredBatch?.warehouseId || wh._id,
        warehouseName: nonExpiredBatch?.warehouseName || wh.name,
        status: 'accepted',
        notes: `Customer return inspection (${params.conditionVerified})`,
        idempotencyKey: idem,
        receivedBy: params.actorId,
        receivedByName: params.actorName,
        receivedAt: now,
        acceptedBy: params.actorId,
        acceptedAt: now,
      },
    ],
    { session: params.session ?? undefined }
  );

  await postRetailerStockLedgerEntry({
    inventoryId: inv._id,
    sellerId: params.shopId,
    productId: params.productId,
    warehouseId: nonExpiredBatch?.warehouseId || (wh._id as Types.ObjectId),
    warehouseName: nonExpiredBatch?.warehouseName || wh.name,
    batchId: nonExpiredBatch?._id,
    batchNo: nonExpiredBatch?.batchNo,
    type: 'return',
    movementType: 'Customer Return',
    deltaQty: params.qty,
    previousQty: Math.max(0, inv.availableStock - params.qty),
    newQty: inv.availableStock,
    unit: prod?.unit || 'pack',
    referenceType: 'OrderReturn',
    referenceId: params.returnRef,
    reason: `Verified return receipt (${params.conditionVerified})`,
    idempotencyKey: idem,
    createdBy: params.actorId,
    staffMemberName: params.actorName,
    session: params.session,
  });
}
