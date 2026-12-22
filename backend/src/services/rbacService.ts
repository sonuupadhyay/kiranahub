import { Types } from 'mongoose';
import { DEFAULT_STAFF_ROLE_PERMISSIONS } from '../middleware/auth.js';
import { AdminStaffAssignment, AdminStaffRole, ALL_ADMIN_PERMISSIONS } from '../models/Enterprise.js';
import { AuditLog } from '../models/Platform.js';
import {
  AccessRequest,
  LoginHistory,
  PermissionAuditLog,
  RBAC_MODULE_MATRIX,
  RbacSecuritySettings,
  RoleAssignmentHistory,
} from '../models/RbacManagement.js';
import { Session, User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';

const ROLE_META: Record<string, { name: string; description: string; department: string; isProtected?: boolean }> = {
  super_admin: {
    name: 'Super Admin',
    description: 'Unrestricted enterprise governance & security root authority.',
    department: 'Executive & Governance',
    isProtected: true,
  },
  admin: {
    name: 'Admin',
    description: 'Full operational administrator excluding security settings & role deletion.',
    department: 'Administration',
  },
  operations_manager: {
    name: 'Operations Manager',
    description: 'Manages customers, KYC, retailers, wholesalers, orders & locations.',
    department: 'Operations',
  },
  customer_support: {
    name: 'Customer Support',
    description: 'Handles customer orders, returns, disputes, reviews & support tickets.',
    department: 'Customer Care',
  },
  finance_manager: {
    name: 'Finance Manager',
    description: 'Manages payments, payouts, GST taxes, commissions & ledger reconciliation.',
    department: 'Finance',
  },
  finance_staff: {
    name: 'Finance Staff',
    description: 'Prepares financial journals, reconciliations & views ledger/commission data.',
    department: 'Finance',
  },
  retailer_manager: {
    name: 'Retailer Manager',
    description: 'Oversees kirana onboarding, verification, inventory & store serviceability.',
    department: 'Retail Network',
  },
  wholesaler_manager: {
    name: 'Wholesaler Manager',
    description: 'Manages B2B wholesalers, compliance documents, warehouses & catalogues.',
    department: 'Wholesale Supply',
  },
  order_manager: {
    name: 'Order Manager',
    description: 'Coordinates B2C/B2B order fulfillment, dispatch, cancellations & disputes.',
    department: 'Fulfillment',
  },
  inventory_manager: {
    name: 'Inventory Manager',
    description: 'Controls master catalogue, categories, attributes, approvals & seller stocks.',
    department: 'Catalog & Inventory',
  },
  reports_analyst: {
    name: 'Reports Analyst',
    description: 'Generates cross-portal analytics and exports authorized financial/operational reports.',
    department: 'Analytics',
  },
  staff_manager: {
    name: 'Staff Manager',
    description: 'Provisions staff accounts, assigns authorized roles, reviews activity & access requests.',
    department: 'HR & Security',
  },
  verification_officer: {
    name: 'Verification Officer',
    description: 'Audits seller & customer KYC submissions and product moderation queues.',
    department: 'Compliance & KYC',
  },
  support_manager: {
    name: 'Support Manager',
    description: 'Leads customer & seller dispute escalation queues and notifications.',
    department: 'Customer Care',
  },
  analyst: {
    name: 'Data Analyst',
    description: 'Read-only analytical & reporting access across authorized dashboards.',
    department: 'Analytics',
  },
};

const SENSITIVE_KEY_RE = /password|secret|token|otp|hash|credential|apiKey/i;

export function sanitizeAuditSnapshot(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sanitizeAuditSnapshot);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditSnapshot(v);
      }
    }
    return out;
  }
  return val;
}

export async function ensureDefaultRbacRolesAndSettings() {
  const existingRoles = await AdminStaffRole.find().select('code').lean();
  const existingSet = new Set(existingRoles.map((r) => r.code));
  const ops: Promise<unknown>[] = [];

  for (const [code, perms] of Object.entries(DEFAULT_STAFF_ROLE_PERMISSIONS)) {
    if (!existingSet.has(code)) {
      const meta = ROLE_META[code] || {
        name: code.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        description: 'System role definition',
        department: 'Administration',
      };
      ops.push(
        AdminStaffRole.create({
          code,
          name: meta.name,
          description: meta.description,
          department: meta.department,
          permissions: [...perms],
          isSystemRole: true,
          isProtected: Boolean(meta.isProtected),
          isActive: true,
        }).catch(() => undefined)
      );
    }
  }

  if (ops.length) await Promise.all(ops);

  let settings = await RbacSecuritySettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await RbacSecuritySettings.create({ key: 'default' });
    } catch {
      settings = await RbacSecuritySettings.findOne({ key: 'default' });
    }
  }
  return settings!;
}

