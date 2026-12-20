import { Types } from 'mongoose';
import { AuthenticatedRequest } from '../../middleware/auth.js';
import { IWholesaler, Wholesaler } from '../../models/Business.js';
import {
  WHOLESALER_STAFF_PERMISSIONS,
  WholesalerStaffMember,
  WholesalerStaffPermission,
} from '../../models/WholesalerErp.js';
import { AppError } from '../../utils/errors.js';

export interface WholesalerActorContext {
  wholesaler: IWholesaler;
  isOwner: boolean;
  roleName: string;
  permissions: WholesalerStaffPermission[];
  actorId: Types.ObjectId;
  actorName: string;
}

/**
 * Resolves the active approved Wholesaler tenant for either the owner or an active
 * staff member, enforcing tenant isolation and granular staff permissions.
 */
export async function resolveApprovedWholesalerActor(
  req: AuthenticatedRequest,
  requiredPermission?: WholesalerStaffPermission
): Promise<WholesalerActorContext> {
  const user = req.user;
  if (!user) {
    throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
  }

  const wholesaler = await Wholesaler.findOne({
    $or: [{ ownerId: user._id }, { staffIds: user._id }],
  });
  if (!wholesaler) {
    throw new AppError(404, 'Wholesaler profile not found', 'WHOLESALER_NOT_FOUND');
  }

  if (wholesaler.approvalStatus !== 'approved') {
    throw new AppError(
      403,
      `Wholesaler account is ${wholesaler.approvalStatus.replace(/_/g, ' ')}. Complete Admin verification to access supplier operations.`,
      'WHOLESALER_ACCOUNT_NOT_APPROVED'
    );
  }
  if (wholesaler.accountStatus && wholesaler.accountStatus !== 'active') {
    throw new AppError(
      403,
      `Wholesaler selling access is currently restricted (${wholesaler.accountStatus}).`,
      'WHOLESALER_RESTRICTED'
    );
  }

  const isOwner = String(wholesaler.ownerId) === String(user._id);
  if (isOwner) {
    return {
      wholesaler,
      isOwner: true,
      roleName: 'Owner',
      permissions: [...WHOLESALER_STAFF_PERMISSIONS],
      actorId: user._id,
      actorName: user.fullName,
    };
  }

  const staff = await WholesalerStaffMember.findOne({
    wholesalerId: wholesaler._id,
    userId: user._id,
  }).lean();

  if (!staff || !staff.isActive) {
    throw new AppError(403, 'Staff access has been revoked or deactivated', 'STAFF_ACCESS_REVOKED');
  }

  const perms = (staff.permissions || []) as WholesalerStaffPermission[];
  if (requiredPermission && !perms.includes(requiredPermission)) {
    throw new AppError(
      403,
      `Permission "${requiredPermission}" required for this operation`,
      'WHOLESALER_PERMISSION_DENIED'
    );
  }

  return {
    wholesaler,
    isOwner: false,
    roleName: staff.roleName,
    permissions: perms,
    actorId: user._id,
    actorName: staff.fullName || user.fullName,
  };
}

export function csvCell(value: unknown): string {
  const s = String(value ?? '');
  const sanitized = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${sanitized.replace(/"/g, '""')}"`;
}
