import mongoose, { Document, Schema, Types } from 'mongoose';

export type RbacActionKey =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'export'
  | 'manage_finance';

export interface RbacModuleMatrixDef {
  moduleKey: string;
  name: string;
  nameHi: string;
  section: string;
  permissions: Partial<Record<RbacActionKey, string>>;
  sensitivePermissions?: string[];
}

export const RBAC_MODULE_MATRIX: RbacModuleMatrixDef[] = [
  {
    moduleKey: 'overview',
    name: 'Dashboard Overview',
    nameHi: 'डैशबोर्ड सारांश',
    section: 'Core Command',
    permissions: { view: 'dashboard.view', export: 'reports.export' },
  },
  {
    moduleKey: 'locations',
    name: 'Location Management',
    nameHi: 'स्थान प्रबंधन',
    section: 'Location Management',
    permissions: {
      view: 'locations.view',
      create: 'locations.create',
      edit: 'locations.edit',
      delete: 'locations.delete',
      export: 'locations.export',
    },
  },
  {
    moduleKey: 'catalogue',
    name: 'Category & Master Catalogue',
    nameHi: 'श्रेणी और मास्टर कैटलॉग',
    section: 'Category & Master Catalogue',
    permissions: {
      view: 'catalogue.view',
      create: 'catalogue.create',
      edit: 'catalogue.edit',
      delete: 'catalogue.delete',
      approve: 'catalogue.approve',
      reject: 'catalogue.reject',
      export: 'catalogue.export',
    },
  },
  {
    moduleKey: 'customers',
    name: 'Customer Management',
    nameHi: 'ग्राहक प्रबंधन',
    section: 'Customer Management',
    permissions: {
      view: 'customers.view',
      create: 'customers.manage_addresses',
      edit: 'customers.manage',
      delete: 'customers.block',
      approve: 'customers.approve',
      reject: 'customers.suspend',
      export: 'customers.export',
      manage_finance: 'customers.manage_wallet',
    },
    sensitivePermissions: ['customers.view_sensitive', 'customers.manage_wallet'],
  },
  {
    moduleKey: 'retailers',
    name: 'Retailer Management',
    nameHi: 'रिटेलर प्रबंधन',
    section: 'Retailer Management',
    permissions: {
      view: 'retailers.view',
      create: 'retailers.manage_products',
      edit: 'retailers.manage_status',
      delete: 'shops.manage',
      approve: 'retailers.approve',
      reject: 'retailers.reject',
      export: 'retailers.export',
      manage_finance: 'retailers.manage_commission',
    },
    sensitivePermissions: ['retailers.view_sensitive', 'retailers.view_payouts'],
  },
  {
    moduleKey: 'wholesalers',
    name: 'Wholesaler Management',
    nameHi: 'थोक विक्रेता प्रबंधन',
    section: 'Wholesaler Management',
    permissions: {
      view: 'wholesalers.view',
      create: 'wholesalers.manage_products',
      edit: 'wholesalers.manage_status',
      delete: 'wholesalers.manage',
      approve: 'wholesalers.approve',
      reject: 'wholesalers.reject',
      export: 'wholesalers.export',
      manage_finance: 'wholesalers.manage_payout',
    },
    sensitivePermissions: ['wholesalers.view_sensitive', 'wholesalers.manage_payout'],
  },
  {
    moduleKey: 'b2c_orders',
    name: 'B2C Order Management',
    nameHi: 'B2C ऑर्डर प्रबंधन',
    section: 'B2C Order Management',
    permissions: {
      view: 'orders.view',
      edit: 'orders.update_status',
      delete: 'orders.cancel',
      approve: 'orders.manage_returns',
      reject: 'orders.manage_disputes',
      export: 'orders.export',
      manage_finance: 'orders.manage_refunds',
    },
    sensitivePermissions: ['orders.view_sensitive', 'orders.manage_refunds'],
  },
  {
    moduleKey: 'b2b_orders',
    name: 'B2B Order Management',
    nameHi: 'B2B ऑर्डर प्रबंधन',
    section: 'B2B Order Management',
    permissions: {
      view: 'b2b_orders.view',
      edit: 'b2b_orders.update_status',
      delete: 'b2b_orders.cancel',
      approve: 'b2b_orders.manage_returns',
      reject: 'b2b_orders.manage_disputes',
      export: 'b2b_orders.export',
    },
    sensitivePermissions: ['b2b_orders.view_sensitive'],
  },
  {
    moduleKey: 'promotions',
    name: 'Customer Promotions',
    nameHi: 'ग्राहक प्रमोशन',
    section: 'Customer Promotions',
    permissions: {
      view: 'promotions.view',
      create: 'promotions.create',
      edit: 'promotions.edit',
      delete: 'promotions.archive',
      approve: 'promotions.manage',
      reject: 'promotions.pause',
      export: 'promotions.export',
    },
  },
  {
    moduleKey: 'b2b_promotions',
    name: 'Retailer / Wholesaler Promotions',
    nameHi: 'रिटेलर / थोक प्रमोशन',
    section: 'Retailer / Wholesaler Promotions',
    permissions: {
      view: 'b2b_promotions.view',
      create: 'b2b_promotions.create',
      edit: 'b2b_promotions.edit',
      delete: 'b2b_promotions.archive',
      approve: 'b2b_promotions.manage',
      reject: 'b2b_promotions.pause',
      export: 'b2b_promotions.export',
    },
  },
  {
    moduleKey: 'commissions',
    name: 'Commission Management',
    nameHi: 'कमीशन प्रबंधन',
    section: 'Commission Management',
    permissions: {
      view: 'commissions.view',
      create: 'commissions.create',
      edit: 'commissions.adjust',
      delete: 'commissions.reverse',
      approve: 'commissions.approve',
      export: 'commissions.export',
      manage_finance: 'commissions.settle',
    },
  },
  {
    moduleKey: 'finance',
    name: 'Finance Management',
    nameHi: 'वित्त प्रबंधन',
    section: 'Finance Management',
    permissions: {
      view: 'finance.view',
      create: 'finance.post_journal',
      edit: 'finance.reconcile',
      approve: 'finance.approve_payouts',
      export: 'finance.export',
      manage_finance: 'finance.manage',
    },
    sensitivePermissions: ['finance.approve_journal', 'finance.approve_payouts', 'finance.settings'],
  },
  {
    moduleKey: 'credit',
    name: 'Credit Management',
    nameHi: 'क्रेडिट प्रबंधन',
    section: 'Credit Management',
    permissions: {
      view: 'credit.view',
      create: 'credit.manage_limits',
      edit: 'credit.adjust',
      approve: 'credit.approve_requests',
      export: 'credit.export',
      manage_finance: 'credit.manage',
    },
    sensitivePermissions: ['credit.approve_adjustment', 'credit.settings'],
  },
  {
    moduleKey: 'lenders',
    name: 'Lender Management',
    nameHi: 'ऋणदाता (Lender) प्रबंधन',
    section: 'Lender Management',
    permissions: {
      view: 'lenders.view',
      create: 'lenders.onboard',
      edit: 'lenders.configure_api',
      approve: 'lenders.approve_onboarding',
      export: 'lenders.export',
      manage_finance: 'lenders.approve_production',
    },
    sensitivePermissions: ['lenders.manage_credentials', 'lenders.approve_production', 'lenders.settings'],
  },
  {
    moduleKey: 'reports',
    name: 'Reports & Analytics',
    nameHi: 'रिपोर्ट और एनालिटिक्स',
    section: 'Reports and Analytics',
    permissions: {
      view: 'reports.view',
      create: 'reports.custom_builder',
      edit: 'reports.schedule',
      export: 'reports.export',
      manage_finance: 'reports.financial',
    },
    sensitivePermissions: ['reports.settings'],
  },
  {
    moduleKey: 'rbac',
    name: 'Roles & Permissions',
    nameHi: 'भूमिकाएँ व अनुमतियाँ (RBAC)',
    section: 'Roles and Permissions',
    permissions: {
      view: 'rbac.view',
      create: 'rbac.create',
      edit: 'rbac.edit',
      delete: 'rbac.delete',
      approve: 'rbac.approve',
      reject: 'rbac.reject',
      export: 'rbac.export',
      manage_finance: 'rbac.manage_finance',
    },
    sensitivePermissions: ['rbac.manage_security', 'rbac.override_permissions'],
  },
  {
    moduleKey: 'participants',
    name: 'Business Buyers & Delivery',
    nameHi: 'बिज़नेस खरीदार व डिलीवरी',
    section: 'Participants & KYC',
    permissions: {
      view: 'businesses.manage',
      edit: 'delivery.manage',
      approve: 'sellers.verify',
    },
  },
  {
    moduleKey: 'cms',
    name: 'CMS Management',
    nameHi: 'CMS सामग्री प्रबंधन',
    section: 'CMS Management',
    permissions: {
      view: 'cms.view',
      create: 'cms.create',
      edit: 'cms.edit',
      delete: 'cms.delete',
      approve: 'cms.approve',
      reject: 'cms.unpublish',
      export: 'cms.export',
      manage_finance: 'cms.manage_settings',
    },
    sensitivePermissions: ['cms.publish', 'cms.manage_media', 'cms.manage_versions'],
  },
  {
    moduleKey: 'agreements',
    name: 'Legal & Agreement Management',
    nameHi: 'कानूनी व अनुबंध प्रबंधन',
    section: 'Legal & Agreement Management',
    permissions: {
      view: 'agreements.view',
      create: 'agreements.create',
      edit: 'agreements.edit',
      delete: 'agreements.delete',
      approve: 'agreements.approve',
      reject: 'agreements.reject',
      export: 'agreements.export',
      manage_finance: 'agreements.terminate',
    },
    sensitivePermissions: [
      'agreements.issue',
      'agreements.publish',
      'agreements.acceptance.view',
      'agreements.manage_templates',
      'agreements.manage_versions',
      'agreements.manage_expiry',
      'agreements.manage_settings',
    ],
  },
  {
    moduleKey: 'support',
    name: 'Support & Dispute Management',
    nameHi: 'सहायता और विवाद प्रबंधन',
    section: 'Support and Dispute Management',
    permissions: {
      view: 'support.view',
      create: 'support.create',
      edit: 'support.edit',
      delete: 'support.close',
      approve: 'disputes.approve',
      reject: 'disputes.reject',
      export: 'support.export',
      manage_finance: 'disputes.resolve',
    },
    sensitivePermissions: [
      'support.assign',
      'support.reassign',
      'support.reply',
      'support.internal_note',
      'support.change_priority',
      'support.change_status',
      'support.escalate',
      'support.resolve',
      'support.reopen',
      'support.manage_sla',
      'support.manage_settings',
      'disputes.view',
      'disputes.create',
      'disputes.investigate',
    ],
  },
  {
    moduleKey: 'governance',
    name: 'Governance & System Settings',
    nameHi: 'शासन, CMS व सिस्टम सेटिंग्स',
    section: 'Governance & System',
    permissions: {
      view: 'audit.view',
      create: 'cms.manage',
      edit: 'governance.edit',
      delete: 'governance.delete',
      export: 'governance.export',
      manage_finance: 'settings.manage',
    },
  },
];

