import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICart extends Document {
  userId: Types.ObjectId;
  mode: 'b2c' | 'b2b';
  selectedShopId?: Types.ObjectId | null;
  items: {
    productId: Types.ObjectId;
    sellerType: 'shop' | 'wholesaler';
    sellerId: Types.ObjectId;
    variantId?: string;
    selectedUnit?: string;
    priceSnapshotPaise?: number;
    quantity: number;
    addedAt: Date;
  }[];
  couponCode?: string;
  loyaltyPointsToRedeem?: number;
  checkoutDraft?: {
    addressId?: Types.ObjectId | null;
    selectedShopId?: Types.ObjectId | null;
    fulfillmentType?: string;
    deliverySlotKey?: string;
    deliverySlotDate?: string;
    slotReservationId?: Types.ObjectId | null;
    deliveryInstructions?: string;
    substitutionPreference?: string;
    paymentMode?: string;
    updatedAt?: Date;
  };
}

const cartSchema = new Schema<ICart>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    mode: { type: String, enum: ['b2c', 'b2b'], default: 'b2c' },
    selectedShopId: { type: Schema.Types.ObjectId, ref: 'Shop', default: null },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
        sellerId: { type: Schema.Types.ObjectId, required: true },
        variantId: { type: String, trim: true },
        selectedUnit: { type: String, trim: true },
        priceSnapshotPaise: { type: Number, min: 0 },
        quantity: { type: Number, required: true, min: 1 },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    couponCode: String,
    loyaltyPointsToRedeem: { type: Number, default: 0 },
    checkoutDraft: {
      addressId: { type: Schema.Types.ObjectId, ref: 'Address', default: null },
      selectedShopId: { type: Schema.Types.ObjectId, ref: 'Shop', default: null },
      fulfillmentType: String,
      deliverySlotKey: String,
      deliverySlotDate: String,
      slotReservationId: { type: Schema.Types.ObjectId, default: null },
      deliveryInstructions: String,
      substitutionPreference: String,
      paymentMode: String,
      updatedAt: Date,
    },
  },
  { timestamps: true }
);
cartSchema.index({ userId: 1, mode: 1 }, { unique: true });

export const Cart = mongoose.model<ICart>('Cart', cartSchema);

