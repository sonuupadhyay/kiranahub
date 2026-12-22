import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  AuthenticatedRequest,
  DEFAULT_STAFF_ROLE_PERMISSIONS,
  recordAudit,
  requirePermission,
} from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { AdminStaffAssignment, AdminStaffRole, ALL_ADMIN_PERMISSIONS } from '../../models/Enterprise.js';
import { AuditLog } from '../../models/Platform.js';
import {
  AccessRequest,
  LoginHistory,
  PermissionAuditLog,
  RBAC_MODULE_MATRIX,
  RoleAssignmentHistory,
} from '../../models/RbacManagement.js';
import { Session, User, UserRole } from '../../models/User.js';
import { notificationService } from '../../services/notifications.js';
import {
  computeEffectiveForAssignment,
  ensureDefaultRbacRolesAndSettings,
  getRbacDashboardData,
  invalidateStaffAuthAndNotify,
  recordPermissionAudit,
} from '../../services/rbacService.js';
import { generateRef, sha256 } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();
const VALID_PERMISSION_SET = new Set<string>(ALL_ADMIN_PERMISSIONS);

function isSuperAdminActor(req: AuthenticatedRequest): boolean {
  return Boolean(req.user?.roles.includes('super_admin') || req.adminStaffRoleCode === 'super_admin');
}

function assertPermissionsWithinAuthority(req: AuthenticatedRequest, candidatePerms: string[]) {
  const invalid = candidatePerms.filter((p) => !VALID_PERMISSION_SET.has(p));
  if (invalid.length > 0) {
    throw new AppError(400, `Unknown permission code(s): ${invalid.join(', ')}`, 'INVALID_PERMISSION');
  }
  if (isSuperAdminActor(req)) return;
  const actorPerms = new Set(req.adminPermissions || []);
  const escalated = candidatePerms.filter((p) => !actorPerms.has(p));
  if (escalated.length > 0) {
    throw new AppError(
      403,
      `Privilege escalation blocked: cannot grant permissions you do not hold (${escalated.join(', ')})`,
      'PRIVILEGE_ESCALATION_BLOCKED'
    );
  }
}

async function getActiveSuperAdminCount(): Promise<number> {
  return User.countDocuments({
    roles: 'super_admin',
    status: 'active',
  });
}

// 1. SIDEBAR COUNTS FOR ALL 12 RBAC-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('rbac.view'),
  asyncHandler(async (_req, res) => {
    await ensureDefaultRbacRolesAndSettings();
    const [staffTotal, rolesTotal, pendingReqs, activityCount, loginCount, roleHistCount, permAuditCount] =
      await Promise.all([
        AdminStaffAssignment.countDocuments(),
        AdminStaffRole.countDocuments(),
        AccessRequest.countDocuments({ status: 'pending_review' }),
        AuditLog.countDocuments({ actorId: { $exists: true } }),
        LoginHistory.countDocuments(),
        RoleAssignmentHistory.countDocuments(),
        PermissionAuditLog.countDocuments(),
      ]);

    return ok(res, {
      'rbac-dashboard': 11,
      'rbac-staff': staffTotal,
      'rbac-add-staff': staffTotal,
      'rbac-roles': rolesTotal,
      'rbac-create-role': rolesTotal,
      'rbac-matrix': RBAC_MODULE_MATRIX.length,
      'rbac-activity': activityCount,
      'rbac-login-history': loginCount,
      'rbac-access-requests': pendingReqs,
      'rbac-security-settings': 1,
      'rbac-role-history': roleHistCount,
      'rbac-audit-logs': permAuditCount,
    });
  })
);

// 2. RBAC DASHBOARD (11 KPIs + 6 REAL CHART DATASETS)
router.get(
  '/dashboard',
  requirePermission('rbac.view'),
  asyncHandler(async (_req, res) => {
    const data = await getRbacDashboardData();
    return ok(res, data);
  })
);

// 3. PERMISSION CATALOG & MODULE MATRIX (All 18 Modules x 8 Actions)
router.get(
  '/permissions/catalog',
  requirePermission('rbac.view'),
  asyncHandler(async (_req, res) => {
    return ok(res, {
      modules: RBAC_MODULE_MATRIX,
      allPermissions: ALL_ADMIN_PERMISSIONS,
      actions: [
        { key: 'view', label: 'View', labelHi: 'देखें' },
        { key: 'create', label: 'Create', labelHi: 'बनाएँ' },
        { key: 'edit', label: 'Edit', labelHi: 'संपादित करें' },
        { key: 'delete', label: 'Delete', labelHi: 'हटाएँ' },
        { key: 'approve', label: 'Approve', labelHi: 'स्वीकृत करें' },
        { key: 'reject', label: 'Reject', labelHi: 'अस्वीकृत करें' },
        { key: 'export', label: 'Export', labelHi: 'एक्सपोर्ट करें' },
        { key: 'manage_finance', label: 'Manage Finance', labelHi: 'वित्त प्रबंधन' },
      ],
    });
  })
);