export interface ILoginHistory extends Document {
  userId?: Types.ObjectId;
  staffId?: string;
  fullName: string;
  email?: string;
  mobile: string;
  portal: 'admin' | 'public' | 'wholesaler' | 'shopkeeper' | 'business_buyer' | 'delivery';
  loginStatus: 'success' | 'failed' | 'deactivated_attempt' | 'locked' | 'logout' | 'session_expired';
  failureReason?: string;
  ipAddress?: string;
  userAgent?: string;
  device?: string;
  browser?: string;
  os?: string;
  sessionId?: string;
  logoutAt?: Date;
  createdAt: Date;
}

const loginHistorySchema = new Schema<ILoginHistory>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    staffId: { type: String, trim: true, index: true },
    fullName: { type: String, default: 'Unknown' },
    email: { type: String, trim: true, lowercase: true },
    mobile: { type: String, required: true, trim: true, index: true },
    portal: {
      type: String,
      enum: ['admin', 'public', 'wholesaler', 'shopkeeper', 'business_buyer', 'delivery'],
      default: 'admin',
      index: true,
    },
    loginStatus: {
      type: String,
      enum: ['success', 'failed', 'deactivated_attempt', 'locked', 'logout', 'session_expired'],
      required: true,
      index: true,
    },
    failureReason: String,
    ipAddress: String,
    userAgent: String,
    device: { type: String, default: 'Desktop' },
    browser: { type: String, default: 'Browser' },
    os: { type: String, default: 'Unknown OS' },
    sessionId: { type: String, index: true },
    logoutAt: Date,
  },
  { timestamps: true }
);
loginHistorySchema.index({ createdAt: -1 });
loginHistorySchema.index({ userId: 1, createdAt: -1 });

