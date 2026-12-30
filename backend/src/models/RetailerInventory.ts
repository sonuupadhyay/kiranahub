import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IRetailerWarehouse extends Document {
  shopId: Types.ObjectId;
  code: string;
  name: string;
  locationType: 'store_main' | 'backroom' | 'branch' | 'warehouse' | 'cold_storage';
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  managerName?: string;
  managerMobile?: string;
  capacityUnits: number;
  isPrimary: boolean;
  isActive: boolean;
}

const retailerWarehouseSchema = new Schema<IRetailerWarehouse>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    locationType: {
      type: String,
      enum: ['store_main', 'backroom', 'branch', 'warehouse', 'cold_storage'],
      default: 'store_main',
    },
    address: String,
    city: String,
    state: String,
    pincode: String,
    managerName: String,
    managerMobile: String,
    capacityUnits: { type: Number, default: 10000, min: 0 },
    isPrimary: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
retailerWarehouseSchema.index({ shopId: 1, code: 1 }, { unique: true });

export const RetailerWarehouse = mongoose.model<IRetailerWarehouse>(
  'RetailerWarehouse',
  retailerWarehouseSchema
);

export type RetailerBatchStatus =
  | 'active'
  | 'partially_consumed'
  | 'depleted'
  | 'expiring_soon'
  | 'expired'
  | 'quarantined'
  | 'rejected';

export interface IRetailerInventoryBatch extends Document {
  batchId: string;
  batchNo: string;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  variantLabel?: string;
  sku: string;
  warehouseId: Types.ObjectId;
  warehouseName?: string;
  supplierName?: string;
  wholesalerId?: Types.ObjectId;
  purchaseReference?: string;
  stockReceiptRef?: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  receivedQty: number;
  remainingQty: number;
  reservedQty: number;
  damagedQty: number;
  expiredQty: number;
  purchasePricePaise?: number;
  receiptDate: Date;
  status: RetailerBatchStatus;
  quarantineReason?: string;
  lastMovedAt?: Date;
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId;
}