// 4. STAFF MANAGEMENT — DIRECTORY, CREATE, EDIT, STATUS, OVERRIDES
router.get(
  '/staff',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    await ensureDefaultRbacRolesAndSettings();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.role && req.query.role !== 'all') q.staffRoleCode = String(req.query.role).toLowerCase();
    if (req.query.department && req.query.department !== 'all') q.department = String(req.query.department);
    if (req.query.status && req.query.status !== 'all') {
      const st = String(req.query.status);
      if (st === 'active') {
        q.isActive = true;
        q.status = { $in: ['active', null] };
      } else if (st === 'deactivated' || st === 'inactive' || st === 'pending_activation') {
        q.status = st;
      }
    }
    if (req.query.from || req.query.to) {
      const df: Record<string, Date> = {};
      if (req.query.from) df.$gte = new Date(String(req.query.from));
      if (req.query.to) {
        const d = new Date(String(req.query.to));
        d.setUTCHours(23, 59, 59, 999);
        df.$lte = d;
      }
      q.createdAt = df;
    }

    const sortField = String(req.query.sortBy || 'createdAt');
    const sortDir = req.query.sortDir === 'asc' ? 1 : -1;

    const allAssignments = await AdminStaffAssignment.find(q)
      .populate('userId', 'fullName mobile email profilePhotoUrl status roles activeRole lastLoginAt createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const search = String(req.query.search || '').trim().toLowerCase();
    const enriched = await Promise.all(
      allAssignments.map(async (a) => {
        const u = a.userId as unknown as {
          _id: Types.ObjectId;
          fullName?: string;
          mobile?: string;
          email?: string;
          profilePhotoUrl?: string;
          status?: string;
          roles?: string[];
          lastLoginAt?: Date;
          createdAt?: Date;
        } | null;
        if (!u) return null;

        const effective = await computeEffectiveForAssignment(
          u.roles?.includes('super_admin') ? 'super_admin' : a.staffRoleCode,
          a.customPermissions,
          a.deniedPermissions
        );
        const effStatus =
          a.status === 'pending_activation'
            ? 'pending_activation'
            : !a.isActive || a.status === 'deactivated' || u.status === 'inactive' || u.status === 'suspended'
            ? 'deactivated'
            : a.status === 'inactive'
            ? 'inactive'
            : 'active';

        const activeSessionCount = await Session.countDocuments({
          userId: u._id,
          revokedAt: { $exists: false },
          expiresAt: { $gt: new Date() },
        });

        return {
          _id: String(a._id),
          userId: String(u._id),
          staffId: a.staffId || `STF-${String(u._id).slice(-6).toUpperCase()}`,
          employeeId: a.employeeId || '',
          fullName: u.fullName || 'Admin Staff',
          email: u.email || '',
          mobile: u.mobile || '',
          profilePhotoUrl: u.profilePhotoUrl || '',
          staffRoleCode: u.roles?.includes('super_admin') ? 'super_admin' : a.staffRoleCode,
          department: a.department || 'Operations',
          designation: a.designation || 'Staff Executive',
          address: a.address || '',
          notes: a.notes || '',
          accountStatus: effStatus,
          userStatus: u.status,
          lastLoginAt: u.lastLoginAt || null,
          createdAt: (a as any).createdAt || u.createdAt,
          createdByName: a.createdByName || 'Super Admin',
          customPermissions: a.customPermissions || [],
          deniedPermissions: a.deniedPermissions || [],
          effectivePermissions: effective.effectivePermissions,
          rolePermissions: effective.rolePermissions,
          activeSessionCount,
          isSuperAdmin: Boolean(u.roles?.includes('super_admin')),
        };
      })
    );

    let filtered = enriched.filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (search) {
      filtered = filtered.filter(
        (s) =>
          s.fullName.toLowerCase().includes(search) ||
          s.email.toLowerCase().includes(search) ||
          s.mobile.toLowerCase().includes(search) ||
          s.staffId.toLowerCase().includes(search) ||
          s.department.toLowerCase().includes(search)
      );
    }

    filtered.sort((a, b) => {
      if (sortField === 'name') return a.fullName.localeCompare(b.fullName) * sortDir;
      if (sortField === 'role') return a.staffRoleCode.localeCompare(b.staffRoleCode) * sortDir;
      if (sortField === 'lastLoginAt') {
        const at = a.lastLoginAt ? new Date(a.lastLoginAt).getTime() : 0;
        const bt = b.lastLoginAt ? new Date(b.lastLoginAt).getTime() : 0;
        return (at - bt) * sortDir;
      }
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortDir;
    });

    const total = filtered.length;
    const items = filtered.slice(skip, skip + limit);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/staff/:id',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');
    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] })
      .populate('userId', 'fullName mobile email profilePhotoUrl status roles activeRole lastLoginAt createdAt')
      .lean();
    if (!assignment || !assignment.userId) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const u = assignment.userId as unknown as {
      _id: Types.ObjectId;
      fullName: string;
      mobile: string;
      email?: string;
      status: string;
      roles: string[];
      lastLoginAt?: Date;
      createdAt: Date;
    };
    const effective = await computeEffectiveForAssignment(
      u.roles.includes('super_admin') ? 'super_admin' : assignment.staffRoleCode,
      assignment.customPermissions,
      assignment.deniedPermissions
    );

    const [recentActivity, loginHistory, roleHistory, activeSessions] = await Promise.all([
      AuditLog.find({ actorId: u._id }).sort({ createdAt: -1 }).limit(25).lean(),
      LoginHistory.find({ userId: u._id }).sort({ createdAt: -1 }).limit(25).lean(),
      RoleAssignmentHistory.find({ userId: u._id }).sort({ createdAt: -1 }).limit(25).lean(),
      Session.find({ userId: u._id, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } })
        .select('userAgent ipAddress expiresAt createdAt')
        .lean(),
    ]);

    return ok(res, {
      staff: {
        ...assignment,
        userId: String(u._id),
        fullName: u.fullName,
        mobile: u.mobile,
        email: u.email,
        userStatus: u.status,
        isSuperAdmin: u.roles.includes('super_admin'),
        ...effective,
      },
      recentActivity,
      loginHistory,
      roleHistory,
      activeSessions,
    });
  })
);

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  department: z.string().trim().min(2).max(80),
  designation: z.string().trim().min(2).max(80),
  staffRoleCode: z.string().trim().min(2).toLowerCase(),
  accountStatus: z.enum(['active', 'inactive', 'pending_activation']).default('active'),
  employeeId: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(400).optional(),
  profilePhotoUrl: z.string().trim().optional(),
  password: z.string().min(6).max(100).optional(),
});