export const LoginHistory = mongoose.model<ILoginHistory>('LoginHistory', loginHistorySchema);

export interface IRoleAssignmentHistory extends Document {
  userId: Types.ObjectId;
  staffName: string;
  staffMobile: string;
  previousRoleCode?: string;
  newRoleCode: string;
  changedBy?: Types.ObjectId;
  changedByName: string;
  reason: string;
  permissionsBefore: string[];
  permissionsAfter: string[];
  createdAt: Date;
}

const roleAssignmentHistorySchema = new Schema<IRoleAssignmentHistory>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    staffName: { type: String, required: true },
    staffMobile: { type: String, required: true },
    previousRoleCode: String,
    newRoleCode: { type: String, required: true, index: true },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    changedByName: { type: String, default: 'Super Admin' },
    reason: { type: String, default: 'Role assignment update' },
    permissionsBefore: { type: [String], default: [] },
    permissionsAfter: { type: [String], default: [] },
  },
  { timestamps: true }
);
roleAssignmentHistorySchema.index({ createdAt: -1 });

export const RoleAssignmentHistory = mongoose.model<IRoleAssignmentHistory>(
  'RoleAssignmentHistory',
  roleAssignmentHistorySchema
);

export interface IPermissionAuditLog extends Document {
  auditRef: string;
  actorId?: Types.ObjectId;
  actorName: string;
  actorRole?: string;
  targetUserId?: Types.ObjectId;
  targetRoleCode?: string;
  action: string;
  module: string;
  result: 'success' | 'denied' | 'failed';
  summary: string;
  beforeSnapshot?: Record<string, unknown>;
  afterSnapshot?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
}

