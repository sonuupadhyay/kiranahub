import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { IUser, RoleName, User, UserRole } from '../models/User.js';
import { AuditLog } from '../models/Platform.js';
import { Types } from 'mongoose';

export interface AuthPayload {
  sub: string;
  activeRole: RoleName;
  roles: RoleName[];
}

export interface AuthenticatedRequest extends Request {
  user?: IUser;
  auth?: AuthPayload;
}

const APPROVAL_GATED_ROLES: RoleName[] = ['retail_shopkeeper', 'wholesaler', 'delivery_partner'];

export async function authenticate(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : req.cookies?.accessToken;
    if (!token) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthPayload;
    const user = await User.findById(decoded.sub);
    if (!user || user.status === 'suspended' || user.status === 'deleted') {
      throw new AppError(401, 'Account is inactive or unavailable', 'ACCOUNT_INACTIVE');
    }

    req.user = user;
    req.auth = {
      sub: String(user._id),
      activeRole: user.activeRole,
      roles: user.roles,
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
    // Audit write failures should not crash non-critical reads, though logged in prod
  }
}