router.post(
  '/staff',
  requirePermission('rbac.create'),
  validate(createStaffSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await ensureDefaultRbacRolesAndSettings();
    const {
      fullName,
      email,
      mobile,
      department,
      designation,
      staffRoleCode,
      accountStatus,
      employeeId,
      address,
      notes,
      profilePhotoUrl,
      password,
    } = req.body;

    if (staffRoleCode === 'super_admin' && !isSuperAdminActor(req)) {
      throw new AppError(403, 'Only Super Admin can assign the protected Super Admin role', 'SUPER_ADMIN_PROTECTED');
    }

    const roleDoc = await AdminStaffRole.findOne({ code: staffRoleCode }).lean();
    if (!roleDoc) throw new AppError(400, `Role "${staffRoleCode}" does not exist`, 'ROLE_NOT_FOUND');
    if (roleDoc.isActive === false) throw new AppError(400, `Role "${staffRoleCode}" is deactivated`, 'ROLE_INACTIVE');

    assertPermissionsWithinAuthority(req, roleDoc.permissions || []);

    if (password && password.length < (settings.minPasswordLength || 6)) {
      throw new AppError(
        400,
        `Password must be at least ${settings.minPasswordLength} characters per security policy`,
        'WEAK_PASSWORD'
      );
    }

    const dupEmail = await User.findOne({ email: email.toLowerCase(), mobile: { $ne: mobile } }).select('_id').lean();
    if (dupEmail) throw new AppError(409, 'Email address already belongs to another account', 'EMAIL_EXISTS');

    const existingAssignmentUser = await User.findOne({ mobile }).lean();
    if (existingAssignmentUser) {
      const existingStaff = await AdminStaffAssignment.findOne({ userId: existingAssignmentUser._id }).lean();
      if (existingStaff) throw new AppError(409, 'A staff account already exists for this mobile number', 'STAFF_EXISTS');
    }

    const tempOrSetPassword = password || crypto.randomBytes(16).toString('hex');
    const passwordHash = await bcrypt.hash(tempOrSetPassword, 12);
    const invToken = crypto.randomBytes(24).toString('hex');
    const invHours = settings.invitationExpiryHours || 48;

    const userStatus: 'active' | 'inactive' = accountStatus === 'active' ? 'active' : 'inactive';
    let user = await User.findOne({ mobile });
    if (!user) {
      user = await User.create({
        fullName,
        mobile,
        email: email.toLowerCase(),
        profilePhotoUrl,
        passwordHash,
        roles: ['admin'],
        activeRole: 'admin',
        status: userStatus,
        verificationStatus: 'approved',
      });
    } else {
      if (!user.roles.includes('admin')) user.roles.push('admin');
      user.fullName = fullName;
      user.email = email.toLowerCase();
      if (profilePhotoUrl) user.profilePhotoUrl = profilePhotoUrl;
      user.activeRole = 'admin';
      user.status = userStatus;
      user.passwordHash = passwordHash;
      await user.save();
    }

    await UserRole.updateOne(
      { userId: user._id, role: 'admin' },
      { approvalStatus: 'approved', approvedBy: req.user!._id, approvedAt: new Date() },
      { upsert: true }
    );

    const staffId = generateRef('STF');
    const assignment = await AdminStaffAssignment.create({
      userId: user._id,
      staffId,
      employeeId: employeeId || undefined,
      staffRoleCode,
      department,
      designation,
      address,
      notes,
      status: accountStatus,
      isActive: accountStatus === 'active',
      assignedBy: req.user!._id,
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Super Admin',
      activatedAt: accountStatus === 'active' ? new Date() : undefined,
      invitationTokenHash: sha256(invToken),
      invitationExpiresAt: new Date(Date.now() + invHours * 3600000),
    });

    const effective = await computeEffectiveForAssignment(staffRoleCode, [], []);

    await RoleAssignmentHistory.create({
      userId: user._id,
      staffName: fullName,
      staffMobile: mobile,
      previousRoleCode: undefined,
      newRoleCode: staffRoleCode,
      changedBy: req.user!._id,
      changedByName: req.user?.fullName || 'Super Admin',
      reason: 'Initial staff provisioning',
      permissionsBefore: [],
      permissionsAfter: effective.effectivePermissions,
    });

    await notificationService.dispatch({
      userId: user._id,
      event: 'STAFF_INVITED',
      title: 'RasahanHub Staff Account Provisioned',
      message: `Your staff profile (${staffId}) with role ${roleDoc.name} has been created by ${req.user?.fullName || 'Administrator'}.`,
    });

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: user._id,
      targetRoleCode: staffRoleCode,
      action: 'STAFF_CREATED',
      module: 'rbac',
      summary: `Created staff ${fullName} (${staffId}) assigned role ${staffRoleCode} [${accountStatus}]`,
      afterSnapshot: { staffId, email: email.toLowerCase(), mobile, department, designation, staffRoleCode, accountStatus },
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'STAFF_CREATED',
      resourceType: 'AdminStaffAssignment',
      resourceId: String(user._id),
      details: { staffId, department, designation, staffRoleCode, accountStatus },
      req,
    });

    return ok(
      res,
      {
        staff: {
          _id: String(assignment._id),
          userId: String(user._id),
          staffId,
          fullName: user.fullName,
          email: user.email,
          mobile: user.mobile,
          department,
          designation,
          staffRoleCode,
          accountStatus,
        },
        invitationSent: true,
      },
      'Staff account provisioned cleanly',
      201
    );
  })
);

const editStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional(),
  department: z.string().trim().min(2).max(80).optional(),
  designation: z.string().trim().min(2).max(80).optional(),
  employeeId: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(400).optional(),
  profilePhotoUrl: z.string().trim().optional(),
  staffRoleCode: z.string().trim().min(2).toLowerCase().optional(),
  reason: z.string().trim().max(240).optional(),
});