export const ORDER_STATUSES = [
  'pending',
  'pending_acceptance',
  'awaiting_retailer_confirmation',
  'accepted',
  'rejected',
  'confirmed',
  'processing',
  'packed',
  'ready_for_pickup',
  'ready_for_dispatch',
  'dispatched',
  'out_for_delivery',
  'partially_delivered',
  'partially_received',
  'delivered',
  'received',
  'cancelled',
  'return_requested',
  'refund_requested',
  'refunded',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface IOrder extends Document {
  orderNumber: string;
  orderType: 'b2c' | 'b2b';
  buyerId: Types.ObjectId;
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  items: {
    productId: Types.ObjectId;
    masterProductId?: Types.ObjectId;
    name: string;
    sku: string;
    brand?: string;
    categoryName?: string;
    unit: string;
    packSize: string;
    imageUrl?: string;
    quantity: number;
    variantId?: string;
    warehouseId?: Types.ObjectId;
    batchNo?: string;
    batchAllocations?: Array<{
      batchId?: Types.ObjectId;
      batchNo: string;
      warehouseId?: Types.ObjectId;
      qty: number;
      expiryDate?: Date;
      unitCostPaise?: number;
    }>;
    acceptedQty?: number;
    pickedQty?: number;
    packedQty?: number;
    dispatchedQty?: number;
    deliveredQty?: number;
    returnedQty?: number;
    cancelledQty?: number;
    mrpPaise?: number;
    unitPricePaise: number;
    discountPaise?: number;
    gstBps: number;
    taxPaise: number;
    cgstPaise?: number;
    sgstPaise?: number;
    igstPaise?: number;
    commissionPaise?: number;
    lineTotalPaise: number;
    appliedPricingTier?: string;
    pricingSnapshot?: {
      pricingRuleId?: string;
      pricingType?: string;
      variantId?: string;
      baseUnitPricePaise?: number;
      finalUnitPricePaise?: number;
      slabLabel?: string;
      contractRef?: string;
      promotionRef?: string;
      discountPaise?: number;
      effectiveFrom?: Date;
      effectiveTo?: Date;
    };
    itemRemarks?: string;
  }[];
  status: OrderStatus;
  statusHistory: {
    previousStatus?: string;
    status: OrderStatus;
    timestamp: Date;
    updatedBy: Types.ObjectId;
    actorName?: string;
    actorRole?: string;
    note?: string;
  }[];
  paymentMode: 'upi' | 'card' | 'netbanking' | 'gateway' | 'cash' | 'shopkeeper_credit' | 'supplier_credit' | 'lender_financing';
  paymentStatus: 'pending' | 'authorized' | 'paid' | 'failed' | 'refund_pending' | 'refunded';
  fulfillmentType: 'shop_delivery' | 'platform_delivery' | 'store_pickup' | 'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup';
  deliveryAddress: {
    label?: string;
    addressType?: string;
    recipientName: string;
    mobile: string;
    line1: string;
    landmark?: string;
    pincode: string;
    city: string;
    state: string;
  };
  deliveryZoneSnapshot?: {
    zoneCode?: string;
    zoneName?: string;
    deliveryChargePaise?: number;
    estimatedDeliveryMins?: number;
  };
  substitutionPreference: 'accept_similar' | 'contact_before_replace' | 'cancel_item';
  deliverySlot?: string;
  deliverySlotDate?: string;
  deliverySlotWindow?: string;
  slotReservationId?: Types.ObjectId;
  deliveryInstructions?: string;
  codFeePaise?: number;
  creditTransactionRef?: string;
  lenderApplicationId?: Types.ObjectId;
  lenderFacilityId?: Types.ObjectId;
  lenderUtilizationRef?: string;
  couponCode?: string;
  appliedDiscountRules?: {
    ruleId: Types.ObjectId;
    code: string;
    name: string;
    discountPaise: number;
  }[];
  flashSaleDiscountPaise?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountPaise?: number;
  b2bPromotions?: {
    originalSubtotalPaise: number;
    productDiscountPaise: number;
    bulkDiscountPaise: number;
    categoryDiscountPaise: number;
    retailerOfferDiscountPaise: number;
    flashSaleDiscountPaise: number;
    couponDiscountPaise: number;
    couponCode?: string;
    appliedPromotions: {
      kind: string;
      id: string;
      code: string;
      name: string;
      discountPaise: number;
    }[];
  };
  totalMrpPaise?: number;
  productDiscountPaise?: number;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  includedTaxPaise?: number;
  otherChargesPaise?: number;
  deliveryFeePaise: number;
  platformFeePaise: number;
  sellerPayablePaise: number;
  totalPaise: number;
  sellerName?: string;
  idempotencyKey?: string;
  rejectionReason?: string;
  cancellationReason?: string;
  dispatchDocs?: { name: string; url: string; uploadedAt: Date }[];
  invoiceNumber?: string;
  invoiceGeneratedAt?: Date;
  pendingModification?: {
    proposedItems: { productId: Types.ObjectId; quantity: number; unitPricePaise: number }[];
    reason: string;
    proposedBy?: Types.ObjectId;
    proposedAt: Date;
    buyerApproved?: boolean;
  };
  goodsReceipt?: {
    confirmedAt?: Date;
    shortQtyNotes?: string;
    damagedNotes?: string;
    claimStatus?: 'none' | 'reported' | 'replacement_approved' | 'refund_approved' | 'resolved';
  };
  orderSource?: 'web' | 'mobile_web' | 'customer_app' | 'admin';
  expectedDeliveryAt?: Date;
  adminNotes?: {
    note: string;
    authorId?: Types.ObjectId;
    authorName?: string;
    createdAt: Date;
  }[];
  cancellation?: {
    requestedBy?: 'customer' | 'retailer' | 'wholesaler' | 'admin';
    requestedById?: Types.ObjectId;
    requestedByName?: string;
    reason?: string;
    statusAtRequest?: string;
    approvalStatus?: 'none' | 'pending' | 'approved' | 'rejected';
    requestedAt?: Date;
    reviewedBy?: Types.ObjectId;
    reviewedAt?: Date;
    reviewNotes?: string;
    stockRestored?: boolean;
  };
  returnStatus?:
    | 'none'
    | 'requested'
    | 'under_review'
    | 'approved'
    | 'rejected'
    | 'pickup_scheduled'
    | 'received'
    | 'inspection_pending'
    | 'accepted'
    | 'partially_accepted'
    | 'rejected_after_inspection'
    | 'refund_pending'
    | 'refunded'
    | 'closed'
    | 'completed';
  stockStatus?: 'unreserved' | 'reserved' | 'committed' | 'released';
  acceptedAt?: Date;
  acceptedBy?: Types.ObjectId;
  rejectedAt?: Date;
  rejectedBy?: Types.ObjectId;
  packedAt?: Date;
  dispatchedAt?: Date;
  deliveredAt?: Date;
  codCollectedPaise?: number;
  codCollectedAt?: Date;
  codCollectedBy?: Types.ObjectId;
  packingDetails?: {
    packageCount?: number;
    packagingType?: string;
    weightKg?: number;
    dimensionsCm?: string;
    packagingNotes?: string;
    itemChecks?: { productId: Types.ObjectId; verifiedQty: number }[];
    packedAt?: Date;
    packedBy?: Types.ObjectId;
    packedByName?: string;
  };
  pickupVerification?: {
    pickupCode?: string;
    codeGeneratedAt?: Date;
    verifiedAt?: Date;
    verifiedBy?: Types.ObjectId;
    collectorName?: string;
    collectorMobile?: string;
  };
  deliveryVerification?: {
    otpCode?: string;
    otpVerified?: boolean;
    proofUrl?: string;
    deliveryPartnerId?: Types.ObjectId;
    deliveryPartnerName?: string;
    recipientName?: string;
    deliveredAt?: Date;
    notes?: string;
  };
  b2bFulfillment?: {
    poNumber?: string;
    expectedDispatchAt?: Date;
    acceptanceDeadlineAt?: Date;
    expectedPackingAt?: Date;
    acceptedAt?: Date;
    acceptedBy?: Types.ObjectId;
    wholesalerRemarks?: string;
    hasPartialAcceptance?: boolean;
    isInterState?: boolean;
    cgstPaise?: number;
    sgstPaise?: number;
    igstPaise?: number;
    additionalChargesPaise?: number;
    additionalChargesNote?: string;
    packing?: {
      packageCount?: number;
      totalWeightKg?: number;
      dimensionsCm?: string;
      packagingNotes?: string;
      packedAt?: Date;
      packedConfirmedBy?: Types.ObjectId;
    };
    dispatch?: {
      dispatchId?: string;
      dispatchedAt?: Date;
      shippingProvider?: string;
      transportName?: string;
      trackingNumber?: string;
      vehicleNumber?: string;
      packageSummary?: string;
      dispatchStatus?: string;
    };
    dispatches?: {
      dispatchId: string;
      dispatchedAt: Date;
      shippingProvider?: string;
      trackingNumber?: string;
      items?: { productId: Types.ObjectId; quantity: number }[];
      status: 'dispatched' | 'partially_delivered' | 'delivered';
      notes?: string;
    }[];
    deliveryConfirmation?: {
      deliveredAt?: Date;
      recipientName?: string;
      proofUrl?: string;
      otpVerified?: boolean;
      notes?: string;
      isPartial?: boolean;
    };
    picking?: {
      assignedStaffId?: Types.ObjectId;
      assignedStaffName?: string;
      warehouseId?: Types.ObjectId;
      warehouseName?: string;
      startedAt?: Date;
      completedAt?: Date;
      notes?: string;
      lines?: { productId: Types.ObjectId; warehouseId?: Types.ObjectId; batchNo?: string; pickedQty: number }[];
    };
    negotiationHistory?: {
      action: 'proposed' | 'confirmed' | 'rejected' | 'counter_proposed';
      reason: string;
      proposedDeliveryAt?: Date;
      proposedItems?: { productId: Types.ObjectId; quantity: number; unitPricePaise: number }[];
      actorId?: Types.ObjectId;
      actorRole?: string;
      timestamp: Date;
    }[];
    stockReservations?: {
      productId: Types.ObjectId;
      variantId?: string;
      warehouseId?: Types.ObjectId;
      batchNo?: string;
      reservedQty: number;
      reservedAt: Date;
      expiresAt?: Date;
      status: 'reserved' | 'committed' | 'released' | 'expired';
    }[];
    discrepancies?: {
      discrepancyId: string;
      productId: Types.ObjectId;
      productName?: string;
      expectedQty: number;
      actualQty: number;
      discrepancyQty: number;
      type: 'short_qty' | 'excess_qty' | 'damaged' | 'wrong_product' | 'expired' | 'missing' | 'incorrect_batch';
      evidenceUrls?: string[];
      remarks?: string;
      reportedBy: Types.ObjectId;
      reportedByRole?: string;
      status: 'reported' | 'under_review' | 'evidence_requested' | 'accepted_replacement' | 'accepted_credit' | 'accepted_refund' | 'rejected';
      resolutionNotes?: string;
      resolvedBy?: Types.ObjectId;
      resolvedAt?: Date;
      createdAt: Date;
    }[];
    orderDocuments?: {
      docId: string;
      name: string;
      docType: string;
      url: string;
      uploadedBy?: Types.ObjectId;
      createdAt: Date;
    }[];
    closedAt?: Date;
    closedBy?: Types.ObjectId;
  };
  createdAt?: Date;
  updatedAt?: Date;
}

const orderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true },
    orderType: { type: String, enum: ['b2c', 'b2b'], required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        masterProductId: { type: Schema.Types.ObjectId, ref: 'MasterProduct' },
        name: String,
        sku: String,
        brand: String,
        categoryName: String,
        unit: String,
        packSize: String,
        imageUrl: String,
        quantity: { type: Number, required: true, min: 1 },
        variantId: String,
        warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
        batchNo: String,
        batchAllocations: [
          {
            batchId: Schema.Types.ObjectId,
            batchNo: String,
            warehouseId: Schema.Types.ObjectId,
            qty: Number,
            expiryDate: Date,
            unitCostPaise: Number,
          },
        ],
        acceptedQty: Number,
        pickedQty: Number,
        packedQty: Number,
        dispatchedQty: Number,
        deliveredQty: Number,
        returnedQty: Number,
        cancelledQty: Number,
        mrpPaise: { type: Number, default: 0 },
        unitPricePaise: { type: Number, required: true },
        discountPaise: { type: Number, default: 0 },
        gstBps: { type: Number, default: 0 },
        taxPaise: { type: Number, default: 0 },
        cgstPaise: { type: Number, default: 0 },
        sgstPaise: { type: Number, default: 0 },
        igstPaise: { type: Number, default: 0 },
        commissionPaise: { type: Number, default: 0 },
        lineTotalPaise: { type: Number, required: true },
        appliedPricingTier: String,
        pricingSnapshot: { type: Schema.Types.Mixed },
        itemRemarks: String,
      },
    ],
    status: { type: String, enum: ORDER_STATUSES, default: 'pending', index: true },
    statusHistory: [
      {
        previousStatus: String,
        status: { type: String, enum: ORDER_STATUSES, required: true },
        timestamp: { type: Date, default: Date.now },
        updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        actorRole: String,
        note: String,
      },
    ],
    paymentMode: {
      type: String,
      enum: ['upi', 'card', 'netbanking', 'gateway', 'cash', 'shopkeeper_credit', 'supplier_credit', 'lender_financing'],
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'authorized', 'paid', 'failed', 'refund_pending', 'refunded'],
      default: 'pending',
      index: true,
    },
    fulfillmentType: {
      type: String,
      enum: ['shop_delivery', 'platform_delivery', 'store_pickup', 'wholesaler_delivery', 'third_party_transport', 'buyer_pickup'],
      default: 'shop_delivery',
    },
    deliveryAddress: {
      label: String,
      addressType: String,
      recipientName: String,
      mobile: String,
      line1: String,
      landmark: String,
      pincode: String,
      city: String,
      state: String,
    },
    deliveryZoneSnapshot: {
      zoneCode: String,
      zoneName: String,
      deliveryChargePaise: Number,
      estimatedDeliveryMins: Number,
    },
    substitutionPreference: {
      type: String,
      enum: ['accept_similar', 'contact_before_replace', 'cancel_item'],
      default: 'contact_before_replace',
    },
    deliverySlot: String,
    deliverySlotDate: String,
    deliverySlotWindow: String,
    slotReservationId: { type: Schema.Types.ObjectId, ref: 'DeliverySlotReservation' },
    deliveryInstructions: String,
    codFeePaise: { type: Number, default: 0 },
    creditTransactionRef: String,
    lenderApplicationId: { type: Schema.Types.ObjectId, ref: 'LenderApplication' },
    lenderFacilityId: { type: Schema.Types.ObjectId, ref: 'LenderFacility' },
    lenderUtilizationRef: String,
    couponCode: String,
    appliedDiscountRules: [
      {
        ruleId: { type: Schema.Types.ObjectId, ref: 'DiscountRule' },
        code: String,
        name: String,
        discountPaise: { type: Number, default: 0 },
      },
    ],
    flashSaleDiscountPaise: { type: Number, default: 0 },
    loyaltyPointsRedeemed: { type: Number, default: 0 },
    loyaltyDiscountPaise: { type: Number, default: 0 },
    b2bPromotions: {
      originalSubtotalPaise: { type: Number, default: 0 },
      productDiscountPaise: { type: Number, default: 0 },
      bulkDiscountPaise: { type: Number, default: 0 },
      categoryDiscountPaise: { type: Number, default: 0 },
      retailerOfferDiscountPaise: { type: Number, default: 0 },
      flashSaleDiscountPaise: { type: Number, default: 0 },
      couponDiscountPaise: { type: Number, default: 0 },
      couponCode: String,
      appliedPromotions: [
        {
          kind: String,
          id: String,
          code: String,
          name: String,
          discountPaise: Number,
        },
      ],
    },
    totalMrpPaise: { type: Number, default: 0 },
    productDiscountPaise: { type: Number, default: 0 },
    subtotalPaise: { type: Number, required: true },
    discountPaise: { type: Number, default: 0 },
    taxPaise: { type: Number, default: 0 },
    includedTaxPaise: { type: Number, default: 0 },
    otherChargesPaise: { type: Number, default: 0 },
    deliveryFeePaise: { type: Number, default: 0 },
    platformFeePaise: { type: Number, default: 0 },
    sellerPayablePaise: { type: Number, required: true },
    totalPaise: { type: Number, required: true },
    sellerName: String,
    idempotencyKey: { type: String, sparse: true, unique: true },
    rejectionReason: String,
    cancellationReason: String,
    dispatchDocs: [{ name: String, url: String, uploadedAt: Date }],
    invoiceNumber: { type: String, sparse: true },
    invoiceGeneratedAt: Date,
    pendingModification: {
      proposedItems: [{ productId: Schema.Types.ObjectId, quantity: Number, unitPricePaise: Number }],
      reason: String,
      proposedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      proposedAt: Date,
      buyerApproved: Boolean,
    },
    goodsReceipt: {
      confirmedAt: Date,
      shortQtyNotes: String,
      damagedNotes: String,
      claimStatus: {
        type: String,
        enum: ['none', 'reported', 'replacement_approved', 'refund_approved', 'resolved'],
        default: 'none',
      },
    },
    orderSource: { type: String, enum: ['web', 'mobile_web', 'customer_app', 'admin'], default: 'web' },
    expectedDeliveryAt: Date,
    adminNotes: [
      {
        note: { type: String, required: true },
        authorId: { type: Schema.Types.ObjectId, ref: 'User' },
        authorName: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    cancellation: {
      requestedBy: { type: String, enum: ['customer', 'retailer', 'wholesaler', 'admin'] },
      requestedById: { type: Schema.Types.ObjectId, ref: 'User' },
      requestedByName: String,
      reason: String,
      statusAtRequest: String,
      approvalStatus: { type: String, enum: ['none', 'pending', 'approved', 'rejected'], default: 'none' },
      requestedAt: Date,
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reviewedAt: Date,
      reviewNotes: String,
      stockRestored: { type: Boolean, default: false },
    },
    returnStatus: {
      type: String,
      enum: [
        'none',
        'requested',
        'under_review',
        'approved',
        'rejected',
        'pickup_scheduled',
        'received',
        'inspection_pending',
        'accepted',
        'partially_accepted',
        'rejected_after_inspection',
        'refund_pending',
        'refunded',
        'closed',
        'completed',
      ],
      default: 'none',
    },
    stockStatus: {
      type: String,
      enum: ['unreserved', 'reserved', 'committed', 'released'],
      default: 'reserved',
    },
    acceptedAt: Date,
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: Date,
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    packedAt: Date,
    dispatchedAt: Date,
    deliveredAt: Date,
    codCollectedPaise: { type: Number, default: 0 },
    codCollectedAt: Date,
    codCollectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    packingDetails: {
      packageCount: Number,
      packagingType: String,
      weightKg: Number,
      dimensionsCm: String,
      packagingNotes: String,
      itemChecks: [{ productId: { type: Schema.Types.ObjectId, ref: 'Product' }, verifiedQty: Number }],
      packedAt: Date,
      packedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      packedByName: String,
    },
    pickupVerification: {
      pickupCode: String,
      codeGeneratedAt: Date,
      verifiedAt: Date,
      verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      collectorName: String,
      collectorMobile: String,
    },
    deliveryVerification: {
      otpCode: String,
      otpVerified: { type: Boolean, default: false },
      proofUrl: String,
      deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner' },
      deliveryPartnerName: String,
      recipientName: String,
      deliveredAt: Date,
      notes: String,
    },
    b2bFulfillment: {
      poNumber: String,
      expectedDispatchAt: Date,
      acceptanceDeadlineAt: Date,
      expectedPackingAt: Date,
      acceptedAt: Date,
      acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      wholesalerRemarks: String,
      hasPartialAcceptance: { type: Boolean, default: false },
      isInterState: { type: Boolean, default: false },
      cgstPaise: { type: Number, default: 0 },
      sgstPaise: { type: Number, default: 0 },
      igstPaise: { type: Number, default: 0 },
      additionalChargesPaise: { type: Number, default: 0 },
      additionalChargesNote: String,
      packing: {
        packageCount: Number,
        totalWeightKg: Number,
        dimensionsCm: String,
        packagingType: String,
        packageIds: [String],
        damagedOrMissingNotes: String,
        packedByName: String,
        packagingNotes: String,
        packedAt: Date,
        packedConfirmedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      },
      dispatch: {
        dispatchId: String,
        dispatchedAt: Date,
        shippingProvider: String,
        transportName: String,
        trackingNumber: String,
        vehicleNumber: String,
        packageSummary: String,
        dispatchStatus: String,
      },
      dispatches: [
        {
          dispatchId: String,
          dispatchedAt: Date,
          shippingProvider: String,
          trackingNumber: String,
          items: [{ productId: Schema.Types.ObjectId, quantity: Number }],
          status: { type: String, enum: ['dispatched', 'partially_delivered', 'delivered'], default: 'dispatched' },
          notes: String,
        },
      ],
      deliveryConfirmation: {
        deliveredAt: Date,
        recipientName: String,
        proofUrl: String,
        otpVerified: Boolean,
        notes: String,
        isPartial: Boolean,
      },
      picking: {
        assignedStaffId: { type: Schema.Types.ObjectId, ref: 'User' },
        assignedStaffName: String,
        warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
        warehouseName: String,
        startedAt: Date,
        completedAt: Date,
        notes: String,
        lines: [{ productId: Schema.Types.ObjectId, warehouseId: Schema.Types.ObjectId, batchNo: String, pickedQty: Number }],
      },
      negotiationHistory: [
        {
          action: { type: String, enum: ['proposed', 'confirmed', 'rejected', 'counter_proposed'] },
          reason: String,
          proposedDeliveryAt: Date,
          proposedItems: [{ productId: Schema.Types.ObjectId, quantity: Number, unitPricePaise: Number }],
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorRole: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      stockReservations: [
        {
          productId: Schema.Types.ObjectId,
          variantId: String,
          warehouseId: Schema.Types.ObjectId,
          batchNo: String,
          reservedQty: Number,
          reservedAt: Date,
          expiresAt: Date,
          status: { type: String, enum: ['reserved', 'committed', 'released', 'expired'], default: 'reserved' },
        },
      ],
      discrepancies: [
        {
          discrepancyId: String,
          productId: Schema.Types.ObjectId,
          productName: String,
          expectedQty: Number,
          actualQty: Number,
          discrepancyQty: Number,
          type: { type: String, enum: ['short_qty', 'excess_qty', 'damaged', 'wrong_product', 'expired', 'missing', 'incorrect_batch'] },
          evidenceUrls: [String],
          remarks: String,
          reportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          reportedByRole: String,
          status: {
            type: String,
            enum: ['reported', 'under_review', 'evidence_requested', 'accepted_replacement', 'accepted_credit', 'accepted_refund', 'rejected'],
            default: 'reported',
          },
          resolutionNotes: String,
          resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          resolvedAt: Date,
          createdAt: { type: Date, default: Date.now },
        },
      ],
      orderDocuments: [
        {
          docId: String,
          name: String,
          docType: String,
          url: String,
          uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      closedAt: Date,
      closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
  },
  { timestamps: true }
);
orderSchema.index({ createdAt: -1 });
orderSchema.index({ orderType: 1, status: 1, createdAt: -1 });
orderSchema.index({ sellerType: 1, sellerId: 1, createdAt: -1 });
orderSchema.index({ sellerType: 1, sellerId: 1, status: 1 });
orderSchema.index({ 'deliveryAddress.pincode': 1, createdAt: -1 });

export const Order = mongoose.model<IOrder>('Order', orderSchema);

export interface IRFQ extends Document {
  rfqNumber: string;
  buyerId: Types.ObjectId;
  productId?: Types.ObjectId;
  productName: string;
  categoryId?: Types.ObjectId;
  requiredQuantity: number;
  unit: string;
  requiredDeliveryDate: Date;
  deliveryPincode: string;
  deliveryLocation: string;
  expectedPricePaise: number;
  specialInstructions?: string;
  specification?: string;
  targetWholesalerIds?: Types.ObjectId[];
  attachments?: { name: string; url: string }[];
  status: 'open' | 'quoted' | 'accepted' | 'closed' | 'cancelled';
}

const rfqSchema = new Schema<IRFQ>(
  {
    rfqNumber: { type: String, required: true, unique: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product' },
    productName: { type: String, required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    requiredQuantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'bag' },
    requiredDeliveryDate: { type: Date, required: true },
    deliveryPincode: { type: String, required: true, index: true },
    deliveryLocation: { type: String, required: true },
    expectedPricePaise: { type: Number, required: true },
    specialInstructions: String,
    specification: String,
    targetWholesalerIds: [{ type: Schema.Types.ObjectId, ref: 'Wholesaler' }],
    attachments: [{ name: String, url: String }],
    status: { type: String, enum: ['open', 'quoted', 'accepted', 'closed', 'cancelled'], default: 'open', index: true },
  },
  { timestamps: true }
);

export const RFQ = mongoose.model<IRFQ>('RFQ', rfqSchema);

export interface IQuotation extends Document {
  quotationNumber: string;
  rfqId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  offeredPricePerUnitPaise: number;
  totalOfferedPaise: number;
  deliveryChargePaise: number;
  paymentTerms: string;
  validUntil: Date;
  notes?: string;
  status: 'submitted' | 'revised' | 'revision_requested' | 'accepted' | 'rejected';
  negotiationHistory: {
    actorId: Types.ObjectId;
    actorRole: 'buyer' | 'wholesaler';
    message: string;
    proposedPricePaise?: number;
    timestamp: Date;
  }[];
}

const quotationSchema = new Schema<IQuotation>(
  {
    quotationNumber: { type: String, required: true, unique: true },
    rfqId: { type: Schema.Types.ObjectId, ref: 'RFQ', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    offeredPricePerUnitPaise: { type: Number, required: true },
    totalOfferedPaise: { type: Number, required: true },
    deliveryChargePaise: { type: Number, default: 0 },
    paymentTerms: { type: String, default: 'Advance / 15-Day Supplier Credit' },
    validUntil: { type: Date, required: true },
    notes: String,
    status: {
      type: String,
      enum: ['submitted', 'revised', 'revision_requested', 'accepted', 'rejected'],
      default: 'submitted',
    },
    negotiationHistory: [
      {
        actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        actorRole: { type: String, enum: ['buyer', 'wholesaler'], required: true },
        message: { type: String, required: true },
        proposedPricePaise: Number,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const Quotation = mongoose.model<IQuotation>('Quotation', quotationSchema);

export interface IPurchaseOrder extends Document {
  poNumber: string;
  buyerId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  rfqId?: Types.ObjectId;
  quotationId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  items: {
    productId?: Types.ObjectId;
    productName: string;
    quantity: number;
    unit: string;
    unitPricePaise: number;
    lineTotalPaise: number;
  }[];
  deliveryChargePaise: number;
  totalPaise: number;
  paymentTerms: string;
  status: 'draft' | 'sent' | 'accepted' | 'converted_to_order' | 'cancelled';
}

const purchaseOrderSchema = new Schema<IPurchaseOrder>(
  {
    poNumber: { type: String, required: true, unique: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    rfqId: { type: Schema.Types.ObjectId, ref: 'RFQ' },
    quotationId: { type: Schema.Types.ObjectId, ref: 'Quotation' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product' },
        productName: String,
        quantity: Number,
        unit: String,
        unitPricePaise: Number,
        lineTotalPaise: Number,
      },
    ],
    deliveryChargePaise: { type: Number, default: 0 },
    totalPaise: { type: Number, required: true },
    paymentTerms: String,
    status: {
      type: String,
      enum: ['draft', 'sent', 'accepted', 'converted_to_order', 'cancelled'],
      default: 'draft',
    },
  },
  { timestamps: true }
);

export const PurchaseOrder = mongoose.model<IPurchaseOrder>('PurchaseOrder', purchaseOrderSchema);

export interface IDelivery extends Document {
  deliveryRef: string;
  orderId: Types.ObjectId;
  orderType: 'b2c' | 'b2b';
  sellerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  deliveryPartnerId?: Types.ObjectId;
  status: 'unassigned' | 'assigned' | 'accepted' | 'picked_up' | 'in_transit' | 'delivered' | 'failed';
  assignmentStatus?:
    | 'awaiting_assignment'
    | 'assigned'
    | 'accepted'
    | 'rejected'
    | 'ready_for_pickup'
    | 'picked_up'
    | 'out_for_delivery'
    | 'arriving_soon'
    | 'delivered'
    | 'delivery_failed'
    | 'returned'
    | 'reassigned';
  pickupAddress: string;
  dropAddress: string;
  pincode: string;
  zoneCode?: string;
  zoneName?: string;
  deliveryChargePaise: number;
  partnerEarningPaise: number;
  proofUrl?: string;
  otpVerified?: boolean;
  failureReason?: string;
  failureNotes?: string;
  returnStatus?: 'none' | 'return_initiated' | 'return_in_transit' | 'returned_to_store' | 'inventory_review' | 'return_completed';
  latestLocation?: {
    lat: number;
    lng: number;
    accuracyMeters?: number;
    capturedAt: Date;
    source: 'device_gps' | 'browser_geolocation';
    consentGiven: boolean;
  };
  locationHistory?: Array<{
    lat: number;
    lng: number;
    accuracyMeters?: number;
    capturedAt: Date;
    recordedBy?: Types.ObjectId;
  }>;
  assignedAt?: Date;
  acceptedAt?: Date;
  pickedUpAt?: Date;
  deliveredAt?: Date;
  estimatedArrivalAt?: Date;
  timeline: { status: string; timestamp: Date; note?: string }[];
}

const deliverySchema = new Schema<IDelivery>(
  {
    deliveryRef: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    orderType: { type: String, enum: ['b2c', 'b2b'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deliveryPartnerId: { type: Schema.Types.ObjectId, ref: 'DeliveryPartner', index: true },
    status: {
      type: String,
      enum: ['unassigned', 'assigned', 'accepted', 'picked_up', 'in_transit', 'delivered', 'failed'],
      default: 'unassigned',
      index: true,
    },
    assignmentStatus: {
      type: String,
      enum: [
        'awaiting_assignment',
        'assigned',
        'accepted',
        'rejected',
        'ready_for_pickup',
        'picked_up',
        'out_for_delivery',
        'arriving_soon',
        'delivered',
        'delivery_failed',
        'returned',
        'reassigned',
      ],
      default: 'awaiting_assignment',
      index: true,
    },
    pickupAddress: String,
    dropAddress: String,
    pincode: { type: String, index: true },
    zoneCode: { type: String, uppercase: true, trim: true, index: true },
    zoneName: String,
    deliveryChargePaise: { type: Number, default: 0 },
    partnerEarningPaise: { type: Number, default: 2500 },
    proofUrl: String,
    otpVerified: { type: Boolean, default: false },
    failureReason: String,
    failureNotes: String,
    returnStatus: {
      type: String,
      enum: ['none', 'return_initiated', 'return_in_transit', 'returned_to_store', 'inventory_review', 'return_completed'],
      default: 'none',
    },
    latestLocation: {
      lat: Number,
      lng: Number,
      accuracyMeters: Number,
      capturedAt: Date,
      source: { type: String, enum: ['device_gps', 'browser_geolocation'] },
      consentGiven: Boolean,
    },
    locationHistory: [
      {
        lat: Number,
        lng: Number,
        accuracyMeters: Number,
        capturedAt: Date,
        recordedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    assignedAt: Date,
    acceptedAt: Date,
    pickedUpAt: Date,
    deliveredAt: Date,
    estimatedArrivalAt: Date,
    timeline: [{ status: String, timestamp: { type: Date, default: Date.now }, note: String }],
  },
  { timestamps: true }
);
deliverySchema.index({ sellerId: 1, orderType: 1, status: 1, createdAt: -1 });

export const Delivery = mongoose.model<IDelivery>('Delivery', deliverySchema);

export interface IPosBill extends Document {
  billNumber: string;
  shopId: Types.ObjectId;
  cashierId: Types.ObjectId;
  customerId?: Types.ObjectId;
  customerName?: string;
  customerMobile?: string;
  items: {
    productId: Types.ObjectId;
    name: string;
    barcode?: string;
    quantity: number;
    unitPricePaise: number;
    gstBps: number;
    taxPaise: number;
    lineTotalPaise: number;
  }[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  paymentMode: 'cash' | 'upi' | 'online' | 'shopkeeper_credit';
  syncStatus: 'synced' | 'offline_queued';
  clientGeneratedId?: string;
}

const posBillSchema = new Schema<IPosBill>(
  {
    billNumber: { type: String, required: true, unique: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    cashierId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User' },
    customerName: String,
    customerMobile: String,
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        name: String,
        barcode: String,
        quantity: Number,
        unitPricePaise: Number,
        gstBps: Number,
        taxPaise: Number,
        lineTotalPaise: Number,
      },
    ],
    subtotalPaise: { type: Number, required: true },
    discountPaise: { type: Number, default: 0 },
    taxPaise: { type: Number, default: 0 },
    totalPaise: { type: Number, required: true },
    paymentMode: { type: String, enum: ['cash', 'upi', 'online', 'shopkeeper_credit'], required: true },
    syncStatus: { type: String, enum: ['synced', 'offline_queued'], default: 'synced' },
    clientGeneratedId: { type: String, sparse: true, unique: true },
  },
  { timestamps: true }
);

export const PosBill = mongoose.model<IPosBill>('PosBill', posBillSchema);

export const B2B_RETURN_STATUSES = [
  'requested',
  'under_review',
  'approved',
  'rejected',
  'pickup_scheduled',
  'received',
  'replacement_dispatched',
  'resolved',
] as const;

export interface IB2BReturn extends Document {
  returnNumber: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  buyerId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  type: 'short_qty' | 'damaged' | 'replacement' | 'return';
  items?: {
    productId: Types.ObjectId;
    name: string;
    sku?: string;
    orderedQty?: number;
    deliveredQty?: number;
    returnQty: number;
    unitPricePaise?: number;
    reason?: string;
    conditionVerified?: 'unchecked' | 'sealed_good' | 'opened_good' | 'damaged' | 'expired';
    restockable?: boolean;
  }[];
  requestedAmountPaise?: number;
  notes: string;
  evidenceUrls?: string[];
  status: (typeof B2B_RETURN_STATUSES)[number];
  pickupStatus?: 'pending' | 'scheduled' | 'picked_up' | 'received_by_wholesaler';
  stockRestored?: boolean;
  restockReferenceId?: string;
  refundId?: Types.ObjectId;
  creditReversedPaise?: number;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  resolutionNotes?: string;
  history?: {
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const b2bReturnSchema = new Schema<IB2BReturn>(
  {
    returnNumber: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    type: { type: String, enum: ['short_qty', 'damaged', 'replacement', 'return'], default: 'damaged' },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        name: String,
        sku: String,
        orderedQty: Number,
        deliveredQty: Number,
        returnQty: { type: Number, required: true, min: 1 },
        unitPricePaise: Number,
        reason: String,
        conditionVerified: {
          type: String,
          enum: ['unchecked', 'sealed_good', 'opened_good', 'damaged', 'expired'],
          default: 'unchecked',
        },
        restockable: { type: Boolean, default: false },
      },
    ],
    requestedAmountPaise: { type: Number, default: 0, min: 0 },
    notes: { type: String, required: true },
    evidenceUrls: { type: [String], default: [] },
    status: {
      type: String,
      enum: B2B_RETURN_STATUSES,
      default: 'requested',
      index: true,
    },
    pickupStatus: {
      type: String,
      enum: ['pending', 'scheduled', 'picked_up', 'received_by_wholesaler'],
      default: 'pending',
    },
    stockRestored: { type: Boolean, default: false },
    restockReferenceId: String,
    refundId: { type: Schema.Types.ObjectId, ref: 'Refund' },
    creditReversedPaise: { type: Number, default: 0 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    resolutionNotes: String,
    history: [
      {
        status: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const B2BReturn = mongoose.model<IB2BReturn>('B2BReturn', b2bReturnSchema);

export const B2C_RETURN_STATUSES = [
  'requested',
  'under_review',
  'approved',
  'rejected',
  'pickup_scheduled',
  'received',
  'inspection_pending',
  'accepted',
  'partially_accepted',
  'rejected_after_inspection',
  'refund_pending',
  'refunded',
  'closed',
  'completed',
] as const;

export interface IOrderReturn extends Document {
  returnRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  customerId: Types.ObjectId;
  shopId: Types.ObjectId;
  items: {
    productId: Types.ObjectId;
    name: string;
    sku?: string;
    quantity: number;
    unitPricePaise: number;
    reason?: string;
    conditionVerified?: 'unchecked' | 'sealed_good' | 'opened_good' | 'damaged' | 'expired';
    restockable?: boolean;
  }[];
  requestedAmountPaise: number;
  refundAmountPaise?: number;
  reason: string;
  evidenceUrls: string[];
  status: (typeof B2C_RETURN_STATUSES)[number];
  pickupStatus: 'not_applicable' | 'pending' | 'scheduled' | 'picked_up' | 'received_by_shop';
  stockRestored: boolean;
  restockReferenceId?: string;
  refundId?: Types.ObjectId;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  notes?: string;
  inspection?: {
    inspectedAt?: Date;
    inspectedBy?: Types.ObjectId;
    inspectedByName?: string;
    resalableQtyTotal?: number;
    damagedQtyTotal?: number;
    notes?: string;
  };
  history: {
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const orderReturnSchema = new Schema<IOrderReturn>(
  {
    returnRef: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        name: { type: String, required: true },
        sku: String,
        quantity: { type: Number, required: true, min: 1 },
        unitPricePaise: { type: Number, required: true, min: 0 },
        reason: String,
        conditionVerified: {
          type: String,
          enum: ['unchecked', 'sealed_good', 'opened_good', 'damaged', 'expired'],
          default: 'unchecked',
        },
        restockable: { type: Boolean, default: false },
      },
    ],
    requestedAmountPaise: { type: Number, required: true, min: 0 },
    refundAmountPaise: { type: Number, min: 0 },
    reason: { type: String, required: true },
    evidenceUrls: { type: [String], default: [] },
    status: { type: String, enum: B2C_RETURN_STATUSES, default: 'requested', index: true },
    pickupStatus: {
      type: String,
      enum: ['not_applicable', 'pending', 'scheduled', 'picked_up', 'received_by_shop'],
      default: 'pending',
    },
    stockRestored: { type: Boolean, default: false },
    restockReferenceId: String,
    refundId: { type: Schema.Types.ObjectId, ref: 'Refund' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    rejectionReason: String,
    notes: String,
    inspection: {
      inspectedAt: Date,
      inspectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      inspectedByName: String,
      resalableQtyTotal: { type: Number, default: 0 },
      damagedQtyTotal: { type: Number, default: 0 },
      notes: String,
    },
    history: [
      {
        status: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
orderReturnSchema.index({ createdAt: -1 });

export const OrderReturn = mongoose.model<IOrderReturn>('OrderReturn', orderReturnSchema);

export const DISPUTE_STATUSES = [
  'open',
  'under_review',
  'awaiting_customer_response',
  'awaiting_retailer_response',
  'escalated',
  'resolved',
  'rejected',
  'closed',
] as const;

export interface IOrderDispute extends Document {
  disputeRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  customerId: Types.ObjectId;
  shopId: Types.ObjectId;
  category: 'missing_items' | 'damaged_goods' | 'wrong_item' | 'delivery_delay' | 'payment_discrepancy' | 'quality_issue' | 'other';
  description: string;
  evidence: {
    url: string;
    name?: string;
    uploadedBy?: Types.ObjectId;
    uploadedByRole?: 'customer' | 'retailer' | 'admin';
    uploadedAt: Date;
  }[];
  status: (typeof DISPUTE_STATUSES)[number];
  assignedTo?: Types.ObjectId;
  assignedAt?: Date;
  resolutionNotes?: string;
  internalNotes: {
    note: string;
    authorId?: Types.ObjectId;
    authorName?: string;
    createdAt: Date;
  }[];
  history: {
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const orderDisputeSchema = new Schema<IOrderDispute>(
  {
    disputeRef: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    category: {
      type: String,
      enum: ['missing_items', 'damaged_goods', 'wrong_item', 'delivery_delay', 'payment_discrepancy', 'quality_issue', 'other'],
      default: 'other',
    },
    description: { type: String, required: true },
    evidence: [
      {
        url: { type: String, required: true },
        name: String,
        uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        uploadedByRole: { type: String, enum: ['customer', 'retailer', 'admin'] },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    status: { type: String, enum: DISPUTE_STATUSES, default: 'open', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
    assignedAt: Date,
    resolutionNotes: String,
    internalNotes: [
      {
        note: { type: String, required: true },
        authorId: { type: Schema.Types.ObjectId, ref: 'User' },
        authorName: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    history: [
      {
        status: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
orderDisputeSchema.index({ createdAt: -1 });

export const OrderDispute = mongoose.model<IOrderDispute>('OrderDispute', orderDisputeSchema);

export const B2B_DISPUTE_STATUSES = [
  'open',
  'under_review',
  'awaiting_retailer_response',
  'awaiting_wholesaler_response',
  'escalated',
  'resolved',
  'rejected',
  'closed',
] as const;

export interface IB2BDispute extends Document {
  disputeRef: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  poNumber?: string;
  buyerId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  category:
    | 'short_supply'
    | 'damaged_goods'
    | 'wrong_item'
    | 'pricing_gst_discrepancy'
    | 'delivery_delay'
    | 'payment_credit_dispute'
    | 'quality_issue'
    | 'other';
  description: string;
  evidence: {
    url: string;
    name?: string;
    uploadedBy?: Types.ObjectId;
    uploadedByRole?: 'retailer' | 'wholesaler' | 'admin';
    uploadedAt: Date;
  }[];
  status: (typeof B2B_DISPUTE_STATUSES)[number];
  assignedTo?: Types.ObjectId;
  assignedAt?: Date;
  resolutionNotes?: string;
  internalNotes: {
    note: string;
    authorId?: Types.ObjectId;
    authorName?: string;
    createdAt: Date;
  }[];
  history: {
    status: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    notes?: string;
    timestamp: Date;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const b2bDisputeSchema = new Schema<IB2BDispute>(
  {
    disputeRef: { type: String, required: true, unique: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    poNumber: String,
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    category: {
      type: String,
      enum: [
        'short_supply',
        'damaged_goods',
        'wrong_item',
        'pricing_gst_discrepancy',
        'delivery_delay',
        'payment_credit_dispute',
        'quality_issue',
        'other',
      ],
      default: 'other',
    },
    description: { type: String, required: true },
    evidence: [
      {
        url: { type: String, required: true },
        name: String,
        uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        uploadedByRole: { type: String, enum: ['retailer', 'wholesaler', 'admin'] },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    status: { type: String, enum: B2B_DISPUTE_STATUSES, default: 'open', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
    assignedAt: Date,
    resolutionNotes: String,
    internalNotes: [
      {
        note: { type: String, required: true },
        authorId: { type: Schema.Types.ObjectId, ref: 'User' },
        authorName: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    history: [
      {
        status: { type: String, required: true },
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        notes: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
b2bDisputeSchema.index({ createdAt: -1 });

export const B2BDispute = mongoose.model<IB2BDispute>('B2BDispute', b2bDisputeSchema);

export interface IDeliverySlotReservation extends Document {
  userId: Types.ObjectId;
  shopId: Types.ObjectId;
  pincode: string;
  date: string; // YYYY-MM-DD
  slotKey: string; // e.g., express_18m or 2026-12-25|14:00-16:00
  windowLabel: string;
  startTime?: string;
  endTime?: string;
  fulfillmentType: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
  status: 'reserved' | 'confirmed' | 'released' | 'expired';
  orderId?: Types.ObjectId;
  expiresAt: Date;
}

const deliverySlotReservationSchema = new Schema<IDeliverySlotReservation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    pincode: { type: String, required: true, trim: true },
    date: { type: String, required: true, trim: true },
    slotKey: { type: String, required: true, trim: true },
    windowLabel: { type: String, required: true },
    startTime: String,
    endTime: String,
    fulfillmentType: {
      type: String,
      enum: ['shop_delivery', 'platform_delivery', 'store_pickup'],
      default: 'shop_delivery',
    },
    status: {
      type: String,
      enum: ['reserved', 'confirmed', 'released', 'expired'],
      default: 'reserved',
      index: true,
    },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);
deliverySlotReservationSchema.index({ shopId: 1, date: 1, slotKey: 1, status: 1 });
deliverySlotReservationSchema.index({ userId: 1, status: 1, expiresAt: 1 });

export const DeliverySlotReservation = mongoose.model<IDeliverySlotReservation>(
  'DeliverySlotReservation',
  deliverySlotReservationSchema
);