const permissionAuditLogSchema = new Schema<IPermissionAuditLog>(
  {
    auditRef: { type: String, required: true, unique: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    actorName: { type: String, default: 'System' },
    actorRole: String,
    targetUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    targetRoleCode: { type: String, index: true },
    action: { type: String, required: true, index: true },
    module: { type: String, default: 'rbac', index: true },
    result: { type: String, enum: ['success', 'denied', 'failed'], default: 'success', index: true },
    summary: { type: String, required: true },
    beforeSnapshot: { type: Schema.Types.Mixed },
    afterSnapshot: { type: Schema.Types.Mixed },
    ipAddress: String,
    userAgent: String,
  },
  { timestamps: true }
);
permissionAuditLogSchema.index({ createdAt: -1 });

export const PermissionAuditLog = mongoose.model<IPermissionAuditLog>('PermissionAuditLog', permissionAuditLogSchema);

export interface IAccessRequest extends Document {
  requestRef: string;
  staffUserId: Types.ObjectId;
  staffName: string;
  staffMobile: string;
  currentRoleCode: string;
  moduleKey: string;
  requestedPermission: string;
  reason: string;
  status: 'pending_review' | 'approved' | 'rejected';
  reviewedBy?: Types.ObjectId;
  reviewedByName?: string;
  reviewedAt?: Date;
  decisionNote?: string;
  rejectionReason?: string;
}

const accessRequestSchema = new Schema<IAccessRequest>(
  {
    requestRef: { type: String, required: true, unique: true, index: true },
    staffUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    staffName: { type: String, required: true },
    staffMobile: { type: String, required: true },
    currentRoleCode: { type: String, required: true },
    moduleKey: { type: String, required: true },
    requestedPermission: { type: String, required: true },
    reason: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending_review', 'approved', 'rejected'],
      default: 'pending_review',
      index: true,
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: String,
    reviewedAt: Date,
    decisionNote: String,
    rejectionReason: String,
  },
  { timestamps: true }
);

export const AccessRequest = mongoose.model<IAccessRequest>('AccessRequest', accessRequestSchema);

export interface IRbacSecuritySettings extends Document {
  key: string;
  sessionExpirationHours: number;
  maxActiveSessionsPerStaff: number;
  failedLoginMaxAttempts: number;
  failedLoginLockoutMinutes: number;
  autoDeactivateInactiveDays: number;
  invitationExpiryHours: number;
  minPasswordLength: number;
  requireMfaForAdmins: boolean;
  requireReauthForSensitiveActions: boolean;
  auditLogRetentionDays: number;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
}

const rbacSecuritySettingsSchema = new Schema<IRbacSecuritySettings>(
  {
    key: { type: String, default: 'default', unique: true },
    sessionExpirationHours: { type: Number, default: 24, min: 1, max: 720 },
    maxActiveSessionsPerStaff: { type: Number, default: 5, min: 1, max: 25 },
    failedLoginMaxAttempts: { type: Number, default: 5, min: 3, max: 20 },
    failedLoginLockoutMinutes: { type: Number, default: 15, min: 5, max: 1440 },
    autoDeactivateInactiveDays: { type: Number, default: 90, min: 7, max: 365 },
    invitationExpiryHours: { type: Number, default: 48, min: 4, max: 168 },
    minPasswordLength: { type: Number, default: 8, min: 6, max: 32 },
    requireMfaForAdmins: { type: Boolean, default: false },
    requireReauthForSensitiveActions: { type: Boolean, default: true },
    auditLogRetentionDays: { type: Number, default: 365, min: 30, max: 3650 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true }
);

export const RbacSecuritySettings = mongoose.model<IRbacSecuritySettings>(
  'RbacSecuritySettings',
  rbacSecuritySettingsSchema
);