router.patch(
  '/staff/:id',
  requirePermission('rbac.edit'),
  validate(editStaffSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');

    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] });
    if (!assignment) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const targetUser = await User.findById(assignment.userId);
    if (!targetUser) throw new AppError(404, 'Staff user record missing', 'NOT_FOUND');

    const isSelf = String(targetUser._id) === String(req.user!._id);
    if (req.body.staffRoleCode && isSelf && !isSuperAdminActor(req)) {
      throw new AppError(403, 'Staff members cannot modify their own assigned role', 'SELF_MODIFICATION_FORBIDDEN');
    }
    if (targetUser.roles.includes('super_admin') && !isSuperAdminActor(req)) {
      throw new AppError(403, 'Protected Super Admin account cannot be modified by ordinary staff', 'SUPER_ADMIN_PROTECTED');
    }

    const beforeSnap = {
      fullName: targetUser.fullName,
      email: targetUser.email,
      department: assignment.department,
      designation: assignment.designation,
      staffRoleCode: assignment.staffRoleCode,
    };

    if (req.body.email && req.body.email.toLowerCase() !== targetUser.email) {
      const dup = await User.findOne({ email: req.body.email.toLowerCase(), _id: { $ne: targetUser._id } }).lean();
      if (dup) throw new AppError(409, 'Email address already in use', 'EMAIL_EXISTS');
      targetUser.email = req.body.email.toLowerCase();
    }
    if (req.body.fullName) targetUser.fullName = req.body.fullName;
    if (req.body.profilePhotoUrl !== undefined) targetUser.profilePhotoUrl = req.body.profilePhotoUrl;
    await targetUser.save();

    if (req.body.department) assignment.department = req.body.department;
    if (req.body.designation) assignment.designation = req.body.designation;
    if (req.body.employeeId !== undefined) assignment.employeeId = req.body.employeeId;
    if (req.body.address !== undefined) assignment.address = req.body.address;
    if (req.body.notes !== undefined) assignment.notes = req.body.notes;

    const prevRole = assignment.staffRoleCode;
    let roleChanged = false;
    if (req.body.staffRoleCode && req.body.staffRoleCode !== prevRole) {
      const nextRoleCode = String(req.body.staffRoleCode).toLowerCase();
      if (nextRoleCode === 'super_admin' && !isSuperAdminActor(req)) {
        throw new AppError(403, 'Cannot assign Super Admin role without Super Admin authority', 'SUPER_ADMIN_PROTECTED');
      }
      if (targetUser.roles.includes('super_admin') && nextRoleCode !== 'super_admin') {
        if ((await getActiveSuperAdminCount()) <= 1) {
          throw new AppError(400, 'Cannot remove the final active Super Admin account', 'LAST_SUPER_ADMIN_PROTECTED');
        }
      }
      const nextRole = await AdminStaffRole.findOne({ code: nextRoleCode }).lean();
      if (!nextRole) throw new AppError(400, `Role "${nextRoleCode}" not found`, 'ROLE_NOT_FOUND');
      if (nextRole.isActive === false) throw new AppError(400, `Role "${nextRoleCode}" is deactivated`, 'ROLE_INACTIVE');
      assertPermissionsWithinAuthority(req, nextRole.permissions || []);

      const beforeEff = await computeEffectiveForAssignment(prevRole, assignment.customPermissions, assignment.deniedPermissions);
      assignment.staffRoleCode = nextRoleCode;
      assignment.assignedBy = req.user!._id;
      const afterEff = await computeEffectiveForAssignment(nextRoleCode, assignment.customPermissions, assignment.deniedPermissions);
      roleChanged = true;

      await RoleAssignmentHistory.create({
        userId: targetUser._id,
        staffName: targetUser.fullName,
        staffMobile: targetUser.mobile,
        previousRoleCode: prevRole,
        newRoleCode: nextRoleCode,
        changedBy: req.user!._id,
        changedByName: req.user?.fullName || 'Super Admin',
        reason: req.body.reason || 'Role reassigned by administrator',
        permissionsBefore: beforeEff.effectivePermissions,
        permissionsAfter: afterEff.effectivePermissions,
      });
    }

    await assignment.save();

    if (roleChanged) {
      await invalidateStaffAuthAndNotify({
        userIds: [targetUser._id],
        title: 'Your Admin Role Was Updated',
        message: `Role changed from ${prevRole} to ${assignment.staffRoleCode}.`,
      });
    }

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: targetUser._id,
      targetRoleCode: assignment.staffRoleCode,
      action: roleChanged ? 'STAFF_ROLE_REASSIGNED' : 'STAFF_UPDATED',
      module: 'rbac',
      summary: roleChanged
        ? `Updated ${targetUser.fullName}: role ${prevRole} -> ${assignment.staffRoleCode}`
        : `Updated profile details for ${targetUser.fullName}`,
      beforeSnapshot: beforeSnap,
      afterSnapshot: {
        fullName: targetUser.fullName,
        email: targetUser.email,
        department: assignment.department,
        designation: assignment.designation,
        staffRoleCode: assignment.staffRoleCode,
      },
      ipAddress: req.ip,
    });

    return ok(res, { assignment }, 'Staff profile updated cleanly');
  })
);

router.post(
  '/staff/:id/status',
  requirePermission('rbac.edit'),
  validate(
    z.object({
      status: z.enum(['active', 'inactive', 'deactivated']),
      reason: z.string().trim().min(3).max(300),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');

    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] });
    if (!assignment) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const targetUser = await User.findById(assignment.userId);
    if (!targetUser) throw new AppError(404, 'Staff user record missing', 'NOT_FOUND');

    if (String(targetUser._id) === String(req.user!._id)) {
      throw new AppError(403, 'Cannot deactivate or alter your own account status', 'SELF_MODIFICATION_FORBIDDEN');
    }
    if (targetUser.roles.includes('super_admin')) {
      if (!isSuperAdminActor(req)) {
        throw new AppError(403, 'Protected Super Admin account cannot be deactivated by ordinary staff', 'SUPER_ADMIN_PROTECTED');
      }
      if (req.body.status !== 'active' && (await getActiveSuperAdminCount()) <= 1) {
        throw new AppError(400, 'Cannot deactivate the final active Super Admin account', 'LAST_SUPER_ADMIN_PROTECTED');
      }
    }

    const prevStatus = assignment.status || (assignment.isActive ? 'active' : 'deactivated');
    if (req.body.status === 'active') {
      assignment.status = 'active';
      assignment.isActive = true;
      assignment.reactivatedBy = req.user!._id;
      assignment.reactivatedAt = new Date();
      assignment.activatedAt = assignment.activatedAt || new Date();
      targetUser.status = 'active';
      targetUser.failedLoginAttempts = 0;
      targetUser.lockedUntil = undefined;
      await targetUser.save();
      await assignment.save();

      await invalidateStaffAuthAndNotify({
        userIds: [targetUser._id],
        title: 'Staff Account Reactivated',
        message: `Your staff access was reactivated by ${req.user?.fullName || 'Administrator'}.`,
        eventType: 'STAFF_STATUS_CHANGED',
      });
    } else {
      assignment.status = req.body.status;
      assignment.isActive = false;
      assignment.deactivatedBy = req.user!._id;
      assignment.deactivatedAt = new Date();
      assignment.deactivationReason = req.body.reason;
      targetUser.status = 'inactive';
      await targetUser.save();
      await assignment.save();

      await invalidateStaffAuthAndNotify({
        userIds: [targetUser._id],
        revokeSessions: true,
        title: 'Staff Account Deactivated',
        message: `Access revoked: ${req.body.reason}`,
        eventType: 'STAFF_STATUS_CHANGED',
      });
    }

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: targetUser._id,
      targetRoleCode: assignment.staffRoleCode,
      action: req.body.status === 'active' ? 'STAFF_REACTIVATED' : 'STAFF_DEACTIVATED',
      module: 'rbac',
      summary: `${targetUser.fullName} status ${prevStatus} -> ${req.body.status}: ${req.body.reason}`,
      beforeSnapshot: { status: prevStatus },
      afterSnapshot: { status: req.body.status, reason: req.body.reason },
      ipAddress: req.ip,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: req.body.status === 'active' ? 'STAFF_REACTIVATED' : 'STAFF_DEACTIVATED',
      resourceType: 'AdminStaffAssignment',
      resourceId: String(targetUser._id),
      details: { previousStatus: prevStatus, newStatus: req.body.status, reason: req.body.reason },
      req,
    });

    return ok(res, { status: req.body.status, userId: String(targetUser._id) }, `Staff status set to ${req.body.status}`);
  })
);

