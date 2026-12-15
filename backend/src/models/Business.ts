import mongoose, { Document, Schema, Types } from 'mongoose';
import { ApprovalStatus } from './User.js';

export interface IPincodeServiceArea extends Document {
  pincode: string;
  areaName: string;
  city: string;
  state: string;
  isServiceable: boolean;
  deliveryRadiusKm: number;
  location: { type: 'Point'; coordinates: [number, number] };
}

const pincodeServiceAreaSchema = new Schema<IPincodeServiceArea>(
  {
    pincode: { type: String, required: true, unique: true, trim: true },
    areaName: { type: String, required: true, trim: true },
    city: { type: String, required: true, default: 'Bhopal', index: true },
    state: { type: String, required: true, default: 'Madhya Pradesh' },
    isServiceable: { type: Boolean, default: true, index: true },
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

export interface IShop extends Document {
  ownerId: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  mobile: string;
  address: string;
  pincode: string;
  city: string;
  state: string;
  serviceablePincodes: string[];
  deliveryRadiusKm: number;
  location: { type: 'Point'; coordinates: [number, number] };
  operatingHours: { open: string; close: string };
  isOpen: boolean;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  estimatedDeliveryMins: number;
  minOrderPaise: number;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number;
  creditEnabled: boolean;
  acceptedPaymentModes: string[];
  ratingAvg: number;
  ratingCount: number;
  approvalStatus: ApprovalStatus;
  isFeatured: boolean;
  bannerImage?: string;
  staffIds: Types.ObjectId[];
}

const shopSchema = new Schema<IShop>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, default: '' },
    mobile: { type: String, required: true },
    address: { type: String, required: true },
    pincode: { type: String, required: true, index: true },
    city: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    serviceablePincodes: { type: [String], default: [], index: true },
    deliveryRadiusKm: { type: Number, default: 6 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [77.4126, 23.2599] },
    },
    operatingHours: {
      open: { type: String, default: '07:00' },
      close: { type: String, default: '22:00' },
    },
    isOpen: { type: Boolean, default: true },
    deliveryAvailable: { type: Boolean, default: true },
    pickupAvailable: { type: Boolean, default: true },
    estimatedDeliveryMins: { type: Number, default: 25 },
    minOrderPaise: { type: Number, default: 9900 },
    deliveryFeePaise: { type: Number, default: 2000 },
    freeDeliveryAbovePaise: { type: Number, default: 49900 },
    creditEnabled: { type: Boolean, default: true },
    acceptedPaymentModes: {
      type: [String],
      default: ['upi', 'card', 'netbanking', 'cash', 'shopkeeper_credit', 'lender_financing'],
    },
    ratingAvg: { type: Number, default: 4.5 },
    ratingCount: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    isFeatured: { type: Boolean, default: false },
    bannerImage: String,
    staffIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
shopSchema.index({ location: '2dsphere' });
shopSchema.index({ name: 'text', address: 'text' });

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

export interface IBusinessProfile extends Document {
  userId: Types.ObjectId;
  businessName: string;
  ownerName: string;
  mobile: string;
  email?: string;
  businessType: string;
  businessAddress: string;
  pincode: string;
  city: string;
  state: string;
  gstin?: string;
  registrationNumber?: string;
  documents: { name: string; url: string; docType: string; uploadedAt: Date }[];
  verificationStatus: ApprovalStatus;
  verificationNotes?: string;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
}

const businessProfileSchema = new Schema<IBusinessProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    businessName: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true },
    email: String,
    businessType: { type: String, required: true, default: 'Kirana Stores' },
    businessAddress: { type: String, required: true },
    pincode: { type: String, required: true, index: true },
    city: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    gstin: { type: String, trim: true, uppercase: true },
    registrationNumber: { type: String, trim: true },
    documents: [
      {
        name: String,
        url: String,
        docType: String,
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    verificationNotes: String,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
  },
  { timestamps: true }
);

export const BusinessProfile = mongoose.model<IBusinessProfile>('BusinessProfile', businessProfileSchema);

export interface IWholesaler extends Document {
  ownerId: Types.ObjectId;
  companyName: string;
  slug: string;
  category: string;
  description: string;
  mobile: string;
  email?: string;
  gstin?: string;
  address: string;
  pincode: string;
  city: string;
  state: string;
  serviceablePincodes: string[];
  minOrderPaise: number;
  deliveryChargePaise: number;
  freeDeliveryAbovePaise: number;
  dispatchTimeHours: number;
  supplierCreditEnabled: boolean;
  ratingAvg: number;
  ratingCount: number;
  approvalStatus: ApprovalStatus;
  isFeatured: boolean;
  bannerImage?: string;
  staffIds: Types.ObjectId[];
}

const wholesalerSchema = new Schema<IWholesaler>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    companyName: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    category: { type: String, required: true, default: 'Grocery Wholesalers' },
    description: { type: String, default: '' },
    mobile: { type: String, required: true },
    email: String,
    gstin: { type: String, uppercase: true, trim: true },
    address: { type: String, required: true },
    pincode: { type: String, required: true, index: true },
    city: { type: String, default: 'Bhopal' },
    state: { type: String, default: 'Madhya Pradesh' },
    serviceablePincodes: { type: [String], default: [], index: true },
    minOrderPaise: { type: Number, default: 250000 },
    deliveryChargePaise: { type: Number, default: 15000 },
    freeDeliveryAbovePaise: { type: Number, default: 1500000 },
    dispatchTimeHours: { type: Number, default: 24 },
    supplierCreditEnabled: { type: Boolean, default: true },
    ratingAvg: { type: Number, default: 4.6 },
    ratingCount: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    isFeatured: { type: Boolean, default: false },
    bannerImage: String,
    staffIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
wholesalerSchema.index({ companyName: 'text', category: 'text' });

export const Wholesaler = mongoose.model<IWholesaler>('Wholesaler', wholesalerSchema);

export interface IDeliveryPartner extends Document {
  userId: Types.ObjectId;
  vehicleType: 'bike' | 'scooter' | 'mini_truck' | 'tempo';
  vehicleNumber: string;
  licenseNumber: string;
  serviceablePincodes: string[];
  verificationStatus: ApprovalStatus;
  isAvailable: boolean;
  totalDeliveries: number;
  totalEarningsPaise: number;
  ratingAvg: number;
}

const deliveryPartnerSchema = new Schema<IDeliveryPartner>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    vehicleType: { type: String, enum: ['bike', 'scooter', 'mini_truck', 'tempo'], default: 'bike' },
    vehicleNumber: { type: String, required: true, uppercase: true },
    licenseNumber: { type: String, required: true, uppercase: true },
    serviceablePincodes: { type: [String], default: [], index: true },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'pending',
      index: true,
    },
    isAvailable: { type: Boolean, default: true },
    totalDeliveries: { type: Number, default: 0 },
    totalEarningsPaise: { type: Number, default: 0 },
    ratingAvg: { type: Number, default: 4.7 },
  },
  { timestamps: true }
);

export const DeliveryPartner = mongoose.model<IDeliveryPartner>('DeliveryPartner', deliveryPartnerSchema);
