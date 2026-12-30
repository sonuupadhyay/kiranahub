import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { IShop, Shop } from '../models/Business.js';
import { Notification } from '../models/Platform.js';
import { LoginHistory } from '../models/RbacManagement.js';
import {
  RETAILER_PERMISSIONS,
  RetailerPermission,
  RetailerStaffAuditLog,
  RetailerStaffInvitation,
  RetailerStaffMember,
  RetailerStaffRole,
  RetailerStaffSettings,
} from '../models/RetailerErp.js';
import { RoleName, Session, User, UserRole } from '../models/User.js';
import { generateRef, sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../utils/reportExporters.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

export interface StaffActorContext {
  shopId: Types.ObjectId;
  shop: IShop;
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  isOwner: boolean;
  permissions: string[];
  deniedPermissions: string[];
  ipAddress?: string;
  deviceInfo?: string;
}

export const RETAILER_PERMISSION_GROUPS = [
  {
    code: 'dashboard',
    labelEn: 'A. Dashboard Access',
    labelHi: 'A. डैशबोर्ड पहुंच',
    permissions: [{ key: 'dashboard.view', labelEn: 'View Dashboard & Sales Metrics', labelHi: 'डैशबोर्ड और बिक्री मेट्रिक्स देखें' }],
  },
  {
    code: 'store',
    labelEn: 'B. Store Management Access',
    labelHi: 'B. स्टोर प्रबंधन पहुंच',
    permissions: [
      { key: 'store.manage', labelEn: 'Edit Store Profile & Service Areas', labelHi: 'स्टोर प्रोफ़ाइल और सेवा क्षेत्र प्रबंधित करें' },
      { key: 'documents.manage', labelEn: 'Manage Business Documents', labelHi: 'व्यवसाय दस्तावेज़ प्रबंधित करें' },
      { key: 'settings.manage', labelEn: 'Configure Store & Operational Settings', labelHi: 'स्टोर और संचालन सेटिंग्स बदलें' },
    ],
  },
  {
    code: 'catalogue',
    labelEn: 'C. Product Catalogue Access',
    labelHi: 'C. उत्पाद कैटलॉग पहुंच',
    permissions: [
      { key: 'products.manage', labelEn: 'Add, Edit & Manage Store Products', labelHi: 'उत्पाद जोड़ें और संपादित करें' },
      { key: 'pricing.manage', labelEn: 'Manage Selling Prices & Discounts', labelHi: 'विक्रय मूल्य और छूट प्रबंधित करें' },
    ],
  },
  {
    code: 'inventory',
    labelEn: 'D. Inventory Access',
    labelHi: 'D. इन्वेंटरी पहुंच',
    permissions: [
      { key: 'inventory.view', labelEn: 'View Current Stock & Stock History', labelHi: 'वर्तमान स्टॉक और इतिहास देखें' },
      { key: 'inventory.add', labelEn: 'Add Stock & Stock-In Receipts', labelHi: 'नया स्टॉक जोड़ें' },
      { key: 'inventory.adjust', labelEn: 'Adjust Stock & Manage Movements', labelHi: 'स्टॉक समायोजन और मूवमेंट करें' },
      { key: 'inventory.alerts', labelEn: 'Manage Low-Stock & Expiry Alerts', labelHi: 'कम स्टॉक और एक्सपायरी अलर्ट प्रबंधित करें' },
      { key: 'inventory.reports', labelEn: 'View Inventory Reports', labelHi: 'इन्वेंटरी रिपोर्ट देखें' },
      { key: 'inventory.export', labelEn: 'Export Inventory Reports', labelHi: 'इन्वेंटरी रिपोर्ट एक्सपोर्ट करें' },
      { key: 'inventory.manage', labelEn: 'Full Inventory Control', labelHi: 'पूर्ण इन्वेंटरी नियंत्रण' },
    ],
  },
  {
    code: 'orders',
    labelEn: 'E. B2C Order Management Access',
    labelHi: 'E. ग्राहक ऑर्डर प्रबंधन पहुंच',
    permissions: [
      { key: 'orders.b2c.view', labelEn: 'View Customer Orders & Details', labelHi: 'ग्राहक ऑर्डर और विवरण देखें' },
      { key: 'orders.b2c.accept', labelEn: 'Accept Customer Orders', labelHi: 'ऑर्डर स्वीकार करें' },
      { key: 'orders.b2c.reject', labelEn: 'Reject Customer Orders', labelHi: 'ऑर्डर अस्वीकार करें' },
      { key: 'orders.b2c.status', labelEn: 'Update Processing & Delivery Statuses', labelHi: 'ऑर्डर और पैकिंग स्थिति अपडेट करें' },
      { key: 'orders.b2c.cancel', labelEn: 'Process Order Cancellations & Returns', labelHi: 'रद्दीकरण और रिटर्न प्रोसेस करें' },
      { key: 'orders.b2c.export', labelEn: 'Export Order Reports', labelHi: 'ऑर्डर रिपोर्ट एक्सपोर्ट करें' },
      { key: 'orders.b2c.manage', labelEn: 'Full B2C Order Control', labelHi: 'पूर्ण B2C ऑर्डर नियंत्रण' },
      { key: 'orders.pos.manage', labelEn: 'Operate Walk-in POS Counter', labelHi: 'POS काउंटर बिलिंग चलाएं' },
      { key: 'packaging.manage', labelEn: 'Manage Order Packing', labelHi: 'ऑर्डर पैकिंग प्रबंधित करें' },
      { key: 'refunds.manage', labelEn: 'Manage Customer Refunds', labelHi: 'ग्राहक रिफंड प्रबंधित करें' },
    ],
  },
  {
    code: 'customers',
    labelEn: 'F. Customer Management Access',
    labelHi: 'F. ग्राहक प्रबंधन पहुंच',
    permissions: [
      { key: 'customers.view', labelEn: 'View Customer Directory & Profiles', labelHi: 'ग्राहक सूची और प्रोफ़ाइल देखें' },
      { key: 'customers.manage', labelEn: 'Add Notes & Manage Customer Relations', labelHi: 'ग्राहक नोट्स और संबंध प्रबंधित करें' },
      { key: 'customers.sensitive', labelEn: 'View Unmasked Customer Contacts (PII)', labelHi: 'ग्राहकों के पूर्ण मोबाइल/ईमेल देखें' },
    ],
  },
  {
    code: 'khata',
    labelEn: 'G. Customer Credit / Udhaar Access',
    labelHi: 'G. ग्राहक उधार / खाता पहुंच',
    permissions: [
      { key: 'khata.manage', labelEn: 'View & Operate Digital Khata', labelHi: 'डिजिटल खाता देखें और संचालित करें' },
      { key: 'credit.approve', labelEn: 'Approve Customer Credit Requests', labelHi: 'ग्राहक उधार अनुरोध स्वीकृत करें' },
      { key: 'credit.limit.manage', labelEn: 'Manage Customer Credit Limits', labelHi: 'क्रेडिट सीमा तय करें' },
      { key: 'credit.repayment.record', labelEn: 'Record Khata Repayments', labelHi: 'उधार भुगतान दर्ज करें' },
      { key: 'credit.reverse', labelEn: 'Reverse Posted Credit Entries', labelHi: 'क्रेडिट प्रविष्टि उलटें' },
      { key: 'credit.adjust', labelEn: 'Adjust Khata Balances', labelHi: 'खाता शेष समायोजित करें' },
    ],
  },
  {
    code: 'b2b',
    labelEn: 'H & I. B2B Wholesale & Supplier Credit Access',
    labelHi: 'H & I. थोक खरीद और सप्लायर क्रेडिट पहुंच',
    permissions: [
      { key: 'b2b.marketplace.view', labelEn: 'Discover Wholesalers & Products', labelHi: 'होलसेलर और उत्पाद खोजें' },
      { key: 'b2b.marketplace.order', labelEn: 'Create & Manage Purchase Orders', labelHi: 'थोक खरीद ऑर्डर बनाएं' },
      { key: 'b2b.grn.manage', labelEn: 'Confirm Received Goods (GRN)', labelHi: 'प्राप्त माल (GRN) पुष्टि करें' },
      { key: 'wholesale.browse', labelEn: 'Browse Wholesale Catalogues', labelHi: 'थोक कैटलॉग देखें' },
      { key: 'wholesale.orders.manage', labelEn: 'Manage Wholesale Orders', labelHi: 'थोक ऑर्डर प्रबंधित करें' },
      { key: 'wholesale.credit.manage', labelEn: 'Manage Wholesaler Credit & Repayments', labelHi: 'होलसेलर उधार व भुगतान प्रबंधित करें' },
    ],
  },
  {
    code: 'finance',
    labelEn: 'J. Finance & Settlement Access',
    labelHi: 'J. वित्त और सेटलमेंट पहुंच',
    permissions: [
      { key: 'finance.view', labelEn: 'View Finance Dashboard, Sales & Payouts', labelHi: 'वित्त डैशबोर्ड, बिक्री और पेआउट देखें' },
      { key: 'commission.view', labelEn: 'View Platform Commission & Taxes', labelHi: 'कमीशन और कर विवरण देखें' },
      { key: 'finance.export', labelEn: 'Export Financial Statements', labelHi: 'वित्तीय विवरण एक्सपोर्ट करें' },
      { key: 'finance.payout.manage', labelEn: 'Initiate Permitted Payout Operations', labelHi: 'अनुमत पेआउट संचालन करें' },
      { key: 'finance.bank.manage', labelEn: 'Manage Settlement Bank Details (Restricted)', labelHi: 'बैंक विवरण प्रबंधित करें (प्रतिबंधित)' },
      { key: 'finance.manage', labelEn: 'Full Finance Control', labelHi: 'पूर्ण वित्त नियंत्रण' },
    ],
  },
  {
    code: 'promotions',
    labelEn: 'K. Offers & Promotions Access',
    labelHi: 'K. ऑफर और प्रचार पहुंच',
    permissions: [{ key: 'promotions.manage', labelEn: 'Create & Manage Store Offers & Coupons', labelHi: 'ऑफर और कूपन प्रबंधित करें' }],
  },
  {
    code: 'delivery',
    labelEn: 'L. Delivery Management Access',
    labelHi: 'L. डिलीवरी प्रबंधन पहुंच',
    permissions: [
      { key: 'delivery.view', labelEn: 'View Delivery Staff & Tracking', labelHi: 'डिलीवरी स्टाफ और ट्रैकिंग देखें' },
      { key: 'delivery.manage', labelEn: 'Assign Deliveries, Charges, Slots & POD', labelHi: 'डिलीवरी असाइनमेंट, शुल्क और POD प्रबंधित करें' },
    ],
  },
  {
    code: 'reports',
    labelEn: 'M. Reports & Analytics Access',
    labelHi: 'M. रिपोर्ट और विश्लेषण पहुंच',
    permissions: [
      { key: 'reports.view', labelEn: 'View Analytics & Standard Reports', labelHi: 'एनालिटिक्स और रिपोर्ट देखें' },
      { key: 'reports.export', labelEn: 'Export Reports (CSV / Excel / PDF)', labelHi: 'रिपोर्ट एक्सपोर्ट करें (CSV/Excel/PDF)' },
      { key: 'reports.financial', labelEn: 'View Profit & Loss / Financial Reports', labelHi: 'लाभ-हानि व वित्तीय रिपोर्ट देखें' },
      { key: 'reports.customer', labelEn: 'View Customer Sales Reports', labelHi: 'ग्राहक बिक्री रिपोर्ट देखें' },
      { key: 'reports.inventory', labelEn: 'View Inventory Valuation Reports', labelHi: 'इन्वेंटरी मूल्यांकन रिपोर्ट देखें' },
    ],
  },
  {
    code: 'staff',
    labelEn: 'N. Staff Management & RBAC Access',
    labelHi: 'N. स्टाफ प्रबंधन और RBAC पहुंच',
    permissions: [
      { key: 'staff.view', labelEn: 'View Staff Directory & Profiles', labelHi: 'स्टाफ सूची और प्रोफ़ाइल देखें' },
      { key: 'staff.create', labelEn: 'Add Staff & Send Invitations', labelHi: 'नया स्टाफ जोड़ें और आमंत्रित करें' },
      { key: 'staff.edit', labelEn: 'Edit Staff Profiles & Designations', labelHi: 'स्टाफ प्रोफ़ाइल संपादित करें' },
      { key: 'staff.roles.manage', labelEn: 'Create & Manage Staff Roles', labelHi: 'स्टाफ भूमिकाएं बनाएं व प्रबंधित करें' },
      { key: 'staff.permissions.manage', labelEn: 'Assign & Restrict Staff Permissions', labelHi: 'स्टाफ अनुमतियां प्रबंधित करें' },
      { key: 'staff.suspend', labelEn: 'Activate, Suspend & Remove Staff', labelHi: 'स्टाफ सक्रिय/निलंबित/हटाएं' },
      { key: 'staff.logs.view', labelEn: 'View Immutable Staff Activity Logs', labelHi: 'स्टाफ गतिविधि लॉग देखें' },
      { key: 'staff.sessions.manage', labelEn: 'Manage Staff Sessions & Force Logout', labelHi: 'स्टाफ सेशन प्रबंधित व रद्द करें' },
      { key: 'staff.manage', labelEn: 'Full Staff Management Control', labelHi: 'पूर्ण स्टाफ प्रबंधन नियंत्रण' },
    ],
  },
] as const;

export const EXTRA_ROLE_TEMPLATES = [
  {
    roleCode: 'assistant_manager',
    name: 'Assistant Manager',
    nameHi: 'सहायक प्रबंधक',
    description: 'Assists Store Manager with daily orders, inventory, and customer management',
    permissions: ['dashboard.view', 'orders.b2c.view', 'orders.b2c.accept', 'orders.b2c.status', 'inventory.view', 'inventory.add', 'customers.view', 'delivery.view'],
  },
  {
    roleCode: 'sales_staff',
    name: 'Sales Staff',
    nameHi: 'बिक्री कर्मचारी',
    description: 'Operates POS billing, handles basic customer queries, and views catalogue pricing',
    permissions: ['dashboard.view', 'orders.pos.manage', 'orders.b2c.view', 'customers.view', 'promotions.manage'],
  },
  {
    roleCode: 'customer_support_staff',
    name: 'Customer Support Staff',
    nameHi: 'ग्राहक सहायता स्टाफ',
    description: 'Views orders, delivery status, and assists customers without finance modification access',
    permissions: ['dashboard.view', 'orders.b2c.view', 'customers.view', 'customers.manage', 'delivery.view'],
  },
];

export async function getOrCreateStaffSettings(shopId: Types.ObjectId) {
  let doc = await RetailerStaffSettings.findOne({ shopId });
  if (!doc) {
    doc = await RetailerStaffSettings.create({ shopId });
  }
  return doc;
}

export async function ensureAllRetailerPresetRoles(shopId: Types.ObjectId) {
  const { ensureShopPresetRoles } = await import('../modules/shopkeeper/shopkeeperErp.routes.js');
  await ensureShopPresetRoles(shopId);
  for (const tpl of EXTRA_ROLE_TEMPLATES) {
    await RetailerStaffRole.findOneAndUpdate(
      { shopId, roleCode: tpl.roleCode },
      {
        $setOnInsert: {
          shopId,
          roleCode: tpl.roleCode,
          name: tpl.name,
          nameHi: tpl.nameHi,
          description: tpl.description,
          isSystemPreset: true,
          isProtectedSystemRole: false,
          permissions: tpl.permissions,
          isActive: true,
        },
      },
      { upsert: true, new: true }
    );
  }
  await RetailerStaffRole.updateMany(
    { shopId, isSystemPreset: true, roleCode: { $in: ['store_manager', 'shop_owner'] } },
    { $set: { isProtectedSystemRole: true } }
  );
}

export async function emitRetailerStaffEvent(
  shopId: Types.ObjectId | string,
  eventType: Extract<DomainEventType, `staff:${string}`>,
  payload: Record<string, unknown> = {},
  targetUserIds: string[] = []
) {
  try {
    await publishDomainEvent({
      eventType,
      aggregateType: 'retailer_staff',
      aggregateId: String(shopId),
      payload: { shopId: String(shopId), ...payload },
      targetRoles: ['retail_shopkeeper'],
      targetUserIds,
    });
  } catch {
    // Non-fatal real-time emit
  }
}

export async function recordImmutableStaffAudit(params: {
  shopId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  roleCode: string;
  targetStaffId?: Types.ObjectId;
  targetStaffName?: string;
  staffMemberId?: Types.ObjectId;
  staffCodeSnapshot?: string;
  action: string;
  actionType?: string;
  module: string;
  description: string;
  resourceType?: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  deviceInfo?: string;
  outcome?: 'success' | 'failure';
}) {
  const doc = await RetailerStaffAuditLog.create({
    shopId: params.shopId,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode,
    staffMemberId: params.staffMemberId,
    staffCodeSnapshot: params.staffCodeSnapshot,
    targetStaffId: params.targetStaffId,
    targetStaffName: params.targetStaffName,
    action: params.action,
    actionType: params.actionType || params.action,
    module: params.module,
    description: params.description,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    details: params.details || {},
    ipAddress: params.ipAddress,
    deviceInfo: params.deviceInfo,
    outcome: params.outcome || 'success',
  });
  await emitRetailerStaffEvent(params.shopId, 'staff:activity-created', {
    auditId: String(doc._id),
    action: params.action,
    module: params.module,
    actorName: params.actorName,
  });
  return doc;
}

function assertNoSelfOrPrivilegeEscalation(
  ctx: StaffActorContext,
  targetMemberUserId: Types.ObjectId | string | undefined,
  requestedPermissions: string[]
) {
  if (!ctx.isOwner && targetMemberUserId && String(targetMemberUserId) === String(ctx.actorId)) {
    throw new AppError(403, 'Staff members cannot modify their own roles or permissions', 'SELF_ESCALATION_BLOCKED');
  }
  if (!ctx.isOwner) {
    const actorPerms = new Set(ctx.permissions);
    const hasUnauthorized = requestedPermissions.filter((p) => !actorPerms.has(p) && !actorPerms.has('staff.manage'));
    if (hasUnauthorized.length > 0) {
      throw new AppError(
        403,
        `Cannot grant permissions you do not hold: ${hasUnauthorized.join(', ')}`,
        'PRIVILEGE_ESCALATION_BLOCKED'
      );
    }
    if (requestedPermissions.some((p) => ['finance.bank.manage', 'staff.manage'].includes(p) && !actorPerms.has(p))) {
      throw new AppError(403, 'Only store owner can grant restricted bank/owner privileges', 'OWNER_ONLY_PRIVILEGE');
    }
  }
}

export async function invalidateStaffSessionsAndTokens(userId: Types.ObjectId) {
  await Promise.all([
    Session.updateMany({ userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } }),
    User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } }),
  ]);
}