// 5. STAFF PERMISSION OVERRIDES (Precedence: Denies > Grants > Role > Default Deny)
router.get(
  '/staff/:id/permissions',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');
    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] }).lean();
    if (!assignment) throw new AppError(404, 'Staff assignment not found', 'NOT_FOUND');

    const effective = await computeEffectiveForAssignment(
      assignment.staffRoleCode,
      assignment.customPermissions,
      assignment.deniedPermissions
    );

    return ok(res, {
      staffRoleCode: assignment.staffRoleCode,
      rolePermissions: effective.rolePermissions,
      grantedPermissions: assignment.customPermissions || [],
      deniedPermissions: assignment.deniedPermissions || [],
      effectivePermissions: effective.effectivePermissions,
      overrideHistory: assignment.overrideHistory || [],
    });
  })
);

router.put(
  '/staff/:id/overrides',
  requirePermission('rbac.override_permissions'),
  validate(
    z.object({
      grantPermissions: z.array(z.string()).default([]),
      denyPermissions: z.array(z.string()).default([]),
      reason: z.string().trim().min(3).max(300),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');
    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] });
    if (!assignment) throw new AppError(404, 'Staff assignment not found', 'NOT_FOUND');

    if (String(assignment.userId) === String(req.user!._id) && !isSuperAdminActor(req)) {
      throw new AppError(403, 'Staff members cannot modify their own permission overrides', 'SELF_MODIFICATION_FORBIDDEN');
    }
    const targetUser = await User.findById(assignment.userId).select('roles fullName').lean();
    if (targetUser?.roles.includes('super_admin')) {
      throw new AppError(403, 'Super Admin permissions are protected and cannot be overridden', 'SUPER_ADMIN_PROTECTED');
    }

    assertPermissionsWithinAuthority(req, req.body.grantPermissions);
    const invalidDenies = (req.body.denyPermissions as string[]).filter((p) => !VALID_PERMISSION_SET.has(p));
    if (invalidDenies.length > 0) {
      throw new AppError(400, `Unknown deny permission(s): ${invalidDenies.join(', ')}`, 'INVALID_PERMISSION');
    }

    const prevGrants = [...(assignment.customPermissions || [])];
    const prevDenies = [...(assignment.deniedPermissions || [])];
    const denySet = new Set<string>(req.body.denyPermissions);
    const cleanGrants = Array.from(new Set<string>(req.body.grantPermissions)).filter((p) => !denySet.has(p));
    const cleanDenies = Array.from(denySet);

    assignment.customPermissions = cleanGrants;
    assignment.deniedPermissions = cleanDenies;
    assignment.overrideHistory = assignment.overrideHistory || [];
    assignment.overrideHistory.push({
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Super Admin',
      action: 'grant',
      permissionsChanged: Array.from(new Set([...cleanGrants, ...cleanDenies])),
      reason: req.body.reason,
      previousGrants: prevGrants,
      previousDenies: prevDenies,
      newGrants: cleanGrants,
      newDenies: cleanDenies,
      timestamp: new Date(),
    });
    await assignment.save();

    await invalidateStaffAuthAndNotify({
      userIds: [assignment.userId],
      title: 'Staff Permission Overrides Updated',
      message: `Your individual permission overrides were updated: ${req.body.reason}`,
    });

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: assignment.userId,
      targetRoleCode: assignment.staffRoleCode,
      action: 'STAFF_OVERRIDE_UPDATED',
      module: 'rbac',
      summary: `Updated permission overrides for ${targetUser?.fullName || assignment.staffId}: ${req.body.reason}`,
      beforeSnapshot: { grants: prevGrants, denies: prevDenies },
      afterSnapshot: { grants: cleanGrants, denies: cleanDenies },
      ipAddress: req.ip,
    });

    const effective = await computeEffectiveForAssignment(assignment.staffRoleCode, cleanGrants, cleanDenies);
    return ok(res, { ...effective, grantedPermissions: cleanGrants, deniedPermissions: cleanDenies });
  })
);

router.post(
  '/staff/:id/overrides/reset',
  requirePermission('rbac.override_permissions'),
  validate(z.object({ reason: z.string().trim().min(3).max(240).default('Reset to role defaults') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid staff id', 'INVALID_ID');
    const assignment = await AdminStaffAssignment.findOne({ $or: [{ _id: id }, { userId: id }] });
    if (!assignment) throw new AppError(404, 'Staff assignment not found', 'NOT_FOUND');

    const prevGrants = [...(assignment.customPermissions || [])];
    const prevDenies = [...(assignment.deniedPermissions || [])];
    assignment.customPermissions = [];
    assignment.deniedPermissions = [];
    assignment.overrideHistory = assignment.overrideHistory || [];
    assignment.overrideHistory.push({
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Super Admin',
      action: 'reset',
      permissionsChanged: Array.from(new Set([...prevGrants, ...prevDenies])),
      reason: req.body.reason,
      previousGrants: prevGrants,
      previousDenies: prevDenies,
      newGrants: [],
      newDenies: [],
      timestamp: new Date(),
    });
    await assignment.save();

    await invalidateStaffAuthAndNotify({
      userIds: [assignment.userId],
      title: 'Permission Overrides Reset',
      message: `Your individual overrides were reset to ${assignment.staffRoleCode} role defaults.`,
    });

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: assignment.userId,
      targetRoleCode: assignment.staffRoleCode,
      action: 'STAFF_OVERRIDE_RESET',
      module: 'rbac',
      summary: `Reset overrides for ${assignment.staffId || String(assignment.userId)}`,
      beforeSnapshot: { grants: prevGrants, denies: prevDenies },
      afterSnapshot: { grants: [], denies: [] },
      ipAddress: req.ip,
    });

    const effective = await computeEffectiveForAssignment(assignment.staffRoleCode, [], []);
    return ok(res, { ...effective, grantedPermissions: [], deniedPermissions: [] });
  })
);

