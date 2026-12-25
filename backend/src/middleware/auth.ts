import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { IUser, RoleName, User, UserRole } from '../models/User.js';
import { AuditLog } from '../models/Platform.js';
import { AdminStaffAssignment, AdminStaffRole, ALL_ADMIN_PERMISSIONS } from '../models/Enterprise.js';
import { PermissionAuditLog } from '../models/RbacManagement.js';
import { generateRef } from '../utils/crypto.js';
import { Types } from 'mongoose';

export interface AuthPayload {
  sub: string;
  activeRole: RoleName;
  roles: RoleName[];
  tv?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: IUser;
  auth?: AuthPayload;
  adminPermissions?: string[];
  adminDeniedPermissions?: string[];
  adminStaffRoleCode?: string;
}

const APPROVAL_GATED_ROLES: RoleName[] = ['retail_shopkeeper', 'wholesaler', 'delivery_partner'];

export const DEFAULT_STAFF_ROLE_PERMISSIONS: Record<string, string[]> = {
  super_admin: [...ALL_ADMIN_PERMISSIONS],
  admin: ALL_ADMIN_PERMISSIONS.filter(
    (p) =>
      p !== 'staff.manage' &&
      p !== 'settings.manage' &&
      p !== 'rbac.delete' &&
      p !== 'rbac.manage_security'
  ),
  operations_manager: [
    'dashboard.view',
    'customers.manage',
    'customers.view',
    'customers.view_sensitive',
    'customers.verify',
    'customers.approve',
    'customers.block',
    'customers.unblock',
    'customers.suspend',
    'customers.manage_addresses',
    'customers.view_orders',
    'customers.view_payments',
    'customers.view_wallet',
    'customers.view_credit',
    'customers.view_complaints',
    'customers.manage_complaints',
    'customers.export',
    'businesses.manage',
    'shops.manage',
    'retailers.view',
    'retailers.view_sensitive',
    'retailers.approve',
    'retailers.reject',
    'retailers.verify_documents',
    'retailers.manage_status',
    'retailers.manage_products',
    'retailers.view_inventory',
    'retailers.view_orders',
    'retailers.view_payouts',
    'retailers.view_credit',
    'retailers.manage_service_areas',
    'retailers.manage_agreements',
    'retailers.export',
    'wholesalers.manage',
    'wholesalers.view',
    'wholesalers.view_sensitive',
    'wholesalers.approve',
    'wholesalers.reject',
    'wholesalers.verify_documents',
    'wholesalers.manage_status',
    'wholesalers.manage_products',
    'wholesalers.manage_inventory',
    'wholesalers.view_orders',
    'wholesalers.manage_commission',
    'wholesalers.view_payout',
    'wholesalers.manage_payout',
    'wholesalers.view_credit',
    'wholesalers.manage_service_areas',
    'wholesalers.manage_agreements',
    'wholesalers.export',
    'delivery.manage',
    'sellers.verify',
    'pincodes.manage',
    'categories.manage',
    'products.moderate',
    'orders.view',
    'orders.manage',
    'orders.view_sensitive',
    'orders.update_status',
    'orders.cancel',
    'orders.manage_returns',
    'orders.manage_disputes',
    'orders.export',
    'b2b_orders.view',
    'b2b_orders.view_sensitive',
    'b2b_orders.manage',
    'b2b_orders.update_status',
    'b2b_orders.cancel',
    'b2b_orders.manage_returns',
    'b2b_orders.manage_disputes',
    'b2b_orders.export',
    'rfqs.view',
    'promotions.view',
    'promotions.manage',
    'promotions.create',
    'promotions.edit',
    'promotions.pause',
    'promotions.notifications',
    'promotions.analytics',
    'promotions.export',
    'b2b_promotions.view',
    'b2b_promotions.manage',
    'b2b_promotions.create',
    'b2b_promotions.edit',
    'b2b_promotions.pause',
    'b2b_promotions.analytics',
    'b2b_promotions.export',
    'commissions.view',
    'commissions.export',
    'reports.view',
  ],
  finance_manager: [
    'dashboard.view',
    'customers.view',
    'customers.view_payments',
    'customers.view_wallet',
    'customers.manage_wallet',
    'customers.view_credit',
    'retailers.view',
    'retailers.view_orders',
    'retailers.view_payouts',
    'retailers.manage_commission',
    'retailers.view_credit',
    'retailers.export',
    'wholesalers.view',
    'wholesalers.view_orders',
    'wholesalers.manage_commission',
    'wholesalers.view_payout',
    'wholesalers.manage_payout',
    'wholesalers.view_credit',
    'wholesalers.export',
    'orders.view',
    'orders.view_sensitive',
    'orders.manage_refunds',
    'orders.export',
    'b2b_orders.view',
    'b2b_orders.view_sensitive',
    'b2b_orders.export',
    'payments.view',
    'refunds.manage',
    'settlements.manage',
    'credit.monitor',
    'lenders.view_restricted',
    'lenders.view',
    'lenders.export',
    'credit.view',
    'credit.manage',
    'credit.approve_requests',
    'credit.manage_limits',
    'credit.record_repayment',
    'credit.adjust',
    'credit.reconcile',
    'credit.export',
    'finance.view',
    'finance.manage',
    'finance.verify_payments',
    'finance.approve_payouts',
    'finance.reconcile',
    'finance.post_journal',
    'finance.manage_tax',
    'finance.export',
    'commissions.manage',
    'commissions.view',
    'commissions.create',
    'commissions.reverse',
    'commissions.adjust',
    'commissions.settle',
    'commissions.export',
    'promotions.view',
    'promotions.manage',
    'promotions.analytics',
    'promotions.export',
    'b2b_promotions.view',
    'b2b_promotions.manage',
    'b2b_promotions.analytics',
    'b2b_promotions.export',
    'memberships.manage',
    'subscriptions.manage',
    'reports.view',
    'reports.dashboard',
    'reports.customer',
    'reports.retailer',
    'reports.wholesaler',
    'reports.financial',
    'reports.analytics',
    'reports.export',
    'audit.view',
  ],
  verification_officer: [
    'dashboard.view',
    'customers.view',
    'customers.verify',
    'customers.approve',
    'customers.manage_addresses',
    'businesses.manage',
    'shops.manage',
    'retailers.view',
    'retailers.approve',
    'retailers.reject',
    'retailers.verify_documents',
    'retailers.manage_agreements',
    'wholesalers.manage',
    'wholesalers.view',
    'wholesalers.approve',
    'wholesalers.reject',
    'wholesalers.verify_documents',
    'wholesalers.manage_agreements',
    'delivery.manage',
    'sellers.verify',
    'products.moderate',
  ],
  support_manager: [
    'dashboard.view',
    'customers.manage',
    'customers.view',
    'customers.view_orders',
    'customers.view_complaints',
    'customers.manage_complaints',
    'retailers.view',
    'retailers.view_orders',
    'orders.view',
    'orders.manage_returns',
    'orders.manage_disputes',
    'b2b_orders.view',
    'b2b_orders.manage_returns',
    'b2b_orders.manage_disputes',
    'promotions.view',
    'promotions.analytics',
    'b2b_promotions.view',
    'b2b_promotions.analytics',
    'reviews.manage',
    'notifications.manage',
    'cms.manage',
  ],
  analyst: [
    'dashboard.view',
    'customers.view',
    'customers.view_orders',
    'customers.view_payments',
    'customers.export',
    'retailers.view',
    'retailers.view_inventory',
    'retailers.view_orders',
    'retailers.view_payouts',
    'retailers.view_credit',
    'retailers.export',
    'wholesalers.view',
    'wholesalers.view_orders',
    'wholesalers.view_payout',
    'wholesalers.view_credit',
    'wholesalers.export',
    'orders.view',
    'orders.export',
    'b2b_orders.view',
    'b2b_orders.export',
    'payments.view',
    'credit.monitor',
    'credit.view',
    'credit.export',
    'lenders.view',
    'lenders.export',
    'finance.view',
    'finance.export',
    'promotions.view',
    'promotions.analytics',
    'promotions.export',
    'b2b_promotions.view',
    'b2b_promotions.analytics',
    'b2b_promotions.export',
    'commissions.view',
    'commissions.export',
    'reports.view',
    'reports.dashboard',
    'reports.customer',
    'reports.retailer',
    'reports.wholesaler',
    'reports.financial',
    'reports.analytics',
    'reports.export',
    'cms.view',
    'cms.create',
    'cms.edit',
    'cms.export',
    'cms.manage',
    'cms.manage_media',
    'cms.manage_versions',
    'agreements.view',
    'agreements.export',
    'support.view',
    'support.export',
    'disputes.view',
  ],
  customer_support: [
    'dashboard.view',
    'customers.view',
    'customers.view_orders',
    'customers.view_complaints',
    'customers.manage_complaints',
    'orders.view',
    'orders.manage_returns',
    'orders.manage_disputes',
    'b2b_orders.view',
    'reviews.manage',
    'notifications.manage',
    'support.view',
    'support.create',
    'support.edit',
    'support.assign',
    'support.reply',
    'support.internal_note',
    'support.change_priority',
    'support.change_status',
    'support.escalate',
    'support.resolve',
    'support.close',
    'support.reopen',
    'disputes.view',
    'disputes.create',
    'disputes.investigate',
  ],
  finance_staff: [
    'dashboard.view',
    'payments.view',
    'finance.view',
    'finance.post_journal',
    'finance.reconcile',
    'commissions.view',
    'credit.view',
    'reports.view',
    'reports.financial',
    'support.view',
    'support.reply',
    'support.internal_note',
    'disputes.view',
    'disputes.investigate',
    'disputes.resolve',
    'disputes.approve',
    'disputes.reject',
  ],
  retailer_manager: [
    'dashboard.view',
    'shops.manage',
    'retailers.view',
    'retailers.approve',
    'retailers.reject',
    'retailers.verify_documents',
    'retailers.manage_status',
    'retailers.manage_products',
    'retailers.view_inventory',
    'retailers.view_orders',
    'retailers.manage_service_areas',
    'retailers.manage_agreements',
    'retailers.export',
    'reports.view',
    'reports.retailer',
  ],
  wholesaler_manager: [
    'dashboard.view',
    'wholesalers.view',
    'wholesalers.approve',
    'wholesalers.reject',
    'wholesalers.verify_documents',
    'wholesalers.manage_status',
    'wholesalers.manage_products',
    'wholesalers.manage_inventory',
    'wholesalers.view_orders',
    'wholesalers.manage_service_areas',
    'wholesalers.manage_agreements',
    'wholesalers.export',
    'reports.view',
    'reports.wholesaler',
  ],
  order_manager: [
    'dashboard.view',
    'orders.view',
    'orders.update_status',
    'orders.cancel',
    'orders.manage_returns',
    'orders.manage_disputes',
    'orders.export',
    'b2b_orders.view',
    'b2b_orders.update_status',
    'b2b_orders.cancel',
    'b2b_orders.manage_returns',
    'b2b_orders.manage_disputes',
    'b2b_orders.export',
    'rfqs.view',
    'delivery.manage',
  ],
  inventory_manager: [
    'dashboard.view',
    'categories.manage',
    'catalogue.view',
    'catalogue.create',
    'catalogue.edit',
    'catalogue.approve',
    'catalogue.reject',
    'catalogue.export',
    'products.moderate',
    'retailers.view_inventory',
    'wholesalers.manage_inventory',
  ],
  reports_analyst: [
    'dashboard.view',
    'reports.view',
    'reports.dashboard',
    'reports.customer',
    'reports.retailer',
    'reports.wholesaler',
    'reports.financial',
    'reports.analytics',
    'reports.export',
    'cms.view',
    'cms.create',
    'cms.edit',
    'cms.export',
    'cms.manage',
    'cms.manage_media',
    'cms.manage_versions',
    'agreements.view',
    'agreements.export',
  ],
  staff_manager: [
    'dashboard.view',
    'staff.manage',
    'rbac.view',
    'rbac.create',
    'rbac.edit',
    'rbac.approve',
    'rbac.reject',
    'rbac.export',
    'rbac.assign_roles',
    'rbac.override_permissions',
    'audit.view',
  ],
};