export async function recordPermissionAudit(params: {
  actorId?: Types.ObjectId | string;
  actorName?: string;
  actorRole?: string;
  targetUserId?: Types.ObjectId | string;
  targetRoleCode?: string;
  action: string;
  module?: string;
  result?: 'success' | 'denied' | 'failed';
  summary: string;
  beforeSnapshot?: Record<string, unknown>;
  afterSnapshot?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}) {
  await PermissionAuditLog.create({
    auditRef: generateRef('PAUD'),
    actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    actorName: params.actorName || 'System',
    actorRole: params.actorRole,
    targetUserId: params.targetUserId ? new Types.ObjectId(String(params.targetUserId)) : undefined,
    targetRoleCode: params.targetRoleCode,
    action: params.action,
    module: params.module || 'rbac',
    result: params.result || 'success',
    summary: params.summary,
    beforeSnapshot: params.beforeSnapshot ? (sanitizeAuditSnapshot(params.beforeSnapshot) as Record<string, unknown>) : undefined,
    afterSnapshot: params.afterSnapshot ? (sanitizeAuditSnapshot(params.afterSnapshot) as Record<string, unknown>) : undefined,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });
}

export async function computeEffectiveForAssignment(
  roleCode: string,
  customPermissions: string[] = [],
  deniedPermissions: string[] = []
) {
  if (roleCode === 'super_admin') {
    return {
      rolePermissions: [...ALL_ADMIN_PERMISSIONS],
      effectivePermissions: [...ALL_ADMIN_PERMISSIONS],
      roleActive: true,
    };
  }
  const roleDoc = await AdminStaffRole.findOne({ code: roleCode }).lean();
  const roleActive = roleDoc ? roleDoc.isActive !== false : true;
  const rolePermissions = roleActive
    ? roleDoc?.permissions || DEFAULT_STAFF_ROLE_PERMISSIONS[roleCode] || []
    : [];
  const deniedSet = new Set(deniedPermissions || []);
  const effectivePermissions = Array.from(new Set([...rolePermissions, ...(customPermissions || [])])).filter(
    (p) => !deniedSet.has(p)
  );
  return { rolePermissions, effectivePermissions, roleActive };
}

export async function invalidateStaffAuthAndNotify(params: {
  userIds: Array<Types.ObjectId | string>;
  revokeSessions?: boolean;
  title: string;
  message: string;
  eventType?: 'RBAC_PERMISSIONS_UPDATED' | 'STAFF_STATUS_CHANGED';
}) {
  const uniqueIds = Array.from(new Set(params.userIds.map((id) => String(id)))).filter((id) =>
    Types.ObjectId.isValid(id)
  );
  if (uniqueIds.length === 0) return;

  const objIds = uniqueIds.map((id) => new Types.ObjectId(id));
  await User.updateMany({ _id: { $in: objIds } }, { $inc: { tokenVersion: 1 } });

  if (params.revokeSessions) {
    await Session.updateMany({ userId: { $in: objIds }, revokedAt: { $exists: false } }, { revokedAt: new Date() });
  }

  for (const uid of objIds) {
    await notificationService.dispatch({
      userId: uid,
      event: params.eventType || 'RBAC_PERMISSIONS_UPDATED',
      title: params.title,
      message: params.message,
    });
  }

  await publishDomainEvent({
    eventType: params.eventType || 'RBAC_PERMISSIONS_UPDATED',
    aggregateType: 'AdminStaffAssignment',
    aggregateId: uniqueIds[0],
    payload: { affectedUserIds: uniqueIds },
    targetRoles: ['super_admin', 'admin'],
  });
}