// 6. ROLES MANAGEMENT (List, Create Custom Role, Edit, Safe Delete / Deactivate, Compare)
router.get(
  '/roles',
  requirePermission('rbac.view'),
  asyncHandler(async (_req, res) => {
    await ensureDefaultRbacRolesAndSettings();
    const [roles, assignments] = await Promise.all([
      AdminStaffRole.find().sort({ isSystemRole: -1, code: 1 }).lean(),
      AdminStaffAssignment.find().select('staffRoleCode isActive status').lean(),
    ]);

    const countMap = new Map<string, { active: number; total: number }>();
    for (const a of assignments) {
      const cur = countMap.get(a.staffRoleCode) || { active: 0, total: 0 };
      cur.total += 1;
      if (a.isActive && a.status !== 'deactivated' && a.status !== 'inactive') cur.active += 1;
      countMap.set(a.staffRoleCode, cur);
    }

    const items = roles.map((r) => ({
      ...r,
      activeStaffCount: countMap.get(r.code)?.active || 0,
      totalStaffCount: countMap.get(r.code)?.total || 0,
    }));

    return ok(res, { items });
  })
);

const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9_]+$/i, 'Role code must be alphanumeric with underscores')
    .transform((s) => s.toLowerCase()),
  description: z.string().trim().max(300).default(''),
  department: z.string().trim().max(80).default('Operations'),
  isActive: z.boolean().default(true),
  permissions: z.array(z.string()).default([]),
});

router.post(
  '/roles',
  requirePermission('rbac.create'),
  validate(createRoleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.body.code === 'super_admin') {
      throw new AppError(403, 'Protected system role code cannot be created', 'SUPER_ADMIN_PROTECTED');
    }
    const existing = await AdminStaffRole.findOne({
      $or: [{ code: req.body.code }, { name: { $regex: `^${req.body.name}$`, $options: 'i' } }],
    }).lean();
    if (existing) throw new AppError(409, 'Role name or code already exists', 'ROLE_EXISTS');

    assertPermissionsWithinAuthority(req, req.body.permissions);

    const role = await AdminStaffRole.create({
      code: req.body.code,
      name: req.body.name,
      description: req.body.description,
      department: req.body.department,
      isActive: req.body.isActive,
      permissions: Array.from(new Set<string>(req.body.permissions)),
      isSystemRole: false,
      isProtected: false,
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Super Admin',
    });

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetRoleCode: role.code,
      action: 'ROLE_CREATED',
      module: 'rbac',
      summary: `Created custom role "${role.name}" (${role.code}) with ${role.permissions.length} permission(s)`,
      afterSnapshot: { code: role.code, name: role.name, permissions: role.permissions, isActive: role.isActive },
      ipAddress: req.ip,
    });

    return ok(res, { role }, 'Custom role created cleanly', 201);
  })
);

const editRoleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  department: z.string().trim().max(80).optional(),
  isActive: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  reason: z.string().trim().max(240).optional(),
});

router.patch(
  '/roles/:code',
  requirePermission('rbac.edit'),
  validate(editRoleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code || '').toLowerCase();
    const role = await AdminStaffRole.findOne({ code });
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');

    if (role.isProtected || code === 'super_admin') {
      throw new AppError(403, 'Protected Super Admin role cannot be modified or deactivated', 'SUPER_ADMIN_PROTECTED');
    }

    if (req.body.permissions) {
      assertPermissionsWithinAuthority(req, req.body.permissions);
    }

    if (req.body.name && req.body.name.toLowerCase() !== role.name.toLowerCase()) {
      const dupName = await AdminStaffRole.findOne({
        name: { $regex: `^${req.body.name}$`, $options: 'i' },
        code: { $ne: code },
      }).lean();
      if (dupName) throw new AppError(409, 'Another role already uses this name', 'ROLE_NAME_EXISTS');
      role.name = req.body.name;
    }

    const beforeSnap = {
      name: role.name,
      description: role.description,
      isActive: role.isActive,
      permissions: [...role.permissions],
    };

    if (req.body.description !== undefined) role.description = req.body.description;
    if (req.body.department !== undefined) role.department = req.body.department;
    if (typeof req.body.isActive === 'boolean') role.isActive = req.body.isActive;
    if (req.body.permissions) role.permissions = Array.from(new Set<string>(req.body.permissions));
    role.updatedBy = req.user!._id;
    await role.save();

    const affectedAssignments = await AdminStaffAssignment.find({ staffRoleCode: code })
      .populate('userId', 'fullName mobile')
      .lean();
    const affectedUserIds = affectedAssignments.map((a) => a.userId?._id).filter(Boolean) as Types.ObjectId[];
    if (affectedUserIds.length > 0) {
      await invalidateStaffAuthAndNotify({
        userIds: affectedUserIds,
        title: `Role Permissions Updated: ${role.name}`,
        message: req.body.reason || `Permissions for ${role.name} (${role.code}) were updated.`,
      });
    }

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetRoleCode: code,
      action: 'ROLE_UPDATED',
      module: 'rbac',
      summary: `Updated role ${role.name} (${code}) affecting ${affectedUserIds.length} staff member(s)`,
      beforeSnapshot: beforeSnap,
      afterSnapshot: { name: role.name, description: role.description, isActive: role.isActive, permissions: role.permissions },
      ipAddress: req.ip,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RBAC_ROLE_UPDATED',
      resourceType: 'AdminStaffRole',
      resourceId: code,
      details: { affectedStaffCount: affectedUserIds.length, reason: req.body.reason },
      req,
    });

    return ok(res, {
      role,
      affectedStaff: affectedAssignments.map((a) => {
        const u = a.userId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string } | null;
        return { userId: String(u?._id || ''), fullName: u?.fullName || '', mobile: u?.mobile || '' };
      }),
    });
  })
);