export async function resolveAdminPermissions(
  user: IUser
): Promise<{ staffRoleCode: string | null; permissions: string[]; deniedPermissions: string[] }> {
  if (user.roles.includes('super_admin')) {
    return { staffRoleCode: 'super_admin', permissions: [...ALL_ADMIN_PERMISSIONS], deniedPermissions: [] };
  }
  const assignment = await AdminStaffAssignment.findOne({
    userId: user._id,
    isActive: true,
    status: { $nin: ['inactive', 'deactivated', 'pending_activation'] },
  }).lean();
  if (!assignment) {
    return { staffRoleCode: null, permissions: [], deniedPermissions: [] };
  }
  const roleDoc = await AdminStaffRole.findOne({ code: assignment.staffRoleCode }).lean();
  if (roleDoc && roleDoc.isActive === false) {
    return { staffRoleCode: assignment.staffRoleCode, permissions: [], deniedPermissions: assignment.deniedPermissions || [] };
  }
  const basePerms = roleDoc?.permissions || DEFAULT_STAFF_ROLE_PERMISSIONS[assignment.staffRoleCode] || [];
  const deniedSet = new Set(assignment.deniedPermissions || []);
  const merged = Array.from(new Set([...basePerms, ...(assignment.customPermissions || [])])).filter(
    (perm) => !deniedSet.has(perm)
  );
  return {
    staffRoleCode: assignment.staffRoleCode,
    permissions: merged,
    deniedPermissions: Array.from(deniedSet),
  };
}

