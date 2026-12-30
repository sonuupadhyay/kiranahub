import mongoose, { Document, Schema, Types } from 'mongoose';
import { ApprovalStatus } from './User.js';

export interface IPincodeServiceArea extends Document {
  pincode: string;
  areaName: string;
  district?: string;
  city: string;
  state: string;
  country?: string;
  zoneName?: string;
  assignedZoneCode?: string;
  cityCode?: string;
  stateCode?: string;
  isServiceable: boolean;
  b2cServiceable?: boolean;
  b2bServiceable?: boolean;
  retailerAvailable?: boolean;
  wholesalerAvailable?: boolean;
  pickupAvailable?: boolean;
  homeDeliveryAvailable?: boolean;
  estimatedDeliveryMins?: number;
  deliveryChargePaise?: number;
  minOrderPaise?: number;
  freeDeliveryAbovePaise?: number;
  codAvailable?: boolean;
  onlinePaymentAvailable?: boolean;
  expiryDate?: Date;
  deliveryRadiusKm: number;
  location: { type: 'Point'; coordinates: [number, number] };
}

const pincodeServiceAreaSchema = new Schema<IPincodeServiceArea>(
  {
    pincode: { type: String, required: true, unique: true, trim: true },
    areaName: { type: String, required: true, trim: true },
    district: { type: String, trim: true },
    city: { type: String, required: true, default: 'Bhopal', index: true },
    state: { type: String, required: true, default: 'Madhya Pradesh' },
    country: { type: String, default: 'India' },
    zoneName: { type: String, default: 'Central Zone' },
    assignedZoneCode: { type: String, uppercase: true, trim: true, index: true },
    cityCode: { type: String, default: 'BHO' },
    stateCode: { type: String, default: 'MP' },
    isServiceable: { type: Boolean, default: true, index: true },
    b2cServiceable: { type: Boolean, default: true },
    b2bServiceable: { type: Boolean, default: true },
    retailerAvailable: { type: Boolean, default: true },
    wholesalerAvailable: { type: Boolean, default: true },
    pickupAvailable: { type: Boolean, default: true },
    homeDeliveryAvailable: { type: Boolean, default: true },
    estimatedDeliveryMins: { type: Number, default: 20, min: 1 },
    deliveryChargePaise: { type: Number, default: 1900, min: 0 },
    minOrderPaise: { type: Number, default: 9900, min: 0 },
    freeDeliveryAbovePaise: { type: Number, default: 39900, min: 0 },
    codAvailable: { type: Boolean, default: true },
    onlinePaymentAvailable: { type: Boolean, default: true },
    expiryDate: Date,
    deliveryRadiusKm: { type: Number, default: 8 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [77.4126, 23.2599] },
    },
  },
  { timestamps: true }
);
pincodeServiceAreaSchema.index({ location: '2dsphere' });

export const PincodeServiceArea = mongoose.model<IPincodeServiceArea>('PincodeServiceArea', pincodeServiceAreaSchema);

export interface IShopWeeklySession {
  open: string;
  close: string;
  label?: string;
}

export interface IShopWeeklyDaySchedule {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  isOpen: boolean;
  sessions: IShopWeeklySession[];
}