const retailerInventoryBatchSchema = new Schema<IRetailerInventoryBatch>(
  {
    batchId: { type: String, required: true, unique: true, trim: true },
    batchNo: { type: String, required: true, uppercase: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    variantLabel: String,
    sku: { type: String, required: true, trim: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    warehouseName: String,
    supplierName: String,
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler' },
    purchaseReference: String,
    stockReceiptRef: String,
    manufacturingDate: Date,
    expiryDate: { type: Date, index: true },
    receivedQty: { type: Number, required: true, min: 0 },
    remainingQty: { type: Number, required: true, min: 0 },
    reservedQty: { type: Number, default: 0, min: 0 },
    damagedQty: { type: Number, default: 0, min: 0 },
    expiredQty: { type: Number, default: 0, min: 0 },
    purchasePricePaise: { type: Number, min: 0 },
    receiptDate: { type: Date, default: Date.now, index: true },
    status: {
      type: String,
      enum: ['active', 'partially_consumed', 'depleted', 'expiring_soon', 'expired', 'quarantined', 'rejected'],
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
retailerInventoryBatchSchema.index(
  { shopId: 1, productId: 1, variantId: 1, warehouseId: 1, batchNo: 1 },
  { unique: true }
);
retailerInventoryBatchSchema.index({ shopId: 1, status: 1, expiryDate: 1 });

export const RetailerInventoryBatch = mongoose.model<IRetailerInventoryBatch>(
  'RetailerInventoryBatch',
  retailerInventoryBatchSchema
);

export interface IRetailerStockReservation extends Document {
  reservationRef: string;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  warehouseId?: Types.ObjectId;
  batchId?: Types.ObjectId;
  batchNo?: string;
  orderId?: Types.ObjectId;
  orderNumber: string;
  qty: number;
  unitCostPaise?: number;
  status: 'active' | 'committed' | 'released';
  idempotencyKey: string;
  createdBy: Types.ObjectId;
  committedAt?: Date;
  releasedAt?: Date;
}

const retailerStockReservationSchema = new Schema<IRetailerStockReservation>(
  {
    reservationRef: { type: String, required: true, unique: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse' },
    batchId: { type: Schema.Types.ObjectId, ref: 'RetailerInventoryBatch', index: true },
    batchNo: String,
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: { type: String, required: true, index: true },
    qty: { type: Number, required: true, min: 1 },
    unitCostPaise: { type: Number, min: 0 },
    status: { type: String, enum: ['active', 'committed', 'released'], default: 'active', index: true },
    idempotencyKey: { type: String, required: true, unique: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    committedAt: Date,
    releasedAt: Date,
  },
  { timestamps: true }
);
retailerStockReservationSchema.index({ shopId: 1, orderNumber: 1, status: 1 });

export const RetailerStockReservation = mongoose.model<IRetailerStockReservation>(
  'RetailerStockReservation',
  retailerStockReservationSchema
);

export type RetailerStockInSource =
  | 'manual'
  | 'b2b_purchase'
  | 'customer_return'
  | 'transfer_in'
  | 'adjustment_increase'
  | 'opening_stock';

export type RetailerStockReceiptStatus =
  | 'draft'
  | 'pending'
  | 'partially_received'
  | 'received'
  | 'accepted'
  | 'rejected'
  | 'cancelled';

export interface IRetailerStockReceipt extends Document {
  receiptId: string;
  shopId: Types.ObjectId;
  sourceType: RetailerStockInSource;
  productId: Types.ObjectId;
  variantId?: string;
  variantLabel?: string;
  sku: string;
  quantityOrdered?: number;
  quantityReceived: number;
  quantityDamaged: number;
  quantityAccepted: number;
  unit: string;
  batchId?: Types.ObjectId;
  batchNo: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  purchasePricePaise?: number;
  supplierName?: string;
  wholesalerId?: Types.ObjectId;
  invoiceNumber?: string;
  purchaseReference?: string;
  grnNumber?: string;
  warehouseId: Types.ObjectId;
  warehouseName?: string;
  status: RetailerStockReceiptStatus;
  notes?: string;
  documentUrl?: string;
  idempotencyKey?: string;
  receivedBy: Types.ObjectId;
  receivedByName?: string;
  receivedAt: Date;
  acceptedBy?: Types.ObjectId;
  acceptedAt?: Date;
  rejectionReason?: string;
}

const retailerStockReceiptSchema = new Schema<IRetailerStockReceipt>(
  {
    receiptId: { type: String, required: true, unique: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    sourceType: {
      type: String,
      enum: ['manual', 'b2b_purchase', 'customer_return', 'transfer_in', 'adjustment_increase', 'opening_stock'],
      required: true,
      index: true,
    },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    variantLabel: String,
    sku: { type: String, required: true },
    quantityOrdered: { type: Number, min: 0 },
    quantityReceived: { type: Number, required: true, min: 1 },
    quantityDamaged: { type: Number, default: 0, min: 0 },
    quantityAccepted: { type: Number, required: true, min: 0 },
    unit: { type: String, default: 'pack' },
    batchId: { type: Schema.Types.ObjectId, ref: 'RetailerInventoryBatch' },
    batchNo: { type: String, required: true, uppercase: true, trim: true },
    manufacturingDate: Date,
    expiryDate: Date,
    purchasePricePaise: { type: Number, min: 0 },
    supplierName: String,
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler' },
    invoiceNumber: String,
    purchaseReference: String,
    grnNumber: String,
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    warehouseName: String,
    status: {
      type: String,
      enum: ['draft', 'pending', 'partially_received', 'received', 'accepted', 'rejected', 'cancelled'],
      default: 'accepted',
      index: true,
    },
    notes: String,
    documentUrl: String,
    idempotencyKey: { type: String, sparse: true },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    receivedByName: String,
    receivedAt: { type: Date, default: Date.now, index: true },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    acceptedAt: Date,
    rejectionReason: String,
  },
  { timestamps: true }
);
retailerStockReceiptSchema.index({ shopId: 1, receivedAt: -1 });
retailerStockReceiptSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const RetailerStockReceipt = mongoose.model<IRetailerStockReceipt>(
  'RetailerStockReceipt',
  retailerStockReceiptSchema
);

export type RetailerStockOutSource =
  | 'b2c_sale'
  | 'b2b_issue'
  | 'damaged'
  | 'expired'
  | 'manual_adjustment'
  | 'transfer_out'
  | 'supplier_return'
  | 'other';

export interface IRetailerStockOut extends Document {
  stockOutId: string;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  variantLabel?: string;
  sku: string;
  warehouseId: Types.ObjectId;
  warehouseName?: string;
  batchId?: Types.ObjectId;
  batchNo?: string;
  quantity: number;
  unit: string;
  sourceType: RetailerStockOutSource;
  reason: string;
  referenceOrderId?: Types.ObjectId;
  referenceId?: string;
  status: 'confirmed' | 'reversed';
  idempotencyKey?: string;
  processedBy: Types.ObjectId;
  processedByName?: string;
  processedAt: Date;
}

const retailerStockOutSchema = new Schema<IRetailerStockOut>(
  {
    stockOutId: { type: String, required: true, unique: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    variantLabel: String,
    sku: { type: String, required: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    warehouseName: String,
    batchId: { type: Schema.Types.ObjectId, ref: 'RetailerInventoryBatch' },
    batchNo: String,
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'pack' },
    sourceType: {
      type: String,
      enum: ['b2c_sale', 'b2b_issue', 'damaged', 'expired', 'manual_adjustment', 'transfer_out', 'supplier_return', 'other'],
      required: true,
      index: true,
    },
    reason: { type: String, required: true, trim: true },
    referenceOrderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    referenceId: { type: String, index: true },
    status: { type: String, enum: ['confirmed', 'reversed'], default: 'confirmed' },
    idempotencyKey: { type: String, sparse: true },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    processedByName: String,
    processedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);
retailerStockOutSchema.index({ shopId: 1, processedAt: -1 });
retailerStockOutSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const RetailerStockOut = mongoose.model<IRetailerStockOut>(
  'RetailerStockOut',
  retailerStockOutSchema
);

export type RetailerAdjustmentType =
  | 'increase'
  | 'decrease'
  | 'damaged'
  | 'expired'
  | 'missing'
  | 'physical_count'
  | 'data_correction';

export interface IRetailerStockAdjustment extends Document {
  adjustmentId: string;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: string;
  variantLabel?: string;
  warehouseId: Types.ObjectId;
  warehouseName?: string;
  batchId?: Types.ObjectId;
  batchNo?: string;
  adjustmentType: RetailerAdjustmentType;
  currentRecordedStock: number;
  physicallyCountedStock: number;
  differenceQty: number;
  reason: string;
  documentUrl?: string;
  requiresApproval: boolean;
  status: 'pending_approval' | 'approved' | 'rejected' | 'completed';
  requestedBy: Types.ObjectId;
  requestedByName?: string;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  rejectionReason?: string;
  idempotencyKey?: string;
}

const retailerStockAdjustmentSchema = new Schema<IRetailerStockAdjustment>(
  {
    adjustmentId: { type: String, required: true, unique: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    variantLabel: String,
    warehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    warehouseName: String,
    batchId: { type: Schema.Types.ObjectId, ref: 'RetailerInventoryBatch' },
    batchNo: String,
    adjustmentType: {
      type: String,
      enum: ['increase', 'decrease', 'damaged', 'expired', 'missing', 'physical_count', 'data_correction'],
      required: true,
    },
    currentRecordedStock: { type: Number, required: true, min: 0 },
    physicallyCountedStock: { type: Number, required: true, min: 0 },
    differenceQty: { type: Number, required: true },
    reason: { type: String, required: true, trim: true },
    documentUrl: String,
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
    approvedByName: String,
    approvedAt: Date,
    rejectionReason: String,
    idempotencyKey: { type: String, sparse: true },
  },
  { timestamps: true }
);
retailerStockAdjustmentSchema.index({ shopId: 1, createdAt: -1 });
retailerStockAdjustmentSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const RetailerStockAdjustment = mongoose.model<IRetailerStockAdjustment>(
  'RetailerStockAdjustment',
  retailerStockAdjustmentSchema
);

export type RetailerTransferStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'dispatched'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export interface IRetailerStockTransfer extends Document {
  transferId: string;
  shopId: Types.ObjectId;
  sourceWarehouseId: Types.ObjectId;
  sourceWarehouseName?: string;
  destinationWarehouseId: Types.ObjectId;
  destinationWarehouseName?: string;
  productId: Types.ObjectId;
  variantId?: string;
  batchId?: Types.ObjectId;
  batchNo?: string;
  expiryDate?: Date;
  purchasePricePaise?: number;
  requestedQty: number;
  approvedQty: number;
  dispatchedQty: number;
  receivedQty: number;
  damagedQty: number;
  inTransitQty: number;
  discrepancyQty: number;
  status: RetailerTransferStatus;
  transferDate: Date;
  dispatchedAt?: Date;
  receivedAt?: Date;
  notes?: string;
  discrepancyNotes?: string;
  documentUrl?: string;
  idempotencyKey?: string;
  requestedBy: Types.ObjectId;
  requestedByName?: string;
  approvedBy?: Types.ObjectId;
  dispatchedBy?: Types.ObjectId;
  receivedBy?: Types.ObjectId;
}

const retailerStockTransferSchema = new Schema<IRetailerStockTransfer>(
  {
    transferId: { type: String, required: true, unique: true, trim: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    sourceWarehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    sourceWarehouseName: String,
    destinationWarehouseId: { type: Schema.Types.ObjectId, ref: 'RetailerWarehouse', required: true, index: true },
    destinationWarehouseName: String,
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: String, default: '' },
    batchId: { type: Schema.Types.ObjectId, ref: 'RetailerInventoryBatch' },
    batchNo: String,
    expiryDate: Date,
    purchasePricePaise: Number,
    requestedQty: { type: Number, required: true, min: 1 },
    approvedQty: { type: Number, default: 0, min: 0 },
    dispatchedQty: { type: Number, default: 0, min: 0 },
    receivedQty: { type: Number, default: 0, min: 0 },
    damagedQty: { type: Number, default: 0, min: 0 },
    inTransitQty: { type: Number, default: 0, min: 0 },
    discrepancyQty: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: [
        'draft',
        'pending_approval',
        'approved',
        'rejected',
        'dispatched',
        'in_transit',
        'partially_received',
        'received',
        'cancelled',
      ],
      default: 'pending_approval',
      index: true,
    },
    transferDate: { type: Date, default: Date.now },
    dispatchedAt: Date,
    receivedAt: Date,
    notes: String,
    discrepancyNotes: String,
    documentUrl: String,
    idempotencyKey: { type: String, sparse: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: String,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    dispatchedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
retailerStockTransferSchema.index({ shopId: 1, status: 1, createdAt: -1 });
retailerStockTransferSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const RetailerStockTransfer = mongoose.model<IRetailerStockTransfer>(
  'RetailerStockTransfer',
  retailerStockTransferSchema
);

export interface IRetailerInventorySettings extends Document {
  shopId: Types.ObjectId;
  defaultLowStockThreshold: number;
  expiryAlertWindowsDays: number[];
  requireReceiptApproval: boolean;
  requireAdjustmentApprovalThreshold: number;
  requireTransferApproval: boolean;
  allowNegativeStock: boolean;
  blockExpiredBatchSale: boolean;
  allocationPolicy: 'fefo' | 'fifo';
  valuationMethod: 'weighted_average' | 'fifo';
  autoMarkOutOfStock: boolean;
  timezone: string;
}

const retailerInventorySettingsSchema = new Schema<IRetailerInventorySettings>(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true },
    defaultLowStockThreshold: { type: Number, default: 10, min: 0 },
    expiryAlertWindowsDays: { type: [Number], default: [3, 7, 15, 30] },
    requireReceiptApproval: { type: Boolean, default: false },
    requireAdjustmentApprovalThreshold: { type: Number, default: 100, min: 0 },
    requireTransferApproval: { type: Boolean, default: false },
    allowNegativeStock: { type: Boolean, default: false },
    blockExpiredBatchSale: { type: Boolean, default: true },
    allocationPolicy: { type: String, enum: ['fefo', 'fifo'], default: 'fefo' },
    valuationMethod: { type: String, enum: ['weighted_average', 'fifo'], default: 'weighted_average' },
    autoMarkOutOfStock: { type: Boolean, default: true },
    timezone: { type: String, default: 'Asia/Kolkata' },
  },
  { timestamps: true }
);

export const RetailerInventorySettings = mongoose.model<IRetailerInventorySettings>(
  'RetailerInventorySettings',
  retailerInventorySettingsSchema
);