router.delete(
  '/roles/:code',
  requirePermission('rbac.delete'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code || '').toLowerCase();
    const role = await AdminStaffRole.findOne({ code });
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');
    if (role.isSystemRole || role.isProtected || code === 'super_admin' || code === 'admin') {
      throw new AppError(400, 'Protected system roles cannot be deleted', 'PROTECTED_ROLE');
    }

    const activeAssigned = await AdminStaffAssignment.countDocuments({
      staffRoleCode: code,
      isActive: true,
      status: { $ne: 'deactivated' },
    });
    if (activeAssigned > 0) {
      throw new AppError(
        400,
        `Cannot delete role "${role.name}" while ${activeAssigned} active staff member(s) remain assigned. Reassign staff first.`,
        'ROLE_HAS_ACTIVE_STAFF'
      );
    }

    const mode = String(req.query.mode || 'delete');
    const histCount = await RoleAssignmentHistory.countDocuments({ $or: [{ previousRoleCode: code }, { newRoleCode: code }] });

    if (mode === 'deactivate' || histCount > 0) {
      role.isActive = false;
      role.updatedBy = req.user!._id;
      await role.save();
      await recordPermissionAudit({
        actorId: req.user!._id,
        actorName: req.user?.fullName,
        actorRole: req.adminStaffRoleCode,
        targetRoleCode: code,
        action: 'ROLE_DEACTIVATED',
        module: 'rbac',
        summary: `Safely deactivated role ${role.name} (${code}) preserving historical references`,
        ipAddress: req.ip,
      });
      return ok(res, { deactivated: true, deleted: false, role }, 'Role safely deactivated to preserve audit history');
    }

    await role.deleteOne();
    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetRoleCode: code,
      action: 'ROLE_DELETED',
      module: 'rbac',
      summary: `Deleted unused custom role ${role.name} (${code})`,
      ipAddress: req.ip,
    });
    return ok(res, { deleted: true, deactivated: false }, 'Custom role deleted');
  })
);

// 7. STAFF ACTIVITY, LOGIN HISTORY, ROLE ASSIGNMENT HISTORY & PERMISSION AUDIT LOGS
router.get(
  '/activity',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = { actorId: { $exists: true } };
    if (req.query.staffId && Types.ObjectId.isValid(String(req.query.staffId))) {
      q.actorId = new Types.ObjectId(String(req.query.staffId));
    }
    if (req.query.module && req.query.module !== 'all') q.resourceType = String(req.query.module);
    if (req.query.action && req.query.action !== 'all') q.action = String(req.query.action);
    if (req.query.from || req.query.to) {
      const df: Record<string, Date> = {};
      if (req.query.from) df.$gte = new Date(String(req.query.from));
      if (req.query.to) {
        const d = new Date(String(req.query.to));
        d.setUTCHours(23, 59, 59, 999);
        df.$lte = d;
      }
      q.createdAt = df;
    }

    const [items, total] = await Promise.all([
      AuditLog.find(q).populate('actorId', 'fullName mobile activeRole').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(q),
    ]);

    return ok(res, {
      items: items.map((i) => ({
        _id: String(i._id),
        activityId: `ACT-${String(i._id).slice(-6).toUpperCase()}`,
        actorId: String((i.actorId as any)?._id || i.actorId || ''),
        staffName: (i.actorId as any)?.fullName || 'Admin',
        role: i.actorRole || (i.actorId as any)?.activeRole || 'admin',
        action: i.action,
        module: i.resourceType,
        affectedRecordId: i.resourceId || '—',
        ipAddress: i.ipAddress || '—',
        details: i.details || {},
        result: String(i.action || '').includes('DENIED') || String(i.action || '').includes('FAILED') ? 'denied' : 'success',
        createdAt: (i as any).createdAt,
      })),
      total,
      page,
      limit,
    });
  })
);