export interface IShopHoliday {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  closureType: 'one_day' | 'multi_day' | 'festival' | 'temporary' | 'emergency' | 'special_hours';
  description?: string;
  specialOpen?: string;
  specialClose?: string;
  isRecurringAnnual?: boolean;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IShopGalleryPhoto {
  id: string;
  url: string;
  fileKey?: string;
  caption?: string;
  isPrimary?: boolean;
  sortOrder: number;
  uploadedAt?: Date;
}

export interface IShop extends Document {
  ownerId: Types.ObjectId;
  retailerCode?: string;
  name: string;
  displayName?: string;
  ownerDisplayName?: string;
  businessName?: string;
  businessType?: string;
  businessRegistrationNumber?: string;
  gstin?: string;
  panNumber?: string;
  ownerEmail?: string;
  ownerResidentialAddress?: string;
  ownerPhotoUrl?: string;
  shopType?: string;
  shopPhotoUrl?: string;
  galleryPhotos?: IShopGalleryPhoto[];
  slug: string;
  description: string;
  mobile: string;
  address: string;
  shopNumber?: string;
  buildingName?: string;
  street?: string;
  landmark?: string;
  areaName?: string;
  district?: string;
  pincode: string;
  city: string;
  state: string;
  country?: string;
  addressVerifiedCoordinates?: boolean;
  primaryZoneCode?: string;
  serviceablePincodes: string[];
  serviceAreaConfigs?: Array<{
    pincode: string;
    locality?: string;
    city?: string;
    state?: string;
    deliveryAvailable: boolean;
    warehouseId?: Types.ObjectId;
    estimatedDeliveryMins?: number;
    estimatedDeliveryHours?: number;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    freeDeliveryAbovePaise?: number;
    isActive: boolean;
    updatedAt?: Date;
    updatedBy?: Types.ObjectId;
  }>;
  locationHistory?: {
    address: string;
    pincode: string;
    city: string;
    state: string;
    areaName?: string;
    zoneCode?: string;
    coordinates?: [number, number];
    changedAt: Date;
    changedBy?: Types.ObjectId;
  }[];
  deliveryRadiusKm: number;
  deliveryUnit?: 'km' | 'm';
  minDeliveryChargePaise?: number;
  maxDeliveryDistanceKm?: number;
  distanceChargePerKmPaise?: number;
  location: { type: 'Point'; coordinates: [number, number] };
  operatingHours: { open: string; close: string };
  weeklySchedule?: IShopWeeklyDaySchedule[];
  allowOvernightSchedule?: boolean;
  allowScheduledOutsideHours?: boolean;
  holidays?: IShopHoliday[];
  isOpen: boolean;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  pickupSettings?: {
    enabled: boolean;
    operatingHours: { open: string; close: string };
    availableDays: string[];
    prepTimeMins: number;
    instructions?: string;
    maxCapacityPerSlot: number;
  };
  onlineOrderingHistory?: Array<{
    previousEnabled: boolean;
    newEnabled: boolean;
    reason?: string;
    changedBy?: Types.ObjectId;
    changedByName?: string;
    timestamp: Date;
  }>;
  estimatedDeliveryMins: number;
  minOrderPaise: number;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number;
  creditEnabled: boolean;
  creditPolicyText?: string;
  creditMaxLimitPaise?: number;
  creditMinOrderPaise?: number;
  creditMaxOrderPaise?: number;
  creditDefaultTenureDays?: number;
  creditDueDateRule?: 'order_date' | 'invoice_date' | 'fixed_tenure' | 'days_after_purchase' | 'fixed_calendar_day';
  creditAllowPartialRepayment?: boolean;
  creditAllowCashRepayment?: boolean;
  creditRequireDocs?: boolean;
  creditBlockWhenOverdue?: boolean;
  codEnabled?: boolean;
  codMaxOrderPaise?: number;
  codFeePaise?: number;
  slotCapacityPerWindow?: number;
  acceptedPaymentModes: string[];
  ratingAvg: number;
  ratingCount: number;
  approvalStatus: ApprovalStatus;
  accountStatus?: 'active' | 'inactive' | 'blocked' | 'suspended';
  verificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 'additional_docs_required';
  blockedReason?: string;
  rejectionReason?: string;
  suspendedUntil?: Date;
  lastActiveAt?: Date;
  assignedReviewerId?: Types.ObjectId;
  internalNotes?: string;
  documents?: Array<{
    docId?: string;
    docType: string;
    name: string;
    url: string;
    fileKey?: string;
    publicId?: string;
    storageType?: 'cloudinary' | 'local_private';
    mimeType?: string;
    sizeBytes?: number;
    status: 'not_submitted' | 'submitted' | 'under_review' | 'verified' | 'rejected' | 'expired' | 'additional_info_required';
    rejectionReason?: string;
    internalNotes?: string;
    version?: number;
    previousVersions?: Array<{ url: string; fileKey?: string; uploadedAt: Date; status?: string }>;
    verifiedBy?: Types.ObjectId;
    verifiedAt?: Date;
    expiresAt?: Date;
    expiryNotifiedAt?: Date;
    uploadedAt: Date;
  }>;
  bankDetails?: {
    accountHolderName?: string;
    accountNumberEncrypted?: string;
    accountNumberMasked?: string;
    ifscCode?: string;
    bankName?: string;
    bankCode?: string;
    branchName?: string;
    branchAddress?: string;
    bankCity?: string;
    bankDistrict?: string;
    bankState?: string;
    micrCode?: string;
    bankContact?: string;
    ifscLookupStatus?: 'not_checked' | 'verified' | 'invalid' | 'unavailable';
    ifscVerifiedAt?: Date;
    upiId?: string;
    verificationStatus?: 'not_submitted' | 'pending_verification' | 'verified' | 'rejected' | 'update_requested';
    verificationNotes?: string;
    verifiedBy?: Types.ObjectId;
    verifiedAt?: Date;
  };
  bankDetailsHistory?: Array<{
    action: string;
    accountHolderName?: string;
    accountNumberMasked?: string;
    bankName?: string;
    bankCode?: string;
    ifscCode?: string;
    branchName?: string;
    ifscLookupStatus?: string;
    verificationStatus?: string;
    notes?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  yearsInOperation?: number;
  gstRegistered?: boolean;
  fssaiNumber?: string;
  weeklyOffDays?: string[];
  secondaryMobile?: string;
  locationHierarchy?: {
    countryId?: Types.ObjectId;
    stateId?: Types.ObjectId;
    cityId?: Types.ObjectId;
    areaId?: Types.ObjectId;
  };
  onboardingStep?: number;
  onboardingDraft?: Record<string, unknown>;
  requestedDocuments?: string[];
  acceptedAgreements?: Array<{
    templateId?: Types.ObjectId;
    agreementCode: string;
    version: string;
    acceptedAt: Date;
    ipAddress?: string;
  }>;
  packagingConfig?: {
    defaultPackagingType: string;
    materialOptions: string[];
    requireSealVerification: boolean;
    autoPrintSlip: boolean;
    specialHandlingInstructions?: string;
  };
  deliveryConfig?: {
    modes: string[];
    defaultCarrier: 'shop_rider' | 'platform_partner' | 'delhivery_one';
    delhiveryOneConfigured?: boolean;
    delhiveryClientCode?: string;
    baseFeePaise: number;
    freeAbovePaise: number;
    maxRadiusKm: number;
  };
  notificationPrefs?: {
    orders: boolean;
    orderAcceptance?: boolean;
    orderCancellation?: boolean;
    deliveryUpdates?: boolean;
    paymentUpdates?: boolean;
    lowStock: boolean;
    b2bOrders: boolean;
    khataDue: boolean;
    wholesalerCredit?: boolean;
    payouts: boolean;
    staffSecurityAlerts?: boolean;
    documentUpdates?: boolean;
    promotions: boolean;
    inAppEnabled?: boolean;
    smsEnabled: boolean;
    emailEnabled: boolean;
    pushEnabled?: boolean;
    quietHoursEnabled?: boolean;
    quietHoursStart?: string;
    quietHoursEnd?: string;
  };
  approvalHistory?: Array<{
    action: string;
    previousStatus?: string;
    newStatus: string;
    decision?: string;
    reason?: string;
    notes?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  statusHistory?: Array<{
    previousStatus?: string;
    newStatus: string;
    reason?: string;
    suspendedUntil?: Date;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  isFeatured: boolean;
  discoveryVisible?: boolean;
  acceptingOrders?: boolean;
  temporarilyClosed?: boolean;
  closureReason?: string;
  showPublicContact?: boolean;
  bannerImage?: string;
  staffIds: Types.ObjectId[];
  createdAt?: Date;
  updatedAt?: Date;
}

const shopSchema = new Schema<IShop>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    retailerCode: { type: String, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    displayName: { type: String, trim: true },
    ownerDisplayName: { type: String, trim: true },
    businessName: { type: String, trim: true },
    businessType: { type: String, trim: true },
    businessRegistrationNumber: { type: String, trim: true },
    gstin: { type: String, trim: true, uppercase: true },
    panNumber: { type: String, trim: true, uppercase: true },
    ownerEmail: { type: String, trim: true, lowercase: true },
    ownerResidentialAddress: { type: String, trim: true },
    ownerPhotoUrl: String,
    shopType: { type: String, default: 'Kirana / General Store' },
    shopPhotoUrl: String,
    galleryPhotos: {
      type: [
        {
          id: { type: String, required: true },
          url: { type: String, required: true },
          fileKey: String,
          caption: String,
          isPrimary: { type: Boolean, default: false },
          sortOrder: { type: Number, default: 0 },
          uploadedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, default: '' },
    mobile: { type: String, required: true },
    address: { type: String, required: true },
    shopNumber: { type: String, trim: true },
    buildingName: { type: String, trim: true },
    street: { type: String, trim: true },
    landmark: { type: String, trim: true },
    areaName: { type: String, trim: true },
    district: { type: String, trim: true },
    pincode: { type: String, required: true, index: true },
    city: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    country: { type: String, default: 'India' },
    addressVerifiedCoordinates: { type: Boolean, default: false },
    primaryZoneCode: { type: String, uppercase: true, trim: true },
    serviceablePincodes: { type: [String], default: [], index: true },
    serviceAreaConfigs: {
      type: [
        {
          pincode: { type: String, required: true, trim: true },
          locality: { type: String, default: '' },
          city: { type: String, default: '' },
          state: { type: String, default: '' },
          deliveryAvailable: { type: Boolean, default: true },
          warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
          estimatedDeliveryMins: { type: Number },
          estimatedDeliveryHours: { type: Number, default: 24 },
          minOrderPaise: { type: Number },
          deliveryChargePaise: { type: Number },
          freeDeliveryAbovePaise: { type: Number },
          isActive: { type: Boolean, default: true },
          updatedAt: { type: Date, default: Date.now },
          updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        },
      ],
      default: [],
    },
    locationHistory: [
      {
        address: String,
        pincode: String,
        city: String,
        state: String,
        areaName: String,
        zoneCode: String,
        coordinates: [Number],
        changedAt: { type: Date, default: Date.now },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    deliveryRadiusKm: { type: Number, default: 6 },
    deliveryUnit: { type: String, enum: ['km', 'm'], default: 'km' },
    minDeliveryChargePaise: { type: Number, default: 0, min: 0 },
    maxDeliveryDistanceKm: { type: Number, default: 15, min: 1 },
    distanceChargePerKmPaise: { type: Number, default: 0, min: 0 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [77.4126, 23.2599] },
    },
    operatingHours: {
      open: { type: String, default: '07:00' },
      close: { type: String, default: '22:00' },
    },
    weeklySchedule: {
      type: [
        {
          day: { type: String, enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], required: true },
          isOpen: { type: Boolean, default: true },
          sessions: {
            type: [
              {
                open: { type: String, required: true },
                close: { type: String, required: true },
                label: String,
              },
            ],
            default: [],
          },
        },
      ],
      default: [],
    },
    allowOvernightSchedule: { type: Boolean, default: false },
    allowScheduledOutsideHours: { type: Boolean, default: true },
    holidays: {
      type: [
        {
          id: { type: String, required: true },
          name: { type: String, required: true, trim: true },
          startDate: { type: String, required: true },
          endDate: { type: String, required: true },
          closureType: {
            type: String,
            enum: ['one_day', 'multi_day', 'festival', 'temporary', 'emergency', 'special_hours'],
            default: 'one_day',
          },
          description: String,
          specialOpen: String,
          specialClose: String,
          isRecurringAnnual: { type: Boolean, default: false },
          isActive: { type: Boolean, default: true },
          createdAt: { type: Date, default: Date.now },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    isOpen: { type: Boolean, default: true },
    deliveryAvailable: { type: Boolean, default: true },
    pickupAvailable: { type: Boolean, default: true },
    pickupSettings: {
      enabled: { type: Boolean, default: true },
      operatingHours: {
        open: { type: String, default: '07:00' },
        close: { type: String, default: '22:00' },
      },
      availableDays: { type: [String], default: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
      prepTimeMins: { type: Number, default: 15, min: 5, max: 180 },
      instructions: { type: String, default: '' },
      maxCapacityPerSlot: { type: Number, default: 15, min: 1, max: 200 },
    },
    onlineOrderingHistory: [
      {
        previousEnabled: Boolean,
        newEnabled: Boolean,
        reason: String,
        changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        changedByName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    estimatedDeliveryMins: { type: Number, default: 25 },
    minOrderPaise: { type: Number, default: 9900 },
    deliveryFeePaise: { type: Number, default: 2000 },
    freeDeliveryAbovePaise: { type: Number, default: 49900 },
    creditEnabled: { type: Boolean, default: true },
    creditPolicyText: {
      type: String,
      default: 'Interest-free monthly household Khata credit for verified neighborhood shoppers.',
    },
    creditMaxLimitPaise: { type: Number, default: 5000000 },
    creditMinOrderPaise: { type: Number, default: 0 },
    creditMaxOrderPaise: { type: Number, default: 2500000 },
    creditDefaultTenureDays: { type: Number, min: 1, max: 365, default: 15 },
    creditDueDateRule: {
      type: String,
      enum: ['order_date', 'invoice_date', 'fixed_tenure', 'days_after_purchase', 'fixed_calendar_day'],
      default: 'days_after_purchase',
    },
    creditAllowPartialRepayment: { type: Boolean, default: true },
    creditAllowCashRepayment: { type: Boolean, default: true },
    creditRequireDocs: { type: Boolean, default: false },
    creditBlockWhenOverdue: { type: Boolean, default: true },
    codEnabled: { type: Boolean, default: true },
    codMaxOrderPaise: { type: Number, default: 1000000 },
    codFeePaise: { type: Number, default: 0 },
    slotCapacityPerWindow: { type: Number, default: 15 },
    acceptedPaymentModes: {
      type: [String],
      default: ['upi', 'card', 'netbanking', 'cash', 'shopkeeper_credit', 'lender_financing'],
    },
    ratingAvg: { type: Number, default: 4.5 },
    ratingCount: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['draft', 'submitted', 'pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    accountStatus: {
      type: String,
      enum: ['active', 'inactive', 'blocked', 'suspended'],
      default: 'active',
      index: true,
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 'additional_docs_required'],
      default: 'pending',
      index: true,
    },
    blockedReason: String,
    rejectionReason: String,
    suspendedUntil: Date,
    lastActiveAt: Date,
    assignedReviewerId: { type: Schema.Types.ObjectId, ref: 'User' },
    internalNotes: String,
    documents: [
      {
        docId: String,
        docType: { type: String, required: true },
        name: { type: String, required: true },
        url: { type: String, default: '' },
        fileKey: String,
        publicId: String,
        storageType: { type: String, enum: ['cloudinary', 'local_private'], default: 'local_private' },
        mimeType: String,
        sizeBytes: Number,
        status: {
          type: String,
          enum: ['not_submitted', 'submitted', 'under_review', 'verified', 'rejected', 'expired', 'additional_info_required'],
          default: 'submitted',
        },
        rejectionReason: String,
        internalNotes: String,
        version: { type: Number, default: 1 },
        previousVersions: [{ url: String, fileKey: String, uploadedAt: Date, status: String }],
        verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        verifiedAt: Date,
        expiresAt: Date,
        expiryNotifiedAt: Date,
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    bankDetails: {
      accountHolderName: String,
      accountNumberEncrypted: String,
      accountNumberMasked: String,
      ifscCode: String,
      bankName: String,
      bankCode: String,
      branchName: String,
      branchAddress: String,
      bankCity: String,
      bankDistrict: String,
      bankState: String,
      micrCode: String,
      bankContact: String,
      ifscLookupStatus: {
        type: String,
        enum: ['not_checked', 'verified', 'invalid', 'unavailable'],
        default: 'not_checked',
      },
      ifscVerifiedAt: Date,
      upiId: String,
      verificationStatus: {
        type: String,
        enum: ['not_submitted', 'pending_verification', 'verified', 'rejected', 'update_requested'],
        default: 'pending_verification',
      },
      verificationNotes: String,
      verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      verifiedAt: Date,
    },
    bankDetailsHistory: [
      {
        action: String,
        accountHolderName: String,
        accountNumberMasked: String,
        bankName: String,
        bankCode: String,
        ifscCode: String,
        branchName: String,
        ifscLookupStatus: String,
        verificationStatus: String,
        notes: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    yearsInOperation: { type: Number, min: 0, max: 150 },
    gstRegistered: { type: Boolean, default: false },
    fssaiNumber: { type: String, trim: true },
    weeklyOffDays: { type: [String], default: [] },
    secondaryMobile: { type: String, trim: true },
    locationHierarchy: {
      countryId: { type: Schema.Types.ObjectId, ref: 'LocationNode' },
      stateId: { type: Schema.Types.ObjectId, ref: 'LocationNode' },
      cityId: { type: Schema.Types.ObjectId, ref: 'LocationNode' },
      areaId: { type: Schema.Types.ObjectId, ref: 'LocationNode' },
    },
    onboardingStep: { type: Number, min: 1, max: 8, default: 1 },
    onboardingDraft: { type: Schema.Types.Mixed, default: {} },
    requestedDocuments: { type: [String], default: [] },
    acceptedAgreements: [
      {
        templateId: { type: Schema.Types.ObjectId, ref: 'AgreementTemplate' },
        agreementCode: String,
        version: String,
        acceptedAt: { type: Date, default: Date.now },
        ipAddress: String,
      },
    ],
    packagingConfig: {
      defaultPackagingType: { type: String, default: 'Carry Bag' },
      materialOptions: { type: [String], default: ['Carry Bag', 'Corrugated Box', 'Tamper-Evident Pouch', 'Crate'] },
      requireSealVerification: { type: Boolean, default: false },
      autoPrintSlip: { type: Boolean, default: true },
      specialHandlingInstructions: String,
    },
    deliveryConfig: {
      modes: { type: [String], default: ['shop_delivery', 'platform_delivery', 'store_pickup'] },
      defaultCarrier: {
        type: String,
        enum: ['shop_rider', 'platform_partner', 'delhivery_one'],
        default: 'shop_rider',
      },
      delhiveryOneConfigured: { type: Boolean, default: false },
      delhiveryClientCode: String,
      baseFeePaise: { type: Number, default: 2000, min: 0 },
      freeAbovePaise: { type: Number, default: 49900, min: 0 },
      maxRadiusKm: { type: Number, default: 6, min: 1, max: 100 },
    },
    notificationPrefs: {
      orders: { type: Boolean, default: true },
      orderAcceptance: { type: Boolean, default: true },
      orderCancellation: { type: Boolean, default: true },
      deliveryUpdates: { type: Boolean, default: true },
      paymentUpdates: { type: Boolean, default: true },
      lowStock: { type: Boolean, default: true },
      b2bOrders: { type: Boolean, default: true },
      khataDue: { type: Boolean, default: true },
      wholesalerCredit: { type: Boolean, default: true },
      payouts: { type: Boolean, default: true },
      staffSecurityAlerts: { type: Boolean, default: true },
      documentUpdates: { type: Boolean, default: true },
      promotions: { type: Boolean, default: true },
      inAppEnabled: { type: Boolean, default: true },
      smsEnabled: { type: Boolean, default: true },
      emailEnabled: { type: Boolean, default: true },
      pushEnabled: { type: Boolean, default: false },
      quietHoursEnabled: { type: Boolean, default: false },
      quietHoursStart: { type: String, default: '22:00' },
      quietHoursEnd: { type: String, default: '07:00' },
    },
    approvalHistory: [
      {
        action: String,
        previousStatus: String,
        newStatus: String,
        decision: String,
        reason: String,
        notes: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    statusHistory: [
      {
        previousStatus: String,
        newStatus: String,
        reason: String,
        suspendedUntil: Date,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    isFeatured: { type: Boolean, default: false },
    discoveryVisible: { type: Boolean, default: true, index: true },
    acceptingOrders: { type: Boolean, default: true },
    temporarilyClosed: { type: Boolean, default: false },
    closureReason: { type: String, trim: true, maxlength: 300 },
    showPublicContact: { type: Boolean, default: false },
    bannerImage: String,
    staffIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
shopSchema.index({ location: '2dsphere' });
shopSchema.index({ name: 'text', address: 'text' });
shopSchema.index({ approvalStatus: 1, accountStatus: 1, discoveryVisible: 1, serviceablePincodes: 1 });

export const Shop = mongoose.model<IShop>('Shop', shopSchema);

export const BUSINESS_CATEGORIES = [
  'Kirana Stores',
  'Retail Grocery Stores',
  'Restaurants',
  'Hotels',
  'Cafes',
  'Cloud Kitchens',
  'Canteens',
  'Sweet Shops',
  'Bakeries',
  'Caterers',
  'Hostels',
  'Supermarkets',
  'Food Businesses',
  'Other Registered Businesses',
] as const;

export const WHOLESALER_CATEGORIES = [
  'Grocery Wholesalers',
  'FMCG Distributors',
  'Rice Mills',
  'Flour Mills',
  'Oil Distributors',
  'Pulses Wholesalers',
  'Dry Fruit Wholesalers',
  'Packaged Food Distributors',
  'Beverage Distributors',
  'Dairy Suppliers',
  'Restaurant Supply Vendors',
] as const;

export interface IB2BCategoryConfig extends Document {
  kind: 'business_buyer' | 'wholesaler';
  name: string;
  slug: string;
  description?: string;
  requiresGstin: boolean;
  displayOrder: number;
  isActive: boolean;
}

const b2bCategoryConfigSchema = new Schema<IB2BCategoryConfig>(
  {
    kind: { type: String, enum: ['business_buyer', 'wholesaler'], required: true, index: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, lowercase: true, trim: true },
    description: { type: String, default: '' },
    requiresGstin: { type: Boolean, default: false },
    displayOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);
b2bCategoryConfigSchema.index({ kind: 1, slug: 1 }, { unique: true });

export const B2BCategoryConfig = mongoose.model<IB2BCategoryConfig>('B2BCategoryConfig', b2bCategoryConfigSchema);

export interface IBusinessDocument {
  name: string;
  url: string;
  fileKey?: string;
  publicId?: string;
  storageType?: 'cloudinary' | 'local_private';
  docType: string;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAt: Date;
}

export interface IBusinessProfile extends Document {
  businessBuyerCode?: string;
  userId: Types.ObjectId;
  businessName: string;
  ownerName: string;
  mobile: string;
  email?: string;
  businessEmail?: string;
  businessType: string;
  businessAddress: string;
  pincode: string;
  city: string;
  district?: string;
  state: string;
  ownerMobile?: string;
  ownerEmail?: string;
  ownerAddress?: string;
  ownerPincode?: string;
  ownerDistrict?: string;
  ownerState?: string;
  panNumber?: string;
  panStatus: 'pending' | 'verified' | 'rejected';
  gstin?: string;
  registrationNumber?: string;
  documents: IBusinessDocument[];
  verificationStatus: ApprovalStatus;
  verificationNotes?: string;
  requestedDocuments?: string[];
  rejectionReason?: string;
  suspensionReason?: string;
  termsAcceptedAt?: Date;
  privacyAcceptedAt?: Date;
  submittedAt?: Date;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const businessProfileSchema = new Schema<IBusinessProfile>(
  {
    businessBuyerCode: { type: String, unique: true, sparse: true, trim: true, uppercase: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    businessName: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    businessEmail: { type: String, trim: true, lowercase: true },
    businessType: { type: String, required: true, default: 'Kirana Stores' },
    businessAddress: { type: String, required: true },
    pincode: { type: String, required: true, index: true },
    city: { type: String, default: 'Bhopal' },
    district: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    ownerMobile: String,
    ownerEmail: { type: String, trim: true, lowercase: true },
    ownerAddress: String,
    ownerPincode: String,
    ownerDistrict: String,
    ownerState: String,
    panNumber: { type: String, trim: true, uppercase: true },
    panStatus: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
    gstin: { type: String, trim: true, uppercase: true },
    registrationNumber: { type: String, trim: true },
    documents: [
      {
        name: String,
        url: String,
        fileKey: String,
        publicId: String,
        storageType: { type: String, enum: ['cloudinary', 'local_private'], default: 'local_private' },
        docType: String,
        mimeType: String,
        sizeBytes: Number,
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    verificationNotes: String,
    requestedDocuments: { type: [String], default: [] },
    rejectionReason: String,
    suspensionReason: String,
    termsAcceptedAt: Date,
    privacyAcceptedAt: Date,
    submittedAt: { type: Date, default: Date.now },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
  },
  { timestamps: true }
);

export const BusinessProfile = mongoose.model<IBusinessProfile>('BusinessProfile', businessProfileSchema);

export interface IWholesalerOwnerDetails {
  fullName: string;
  mobile: string;
  alternateMobile?: string;
  email?: string;
  alternateEmail?: string;
  website?: string;
  cinNumber?: string;
  establishmentDate?: Date;
  profileImageUrl?: string;
  panNumber?: string;
  designation?: string;
  address?: string;
  pincode?: string;
  district?: string;
  city?: string;
  state?: string;
}

export interface IWholesaler extends Document {
  wholesalerCode?: string;
  ownerId: Types.ObjectId;
  companyName: string;
  normalizedCompanyName?: string;
  registrationIdempotencyKey?: string;
  businessName?: string;
  businessRegistrationNumber?: string;
  companyLogoUrl?: string;
  slug: string;
  category: string;
  businessType?: string;
  registrationType?: string;
  wholesaleCategories: string[];
  productsSupplied: string[];
  brandsDistributed: string[];
  description: string;
  mobile: string;
  alternateMobile?: string;
  email?: string;
  alternateEmail?: string;
  website?: string;
  cinNumber?: string;
  establishmentDate?: Date;
  profileImageUrl?: string;
  panNumber?: string;
  panStatus?: 'pending' | 'verified' | 'rejected';
  gstin?: string;
  fssaiNumber?: string;
  fssaiExpiryDate?: Date;
  operatingSince?: number;
  address: string;
  areaName?: string;
  warehouseAddress?: string;
  pincode: string;
  district?: string;
  city: string;
  state: string;
  country?: string;
  primaryZoneCode?: string;
  serviceablePincodes: string[];
  serviceAreaConfigs?: Array<{
    pincode: string;
    city?: string;
    state?: string;
    deliveryAvailable: boolean;
    warehouseId?: Types.ObjectId;
    estimatedDeliveryHours?: number;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    isActive: boolean;
    updatedAt?: Date;
    updatedBy?: Types.ObjectId;
  }>;
  locationHistory?: {
    address: string;
    pincode: string;
    city: string;
    state: string;
    areaName?: string;
    zoneCode?: string;
    changedAt: Date;
    changedBy?: Types.ObjectId;
  }[];
  deliveryAvailable: boolean;
  deliveryRadiusKm?: number;
  deliveryDays?: string[];
  warehouseLocations?: string[];
  minOrderPaise: number;
  deliveryChargePaise: number;
  freeDeliveryAbovePaise: number;
  dispatchTimeHours: number;
  supplierCreditEnabled: boolean;
  requireRetailerApproval?: boolean;
  bankDetails?: {
    holderName?: string;
    bankName?: string;
    accountNumberMasked?: string;
    accountNumberEncrypted?: string;
    ifscCode?: string;
    branchName?: string;
    verified?: boolean;
    updatedAt?: Date;
  };
  invoiceConfig?: {
    seriesPrefix?: string;
    nextSeq?: number;
    defaultTerms?: string;
  };
  creditSettings?: {
    defaultCreditLimitPaise?: number;
    defaultTenureDays?: number;
    defaultDueDateRule?: 'net_days' | 'end_of_month' | 'fixed_cycle';
    creditPostingTrigger?: 'on_dispatch' | 'on_confirmation';
    minCreditRequestPaise?: number;
    maxCreditLimitPaise?: number;
    maxOutstandingPaise?: number;
    minPurchaseForCreditPaise?: number;
    maxCreditPerOrderPaise?: number;
    creditEligibilityPolicy?: 'all_approved_retailers' | 'gst_verified_only' | 'custom_whitelist';
    requireApproval?: boolean;
    reminderCooldownHours?: number;
    terms?: string;
  };
  ratingAvg: number;
  ratingCount: number;
  approvalStatus: ApprovalStatus;
  accountStatus?: 'active' | 'inactive' | 'blocked' | 'suspended';
  verificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 'additional_docs_required';
  blockedReason?: string;
  suspendedUntil?: Date;
  lastActiveAt?: Date;
  assignedReviewerId?: Types.ObjectId;
  internalNotes?: string;
  verificationNotes?: string;
  requestedDocuments?: string[];
  rejectionReason?: string;
  suspensionReason?: string;
  ownerDetails?: IWholesalerOwnerDetails;
  documents: Array<
    IBusinessDocument & {
      docId?: string;
      status?: 'not_submitted' | 'submitted' | 'under_review' | 'verified' | 'rejected' | 'expired' | 'additional_info_required';
      rejectionReason?: string;
      internalNotes?: string;
      version?: number;
      previousVersions?: Array<{ url: string; fileKey?: string; uploadedAt: Date; status?: string }>;
      verifiedBy?: Types.ObjectId;
      verifiedAt?: Date;
    }
  >;
  approvalHistory?: Array<{
    action: string;
    previousStatus?: string;
    newStatus: string;
    decision?: string;
    reason?: string;
    notes?: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  statusHistory?: Array<{
    previousStatus?: string;
    newStatus: string;
    reason?: string;
    suspendedUntil?: Date;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
  termsAcceptedAt?: Date;
  privacyAcceptedAt?: Date;
  submittedAt?: Date;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  isFeatured: boolean;
  discoveryVisible?: boolean;
  acceptingOrders?: boolean;
  temporarilyClosed?: boolean;
  closureReason?: string;
  showPublicContact?: boolean;
  bannerImage?: string;
  staffIds: Types.ObjectId[];
  createdAt?: Date;
  updatedAt?: Date;
}

const wholesalerSchema = new Schema<IWholesaler>(
  {
    wholesalerCode: { type: String, unique: true, sparse: true, trim: true, uppercase: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    companyName: { type: String, required: true, trim: true },
    normalizedCompanyName: { type: String, lowercase: true, trim: true, index: true },
    registrationIdempotencyKey: { type: String, trim: true },
    businessName: { type: String, trim: true },
    businessRegistrationNumber: { type: String, trim: true },
    companyLogoUrl: String,
    slug: { type: String, required: true, unique: true, lowercase: true },
    category: { type: String, required: true, default: 'Grocery Wholesaler' },
    businessType: { type: String, default: 'Grocery Wholesaler', trim: true },
    registrationType: { type: String, default: 'Sole Proprietorship', trim: true },
    wholesaleCategories: { type: [String], default: [] },
    productsSupplied: { type: [String], default: [] },
    brandsDistributed: { type: [String], default: [] },
    description: { type: String, default: '' },
    mobile: { type: String, required: true, index: true },
    alternateMobile: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    alternateEmail: { type: String, trim: true, lowercase: true },
    website: { type: String, trim: true },
    cinNumber: { type: String, uppercase: true, trim: true },
    establishmentDate: Date,
    profileImageUrl: String,
    panNumber: { type: String, uppercase: true, trim: true },
    panStatus: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
    gstin: { type: String, uppercase: true, trim: true },
    fssaiNumber: { type: String, trim: true },
    fssaiExpiryDate: Date,
    operatingSince: Number,
    address: { type: String, required: true },
    areaName: { type: String, trim: true },
    warehouseAddress: { type: String, default: '' },
    pincode: { type: String, required: true, index: true },
    district: { type: String, default: 'Bhopal' },
    city: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    country: { type: String, default: 'India' },
    primaryZoneCode: { type: String, uppercase: true, trim: true },
    serviceablePincodes: { type: [String], default: [], index: true },
    serviceAreaConfigs: {
      type: [
        {
          pincode: { type: String, required: true, trim: true },
          city: { type: String, default: '' },
          state: { type: String, default: '' },
          deliveryAvailable: { type: Boolean, default: true },
          warehouseId: { type: Schema.Types.ObjectId, ref: 'WholesalerWarehouse' },
          estimatedDeliveryHours: { type: Number, default: 24 },
          minOrderPaise: { type: Number, default: 0 },
          deliveryChargePaise: { type: Number, default: 0 },
          isActive: { type: Boolean, default: true },
          updatedAt: { type: Date, default: Date.now },
          updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        },
      ],
      default: [],
    },
    locationHistory: [
      {
        address: String,
        pincode: String,
        city: String,
        state: String,
        areaName: String,
        zoneCode: String,
        changedAt: { type: Date, default: Date.now },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    deliveryAvailable: { type: Boolean, default: true },
    deliveryRadiusKm: { type: Number, default: 25 },
    deliveryDays: { type: [String], default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
    warehouseLocations: { type: [String], default: [] },
    minOrderPaise: { type: Number, default: 250000 },
    deliveryChargePaise: { type: Number, default: 15000 },
    freeDeliveryAbovePaise: { type: Number, default: 1500000 },
    dispatchTimeHours: { type: Number, default: 24 },
    supplierCreditEnabled: { type: Boolean, default: true },
    requireRetailerApproval: { type: Boolean, default: false },
    bankDetails: {
      holderName: String,
      bankName: String,
      accountNumberMasked: String,
      accountNumberEncrypted: { type: String, select: false },
      ifscCode: String,
      branchName: String,
      verified: { type: Boolean, default: false },
      updatedAt: Date,
    },
    invoiceConfig: {
      seriesPrefix: { type: String, default: 'RH-INV' },
      nextSeq: { type: Number, default: 1001 },
      defaultTerms: { type: String, default: 'Supply subject to Indore/Bhopal jurisdiction. Pay within agreed credit days.' },
    },
    creditSettings: {
      defaultCreditLimitPaise: { type: Number, default: 10000000 },
      defaultTenureDays: { type: Number, default: 30 },
      defaultDueDateRule: { type: String, enum: ['net_days', 'end_of_month', 'fixed_cycle'], default: 'net_days' },
      creditPostingTrigger: { type: String, enum: ['on_dispatch', 'on_confirmation'], default: 'on_dispatch' },
      minCreditRequestPaise: { type: Number, default: 500000 },
      maxCreditLimitPaise: { type: Number, default: 50000000 },
      maxOutstandingPaise: { type: Number, default: 50000000 },
      minPurchaseForCreditPaise: { type: Number, default: 0 },
      maxCreditPerOrderPaise: { type: Number, default: 0 },
      creditEligibilityPolicy: { type: String, enum: ['all_approved_retailers', 'gst_verified_only', 'custom_whitelist'], default: 'all_approved_retailers' },
      requireApproval: { type: Boolean, default: true },
      reminderCooldownHours: { type: Number, default: 24 },
      terms: { type: String, default: 'Standard B2B net credit settlement terms' },
    },
    ratingAvg: { type: Number, default: 4.6 },
    ratingCount: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['draft', 'submitted', 'pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    accountStatus: {
      type: String,
      enum: ['active', 'inactive', 'blocked', 'suspended'],
      default: 'active',
      index: true,
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 'additional_docs_required'],
      default: 'pending',
      index: true,
    },
    blockedReason: String,
    suspendedUntil: Date,
    lastActiveAt: Date,
    assignedReviewerId: { type: Schema.Types.ObjectId, ref: 'User' },
    internalNotes: String,
    verificationNotes: String,
    requestedDocuments: { type: [String], default: [] },
    rejectionReason: String,
    suspensionReason: String,
    ownerDetails: {
      fullName: String,
      mobile: String,
      email: String,
      panNumber: String,
      designation: { type: String, default: 'Owner' },
      address: String,
      pincode: String,
      district: String,
      city: String,
      state: String,
    },
    documents: [
      {
        docId: String,
        name: String,
        url: String,
        fileKey: String,
        publicId: String,
        storageType: { type: String, enum: ['cloudinary', 'local_private'], default: 'local_private' },
        docType: String,
        mimeType: String,
        sizeBytes: Number,
        status: {
          type: String,
          enum: ['not_submitted', 'submitted', 'under_review', 'verified', 'rejected', 'expired', 'additional_info_required'],
          default: 'submitted',
        },
        rejectionReason: String,
        internalNotes: String,
        version: { type: Number, default: 1 },
        previousVersions: [{ url: String, fileKey: String, uploadedAt: Date, status: String }],
        verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        verifiedAt: Date,
        expiresAt: Date,
        expiryNotifiedAt: Date,
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    approvalHistory: [
      {
        action: String,
        previousStatus: String,
        newStatus: String,
        decision: String,
        reason: String,
        notes: String,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    statusHistory: [
      {
        previousStatus: String,
        newStatus: String,
        reason: String,
        suspendedUntil: Date,
        actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        actorName: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    termsAcceptedAt: Date,
    privacyAcceptedAt: Date,
    submittedAt: { type: Date, default: Date.now },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    isFeatured: { type: Boolean, default: false },
    discoveryVisible: { type: Boolean, default: true, index: true },
    acceptingOrders: { type: Boolean, default: true },
    temporarilyClosed: { type: Boolean, default: false },
    closureReason: { type: String, trim: true, maxlength: 300 },
    showPublicContact: { type: Boolean, default: false },
    bannerImage: String,
    staffIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
wholesalerSchema.pre('save', function (next) {
  const normalizedPin = typeof this.pincode === 'string' ? this.pincode.trim() : '';
  if (normalizedPin) {
    this.pincode = normalizedPin;
  }
  const cleanSet = new Set<string>();
  for (const raw of this.serviceablePincodes || []) {
    const p = String(raw || '').trim();
    if (/^\d{6}$/.test(p)) {
      cleanSet.add(p);
    }
  }
  if (cleanSet.size === 0 && /^\d{6}$/.test(normalizedPin)) {
    cleanSet.add(normalizedPin);
  }
  if (typeof this.companyName === 'string') {
    this.companyName = this.companyName.trim();
    this.normalizedCompanyName = this.companyName.replace(/\s+/g, ' ').toLowerCase();
  }
  if (typeof this.gstin === 'string' && !this.gstin.trim()) {
    this.gstin = undefined;
  }
  if (typeof this.panNumber === 'string' && !this.panNumber.trim()) {
    this.panNumber = undefined;
  }
  this.serviceablePincodes = Array.from(cleanSet);
  next();
});

wholesalerSchema.index({ companyName: 'text', category: 'text', businessType: 'text' });
wholesalerSchema.index({ approvalStatus: 1, serviceablePincodes: 1 });
wholesalerSchema.index({ registrationIdempotencyKey: 1 }, { unique: true, sparse: true });
wholesalerSchema.index(
  { gstin: 1 },
  {
    unique: true,
    partialFilterExpression: { gstin: { $type: 'string' }, approvalStatus: { $ne: 'rejected' } },
  }
);
wholesalerSchema.index({ panNumber: 1, normalizedCompanyName: 1 });

export const Wholesaler = mongoose.model<IWholesaler>('Wholesaler', wholesalerSchema);

export interface IWholesalerWarehouse extends Document {
  wholesalerId: Types.ObjectId;
  code: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  lat?: number;
  lng?: number;
  assignedZoneCode?: string;
  serviceablePincodes?: string[];
  managerName?: string;
  managerMobile?: string;
  contactEmail?: string;
  operatingHours?: { open: string; close: string };
  dispatchCutoffTime?: string;
  capacityUnits: number;
  isPrimary: boolean;
  isActive: boolean;
}

const wholesalerWarehouseSchema = new Schema<IWholesalerWarehouse>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, default: 'Bhopal', trim: true },
    state: { type: String, default: 'Madhya Pradesh', trim: true },
    pincode: { type: String, required: true, trim: true },
    lat: Number,
    lng: Number,
    assignedZoneCode: { type: String, uppercase: true, trim: true },
    serviceablePincodes: { type: [String], default: [] },
    managerName: String,
    managerMobile: String,
    contactEmail: String,
    operatingHours: {
      open: { type: String, default: '08:00' },
      close: { type: String, default: '20:00' },
    },
    dispatchCutoffTime: { type: String, default: '17:00' },
    capacityUnits: { type: Number, default: 10000, min: 0 },
    isPrimary: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);
wholesalerWarehouseSchema.index({ wholesalerId: 1, code: 1 }, { unique: true });

export const WholesalerWarehouse = mongoose.model<IWholesalerWarehouse>(
  'WholesalerWarehouse',
  wholesalerWarehouseSchema
);

export const DELIVERY_AVAILABILITY_STATUSES = [
  'available',
  'busy',
  'offline',
  'on_break',
  'inactive',
  'suspended',
] as const;

export type DeliveryAvailabilityStatus = (typeof DELIVERY_AVAILABILITY_STATUSES)[number];

export interface IDeliveryPartner extends Document {
  userId: Types.ObjectId;
  shopId?: Types.ObjectId;
  staffCode?: string;
  fullName?: string;
  mobile?: string;
  email?: string;
  profilePhotoUrl?: string;
  gender?: string;
  address?: string;
  emergencyContact?: string;
  vehicleType: 'bike' | 'scooter' | 'mini_truck' | 'tempo' | 'bicycle' | 'van';
  vehicleNumber: string;
  licenseNumber: string;
  licenseExpiryDate?: Date;
  city?: string;
  state?: string;
  pincode?: string;
  assignedZoneCodes?: string[];
  serviceablePincodes: string[];
  verificationStatus: ApprovalStatus;
  employmentStatus?: 'active' | 'inactive' | 'suspended';
  availabilityStatus?: DeliveryAvailabilityStatus;
  availabilityUpdatedAt?: Date;
  lastActiveAt?: Date;
  currentDeliveryId?: Types.ObjectId;
  currentOrderId?: Types.ObjectId;
  suspensionReason?: string;
  isAvailable: boolean;
  totalDeliveries: number;
  failedDeliveries?: number;
  cancelledAssignments?: number;
  avgDeliveryTimeMins?: number;
  totalEarningsPaise: number;
  ratingAvg: number;
  createdBy?: Types.ObjectId;
}

const deliveryPartnerSchema = new Schema<IDeliveryPartner>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', index: true },
    staffCode: { type: String, trim: true, uppercase: true, sparse: true, index: true },
    fullName: { type: String, trim: true },
    mobile: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    profilePhotoUrl: String,
    gender: String,
    address: String,
    emergencyContact: String,
    vehicleType: {
      type: String,
      enum: ['bike', 'scooter', 'mini_truck', 'tempo', 'bicycle', 'van'],
      default: 'bike',
    },
    vehicleNumber: { type: String, required: true, uppercase: true },
    licenseNumber: { type: String, required: true, uppercase: true },
    licenseExpiryDate: Date,
    city: { type: String, default: 'Bhopal', trim: true },
    state: { type: String, default: 'Madhya Pradesh', trim: true },
    pincode: { type: String, trim: true },
    assignedZoneCodes: { type: [String], default: [] },
    serviceablePincodes: { type: [String], default: [], index: true },
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    employmentStatus: {
      type: String,
      enum: ['active', 'inactive', 'suspended'],
      default: 'active',
      index: true,
    },
    availabilityStatus: {
      type: String,
      enum: DELIVERY_AVAILABILITY_STATUSES,
      default: 'available',
      index: true,
    },
    availabilityUpdatedAt: Date,
    lastActiveAt: Date,
    currentDeliveryId: { type: Schema.Types.ObjectId, ref: 'Delivery' },
    currentOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    suspensionReason: String,
    isAvailable: { type: Boolean, default: true },
    totalDeliveries: { type: Number, default: 0 },
    failedDeliveries: { type: Number, default: 0 },
    cancelledAssignments: { type: Number, default: 0 },
    avgDeliveryTimeMins: { type: Number, default: 0 },
    totalEarningsPaise: { type: Number, default: 0 },
    ratingAvg: { type: Number, default: 4.7 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
deliveryPartnerSchema.index({ shopId: 1, employmentStatus: 1, availabilityStatus: 1 });

export const DeliveryPartner = mongoose.model<IDeliveryPartner>('DeliveryPartner', deliveryPartnerSchema);