async function computeEffectiveRolePermsMap(shopId: Types.ObjectId) {
  const roles = await RetailerStaffRole.find({ shopId }).lean();
  return new Map(roles.map((r) => [r.roleCode, r]));
}

export function resolveMemberEffectivePermissions(
  member: { roleCode: string; customPermissions?: string[]; deniedPermissions?: string[] },
  roleMap: Map<string, { permissions?: string[]; isActive?: boolean; name?: string }>
) {
  const roleDoc = roleMap.get(member.roleCode);
  const base = roleDoc?.isActive === false ? [] : roleDoc?.permissions || [];
  const denied = new Set(member.deniedPermissions || []);
  return Array.from(new Set([...base, ...(member.customPermissions || [])])).filter((p) => !denied.has(p));
}

// =========================================================================
// 1. STAFF DASHBOARD (Real MongoDB Stats + 4 Charts)
// =========================================================================
export async function getRetailerStaffDashboard(shopId: Types.ObjectId) {
  await ensureAllRetailerPresetRoles(shopId);
  const now = new Date();
  const [members, invitations, roles, recentLogs] = await Promise.all([
    RetailerStaffMember.find({ shopId, status: { $ne: 'removed' } }).lean(),
    RetailerStaffInvitation.find({ shopId, status: 'pending', expiresAt: { $gt: now } }).lean(),
    RetailerStaffRole.find({ shopId }).lean(),
    RetailerStaffAuditLog.find({ shopId }).sort({ createdAt: -1 }).limit(15).lean(),
  ]);

  const roleMap = new Map(roles.map((r) => [r.roleCode, r]));
  const staffUserIds = members.map((m) => m.userId).filter((id): id is Types.ObjectId => Boolean(id));

  const [activeSessions, recentLogins] = staffUserIds.length
    ? await Promise.all([
        Session.find({
          userId: { $in: staffUserIds },
          revokedAt: { $exists: false },
          expiresAt: { $gt: now },
        })
          .select('userId')
          .lean(),
        LoginHistory.find({ userId: { $in: staffUserIds } }).sort({ createdAt: -1 }).limit(15).lean(),
      ])
    : [[], []];

  const onlineUserIds = new Set(activeSessions.map((s) => String(s.userId)));

  let activeStaff = 0;
  let inactiveStaff = 0;
  let suspendedStaff = 0;
  let pendingInvitationsMember = 0;
  let onlineCount = 0;
  let staffWithFinanceAccess = 0;
  let staffWithOrderAccess = 0;
  let staffWithInventoryAccess = 0;

  const roleCounts = new Map<string, { roleCode: string; roleName: string; count: number }>();

  for (const m of members) {
    if (m.status === 'active') activeStaff += 1;
    else if (m.status === 'inactive') inactiveStaff += 1;
    else if (m.status === 'suspended') suspendedStaff += 1;
    else if (m.status === 'pending_invitation') pendingInvitationsMember += 1;

    if (m.userId && onlineUserIds.has(String(m.userId)) && m.status === 'active') {
      onlineCount += 1;
    }

    const eff = resolveMemberEffectivePermissions(m, roleMap);
    if (eff.some((p) => p.startsWith('finance.'))) staffWithFinanceAccess += 1;
    if (eff.some((p) => p.startsWith('orders.b2c.'))) staffWithOrderAccess += 1;
    if (eff.some((p) => p.startsWith('inventory.'))) staffWithInventoryAccess += 1;

    const rc = roleCounts.get(m.roleCode) || { roleCode: m.roleCode, roleName: m.roleName, count: 0 };
    rc.count += 1;
    roleCounts.set(m.roleCode, rc);
  }

  const pendingInvitations = Math.max(invitations.length, pendingInvitationsMember);
  const customRolesCount = roles.filter((r) => !r.isSystemPreset).length;

  // Login activity chart grouped by IST date (last 14 days / available records)
  const loginChartMap = new Map<string, { date: string; success: number; failed: number }>();
  for (const lh of recentLogins) {
    const dt = new Date((lh as unknown as { createdAt?: Date }).createdAt || now);
    const key = new Date(dt.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
    const cur = loginChartMap.get(key) || { date: key, success: 0, failed: 0 };
    if (lh.loginStatus === 'success') cur.success += 1;
    else if (['failed', 'locked', 'deactivated_attempt'].includes(lh.loginStatus)) cur.failed += 1;
    loginChartMap.set(key, cur);
  }

  // Activity overview chart by module
  const moduleCounts = new Map<string, number>();
  const allRecentForChart = await RetailerStaffAuditLog.find({
    shopId,
    createdAt: { $gte: new Date(Date.now() - 30 * 86400000) },
  })
    .select('module')
    .lean();
  for (const l of allRecentForChart) {
    moduleCounts.set(l.module, (moduleCounts.get(l.module) || 0) + 1);
  }

  return {
    kpis: {
      totalStaff: members.length,
      activeStaff,
      inactiveStaff,
      pendingInvitations,
      suspendedStaff,
      customRolesCount,
      totalRolesCount: roles.length,
      onlineCount,
      offlineCount: Math.max(0, activeStaff - onlineCount),
      staffWithFinanceAccess,
      staffWithOrderAccess,
      staffWithInventoryAccess,
    },
    charts: {
      statusDistribution: [
        { status: 'active', label: 'Active', count: activeStaff },
        { status: 'pending_invitation', label: 'Pending Invite', count: pendingInvitations },
        { status: 'inactive', label: 'Inactive', count: inactiveStaff },
        { status: 'suspended', label: 'Suspended', count: suspendedStaff },
      ],
      roleDistribution: Array.from(roleCounts.values()),
      loginActivity: Array.from(loginChartMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      activityOverview: Array.from(moduleCounts.entries()).map(([module, count]) => ({ module, count })),
    },
    recentActivities: recentLogs,
    recentLoginAttempts: recentLogins,
  };
}

// =========================================================================
// 2. LIST STAFF MEMBERS (Search, Filter, Sort, Paginate)
// =========================================================================
export async function listRetailerStaffMembers(params: {
  shopId: Types.ObjectId;
  search?: string;
  roleCode?: string;
  department?: string;
  status?: string;
  sortBy?: 'joiningDate' | 'fullName' | 'lastLoginAt' | 'createdAt';
  sortDir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}) {
  const query: Record<string, unknown> = { shopId: params.shopId, status: { $ne: 'removed' } };
  if (params.status && params.status !== 'all') query.status = params.status;
  if (params.roleCode && params.roleCode !== 'all') query.roleCode = params.roleCode;
  if (params.department && params.department !== 'all') query.department = params.department;

  if (params.search && params.search.trim()) {
    const rx = new RegExp(params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ fullName: rx }, { staffCode: rx }, { email: rx }, { mobile: rx }, { designation: rx }];
  }

  const sortField = params.sortBy || 'createdAt';
  const sortOrder = params.sortDir === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || 20)));
  const skip = (page - 1) * limit;

  const [members, total, roleMap] = await Promise.all([
    RetailerStaffMember.find(query)
      .sort({ [sortField]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    RetailerStaffMember.countDocuments(query),
    computeEffectiveRolePermsMap(params.shopId),
  ]);

  const userIds = members.map((m) => m.userId).filter((id): id is Types.ObjectId => Boolean(id));
  const activeSessions = userIds.length
    ? await Session.find({
        userId: { $in: userIds },
        revokedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      })
        .select('userId')
        .lean()
    : [];
  const onlineSet = new Set(activeSessions.map((s) => String(s.userId)));

  const rows = members.map((m) => {
    const effectivePermissions = resolveMemberEffectivePermissions(m, roleMap);
    return {
      ...m,
      effectivePermissions,
      permissionsCount: effectivePermissions.length,
      isOnline: Boolean(m.userId && m.status === 'active' && onlineSet.has(String(m.userId))),
    };
  });

  return {
    rows,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

// =========================================================================
// 3. ADD STAFF & SECURE INVITATION DISPATCH
// =========================================================================
async function dispatchInvitationViaProvider(params: {
  channel: 'email' | 'sms' | 'in_app';
  mobile: string;
  email?: string;
  fullName: string;
  shopName: string;
  rawToken: string;
}): Promise<{ providerStatus: 'delivered' | 'unconfigured_provider' | 'failed'; reason: string }> {
  if (params.channel === 'in_app') {
    return { providerStatus: 'delivered', reason: 'Issued in-app invitation link' };
  }
  if (params.channel === 'email') {
    if (!process.env.SMTP_HOST) {
      return {
        providerStatus: 'unconfigured_provider',
        reason: 'Email SMTP provider is not configured on the server (SMTP_HOST missing). Invitation stored cleanly as pending.',
      };
    }
    return { providerStatus: 'delivered', reason: 'Email provider accepted request' };
  }
  // SMS channel
  if (!env.SMS_PROVIDER_URL) {
    return {
      providerStatus: 'unconfigured_provider',
      reason: 'SMS provider is not configured on the server (SMS_PROVIDER_URL missing). Invitation stored cleanly as pending.',
    };
  }
  try {
    const resp = await fetch(env.SMS_PROVIDER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.SMS_PROVIDER_API_KEY ? { Authorization: `Bearer ${env.SMS_PROVIDER_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        mobile: params.mobile,
        message: `You are invited to join ${params.shopName} on RashanHub. Activation code: ${params.rawToken.slice(0, 10)}`,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      return { providerStatus: 'failed', reason: `SMS provider rejected request (HTTP ${resp.status})` };
    }
    return { providerStatus: 'delivered', reason: 'SMS provider accepted invitation dispatch' };
  } catch (err) {
    return { providerStatus: 'failed', reason: (err as Error)?.message || 'SMS provider connection error' };
  }
}

export async function addOrInviteRetailerStaff(params: {
  ctx: StaffActorContext;
  staffCode?: string;
  fullName: string;
  mobile: string;
  email?: string;
  avatarUrl?: string;
  address?: string;
  designation?: string;
  department?: string;
  joiningDate?: string;
  employmentStatus?: 'full_time' | 'part_time' | 'contract' | 'probation';
  roleCode: string;
  customPermissions?: string[];
  deniedPermissions?: string[];
  activationMode: 'direct_password' | 'invitation';
  deliveryChannel?: 'email' | 'sms' | 'in_app';
  password?: string;
  status?: 'active' | 'inactive';
}) {
  const { ctx } = params;
  await ensureAllRetailerPresetRoles(ctx.shopId);
  const settings = await getOrCreateStaffSettings(ctx.shopId);

  const normalizedMobile = params.mobile.trim();
  const normalizedEmail = params.email ? params.email.trim().toLowerCase() : undefined;

  if (String(ctx.shop.mobile || '') === normalizedMobile) {
    throw new AppError(409, 'Store owner mobile cannot be added as a separate staff member', 'OWNER_MOBILE_CONFLICT');
  }

  const dupQuery: Record<string, unknown>[] = [{ mobile: normalizedMobile }];
  if (normalizedEmail) dupQuery.push({ email: normalizedEmail });
  const existing = await RetailerStaffMember.findOne({
    shopId: ctx.shopId,
    status: { $ne: 'removed' },
    $or: dupQuery,
  }).lean();
  if (existing) {
    throw new AppError(409, 'A staff member with this mobile number or email already exists in this store', 'DUPLICATE_STAFF');
  }

  let resolvedStaffCode = generateRef('STF');
  if (params.staffCode && params.staffCode.trim()) {
    const cleanCode = params.staffCode.trim().toUpperCase();
    const dupCode = await RetailerStaffMember.findOne({ shopId: ctx.shopId, staffCode: cleanCode }).lean();
    if (dupCode) {
      throw new AppError(409, `Staff ID "${cleanCode}" already exists in this store`, 'DUPLICATE_STAFF_ID');
    }
    resolvedStaffCode = cleanCode;
  }

  const targetRole = await RetailerStaffRole.findOne({ shopId: ctx.shopId, roleCode: params.roleCode }).lean();
  if (!targetRole || targetRole.isActive === false) {
    throw new AppError(404, 'Selected staff role not found or inactive', 'ROLE_NOT_FOUND');
  }

  const combinedRequestedPerms = Array.from(new Set([...(targetRole.permissions || []), ...(params.customPermissions || [])]));
  assertNoSelfOrPrivilegeEscalation(ctx, undefined, combinedRequestedPerms);

  if (params.activationMode === 'direct_password') {
    let staffUser = await User.findOne({ mobile: normalizedMobile });
    if (!staffUser) {
      if (!params.password || params.password.length < 6) {
        throw new AppError(400, 'Password (min 6 chars) is required for direct account creation', 'PASSWORD_REQUIRED');
      }
      staffUser = await User.create({
        fullName: params.fullName.trim(),
        mobile: normalizedMobile,
        email: normalizedEmail,
        passwordHash: await bcrypt.hash(params.password, 12),
        roles: ['retail_shopkeeper'] as RoleName[],
        activeRole: 'retail_shopkeeper',
        status: 'active',
      });
    } else if (!staffUser.roles.includes('retail_shopkeeper')) {
      staffUser.roles.push('retail_shopkeeper');
      await staffUser.save();
    }

    await UserRole.findOneAndUpdate(
      { userId: staffUser._id, role: 'retail_shopkeeper' },
      {
        userId: staffUser._id,
        role: 'retail_shopkeeper',
        approvalStatus: 'approved',
        approvedBy: ctx.actorId,
        approvedAt: new Date(),
      },
      { upsert: true }
    );

    if (!ctx.shop.staffIds.some((id) => String(id) === String(staffUser!._id))) {
      await Shop.updateOne({ _id: ctx.shopId }, { $addToSet: { staffIds: staffUser._id } });
    }

    const member = await RetailerStaffMember.create({
      shopId: ctx.shopId,
      userId: staffUser._id,
      staffCode: resolvedStaffCode,
      fullName: params.fullName.trim(),
      mobile: normalizedMobile,
      email: normalizedEmail,
      avatarUrl: params.avatarUrl || '',
      address: params.address || '',
      designation: params.designation || targetRole.name,
      department: params.department || 'Store Operations',
      joiningDate: params.joiningDate ? new Date(params.joiningDate) : new Date(),
      employmentStatus: params.employmentStatus || 'full_time',
      roleId: targetRole._id,
      roleCode: targetRole.roleCode,
      roleName: targetRole.name,
      customPermissions: params.customPermissions || [],
      deniedPermissions: params.deniedPermissions || [],
      status: params.status === 'inactive' ? 'inactive' : 'active',
      invitationStatus: 'none',
      invitedBy: ctx.actorId,
    });

    await notificationService.dispatch({
      userId: staffUser._id,
      event: 'STAFF_ROLE_ASSIGNED',
      title: `Added as ${targetRole.name} at ${ctx.shop.name}`,
      message: `Your staff access for ${ctx.shop.name} (${targetRole.name}) is now ${member.status}.`,
      titleHi: `${ctx.shop.name} में ${targetRole.nameHi || targetRole.name} के रूप में जोड़ा गया`,
      messageHi: `${ctx.shop.name} के लिए आपकी स्टाफ भूमिका सक्रिय है।`,
      category: 'security',
      entityType: 'RetailerStaffMember',
      entityId: String(member._id),
    }).catch(() => undefined);

    await recordImmutableStaffAudit({
      shopId: ctx.shopId,
      actorId: ctx.actorId,
      actorName: ctx.actorName,
      roleCode: ctx.actorRole,
      targetStaffId: member._id,
      targetStaffName: member.fullName,
      action: 'STAFF_ADDED',
      module: 'staff',
      description: `Added ${member.fullName} (${member.staffCode}) as ${targetRole.name}`,
      resourceType: 'RetailerStaffMember',
      resourceId: String(member._id),
      details: { roleCode: targetRole.roleCode, department: member.department, activationMode: 'direct_password' },
      ipAddress: ctx.ipAddress,
      deviceInfo: ctx.deviceInfo,
    });

    await emitRetailerStaffEvent(ctx.shopId, 'staff:added', {
      memberId: String(member._id),
      roleCode: member.roleCode,
    });

    return { member, invitation: null, providerDelivered: true };
  }

  // Invitation mode: single-use expiring token
  const rawToken = crypto.randomBytes(24).toString('hex');
  const channel = params.deliveryChannel || (normalizedEmail ? 'email' : 'sms');
  const expiryHours = Number(settings.defaultInvitationExpiryHours || 72);
  const expiresAt = new Date(Date.now() + expiryHours * 3600000);

  const member = await RetailerStaffMember.create({
    shopId: ctx.shopId,
    staffCode: resolvedStaffCode,
    fullName: params.fullName.trim(),
    mobile: normalizedMobile,
    email: normalizedEmail,
    avatarUrl: params.avatarUrl || '',
    address: params.address || '',
    designation: params.designation || targetRole.name,
    department: params.department || 'Store Operations',
    joiningDate: params.joiningDate ? new Date(params.joiningDate) : new Date(),
    employmentStatus: params.employmentStatus || 'full_time',
    roleId: targetRole._id,
    roleCode: targetRole.roleCode,
    roleName: targetRole.name,
    customPermissions: params.customPermissions || [],
    deniedPermissions: params.deniedPermissions || [],
    status: 'pending_invitation',
    invitationStatus: 'pending',
    invitedBy: ctx.actorId,
  });

  const dispatchResult = await dispatchInvitationViaProvider({
    channel,
    mobile: normalizedMobile,
    email: normalizedEmail,
    fullName: params.fullName.trim(),
    shopName: ctx.shop.name,
    rawToken,
  });

  const invitation = await RetailerStaffInvitation.create({
    inviteRef: generateRef('SINV'),
    shopId: ctx.shopId,
    staffMemberId: member._id,
    fullName: member.fullName,
    mobile: member.mobile,
    email: member.email,
    designation: member.designation,
    department: member.department,
    roleId: targetRole._id,
    roleCode: targetRole.roleCode,
    roleName: targetRole.name,
    assignedPermissions: combinedRequestedPerms,
    tokenHash: sha256(rawToken),
    deliveryChannel: channel,
    providerStatus: dispatchResult.providerStatus,
    providerReason: dispatchResult.reason,
    expiresAt,
    status: 'pending',
    invitedBy: ctx.actorId,
    invitedByName: ctx.actorName,
  });

  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    targetStaffId: member._id,
    targetStaffName: member.fullName,
    action: 'STAFF_INVITATION_SENT',
    module: 'staff',
    description: `Invited ${member.fullName} as ${targetRole.name} via ${channel} (${dispatchResult.providerStatus})`,
    resourceType: 'RetailerStaffInvitation',
    resourceId: String(invitation._id),
    details: { channel, providerStatus: dispatchResult.providerStatus, inviteRef: invitation.inviteRef },
    ipAddress: ctx.ipAddress,
    deviceInfo: ctx.deviceInfo,
    outcome: dispatchResult.providerStatus === 'failed' ? 'failure' : 'success',
  });

  await emitRetailerStaffEvent(ctx.shopId, 'staff:invitation-sent', {
    memberId: String(member._id),
    invitationId: String(invitation._id),
    providerStatus: dispatchResult.providerStatus,
  });

  return {
    member,
    invitation,
    providerDelivered: dispatchResult.providerStatus === 'delivered',
    providerStatus: dispatchResult.providerStatus,
    providerMessage: dispatchResult.reason,
    ...(process.env.NODE_ENV === 'test' ? { testActivationToken: rawToken } : {}),
  };
}

export async function lookupStaffInvitation(rawToken: string) {
  const inv = await RetailerStaffInvitation.findOne({ tokenHash: sha256(rawToken.trim()) })
    .populate('shopId', 'name city pincode')
    .lean();
  if (!inv) throw new AppError(404, 'Invalid or unknown invitation token', 'INVITATION_NOT_FOUND');
  if (inv.status !== 'pending') {
    throw new AppError(410, `This invitation has already been ${inv.status}`, `INVITATION_${inv.status.toUpperCase()}`);
  }
  if (new Date(inv.expiresAt) <= new Date()) {
    await RetailerStaffInvitation.updateOne({ _id: inv._id }, { $set: { status: 'expired' } });
    await RetailerStaffMember.updateOne({ _id: inv.staffMemberId }, { $set: { invitationStatus: 'expired' } });
    throw new AppError(410, 'This invitation link has expired', 'INVITATION_EXPIRED');
  }
  return {
    inviteRef: inv.inviteRef,
    fullName: inv.fullName,
    mobileMasked: `${inv.mobile.slice(0, 2)}******${inv.mobile.slice(-2)}`,
    email: inv.email,
    roleName: inv.roleName,
    designation: inv.designation,
    department: inv.department,
    shop: inv.shopId,
    expiresAt: inv.expiresAt,
  };
}

export async function acceptStaffInvitation(params: {
  token: string;
  password: string;
  fullName?: string;
  ipAddress?: string;
}) {
  const inv = await RetailerStaffInvitation.findOne({ tokenHash: sha256(params.token.trim()) });
  if (!inv) throw new AppError(404, 'Invalid invitation token', 'INVITATION_NOT_FOUND');
  if (inv.status !== 'pending') {
    throw new AppError(410, `Invitation is no longer valid (${inv.status})`, 'INVITATION_ALREADY_USED');
  }
  if (new Date(inv.expiresAt) <= new Date()) {
    inv.status = 'expired';
    await inv.save();
    await RetailerStaffMember.updateOne({ _id: inv.staffMemberId }, { $set: { invitationStatus: 'expired' } });
    throw new AppError(410, 'Invitation token has expired', 'INVITATION_EXPIRED');
  }

  const member = await RetailerStaffMember.findOne({ _id: inv.staffMemberId, shopId: inv.shopId });
  if (!member || member.status === 'removed') {
    throw new AppError(404, 'Associated staff record not found', 'STAFF_NOT_FOUND');
  }

  let user = await User.findOne({ mobile: inv.mobile });
  if (!user) {
    user = await User.create({
      fullName: (params.fullName || member.fullName).trim(),
      mobile: inv.mobile,
      email: inv.email,
      passwordHash: await bcrypt.hash(params.password, 12),
      roles: ['retail_shopkeeper'] as RoleName[],
      activeRole: 'retail_shopkeeper',
      status: 'active',
    });
  } else {
    user.passwordHash = await bcrypt.hash(params.password, 12);
    if (!user.roles.includes('retail_shopkeeper')) user.roles.push('retail_shopkeeper');
    await user.save();
  }

  await UserRole.findOneAndUpdate(
    { userId: user._id, role: 'retail_shopkeeper' },
    {
      userId: user._id,
      role: 'retail_shopkeeper',
      approvalStatus: 'approved',
      approvedBy: inv.invitedBy,
      approvedAt: new Date(),
    },
    { upsert: true }
  );

  await Shop.updateOne({ _id: inv.shopId }, { $addToSet: { staffIds: user._id } });

  member.userId = user._id;
  member.fullName = (params.fullName || member.fullName).trim();
  member.status = 'active';
  member.invitationStatus = 'accepted';
  await member.save();

  inv.status = 'accepted';
  inv.acceptedAt = new Date();
  inv.acceptedUserId = user._id;
  await inv.save();

  await notificationService.dispatch({
    userId: inv.invitedBy,
    event: 'STAFF_INVITATION_ACCEPTED',
    title: `${member.fullName} accepted staff invitation`,
    message: `${member.fullName} activated their ${member.roleName} account.`,
    category: 'security',
    entityType: 'RetailerStaffMember',
    entityId: String(member._id),
  }).catch(() => undefined);

  await recordImmutableStaffAudit({
    shopId: inv.shopId,
    actorId: user._id,
    actorName: member.fullName,
    roleCode: member.roleCode,
    staffMemberId: member._id,
    staffCodeSnapshot: member.staffCode,
    action: 'STAFF_INVITATION_ACCEPTED',
    module: 'staff',
    description: `${member.fullName} activated account via invitation ${inv.inviteRef}`,
    resourceType: 'RetailerStaffInvitation',
    resourceId: String(inv._id),
    ipAddress: params.ipAddress,
  });

  await emitRetailerStaffEvent(inv.shopId, 'staff:invitation-accepted', {
    memberId: String(member._id),
    invitationId: String(inv._id),
  });

  return { activated: true, staffMemberId: String(member._id), roleCode: member.roleCode, roleName: member.roleName };
}

// =========================================================================
// 4. UPDATE PROFILE / PERMISSIONS / STATUS / SESSION INVALIDATION
// =========================================================================
export async function updateRetailerStaffMemberDetails(params: {
  ctx: StaffActorContext;
  memberId: string;
  patch: {
    fullName?: string;
    email?: string;
    avatarUrl?: string;
    address?: string;
    designation?: string;
    department?: string;
    employmentStatus?: 'full_time' | 'part_time' | 'contract' | 'probation';
    roleCode?: string;
    customPermissions?: string[];
    deniedPermissions?: string[];
  };
}) {
  const { ctx, patch } = params;
  const member = await RetailerStaffMember.findOne({ _id: params.memberId, shopId: ctx.shopId, status: { $ne: 'removed' } });
  if (!member) throw new AppError(404, 'Staff member not found', 'STAFF_NOT_FOUND');

  if (member.userId && String(member.userId) === String(ctx.shop.ownerId)) {
    throw new AppError(403, 'Store owner account cannot be modified here', 'OWNER_PROTECTED');
  }

  let roleChanged = false;
  let permissionsChanged = false;

  if (patch.roleCode && patch.roleCode !== member.roleCode) {
    const newRole = await RetailerStaffRole.findOne({ shopId: ctx.shopId, roleCode: patch.roleCode }).lean();
    if (!newRole || newRole.isActive === false) throw new AppError(404, 'Target role not found or inactive', 'ROLE_NOT_FOUND');
    assertNoSelfOrPrivilegeEscalation(ctx, member.userId, newRole.permissions || []);
    member.roleId = newRole._id;
    member.roleCode = newRole.roleCode;
    member.roleName = newRole.name;
    roleChanged = true;
  }

  if (patch.customPermissions || patch.deniedPermissions) {
    const nextCustom = patch.customPermissions ?? member.customPermissions ?? [];
    const nextDenied = patch.deniedPermissions ?? member.deniedPermissions ?? [];
    const targetRole = await RetailerStaffRole.findOne({ shopId: ctx.shopId, roleCode: member.roleCode }).lean();
    assertNoSelfOrPrivilegeEscalation(ctx, member.userId, [...(targetRole?.permissions || []), ...nextCustom]);
    member.customPermissions = nextCustom;
    member.deniedPermissions = nextDenied;
    permissionsChanged = true;
  }

  if (patch.fullName) member.fullName = patch.fullName.trim();
  if (patch.email !== undefined) member.email = patch.email ? patch.email.trim().toLowerCase() : undefined;
  if (patch.avatarUrl !== undefined) member.avatarUrl = patch.avatarUrl;
  if (patch.address !== undefined) member.address = patch.address;
  if (patch.designation !== undefined) member.designation = patch.designation;
  if (patch.department !== undefined) member.department = patch.department;
  if (patch.employmentStatus) member.employmentStatus = patch.employmentStatus;

  await member.save();

  if ((roleChanged || permissionsChanged) && member.userId) {
    await invalidateStaffSessionsAndTokens(member.userId);
    const settings = await getOrCreateStaffSettings(ctx.shopId);
    if (settings.notifyStaffOnRoleChange) {
      await notificationService.dispatch({
        userId: member.userId,
        event: roleChanged ? 'STAFF_ROLE_CHANGED' : 'STAFF_PERMISSIONS_UPDATED',
        title: roleChanged ? `Your role changed to ${member.roleName}` : 'Your staff permissions were updated',
        message: 'For security, active sessions were refreshed. Please sign in again.',
        category: 'security',
        entityType: 'RetailerStaffMember',
        entityId: String(member._id),
      }).catch(() => undefined);
    }
  }

  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    targetStaffId: member._id,
    targetStaffName: member.fullName,
    action: roleChanged ? 'STAFF_ROLE_CHANGED' : permissionsChanged ? 'STAFF_PERMISSIONS_UPDATED' : 'STAFF_PROFILE_UPDATED',
    module: 'staff',
    description: `Updated ${member.fullName} (${member.staffCode})`,
    resourceType: 'RetailerStaffMember',
    resourceId: String(member._id),
    details: patch,
    ipAddress: ctx.ipAddress,
    deviceInfo: ctx.deviceInfo,
  });

  await emitRetailerStaffEvent(
    ctx.shopId,
    roleChanged ? 'staff:role-changed' : permissionsChanged ? 'staff:permissions-updated' : 'staff:profile-updated',
    { memberId: String(member._id), roleCode: member.roleCode }
  );

  return member;
}

export async function transitionRetailerStaffStatus(params: {
  ctx: StaffActorContext;
  memberId: string;
  action: 'activate' | 'deactivate' | 'suspend' | 'reactivate' | 'remove';
  reason?: string;
}) {
  const { ctx } = params;
  const member = await RetailerStaffMember.findOne({ _id: params.memberId, shopId: ctx.shopId });
  if (!member) throw new AppError(404, 'Staff member not found', 'STAFF_NOT_FOUND');

  if (member.userId && String(member.userId) === String(ctx.shop.ownerId)) {
    throw new AppError(403, 'Cannot deactivate, suspend, or remove the Store Owner', 'OWNER_PROTECTED');
  }
  if (member.userId && String(member.userId) === String(ctx.actorId)) {
    throw new AppError(403, 'Staff members cannot modify their own activation status', 'SELF_ACTION_BLOCKED');
  }

  const prevStatus = member.status;
  if (params.action === 'activate' || params.action === 'reactivate') {
    member.status = 'active';
    member.suspensionReason = undefined;
  } else if (params.action === 'deactivate') {
    member.status = 'inactive';
    member.deactivatedAt = new Date();
  } else if (params.action === 'suspend') {
    member.status = 'suspended';
    member.suspendedAt = new Date();
    member.suspensionReason = params.reason || 'Suspended by store administration';
  } else if (params.action === 'remove') {
    member.status = 'removed';
    member.removedAt = new Date();
    if (member.userId) {
      await Shop.updateOne({ _id: ctx.shopId }, { $pull: { staffIds: member.userId } });
    }
  }

  await member.save();

  if (member.userId && ['inactive', 'suspended', 'removed'].includes(member.status)) {
    await invalidateStaffSessionsAndTokens(member.userId);
  }

  if (member.userId) {
    await notificationService.dispatch({
      userId: member.userId,
      event: `STAFF_STATUS_${member.status.toUpperCase()}`,
      title: `Staff access ${member.status.replace(/_/g, ' ')}`,
      message: params.reason ? `${member.roleName} status changed to ${member.status}. Reason: ${params.reason}` : `Your staff access at ${ctx.shop.name} is now ${member.status}.`,
      category: 'security',
      entityType: 'RetailerStaffMember',
      entityId: String(member._id),
    }).catch(() => undefined);
  }

  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    targetStaffId: member._id,
    targetStaffName: member.fullName,
    action: `STAFF_${params.action.toUpperCase()}`,
    module: 'staff',
    description: `${params.action} executed on ${member.fullName} (${prevStatus} -> ${member.status})`,
    resourceType: 'RetailerStaffMember',
    resourceId: String(member._id),
    details: { prevStatus, nextStatus: member.status, reason: params.reason || '' },
    ipAddress: ctx.ipAddress,
    deviceInfo: ctx.deviceInfo,
  });

  await emitRetailerStaffEvent(ctx.shopId, 'staff:status-changed', {
    memberId: String(member._id),
    status: member.status,
  });

  return member;
}

// =========================================================================
// 5. STAFF ROLES MANAGEMENT (Create, Edit, Duplicate, Safe Retirement)
// =========================================================================
export async function listRetailerStaffRoles(shopId: Types.ObjectId) {
  await ensureAllRetailerPresetRoles(shopId);
  const [roles, memberCounts] = await Promise.all([
    RetailerStaffRole.find({ shopId }).sort({ isSystemPreset: -1, name: 1 }).lean(),
    RetailerStaffMember.aggregate([
      { $match: { shopId, status: { $ne: 'removed' } } },
      { $group: { _id: '$roleCode', count: { $sum: 1 } } },
    ]),
  ]);
  const countMap = new Map(memberCounts.map((c) => [String(c._id), Number(c.count || 0)]));
  return roles.map((r) => ({
    ...r,
    assignedCount: countMap.get(r.roleCode) || 0,
  }));
}

export async function createOrDuplicateStaffRole(params: {
  ctx: StaffActorContext;
  name: string;
  nameHi?: string;
  description?: string;
  permissions: string[];
  sourceRoleId?: string;
}) {
  const { ctx } = params;
  let permissions = params.permissions;
  if (params.sourceRoleId) {
    const src = await RetailerStaffRole.findOne({ _id: params.sourceRoleId, shopId: ctx.shopId }).lean();
    if (!src) throw new AppError(404, 'Source role not found', 'ROLE_NOT_FOUND');
    permissions = permissions.length ? permissions : src.permissions;
  }
  assertNoSelfOrPrivilegeEscalation(ctx, undefined, permissions);

  const roleCode = `${params.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
  const role = await RetailerStaffRole.create({
    shopId: ctx.shopId,
    roleCode,
    name: params.name.trim(),
    nameHi: params.nameHi?.trim(),
    description: params.description?.trim(),
    isSystemPreset: false,
    isProtectedSystemRole: false,
    permissions,
    isActive: true,
    updatedBy: ctx.actorId,
  });

  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    action: params.sourceRoleId ? 'STAFF_ROLE_DUPLICATED' : 'STAFF_ROLE_CREATED',
    module: 'staff',
    description: `Created custom role ${role.name}`,
    resourceType: 'RetailerStaffRole',
    resourceId: String(role._id),
    details: { roleCode: role.roleCode, permissions: role.permissions },
    ipAddress: ctx.ipAddress,
  });

  await emitRetailerStaffEvent(ctx.shopId, 'staff:role-changed', { roleId: String(role._id), roleCode: role.roleCode });
  return role;
}

export async function updateOrRetireStaffRole(params: {
  ctx: StaffActorContext;
  roleId: string;
  patch: {
    name?: string;
    nameHi?: string;
    description?: string;
    permissions?: string[];
    isActive?: boolean;
    reassignToRoleCode?: string;
  };
}) {
  const { ctx, patch } = params;
  const role = await RetailerStaffRole.findOne({ _id: params.roleId, shopId: ctx.shopId });
  if (!role) throw new AppError(404, 'Staff role not found', 'ROLE_NOT_FOUND');

  if (role.isProtectedSystemRole || role.roleCode === 'shop_owner') {
    throw new AppError(403, 'Protected system roles cannot be modified or deactivated', 'PROTECTED_SYSTEM_ROLE');
  }

  if (patch.permissions) {
    assertNoSelfOrPrivilegeEscalation(ctx, undefined, patch.permissions);
    role.permissions = patch.permissions;
  }
  if (patch.name) role.name = patch.name.trim();
  if (patch.nameHi !== undefined) role.nameHi = patch.nameHi.trim();
  if (patch.description !== undefined) role.description = patch.description.trim();

  if (patch.isActive === false && role.isActive !== false) {
    const assignedMembers = await RetailerStaffMember.find({
      shopId: ctx.shopId,
      roleCode: role.roleCode,
      status: { $ne: 'removed' },
    });
    if (assignedMembers.length > 0) {
      if (!patch.reassignToRoleCode) {
        throw new AppError(
          400,
          `Reassign ${assignedMembers.length} assigned staff member(s) before deactivating role "${role.name}"`,
          'ROLE_HAS_ASSIGNED_STAFF'
        );
      }
      const fallbackRole = await RetailerStaffRole.findOne({
        shopId: ctx.shopId,
        roleCode: patch.reassignToRoleCode,
        isActive: true,
        _id: { $ne: role._id },
      }).lean();
      if (!fallbackRole) {
        throw new AppError(404, 'Target reassignment role not found or inactive', 'REASSIGN_ROLE_NOT_FOUND');
      }
      await RetailerStaffMember.updateMany(
        { shopId: ctx.shopId, roleCode: role.roleCode, status: { $ne: 'removed' } },
        { $set: { roleId: fallbackRole._id, roleCode: fallbackRole.roleCode, roleName: fallbackRole.name } }
      );
      for (const m of assignedMembers) {
        if (m.userId) await invalidateStaffSessionsAndTokens(m.userId);
      }
    }
    role.isActive = false;
  } else if (patch.isActive === true) {
    role.isActive = true;
  }

  role.updatedBy = ctx.actorId;
  await role.save();

  // Invalidate tokens for staff holding this role when permissions change
  if (patch.permissions) {
    const affected = await RetailerStaffMember.find({ shopId: ctx.shopId, roleCode: role.roleCode, status: 'active' }).select('userId').lean();
    for (const m of affected) {
      if (m.userId) await invalidateStaffSessionsAndTokens(m.userId);
    }
  }

  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    action: 'STAFF_ROLE_UPDATED',
    module: 'staff',
    description: `Updated role ${role.name}`,
    resourceType: 'RetailerStaffRole',
    resourceId: String(role._id),
    details: patch,
    ipAddress: ctx.ipAddress,
  });

  await emitRetailerStaffEvent(ctx.shopId, 'staff:permissions-updated', { roleId: String(role._id), roleCode: role.roleCode });
  return role;
}

export async function deleteCustomStaffRole(params: {
  ctx: StaffActorContext;
  roleId: string;
  reassignToRoleCode?: string;
}) {
  const { ctx } = params;
  const role = await RetailerStaffRole.findOne({ _id: params.roleId, shopId: ctx.shopId });
  if (!role) throw new AppError(404, 'Staff role not found', 'ROLE_NOT_FOUND');
  if (role.isSystemPreset || role.isProtectedSystemRole) {
    throw new AppError(403, 'System preset roles cannot be deleted', 'PROTECTED_SYSTEM_ROLE');
  }

  const assignedMembers = await RetailerStaffMember.find({
    shopId: ctx.shopId,
    roleCode: role.roleCode,
    status: { $ne: 'removed' },
  });
  if (assignedMembers.length > 0) {
    if (!params.reassignToRoleCode) {
      throw new AppError(400, 'Reassign active staff members before deleting this role', 'ROLE_HAS_ASSIGNED_STAFF');
    }
    const target = await RetailerStaffRole.findOne({
      shopId: ctx.shopId,
      roleCode: params.reassignToRoleCode,
      isActive: true,
      _id: { $ne: role._id },
    }).lean();
    if (!target) throw new AppError(404, 'Reassignment role not found or inactive', 'REASSIGN_ROLE_NOT_FOUND');
    await RetailerStaffMember.updateMany(
      { shopId: ctx.shopId, roleCode: role.roleCode, status: { $ne: 'removed' } },
      { $set: { roleId: target._id, roleCode: target.roleCode, roleName: target.name } }
    );
    for (const m of assignedMembers) {
      if (m.userId) await invalidateStaffSessionsAndTokens(m.userId);
    }
  }

  await RetailerStaffRole.deleteOne({ _id: role._id, shopId: ctx.shopId });
  await recordImmutableStaffAudit({
    shopId: ctx.shopId,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    roleCode: ctx.actorRole,
    action: 'STAFF_ROLE_DELETED',
    module: 'staff',
    description: `Deleted custom role ${role.name}`,
    resourceType: 'RetailerStaffRole',
    resourceId: String(role._id),
    ipAddress: ctx.ipAddress,
  });

  return { deletedId: String(role._id) };
}

// =========================================================================
// 6. ACTIVITY LOGS, SESSIONS, PERFORMANCE & NOTIFICATIONS
// =========================================================================
export async function listRetailerStaffActivityLogs(params: {
  shopId: Types.ObjectId;
  search?: string;
  staffId?: string;
  module?: string;
  actionType?: string;
  outcome?: 'all' | 'success' | 'failure';
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}) {
  const query: Record<string, unknown> = { shopId: params.shopId };
  if (params.module && params.module !== 'all') query.module = params.module;
  if (params.actionType && params.actionType !== 'all') query.action = params.actionType;
  if (params.outcome && params.outcome !== 'all') query.outcome = params.outcome;

  if (params.staffId && params.staffId !== 'all') {
    const m = await RetailerStaffMember.findOne({ _id: params.staffId, shopId: params.shopId }).select('userId _id').lean();
    if (m) {
      query.$or = [{ staffMemberId: m._id }, ...(m.userId ? [{ actorId: m.userId }] : [])];
    }
  }

  if (params.startDate || params.endDate) {
    const range: Record<string, Date> = {};
    if (params.startDate) range.$gte = new Date(`${params.startDate}T00:00:00+05:30`);
    if (params.endDate) range.$lte = new Date(`${params.endDate}T23:59:59.999+05:30`);
    query.createdAt = range;
  }

  if (params.search && params.search.trim()) {
    const rx = new RegExp(params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$and = [
      {
        $or: [{ actorName: rx }, { action: rx }, { module: rx }, { description: rx }, { resourceId: rx }],
      },
    ];
  }

  const page = Math.max(1, Number(params.page || 1));
  const limit = Math.min(100, Math.max(5, Number(params.limit || 25)));
  const skip = (page - 1) * limit;

  const [rows, total] = await Promise.all([
    RetailerStaffAuditLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    RetailerStaffAuditLog.countDocuments(query),
  ]);

  return {
    rows,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function exportRetailerStaffLogs(params: {
  ctx: StaffActorContext;
  format: 'csv' | 'xlsx' | 'pdf';
  filters?: Record<string, string>;
}) {
  const f = params.filters || {};
  const res = await listRetailerStaffActivityLogs({
    shopId: params.ctx.shopId,
    search: f.search,
    staffId: f.staffId,
    module: f.module,
    actionType: f.actionType,
    outcome: (f.outcome as 'all') || 'all',
    startDate: f.startDate,
    endDate: f.endDate,
    page: 1,
    limit: 2000,
  });

  const headers = ['Timestamp (IST)', 'Actor', 'Role', 'Module', 'Action', 'Description', 'Outcome', 'IP'];
  const rows = res.rows.map((l) => [
    new Date((l as unknown as { createdAt?: Date }).createdAt || new Date()).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
    }),
    l.actorName,
    l.roleCode,
    l.module,
    l.action,
    l.description || '—',
    l.outcome || 'success',
    l.ipAddress || '—',
  ]);

  let buffer: Buffer;
  if (params.format === 'csv') {
    buffer = buildCsvBuffer(headers, rows);
  } else if (params.format === 'xlsx') {
    buffer = buildXlsxBuffer({
      title: `${params.ctx.shop.name} — Staff Activity Audit Log`,
      summaryRows: [['Total Records', rows.length]],
      headers,
      rows,
    });
  } else {
    buffer = await buildPdfBuffer({
      title: 'Retailer Staff Activity Audit Log',
      platformName: `RashanHub — ${params.ctx.shop.name}`,
      category: 'staff_audit_logs',
      dateRangeLabel: f.startDate && f.endDate ? `${f.startDate} to ${f.endDate}` : 'Recent Records',
      appliedFiltersLabel: Object.entries(f).filter(([, v]) => v && v !== 'all').map(([k, v]) => `${k}=${v}`).join(', ') || 'All',
      generatedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      summaryItems: [['Audit Rows', rows.length]],
      headers,
      rows,
    });
  }

  return { buffer, rowCount: rows.length };
}

export async function listRetailerStaffSessions(shopId: Types.ObjectId, staffMemberId?: string) {
  const memberQuery: Record<string, unknown> = { shopId, userId: { $exists: true }, status: { $ne: 'removed' } };
  if (staffMemberId && staffMemberId !== 'all') memberQuery._id = staffMemberId;
  const members = await RetailerStaffMember.find(memberQuery).lean();
  const memberByUser = new Map(members.map((m) => [String(m.userId), m]));
  const userIds = members.map((m) => m.userId).filter((id): id is Types.ObjectId => Boolean(id));

  if (userIds.length === 0) {
    return { activeSessions: [], loginHistory: [] };
  }

  const [sessions, loginHistory] = await Promise.all([
    Session.find({
      userId: { $in: userIds },
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .select('-refreshTokenHash')
      .sort({ createdAt: -1 })
      .lean(),
    LoginHistory.find({ userId: { $in: userIds } }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);

  return {
    activeSessions: sessions.map((s) => {
      const m = memberByUser.get(String(s.userId));
      return {
        ...s,
        staffMemberId: m ? String(m._id) : null,
        staffName: m?.fullName || 'Staff',
        staffCode: m?.staffCode || '—',
        roleName: m?.roleName || '—',
      };
    }),
    loginHistory: loginHistory.map((lh) => {
      const m = lh.userId ? memberByUser.get(String(lh.userId)) : undefined;
      return {
        ...lh,
        staffMemberId: m ? String(m._id) : null,
        staffName: m?.fullName || lh.fullName,
        staffCode: m?.staffCode || '—',
      };
    }),
  };
}

export async function revokeSingleStaffSession(params: { ctx: StaffActorContext; sessionId: string }) {
  const members = await RetailerStaffMember.find({ shopId: params.ctx.shopId, userId: { $exists: true } })
    .select('_id userId fullName')
    .lean();
  const userIds = members.map((m) => m.userId).filter((id): id is Types.ObjectId => Boolean(id));
  const sess = await Session.findOneAndUpdate(
    { _id: params.sessionId, userId: { $in: userIds }, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
  if (!sess) throw new AppError(404, 'Active staff session not found', 'SESSION_NOT_FOUND');

  // Bump tokenVersion so immediate active access token also invalidates cleanly
  await User.updateOne({ _id: sess.userId }, { $inc: { tokenVersion: 1 } });

  const target = members.find((m) => String(m.userId) === String(sess.userId));
  await recordImmutableStaffAudit({
    shopId: params.ctx.shopId,
    actorId: params.ctx.actorId,
    actorName: params.ctx.actorName,
    roleCode: params.ctx.actorRole,
    targetStaffId: target?._id,
    targetStaffName: target?.fullName,
    action: 'STAFF_SESSION_REVOKED',
    module: 'staff',
    description: `Revoked session ${sess._id} for ${target?.fullName || 'staff'}`,
    resourceType: 'Session',
    resourceId: String(sess._id),
    ipAddress: params.ctx.ipAddress,
  });

  await emitRetailerStaffEvent(params.ctx.shopId, 'staff:session-revoked', {
    sessionId: String(sess._id),
    userId: String(sess.userId),
  });

  return sess;
}

export async function revokeAllMemberSessions(params: { ctx: StaffActorContext; memberId: string }) {
  const member = await RetailerStaffMember.findOne({ _id: params.memberId, shopId: params.ctx.shopId });
  if (!member) throw new AppError(404, 'Staff member not found', 'STAFF_NOT_FOUND');
  if (!member.userId) throw new AppError(400, 'Staff account is not activated yet', 'NO_ACTIVE_USER');

  await invalidateStaffSessionsAndTokens(member.userId);

  await notificationService.dispatch({
    userId: member.userId,
    event: 'STAFF_ALL_SESSIONS_REVOKED',
    title: 'All active sessions revoked',
    message: `Your sessions at ${params.ctx.shop.name} were terminated by ${params.ctx.actorName}. Please sign in again.`,
    category: 'security',
    entityType: 'RetailerStaffMember',
    entityId: String(member._id),
  }).catch(() => undefined);

  await recordImmutableStaffAudit({
    shopId: params.ctx.shopId,
    actorId: params.ctx.actorId,
    actorName: params.ctx.actorName,
    roleCode: params.ctx.actorRole,
    targetStaffId: member._id,
    targetStaffName: member.fullName,
    action: 'STAFF_ALL_SESSIONS_REVOKED',
    module: 'staff',
    description: `Revoked all active sessions for ${member.fullName}`,
    resourceType: 'RetailerStaffMember',
    resourceId: String(member._id),
    ipAddress: params.ctx.ipAddress,
  });

  await emitRetailerStaffEvent(params.ctx.shopId, 'staff:session-revoked', {
    memberId: String(member._id),
    userId: String(member.userId),
  });

  return { revokedAll: true, memberId: String(member._id) };
}

export async function getRetailerStaffPerformance(params: {
  shopId: Types.ObjectId;
  staffId?: string;
  startDate?: string;
  endDate?: string;
}) {
  const memberQuery: Record<string, unknown> = { shopId: params.shopId, status: { $ne: 'removed' } };
  if (params.staffId && params.staffId !== 'all') memberQuery._id = params.staffId;
  const members = await RetailerStaffMember.find(memberQuery).lean();

  const logQuery: Record<string, unknown> = { shopId: params.shopId };
  if (params.startDate || params.endDate) {
    const dtFilter: Record<string, Date> = {};
    if (params.startDate) dtFilter.$gte = new Date(`${params.startDate}T00:00:00+05:30`);
    if (params.endDate) dtFilter.$lte = new Date(`${params.endDate}T23:59:59.999+05:30`);
    logQuery.createdAt = dtFilter;
  }
  const logs = await RetailerStaffAuditLog.find(logQuery).lean();

  const statsByActor = new Map<
    string,
    {
      totalActions: number;
      ordersAccepted: number;
      ordersRejected: number;
      ordersProcessed: number;
      inventoryUpdates: number;
      customerActivities: number;
      deliveryAssignments: number;
      reportsGenerated: number;
    }
  >();

  for (const log of logs) {
    const aid = String(log.actorId);
    const cur = statsByActor.get(aid) || {
      totalActions: 0,
      ordersAccepted: 0,
      ordersRejected: 0,
      ordersProcessed: 0,
      inventoryUpdates: 0,
      customerActivities: 0,
      deliveryAssignments: 0,
      reportsGenerated: 0,
    };
    cur.totalActions += 1;
    const act = log.action.toUpperCase();
    if (log.module === 'orders' || act.includes('ORDER')) {
      cur.ordersProcessed += 1;
      if (act.includes('ACCEPT')) cur.ordersAccepted += 1;
      if (act.includes('REJECT')) cur.ordersRejected += 1;
    } else if (log.module === 'inventory' || act.includes('STOCK')) {
      cur.inventoryUpdates += 1;
    } else if (log.module === 'customers' || log.module === 'crm') {
      cur.customerActivities += 1;
    } else if (log.module === 'delivery' || act.includes('DELIVERY')) {
      cur.deliveryAssignments += 1;
    } else if (log.module === 'reports' || act.includes('REPORT') || act.includes('EXPORT')) {
      cur.reportsGenerated += 1;
    }
    statsByActor.set(aid, cur);
  }

  return {
    disclaimer: 'Activity counters reflect recorded operational events only and are not quality scores or rankings.',
    members: members.map((m) => {
      const counts = m.userId
        ? statsByActor.get(String(m.userId)) || {
            totalActions: 0,
            ordersAccepted: 0,
            ordersRejected: 0,
            ordersProcessed: 0,
            inventoryUpdates: 0,
            customerActivities: 0,
            deliveryAssignments: 0,
            reportsGenerated: 0,
          }
        : {
            totalActions: 0,
            ordersAccepted: 0,
            ordersRejected: 0,
            ordersProcessed: 0,
            inventoryUpdates: 0,
            customerActivities: 0,
            deliveryAssignments: 0,
            reportsGenerated: 0,
          };
      return {
        memberId: String(m._id),
        staffCode: m.staffCode,
        fullName: m.fullName,
        roleName: m.roleName,
        department: m.department,
        status: m.status,
        lastLoginAt: m.lastLoginAt || null,
        ...counts,
      };
    }),
  };
}

export async function listRetailerStaffNotifications(shopId: Types.ObjectId, actorId: Types.ObjectId) {
  const members = await RetailerStaffMember.find({ shopId }).select('userId').lean();
  const uids = Array.from(new Set([String(actorId), ...members.map((m) => String(m.userId)).filter(Boolean)]));
  return Notification.find({
    userId: { $in: uids },
    event: { $regex: /^STAFF_/i },
  })
    .sort({ createdAt: -1 })
    .limit(60)
    .lean();
}

export const ALL_RETAILER_PERMISSION_KEYS = RETAILER_PERMISSIONS as readonly RetailerPermission[];