router.get(
  '/login-history',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.userId && Types.ObjectId.isValid(String(req.query.userId))) {
      q.userId = new Types.ObjectId(String(req.query.userId));
    }
    if (req.query.loginStatus && req.query.loginStatus !== 'all') q.loginStatus = String(req.query.loginStatus);
    if (req.query.device && req.query.device !== 'all') q.device = String(req.query.device);
    if (req.query.ipAddress) q.ipAddress = { $regex: String(req.query.ipAddress), $options: 'i' };
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { fullName: { $regex: s, $options: 'i' } },
        { email: { $regex: s, $options: 'i' } },
        { mobile: { $regex: s, $options: 'i' } },
      ];
    }
    if (req.query.from || req.query.to) {
      const df: Record<string, Date> = {};
      if (req.query.from) df.$gte = new Date(String(req.query.from));
      if (req.query.to) {
        const d = new Date(String(req.query.to));
        d.setUTCHours(23, 59, 59, 999);
        df.$lte = d;
      }
      q.createdAt = df;
    }

    const [items, total] = await Promise.all([
      LoginHistory.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LoginHistory.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/role-history',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.userId && Types.ObjectId.isValid(String(req.query.userId))) {
      q.userId = new Types.ObjectId(String(req.query.userId));
    }
    if (req.query.roleCode && req.query.roleCode !== 'all') {
      q.$or = [{ newRoleCode: req.query.roleCode }, { previousRoleCode: req.query.roleCode }];
    }
    const [items, total] = await Promise.all([
      RoleAssignmentHistory.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      RoleAssignmentHistory.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/audit-logs',
  requirePermission('rbac.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.action && req.query.action !== 'all') q.action = String(req.query.action);
    if (req.query.result && req.query.result !== 'all') q.result = String(req.query.result);
    if (req.query.search) q.summary = { $regex: String(req.query.search).trim(), $options: 'i' };
    const [items, total] = await Promise.all([
      PermissionAuditLog.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PermissionAuditLog.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

// 8. ACCESS REQUESTS WORKFLOW (Create by staff, List, Approve/Reject excluding self-approval)
router.get(
  '/access-requests',
  requirePermission('dashboard.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const canViewAll = isSuperAdminActor(req) || (req.adminPermissions || []).includes('rbac.view') || (req.adminPermissions || []).includes('staff.manage');
    const q: Record<string, unknown> = canViewAll && req.query.mine !== '1' ? {} : { staffUserId: req.user!._id };
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);

    const [items, total] = await Promise.all([
      AccessRequest.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AccessRequest.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.post(
  '/access-requests',
  requirePermission('dashboard.view'),
  validate(
    z.object({
      moduleKey: z.string().trim().min(2),
      requestedPermission: z.string().trim().min(2),
      reason: z.string().trim().min(5).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!VALID_PERMISSION_SET.has(req.body.requestedPermission)) {
      throw new AppError(400, `Invalid permission code "${req.body.requestedPermission}"`, 'INVALID_PERMISSION');
    }
    const item = await AccessRequest.create({
      requestRef: generateRef('AREQ'),
      staffUserId: req.user!._id,
      staffName: req.user?.fullName || 'Staff Member',
      staffMobile: req.user?.mobile || '',
      currentRoleCode: req.adminStaffRoleCode || req.user!.activeRole,
      moduleKey: req.body.moduleKey,
      requestedPermission: req.body.requestedPermission,
      reason: req.body.reason,
      status: 'pending_review',
    });

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: req.user!._id,
      action: 'ACCESS_REQUEST_CREATED',
      module: req.body.moduleKey,
      summary: `Requested permission ${req.body.requestedPermission}: ${req.body.reason}`,
      ipAddress: req.ip,
    });

    return ok(res, { item }, 'Access request submitted for review', 201);
  })
);

router.post(
  '/access-requests/:id/decision',
  requirePermission('rbac.approve'),
  validate(
    z.object({
      decision: z.enum(['approved', 'rejected']),
      rejectionReason: z.string().trim().max(300).optional(),
      decisionNote: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid request id', 'INVALID_ID');
    const reqDoc = await AccessRequest.findById(id);
    if (!reqDoc) throw new AppError(404, 'Access request not found', 'NOT_FOUND');
    if (reqDoc.status !== 'pending_review') {
      throw new AppError(400, 'This access request has already been decided', 'ALREADY_DECIDED');
    }

    if (String(reqDoc.staffUserId) === String(req.user!._id)) {
      throw new AppError(403, 'Staff members cannot approve or reject their own access requests', 'SELF_APPROVAL_FORBIDDEN');
    }

    if (req.body.decision === 'approved') {
      assertPermissionsWithinAuthority(req, [reqDoc.requestedPermission]);
      const assignment = await AdminStaffAssignment.findOne({ userId: reqDoc.staffUserId });
      if (!assignment) throw new AppError(404, 'Staff assignment not found', 'NOT_FOUND');

      const prevGrants = [...(assignment.customPermissions || [])];
      const prevDenies = [...(assignment.deniedPermissions || [])];
      assignment.deniedPermissions = prevDenies.filter((p) => p !== reqDoc.requestedPermission);
      assignment.customPermissions = Array.from(new Set([...prevGrants, reqDoc.requestedPermission]));
      assignment.overrideHistory = assignment.overrideHistory || [];
      assignment.overrideHistory.push({
        actorId: req.user!._id,
        actorName: req.user?.fullName || 'Super Admin',
        action: 'grant',
        permissionsChanged: [reqDoc.requestedPermission],
        reason: `Approved Access Request ${reqDoc.requestRef}`,
        previousGrants: prevGrants,
        previousDenies: prevDenies,
        newGrants: assignment.customPermissions,
        newDenies: assignment.deniedPermissions,
        timestamp: new Date(),
      });
      await assignment.save();

      await invalidateStaffAuthAndNotify({
        userIds: [reqDoc.staffUserId],
        title: `Access Request ${reqDoc.requestRef} Approved`,
        message: `Permission "${reqDoc.requestedPermission}" has been granted.`,
      });
    } else if (!req.body.rejectionReason?.trim()) {
      throw new AppError(400, 'Provide a rejection reason when rejecting an access request', 'REASON_REQUIRED');
    }

    reqDoc.status = req.body.decision;
    reqDoc.reviewedBy = req.user!._id;
    reqDoc.reviewedByName = req.user?.fullName || 'Super Admin';
    reqDoc.reviewedAt = new Date();
    reqDoc.decisionNote = req.body.decisionNote || '';
    reqDoc.rejectionReason = req.body.decision === 'rejected' ? req.body.rejectionReason : undefined;
    await reqDoc.save();

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      targetUserId: reqDoc.staffUserId,
      action: req.body.decision === 'approved' ? 'ACCESS_REQUEST_APPROVED' : 'ACCESS_REQUEST_REJECTED',
      module: reqDoc.moduleKey,
      summary: `${req.body.decision.toUpperCase()} access request ${reqDoc.requestRef} (${reqDoc.requestedPermission})`,
      ipAddress: req.ip,
    });

    return ok(res, { item: reqDoc }, `Access request ${req.body.decision}`);
  })
);

// 9. SECURITY SETTINGS
router.get(
  '/security-settings',
  requirePermission('rbac.view'),
  asyncHandler(async (_req, res) => {
    const settings = await ensureDefaultRbacRolesAndSettings();
    return ok(res, { settings });
  })
);

const securitySettingsSchema = z.object({
  sessionExpirationHours: z.number().int().min(1).max(720).optional(),
  maxActiveSessionsPerStaff: z.number().int().min(1).max(25).optional(),
  failedLoginMaxAttempts: z.number().int().min(3).max(20).optional(),
  failedLoginLockoutMinutes: z.number().int().min(5).max(1440).optional(),
  autoDeactivateInactiveDays: z.number().int().min(7).max(365).optional(),
  invitationExpiryHours: z.number().int().min(4).max(168).optional(),
  minPasswordLength: z.number().int().min(6).max(32).optional(),
  requireMfaForAdmins: z.boolean().optional(),
  requireReauthForSensitiveActions: z.boolean().optional(),
  auditLogRetentionDays: z.number().int().min(30).max(3650).optional(),
});

router.put(
  '/security-settings',
  requirePermission('rbac.manage_security'),
  validate(securitySettingsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await ensureDefaultRbacRolesAndSettings();
    const beforeSnap = settings.toObject();
    Object.assign(settings, req.body, {
      updatedBy: req.user?._id,
      updatedByName: req.user?.fullName || 'Super Admin',
    });
    await settings.save();

    await recordPermissionAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'SECURITY_SETTINGS_UPDATED',
      module: 'rbac',
      summary: 'Updated RBAC & session security policy',
      beforeSnapshot: beforeSnap as unknown as Record<string, unknown>,
      afterSnapshot: settings.toObject() as unknown as Record<string, unknown>,
      ipAddress: req.ip,
    });

    return ok(res, { settings }, 'RBAC security settings updated');
  })
);

export default router;