export async function authenticate(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : req.cookies?.accessToken;
    if (!token) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthPayload;
    const user = await User.findById(decoded.sub);
    if (!user || ['suspended', 'blocked', 'rejected', 'inactive', 'deleted'].includes(user.status)) {
      throw new AppError(401, 'Account is inactive or unavailable', 'ACCOUNT_INACTIVE');
    }
    if (typeof decoded.tv === 'number' && (user.tokenVersion || 0) > decoded.tv) {
      throw new AppError(401, 'Session or permissions invalidated. Please sign in again.', 'SESSION_REVOKED');
    }

    req.user = user;
    const sessionRole =
      decoded.activeRole && user.roles.includes(decoded.activeRole) ? decoded.activeRole : user.activeRole;
    req.auth = {
      sub: String(user._id),
      activeRole: sessionRole,
      roles: user.roles,
      tv: decoded.tv,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) return next(err);
    return next(new AppError(401, 'Invalid or expired access token', 'INVALID_TOKEN'));
  }
}

export async function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : req.cookies?.accessToken;
    if (!token) return next();
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthPayload;
    const user = await User.findById(decoded.sub);
    if (user && user.status === 'active') {
      req.user = user;
      req.auth = { sub: String(user._id), activeRole: user.activeRole, roles: user.roles };
    }
  } catch {
    // Ignore invalid optional token
  }
  next();
}

