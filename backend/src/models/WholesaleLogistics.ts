import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IWholesalerLogisticsSettings extends Document {
  wholesalerId: Types.ObjectId;
  defaultWarehouseId?: Types.ObjectId;
  enabledMethods: Array<'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup'>;
  deliveryPartners?: string[];
  serviceablePincodes: string[];
  deliveryRadiusKm?: number;
  deliveryWorkingDays?: string[];
  minOrderPaise?: number;
  defaultDeliveryChargePaise?: number;
  freeDeliveryAbovePaise?: number;
  dispatchCutoffHour: number;
  estimatedDaysDefault: number;
  requireProofOfDelivery: boolean;
  requireOtpConfirmation: boolean;
  allowPartialDelivery: boolean;
  maxFailedAttempts: number;
  chargePolicy: 'first_dispatch' | 'pro_rata_partial' | 'every_dispatch';
  updatedBy?: Types.ObjectId;
}

const wholesalerLogisticsSettingsSchema = new Schema<IWholesalerLogisticsSettings>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true },
    defaultWarehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
    enabledMethods: {
      type: [String],
      enum: ['wholesaler_delivery', 'third_party_transport', 'buyer_pickup'],
      default: ['wholesaler_delivery', 'third_party_transport', 'buyer_pickup'],
    },
    deliveryPartners: { type: [String], default: ['Own Fleet'] },
    serviceablePincodes: { type: [String], default: [] },
    deliveryRadiusKm: { type: Number, default: 25, min: 1, max: 2000 },
    deliveryWorkingDays: { type: [String], default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
    minOrderPaise: { type: Number, default: 250000, min: 0 },
    defaultDeliveryChargePaise: { type: Number, default: 0, min: 0 },
    freeDeliveryAbovePaise: { type: Number, default: 1500000, min: 0 },
    dispatchCutoffHour: { type: Number, default: 17, min: 0, max: 23 },
    estimatedDaysDefault: { type: Number, default: 2, min: 1, max: 30 },
    requireProofOfDelivery: { type: Boolean, default: true },
    requireOtpConfirmation: { type: Boolean, default: false },
    allowPartialDelivery: { type: Boolean, default: true },
    maxFailedAttempts: { type: Number, default: 3, min: 1, max: 10 },
    chargePolicy: {
      type: String,
      enum: ['first_dispatch', 'pro_rata_partial', 'every_dispatch'],
      default: 'first_dispatch',
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const WholesalerLogisticsSettings = mongoose.model<IWholesalerLogisticsSettings>(
  'WholesalerLogisticsSettings',
  wholesalerLogisticsSettingsSchema
);

export interface IDeliveryChargeRule extends Document {
  wholesalerId: Types.ObjectId;
  ruleName: string;
  ruleType: 'fixed' | 'distance' | 'weight' | 'order_value' | 'pincode' | 'warehouse' | 'retailer' | 'special';
  priority: number;
  baseChargePaise: number;
  perKmPaise: number;
  perKgPaise: number;
  minOrderPaise: number;
  freeAbovePaise: number;
  pincode?: string;
  warehouseId?: Types.ObjectId;
  buyerId?: Types.ObjectId;
  isActive: boolean;
}

const deliveryChargeRuleSchema = new Schema<IDeliveryChargeRule>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    ruleName: { type: String, required: true, trim: true },
    ruleType: {
      type: String,
      enum: ['fixed', 'distance', 'weight', 'order_value', 'pincode', 'warehouse', 'retailer', 'special'],
      required: true,
    },
    priority: { type: Number, default: 10 },
    baseChargePaise: { type: Number, default: 0, min: 0 },
    perKmPaise: { type: Number, default: 0, min: 0 },
    perKgPaise: { type: Number, default: 0, min: 0 },
    minOrderPaise: { type: Number, default: 0, min: 0 },
    freeAbovePaise: { type: Number, default: 0, min: 0 },
    pincode: { type: String, trim: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User' },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const DeliveryChargeRule = mongoose.model<IDeliveryChargeRule>('DeliveryChargeRule', deliveryChargeRuleSchema);

export interface IWholesaleDispatch extends Document {
  dispatchId: string;
  idempotencyKey?: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  warehouseId?: Types.ObjectId;
  warehouseName?: string;
  deliveryPartnerId?: Types.ObjectId;
  deliveryRef?: string;
  challanId?: Types.ObjectId;
  challanNumber?: string;
  invoiceId?: Types.ObjectId;
  invoiceNumber?: string;
  transportType: 'own_fleet' | 'delivery_partner' | 'third_party_courier' | 'buyer_pickup';
  transportProvider?: string;
  vehicleType?: string;
  vehicleNumber?: string;
  driverName?: string;
  driverContact?: string;
  lrNumber?: string;
  trackingId?: string;
  trackingSource: 'internal' | 'delivery_partner_app' | 'external_provider';
  status:
    | 'ready_for_dispatch'
    | 'assigned'
    | 'dispatch_verified'
    | 'dispatched'
    | 'picked_up'
    | 'in_transit'
    | 'reached_hub'
    | 'out_for_delivery'
    | 'delivery_attempted'
    | 'delivered'
    | 'partially_delivered'
    | 'failed'
    | 'returned_to_warehouse';
  packageCount: number;
  totalWeightKg: number;
  deliveryChargePaise: number;
  chargeBreakdown?: Record<string, unknown>;
  expectedDeliveryAt?: Date;
  dispatchedAt?: Date;
  deliveredAt?: Date;
  items: Array<{
    productId: Types.ObjectId;
    name: string;
    sku?: string;
    batchNo?: string;
    orderedQty: number;
    allocatedQty: number;
    dispatchedQty: number;
    deliveredQty: number;
  }>;
  trackingEvents: Array<{
    eventId: string;
    eventType: string;
    timestamp: Date;
    location?: string;
    updatedBy?: Types.ObjectId;
    updatedByName?: string;
    remarks?: string;
    source: string;
  }>;
  deliveryConfirmation?: {
    confirmedByRole: string;
    confirmedByName: string;
    confirmedAt: Date;
    receiverName: string;
    receiverContact?: string;
    otpVerified: boolean;
    receivedQtyTotal: number;
    remarks?: string;
  };
  proofs: Array<{
    proofId: string;
    documentType: 'photo' | 'signature' | 'acknowledgement' | 'otp' | 'other';
    fileUrl: string;
    mimeType: string;
    sizeBytes: number;
    uploadedBy: Types.ObjectId;
    uploadedByName?: string;
    uploadedAt: Date;
    verificationStatus: 'uploaded' | 'verified' | 'rejected';
  }>;
  exceptions: Array<{
    exceptionId: string;
    reason: string;
    reportedBy: Types.ObjectId;
    reportedByName?: string;
    timestamp: Date;
    remarks?: string;
    evidenceUrl?: string;
    resolutionAction?: string;
    resolvedAt?: Date;
  }>;
}

const wholesaleDispatchSchema = new Schema<IWholesaleDispatch>(
  {
    dispatchId: { type: String, required: true, unique: true, trim: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse', index: true },
    warehouseName: String,
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner', index: true },
    deliveryRef: String,
    challanId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice' },
    challanNumber: String,
    invoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice' },
    invoiceNumber: String,
    transportType: {
      type: String,
      enum: ['own_fleet', 'delivery_partner', 'third_party_courier', 'buyer_pickup'],
      default: 'own_fleet',
    },
    transportProvider: String,
    vehicleType: String,
    vehicleNumber: String,
    driverName: String,
    driverContact: String,
    lrNumber: String,
    trackingId: { type: String, index: true },
    trackingSource: {
      type: String,
      enum: ['internal', 'delivery_partner_app', 'external_provider'],
      default: 'internal',
    },
    status: {
      type: String,
      enum: [
        'ready_for_dispatch',
        'assigned',
        'dispatch_verified',
        'dispatched',
        'picked_up',
        'in_transit',
        'reached_hub',
        'out_for_delivery',
        'delivery_attempted',
        'delivered',
        'partially_delivered',
        'failed',
        'returned_to_warehouse',
      ],
      default: 'ready_for_dispatch',
      index: true,
    },
    packageCount: { type: Number, default: 1, min: 1 },
    totalWeightKg: { type: Number, default: 0, min: 0 },
    deliveryChargePaise: { type: Number, default: 0, min: 0 },
    chargeBreakdown: Schema.Types.Mixed,
    expectedDeliveryAt: Date,
    dispatchedAt: Date,
    deliveredAt: Date,
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        name: String,
        sku: String,
        batchNo: String,
        orderedQty: { type: Number, default: 0 },
        allocatedQty: { type: Number, default: 0 },
        dispatchedQty: { type: Number, default: 0 },
        deliveredQty: { type: Number, default: 0 },
      },
    ],
    trackingEvents: [
      {
        eventId: String,
        eventType: String,
        timestamp: { type: Date, default: Date.now },
        location: String,
        updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        updatedByName: String,
        remarks: String,
        source: { type: String, default: 'internal' },
      },
    ],
    deliveryConfirmation: {
      confirmedByRole: String,
      confirmedByName: String,
      confirmedAt: Date,
      receiverName: String,
      receiverContact: String,
      otpVerified: Boolean,
      receivedQtyTotal: Number,
      remarks: String,
    },
    proofs: {
      type: [
        {
          proofId: String,
          documentType: { type: String, enum: ['photo', 'signature', 'acknowledgement', 'otp', 'other'] },
          fileUrl: String,
          mimeType: String,
          sizeBytes: Number,
          uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          uploadedByName: String,
          uploadedAt: { type: Date, default: Date.now },
          verificationStatus: { type: String, enum: ['uploaded', 'verified', 'rejected'], default: 'uploaded' },
        },
      ],
      default: [],
    },
    exceptions: {
      type: [
        {
          exceptionId: String,
          reason: String,
          reportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          reportedByName: String,
          timestamp: { type: Date, default: Date.now },
          remarks: String,
          evidenceUrl: String,
          resolutionAction: String,
          resolvedAt: Date,
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);
wholesaleDispatchSchema.index({ wholesalerId: 1, status: 1, createdAt: -1 });
wholesaleDispatchSchema.index({ wholesalerId: 1, orderId: 1, createdAt: -1 });

export const WholesaleDispatch = mongoose.model<IWholesaleDispatch>('WholesaleDispatch', wholesaleDispatchSchema);
