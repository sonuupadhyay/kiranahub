import mongoose, { Document, Schema, Types } from 'mongoose';

export type RoleName =
  | 'customer'
  | 'business_buyer'
  | 'retail_shopkeeper'
  | 'wholesaler'
  | 'delivery_partner'
  | 'admin'
  | 'super_admin';

export type ApprovalStatus = 'pending' | 'under_review' | 'approved' | 'rejected' | 'additional_docs_required' | 'suspended';

export interface IUser extends Document {
  fullName: string;
  mobile: string;
  email?: string;
  passwordHash?: string;
  roles: RoleName[];
  activeRole: RoleName;
  status: 'active' | 'suspended' | 'deletion_requested' | 'deleted';
  verificationStatus?: ApprovalStatus;
  blockedReason?: string;
  twoFactorEnabled?: boolean;
  wishlistProductIds: Types.ObjectId[];
  deliveryLocation?: {
    pincode: string;
    areaName?: string;
    city?: string;
    state?: string;
    updatedAt?: Date;
  };
  notificationPrefs: {
    inApp: boolean;
    email: boolean;
    sms: boolean;
    whatsapp: boolean;
  };
  preferredLanguage?: 'en' | 'hi';
  termsAcceptedAt?: Date;
  referralCode?: string;
  referredBy?: Types.ObjectId;
  deletionRequestedAt?: Date;
  lastLoginAt?: Date;
  failedLoginAttempts: number;
  lockedUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    mobile: { type: String, required: true, unique: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
    passwordHash: { type: String, select: false },
    roles: {
      type: [String],
      enum: ['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner', 'admin', 'super_admin'],
      default: ['customer'],
    },
    activeRole: {
      type: String,
      enum: ['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner', 'admin', 'super_admin'],
      default: 'customer',
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'deletion_requested', 'deleted'],
      default: 'active',
      index: true,
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'approved',
    },
    blockedReason: String,
    twoFactorEnabled: { type: Boolean, default: false },
    wishlistProductIds: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
    deliveryLocation: {
      pincode: { type: String, trim: true },
      areaName: { type: String, trim: true },
      city: { type: String, trim: true },
      state: { type: String, trim: true },
      updatedAt: Date,
    },
    notificationPrefs: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: true },
      whatsapp: { type: Boolean, default: false },
    },
    preferredLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
    termsAcceptedAt: Date,
    referralCode: { type: String, trim: true, uppercase: true, sparse: true, unique: true },
    referredBy: { type: Schema.Types.ObjectId, ref: 'User' },
    deletionRequestedAt: Date,
    lastLoginAt: Date,
    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: Date,
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', userSchema);

export interface IUserRole extends Document {
  userId: Types.ObjectId;
  role: RoleName;
  approvalStatus: ApprovalStatus;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  notes?: string;
}

const userRoleSchema = new Schema<IUserRole>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: {
      type: String,
      enum: ['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner', 'admin', 'super_admin'],
      required: true,
    },
    approvalStatus: {
      type: String,
      enum: ['pending', 'under_review', 'approved', 'rejected', 'additional_docs_required', 'suspended'],
      default: 'approved',
      index: true,
    },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    notes: String,
  },
  { timestamps: true }
);
userRoleSchema.index({ userId: 1, role: 1 }, { unique: true });

export const UserRole = mongoose.model<IUserRole>('UserRole', userRoleSchema);

export interface ISession extends Document {
  userId: Types.ObjectId;
  refreshTokenHash: string;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: Date;
  revokedAt?: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    userAgent: String,
    ipAddress: String,
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revokedAt: Date,
  },
  { timestamps: true }
);

export const Session = mongoose.model<ISession>('Session', sessionSchema);

export interface IOTPRequest extends Document {
  mobile: string;
  purpose: 'register' | 'login' | 'forgot_password' | 'verify_action';
  otpHash: string;
  attempts: number;
  verifiedAt?: Date;
  invalidatedAt?: Date;
  expiresAt: Date;
}

const otpRequestSchema = new Schema<IOTPRequest>(
  {
    mobile: { type: String, required: true, index: true },
    purpose: {
      type: String,
      enum: ['register', 'login', 'forgot_password', 'verify_action'],
      default: 'login',
    },
    otpHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: Date,
    invalidatedAt: Date,
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: true }
);

export const OTPRequest = mongoose.model<IOTPRequest>('OTPRequest', otpRequestSchema);

export interface IAddress extends Document {
  userId: Types.ObjectId;
  label: string;
  recipientName: string;
  mobile: string;
  line1: string;
  line2?: string;
  landmark?: string;
  pincode: string;
  city: string;
  state: string;
  addressType: 'home' | 'office' | 'other' | 'business' | 'warehouse';
  location?: {
    type: 'Point';
    coordinates: [number, number]; // [lng, lat]
  };
  isDefault: boolean;
}

const addressSchema = new Schema<IAddress>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    label: { type: String, default: 'Home', trim: true },
    recipientName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    line1: { type: String, required: true, trim: true },
    line2: { type: String, trim: true },
    landmark: { type: String, trim: true },
    pincode: { type: String, required: true, trim: true, index: true },
    city: { type: String, required: true, default: 'Bhopal' },
    state: { type: String, required: true, default: 'Madhya Pradesh' },
    addressType: { type: String, enum: ['home', 'office', 'other', 'business', 'warehouse'], default: 'home' },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [77.4126, 23.2599] }, // Bhopal default
    },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);
addressSchema.index({ location: '2dsphere' });

export const Address = mongoose.model<IAddress>('Address', addressSchema);