export async function getRbacDashboardData() {
  await ensureDefaultRbacRolesAndSettings();
  const since30d = new Date(Date.now() - 30 * 86400000);
  const since7d = new Date(Date.now() - 7 * 86400000);

  const [assignments, roles, recentLogins, failedLoginsCount, activeSessionsCount, recentPermChanges, auditLogs, accessPending] =
    await Promise.all([
      AdminStaffAssignment.find().populate('userId', 'status roles lastLoginAt createdAt').lean(),
      AdminStaffRole.find().lean(),
      LoginHistory.find({ createdAt: { $gte: since7d } }).sort({ createdAt: 1 }).lean(),
      LoginHistory.countDocuments({ loginStatus: { $in: ['failed', 'locked', 'deactivated_attempt'] }, createdAt: { $gte: since30d } }),
      Session.countDocuments({ revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
      PermissionAuditLog.find({ createdAt: { $gte: since30d } }).sort({ createdAt: 1 }).lean(),
      AuditLog.find({ createdAt: { $gte: since30d }, actorId: { $exists: true } }).select('resourceType action createdAt').lean(),
      AccessRequest.countDocuments({ status: 'pending_review' }),
    ]);

  let activeStaff = 0;
  let inactiveStaff = 0;
  let deactivatedStaff = 0;
  let pendingActivation = 0;
  const roleDist = new Map<string, number>();

  for (const a of assignments) {
    const u = a.userId as unknown as { status?: string } | null;
    const effStatus =
      a.status === 'pending_activation'
        ? 'pending_activation'
        : !a.isActive || a.status === 'deactivated' || u?.status === 'inactive' || u?.status === 'suspended' || u?.status === 'blocked'
        ? 'deactivated'
        : a.status === 'inactive'
        ? 'inactive'
        : 'active';

    if (effStatus === 'active') activeStaff += 1;
    else if (effStatus === 'inactive') inactiveStaff += 1;
    else if (effStatus === 'pending_activation') pendingActivation += 1;
    else deactivatedStaff += 1;

    roleDist.set(a.staffRoleCode, (roleDist.get(a.staffRoleCode) || 0) + 1);
  }

  const totalStaff = assignments.length;
  const totalRoles = roles.length;
  const customRoles = roles.filter((r) => !r.isSystemRole).length;

  // Login activity trend by day
  const loginDayMap = new Map<string, { day: string; success: number; failed: number }>();
  for (const l of recentLogins) {
    const day = new Date(l.createdAt).toISOString().slice(0, 10);
    const cur = loginDayMap.get(day) || { day, success: 0, failed: 0 };
    if (l.loginStatus === 'success') cur.success += 1;
    else if (['failed', 'locked', 'deactivated_attempt'].includes(l.loginStatus)) cur.failed += 1;
    loginDayMap.set(day, cur);
  }

  // Staff activity by module
  const moduleActMap = new Map<string, number>();
  for (const al of auditLogs) {
    const mod = al.resourceType || 'General';
    moduleActMap.set(mod, (moduleActMap.get(mod) || 0) + 1);
  }

  // Permission changes over time
  const permDayMap = new Map<string, number>();
  for (const p of recentPermChanges) {
    const day = new Date(p.createdAt).toISOString().slice(0, 10);
    permDayMap.set(day, (permDayMap.get(day) || 0) + 1);
  }

  const successLoginCount = recentLogins.filter((l) => l.loginStatus === 'success').length;
  const failedRecent7dCount = recentLogins.filter((l) => ['failed', 'locked', 'deactivated_attempt'].includes(l.loginStatus)).length;

  return {
    kpis: {
      totalStaff,
      activeStaff,
      inactiveStaff,
      deactivatedStaff,
      totalRoles,
      customRoles,
      pendingActivation,
      recentLoginAttempts: recentLogins.length,
      failedLoginAttempts: failedLoginsCount,
      activeSessions: activeSessionsCount,
      recentPermissionChanges: recentPermChanges.length,
      pendingAccessRequests: accessPending,
    },
    charts: {
      staffByRole: Array.from(roleDist.entries()).map(([role, count]) => ({ role, count })),
      activeVsInactive: [
        { status: 'Active', count: activeStaff },
        { status: 'Inactive', count: inactiveStaff },
        { status: 'Deactivated', count: deactivatedStaff },
        { status: 'Pending Activation', count: pendingActivation },
      ],
      loginActivityTrend: Array.from(loginDayMap.values()),
      successVsFailedLogins: [
        { status: 'Success (7d)', count: successLoginCount },
        { status: 'Failed / Blocked (7d)', count: failedRecent7dCount },
      ],
      staffActivityByModule: Array.from(moduleActMap.entries())
        .map(([module, count]) => ({ module, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      permissionChangesOverTime: Array.from(permDayMap.entries()).map(([day, count]) => ({ day, count })),
    },
    moduleCount: RBAC_MODULE_MATRIX.length,
    permissionCount: ALL_ADMIN_PERMISSIONS.length,
  };
}
