import mongoose, { Document, Schema, Types } from 'mongoose';

export type BatchLifecycleStatus =
  | 'active'
  | 'near_expiry'
  | 'expired'
  | 'depleted'
  | 'quarantined'
  | 'blocked';

export interface IInventoryBatch extends Document {
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId: Types.ObjectId;
  batchNo: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  initialQty: number;
  availableQty: number;
  reservedQty: number;
  damagedQty: number;
  expiredQty: number;
  purchasePricePaise?: number;
  stockReceiptRef?: string;
  status: BatchLifecycleStatus;
  quarantineReason?: string;
  lastMovedAt?: Date;
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const inventoryBatchSchema = new Schema<IInventoryBatch>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    batchNo: { type: String, required: true, trim: true, uppercase: true },
    manufacturingDate: Date,
    expiryDate: { type: Date, index: true },
    initialQty: { type: Number, required: true, min: 0 },
    availableQty: { type: Number, required: true, min: 0 },
    reservedQty: { type: Number, default: 0, min: 0 },
    damagedQty: { type: Number, default: 0, min: 0 },
    expiredQty: { type: Number, default: 0, min: 0 },
    purchasePricePaise: { type: Number, min: 0 },
    stockReceiptRef: String,
    status: {
      type: String,
      enum: ['active', 'near_expiry', 'expired', 'depleted', 'quarantined', 'blocked'],
      default: 'active',
      index: true,
    },
    quarantineReason: String,
    lastMovedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

inventoryBatchSchema.index(
  { wholesalerId: 1, productId: 1, variantId: 1, warehouseId: 1, batchNo: 1 },
  { unique: true }
);
inventoryBatchSchema.index({ wholesalerId: 1, status: 1, expiryDate: 1 });

export const InventoryBatch = mongoose.model<IInventoryBatch>('InventoryBatch', inventoryBatchSchema);

export interface IStockInRecord extends Document {
  stockInId: string;
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId: Types.ObjectId;
  batchId?: Types.ObjectId;
  batchNo: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  quantity: number;
  unit: string;
  unitCostPaise?: number;
  sourceType: 'purchase_receipt' | 'opening_inventory' | 'manual_addition' | 'return_receipt' | 'warehouse_transfer';
  sourceRef: string;
  supplierName?: string;
  entryDate: Date;
  remarks?: string;
  documentUrl?: string;
  status: 'created' | 'pending_verification' | 'confirmed' | 'rejected';
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  idempotencyKey?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
}

const stockInRecordSchema = new Schema<IStockInRecord>(
  {
    stockInId: { type: String, required: true, unique: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    batchNo: { type: String, required: true, uppercase: true, trim: true },
    manufacturingDate: Date,
    expiryDate: Date,
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'pack' },
    unitCostPaise: { type: Number, min: 0 },
    sourceType: {
      type: String,
      enum: ['purchase_receipt', 'opening_inventory', 'manual_addition', 'return_receipt', 'warehouse_transfer'],
      required: true,
      index: true,
    },
    sourceRef: { type: String, required: true, trim: true, index: true },
    supplierName: String,
    entryDate: { type: Date, default: Date.now, index: true },
    remarks: String,
    documentUrl: String,
    status: {
      type: String,
      enum: ['created', 'pending_verification', 'confirmed', 'rejected'],
      default: 'confirmed',
      index: true,
    },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    idempotencyKey: { type: String, sparse: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
  },
  { timestamps: true }
);

stockInRecordSchema.index({ wholesalerId: 1, entryDate: -1 });
stockInRecordSchema.index(
  { wholesalerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
stockInRecordSchema.index(
  { wholesalerId: 1, sourceType: 1, sourceRef: 1, productId: 1, batchNo: 1 },
  { sparse: true }
);

export const StockInRecord = mongoose.model<IStockInRecord>('StockInRecord', stockInRecordSchema);

export interface IStockOutRecord extends Document {
  stockOutId: string;
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId: Types.ObjectId;
  batchId?: Types.ObjectId;
  batchNo?: string;
  quantity: number;
  unit: string;
  sourceType: 'b2b_order' | 'order_fulfilment' | 'damaged_removal' | 'expired_disposal' | 'manual_removal' | 'warehouse_dispatch';
  sourceRef: string;
  reason: string;
  entryDate: Date;
  status: 'confirmed' | 'reversed';
  idempotencyKey?: string;
  processedBy: Types.ObjectId;
  processedByName?: string;
}

const stockOutRecordSchema = new Schema<IStockOutRecord>(
  {
    stockOutId: { type: String, required: true, unique: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    batchNo: String,
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'pack' },
    sourceType: {
      type: String,
      enum: ['b2b_order', 'order_fulfilment', 'damaged_removal', 'expired_disposal', 'manual_removal', 'warehouse_dispatch'],
      required: true,
      index: true,
    },
    sourceRef: { type: String, required: true, trim: true, index: true },
    reason: { type: String, required: true, trim: true },
    entryDate: { type: Date, default: Date.now, index: true },
    status: { type: String, enum: ['confirmed', 'reversed'], default: 'confirmed' },
    idempotencyKey: { type: String, sparse: true },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    processedByName: String,
  },
  { timestamps: true }
);

stockOutRecordSchema.index({ wholesalerId: 1, entryDate: -1 });
stockOutRecordSchema.index(
  { wholesalerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const StockOutRecord = mongoose.model<IStockOutRecord>('StockOutRecord', stockOutRecordSchema);

export interface IStockAdjustmentRecord extends Document {
  adjustmentId: string;
  wholesalerId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId: Types.ObjectId;
  batchId?: Types.ObjectId;
  batchNo?: string;
  adjustmentType: 'increase' | 'decrease' | 'damaged' | 'expired' | 'missing' | 'physical_count' | 'other';
  previousQty: number;
  adjustmentQty: number;
  newQty: number;
  reason: string;
  remarks?: string;
  evidenceUrl?: string;
  requiresApproval: boolean;
  status: 'pending_approval' | 'approved' | 'rejected' | 'completed';
  requestedBy: Types.ObjectId;
  requestedByName?: string;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  idempotencyKey?: string;
}

const stockAdjustmentSchema = new Schema<IStockAdjustmentRecord>(
  {
    adjustmentId: { type: String, required: true, unique: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    batchNo: String,
    adjustmentType: {
      type: String,
      enum: ['increase', 'decrease', 'damaged', 'expired', 'missing', 'physical_count', 'other'],
      required: true,
    },
    previousQty: { type: Number, required: true, min: 0 },
    adjustmentQty: { type: Number, required: true },
    newQty: { type: Number, required: true, min: 0 },
    reason: { type: String, required: true, trim: true },
    remarks: String,
    evidenceUrl: String,
    requiresApproval: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected', 'completed'],
      default: 'completed',
      index: true,
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    rejectionReason: String,
    idempotencyKey: { type: String, sparse: true },
  },
  { timestamps: true }
);

stockAdjustmentSchema.index({ wholesalerId: 1, createdAt: -1 });
stockAdjustmentSchema.index(
  { wholesalerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const StockAdjustmentRecord = mongoose.model<IStockAdjustmentRecord>(
  'StockAdjustmentRecord',
  stockAdjustmentSchema
);

export type StockTransferStatus =
  | 'draft'
  | 'requested'
  | 'approved'
  | 'dispatched'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export interface IStockTransfer extends Document {
  transferId: string;
  wholesalerId: Types.ObjectId;
  sourceWarehouseId: Types.ObjectId;
  destinationWarehouseId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  batchId?: Types.ObjectId;
  batchNo?: string;
  expiryDate?: Date;
  requestedQty: number;
  dispatchedQty: number;
  receivedQty: number;
  discrepancyQty: number;
  status: StockTransferStatus;
  transferDate: Date;
  expectedArrivalDate?: Date;
  dispatchedAt?: Date;
  receivedAt?: Date;
  reason?: string;
  remarks?: string;
  discrepancyNotes?: string;
  documentUrl?: string;
  idempotencyKey?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  approvedBy?: Types.ObjectId;
  dispatchedBy?: Types.ObjectId;
  receivedBy?: Types.ObjectId;
}

const stockTransferSchema = new Schema<IStockTransfer>(
  {
    transferId: { type: String, required: true, unique: true, trim: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    sourceWarehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    destinationWarehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: String,
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    batchNo: String,
    expiryDate: Date,
    requestedQty: { type: Number, required: true, min: 1 },
    dispatchedQty: { type: Number, default: 0, min: 0 },
    receivedQty: { type: Number, default: 0, min: 0 },
    discrepancyQty: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: [
        'draft',
        'requested',
        'approved',
        'dispatched',
        'in_transit',
        'partially_received',
        'received',
        'completed',
        'rejected',
        'cancelled',
      ],
      default: 'requested',
      index: true,
    },
    transferDate: { type: Date, default: Date.now },
    expectedArrivalDate: Date,
    dispatchedAt: Date,
    receivedAt: Date,
    reason: String,
    remarks: String,
    discrepancyNotes: String,
    documentUrl: String,
    idempotencyKey: { type: String, sparse: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    dispatchedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

stockTransferSchema.index({ wholesalerId: 1, status: 1, createdAt: -1 });
stockTransferSchema.index(
  { wholesalerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const StockTransfer = mongoose.model<IStockTransfer>('StockTransfer', stockTransferSchema);

export interface IWholesalerInventorySettings extends Document {
  wholesalerId: Types.ObjectId;
  defaultLowStockThreshold: number;
  expiryAlertWindowsDays: number[];
  requireStockInVerification: boolean;
  requireAdjustmentApprovalThreshold: number;
  allowNegativeStock: boolean;
  blockExpiredBatchSale: boolean;
  requireTransferApproval: boolean;
  transferDeductOnDispatch: boolean;
  autoReactivateOnRestock: boolean;
  timezone: string;
}

const wholesalerInventorySettingsSchema = new Schema<IWholesalerInventorySettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true },
    defaultLowStockThreshold: { type: Number, default: 20, min: 0 },
    expiryAlertWindowsDays: { type: [Number], default: [7, 15, 30, 60] },
    requireStockInVerification: { type: Boolean, default: false },
    requireAdjustmentApprovalThreshold: { type: Number, default: 500, min: 0 },
    allowNegativeStock: { type: Boolean, default: false },
    blockExpiredBatchSale: { type: Boolean, default: true },
    requireTransferApproval: { type: Boolean, default: false },
    transferDeductOnDispatch: { type: Boolean, default: true },
    autoReactivateOnRestock: { type: Boolean, default: false },
    timezone: { type: String, default: 'Asia/Kolkata' },
  },
  { timestamps: true }
);

export const WholesalerInventorySettings = mongoose.model<IWholesalerInventorySettings>(
  'WholesalerInventorySettings',
  wholesalerInventorySettingsSchema
);