export function requireRole(...allowedRoles: RoleName[]) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
      }
      if (req.user.roles.includes('super_admin')) {
        return next();
      }
      const matchingRole = allowedRoles.find((r) => req.user!.roles.includes(r));
      if (!matchingRole) {
        throw new AppError(403, 'Insufficient role permissions', 'FORBIDDEN');
      }

      if (APPROVAL_GATED_ROLES.includes(matchingRole)) {
        const roleRecord = await UserRole.findOne({ userId: req.user._id, role: matchingRole });
        if (!roleRecord || roleRecord.approvalStatus !== 'approved') {
          throw new AppError(
            403,
            `Role ${matchingRole} is awaiting Super Admin approval (current: ${roleRecord?.approvalStatus || 'pending'})`,
            'ROLE_NOT_APPROVED'
          );
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAdminAccess(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  (async () => {
    if (!req.user) throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    const resolved = await resolveAdminPermissions(req.user);
    if (!resolved.staffRoleCode || resolved.permissions.length === 0) {
      throw new AppError(403, 'Administrator privileges required', 'ADMIN_FORBIDDEN');
    }
    req.adminPermissions = resolved.permissions;
    req.adminDeniedPermissions = resolved.deniedPermissions;
    req.adminStaffRoleCode = resolved.staffRoleCode;
    next();
  })().catch(next);
}

export function requirePermission(...required: string[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    if (req.user.roles.includes('super_admin')) return next();
    const perms = req.adminPermissions || [];
    const denied = req.adminDeniedPermissions || [];
    const hasAll = required.every(
      (p) =>
        !denied.includes(p) &&
        (perms.includes(p) ||
          (p.startsWith('customers.') && p !== 'customers.view_sensitive' && p !== 'customers.manage_wallet' && perms.includes('customers.manage')) ||
          (p.startsWith('retailers.') && p !== 'retailers.view_sensitive' && perms.includes('shops.manage')) ||
          (p.startsWith('wholesalers.') && p !== 'wholesalers.view_sensitive' && perms.includes('wholesalers.manage')) ||
          (p.startsWith('orders.') && p !== 'orders.view_sensitive' && p !== 'orders.manage_refunds' && perms.includes('orders.manage')) ||
          (p.startsWith('b2b_orders.') && p !== 'b2b_orders.view_sensitive' && perms.includes('b2b_orders.manage')) ||
          (p.startsWith('commissions.') &&
            p !== 'commissions.approve' &&
            p !== 'commissions.settings' &&
            perms.includes('commissions.manage')) ||
          (p.startsWith('locations.') && perms.includes('pincodes.manage')) ||
          (p.startsWith('catalogue.') && perms.includes('categories.manage')) ||
          (p.startsWith('governance.') && perms.includes('cms.manage')) ||
          (p.startsWith('cms.') &&
            p !== 'cms.approve' &&
            p !== 'cms.delete' &&
            p !== 'cms.manage_settings' &&
            perms.includes('cms.manage')) ||
          (p.startsWith('rbac.') && p !== 'rbac.delete' && p !== 'rbac.manage_security' && perms.includes('staff.manage')))
    );
    if (!hasAll) {
      PermissionAuditLog.create({
        auditRef: generateRef('PAUD'),
        actorId: req.user._id,
        actorName: req.user.fullName,
        actorRole: req.adminStaffRoleCode || req.user.activeRole,
        action: 'ACCESS_DENIED',
        module: required[0]?.split('.')[0] || 'rbac',
        result: 'denied',
        summary: `Denied access to ${req.method} ${req.originalUrl} (missing ${required.join(', ')})`,
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
      }).catch(() => undefined);
      return next(
        new AppError(403, `Missing required admin permission: ${required.join(', ')}`, 'PERMISSION_DENIED')
      );
    }
    next();
  };
}

export async function recordAudit(params: {
  actorId?: Types.ObjectId | string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  req?: Request;
  details?: Record<string, unknown>;
}) {
  try {
    await AuditLog.create({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      ipAddress: params.req?.ip,
      details: params.details,
    });
  } catch {
    // Non-blocking audit logging
  }
}
