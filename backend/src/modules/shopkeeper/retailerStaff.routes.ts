import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../../middleware/auth.js';
import { authLimiter, validate } from '../../middleware/security.js';
import {
  RETAILER_PERMISSIONS,
  RetailerPermission,
  RetailerStaffInvitation,
  RetailerStaffMember,
  RetailerStaffRole,
  RetailerStaffSettings,
} from '../../models/RetailerErp.js';
import { sha256 } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import {
  acceptStaffInvitation,
  addOrInviteRetailerStaff,
  createOrDuplicateStaffRole,
  deleteCustomStaffRole,
  emitRetailerStaffEvent,
  exportRetailerStaffLogs,
  getOrCreateStaffSettings,
  getRetailerStaffDashboard,
  getRetailerStaffPerformance,
  listRetailerStaffActivityLogs,
  listRetailerStaffMembers,
  listRetailerStaffNotifications,
  listRetailerStaffRoles,
  listRetailerStaffSessions,
  lookupStaffInvitation,
  recordImmutableStaffAudit,
  resolveMemberEffectivePermissions,
  RETAILER_PERMISSION_GROUPS,
  revokeAllMemberSessions,
  revokeSingleStaffSession,
  StaffActorContext,
  transitionRetailerStaffStatus,
  updateOrRetireStaffRole,
  updateRetailerStaffMemberDetails,
} from '../../services/retailerStaffService.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

async function resolveStaffCtx(
  req: AuthenticatedRequest,
  required: RetailerPermission | RetailerPermission[]
): Promise<StaffActorContext> {
  const access = await resolveRetailerShopAccess(req.user!._id, required);
  return {
    shopId: access.shop._id,
    shop: access.shop,
    actorId: req.user!._id,
    actorName: req.user!.fullName,
    actorRole: access.roleCode,
    isOwner: access.isOwner,
    permissions: access.permissions,
    deniedPermissions: access.deniedPermissions || [],
    ipAddress: req.ip,
    deviceInfo: String(req.headers['user-agent'] || '').slice(0, 180),
  };
}

export function createRetailerStaffInvitationPublicRouter() {
  const router = Router();

  router.get(
    '/:token',
    authLimiter,
    asyncHandler(async (req, res) => {
      const data = await lookupStaffInvitation(String(req.params.token));
      return ok(res, data);
    })
  );

  router.post(
    '/accept',
    authLimiter,
    validate(
      z.object({
        token: z.string().min(10),
        password: z.string().min(6).max(100),
        fullName: z.string().min(2).max(100).optional(),
      })
    ),
    asyncHandler(async (req, res) => {
      const result = await acceptStaffInvitation({
        token: req.body.token,
        password: req.body.password,
        fullName: req.body.fullName,
        ipAddress: req.ip,
      });
      return ok(res, result, 'Staff account activated successfully');
    })
  );

  return router;
}

export function createRetailerStaffRouter() {
  const router = Router();

  // 1. Dashboard (KPIs + 4 Charts + Recent Activity + Recent Logins)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.manage']);
      const data = await getRetailerStaffDashboard(ctx.shopId);
      return ok(res, data);
    })
  );

  // 2. Permission Groups Catalog
  router.get(
    '/permissions/catalog',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.permissions.manage', 'staff.manage']);
      return ok(res, {
        groups: RETAILER_PERMISSION_GROUPS,
        allPermissions: RETAILER_PERMISSIONS,
        actorPermissions: ctx.permissions,
        isOwner: ctx.isOwner,
      });
    })
  );

  // 3. List Staff Members (Search, Filters, Sort, Pagination)
  router.get(
    '/members',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.manage']);
      const data = await listRetailerStaffMembers({
        shopId: ctx.shopId,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        roleCode: typeof req.query.roleCode === 'string' ? req.query.roleCode : undefined,
        department: typeof req.query.department === 'string' ? req.query.department : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        sortBy: (typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined) as
          | 'joiningDate'
          | 'fullName'
          | 'lastLoginAt'
          | 'createdAt'
          | undefined,
        sortDir: (typeof req.query.sortDir === 'string' ? req.query.sortDir : undefined) as 'asc' | 'desc' | undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ok(res, data);
    })
  );

  // 4. Add Staff / Send Invitation
  router.post(
    '/members',
    validate(
      z.object({
        staffCode: z.string().min(2).max(32).optional(),
        fullName: z.string().min(2).max(120),
        mobile: z.string().regex(/^[6-9]\d{9}$/),
        email: z.string().email().optional().or(z.literal('')),
        avatarUrl: z.string().max(400).optional(),
        address: z.string().max(300).optional(),
        designation: z.string().max(100).optional(),
        department: z.string().max(100).optional(),
        joiningDate: z.string().optional(),
        employmentStatus: z.enum(['full_time', 'part_time', 'contract', 'probation']).optional(),
        roleCode: z.string().min(2),
        customPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).default([]),
        deniedPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).default([]),
        activationMode: z.enum(['direct_password', 'invitation']).default('direct_password'),
        deliveryChannel: z.enum(['email', 'sms', 'in_app']).optional(),
        password: z.string().min(6).max(100).optional(),
        status: z.enum(['active', 'inactive']).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.create', 'staff.manage']);
      const result = await addOrInviteRetailerStaff({ ctx, ...req.body });
      return ok(
        res,
        result,
        req.body.activationMode === 'invitation' ? 'Staff invitation created' : 'Staff member added successfully',
        201
      );
    })
  );

  // 5. Get Single Staff Member Profile
  router.get(
    '/members/:memberId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.manage']);
      const member = await RetailerStaffMember.findOne({ _id: String(req.params.memberId), shopId: ctx.shopId }).lean();
      if (!member) throw new AppError(404, 'Staff member not found', 'STAFF_NOT_FOUND');
      const roles = await RetailerStaffRole.find({ shopId: ctx.shopId }).lean();
      const roleMap = new Map(roles.map((r) => [r.roleCode, r]));
      const effectivePermissions = resolveMemberEffectivePermissions(member, roleMap);
      return ok(res, { ...member, effectivePermissions });
    })
  );

  // 6. Update Staff Profile / Role / Granular Permissions
  router.patch(
    '/members/:memberId',
    validate(
      z.object({
        fullName: z.string().min(2).max(120).optional(),
        email: z.string().email().optional().or(z.literal('')),
        avatarUrl: z.string().max(400).optional(),
        address: z.string().max(300).optional(),
        designation: z.string().max(100).optional(),
        department: z.string().max(100).optional(),
        employmentStatus: z.enum(['full_time', 'part_time', 'contract', 'probation']).optional(),
        roleCode: z.string().min(2).optional(),
        customPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).optional(),
        deniedPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const needsPerms = Boolean(req.body.roleCode || req.body.customPermissions || req.body.deniedPermissions);
      const ctx = await resolveStaffCtx(
        req,
        needsPerms ? ['staff.permissions.manage', 'staff.manage'] : ['staff.edit', 'staff.manage']
      );
      const updated = await updateRetailerStaffMemberDetails({
        ctx,
        memberId: String(req.params.memberId),
        patch: req.body,
      });
      return ok(res, updated, 'Staff member updated');
    })
  );

  // 7. Activate / Deactivate / Suspend / Reactivate Staff Status
  router.post(
    '/members/:memberId/status',
    validate(
      z.object({
        action: z.enum(['activate', 'deactivate', 'suspend', 'reactivate', 'remove']),
        reason: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.suspend', 'staff.manage']);
      const updated = await transitionRetailerStaffStatus({
        ctx,
        memberId: String(req.params.memberId),
        action: req.body.action,
        reason: req.body.reason,
      });
      return ok(res, updated, `Staff status updated (${updated.status})`);
    })
  );

  router.delete(
    '/members/:memberId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.suspend', 'staff.manage']);
      const removed = await transitionRetailerStaffStatus({
        ctx,
        memberId: String(req.params.memberId),
        action: 'remove',
        reason: 'Removed by administrator',
      });
      return ok(res, removed, 'Staff access removed cleanly');
    })
  );

  // 8. Pending Invitations Management (List / Resend / Revoke)
  router.get(
    '/invitations',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.create', 'staff.manage']);
      const query: Record<string, unknown> = { shopId: ctx.shopId };
      if (typeof req.query.status === 'string' && req.query.status !== 'all') query.status = req.query.status;
      const items = await RetailerStaffInvitation.find(query).sort({ createdAt: -1 }).limit(100).lean();
      return ok(res, { invitations: items });
    })
  );

  router.post(
    '/invitations/:id/resend',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.create', 'staff.manage']);
      const inv = await RetailerStaffInvitation.findOne({ _id: String(req.params.id), shopId: ctx.shopId });
      if (!inv) throw new AppError(404, 'Invitation not found', 'INVITATION_NOT_FOUND');
      if (inv.status === 'accepted') throw new AppError(409, 'Invitation already accepted', 'ALREADY_ACCEPTED');

      const rawToken = crypto.randomBytes(24).toString('hex');
      const settings = await getOrCreateStaffSettings(ctx.shopId);
      inv.tokenHash = sha256(rawToken);
      inv.status = 'pending';
      inv.expiresAt = new Date(Date.now() + Number(settings.defaultInvitationExpiryHours || 72) * 3600000);
      await inv.save();

      await recordImmutableStaffAudit({
        shopId: ctx.shopId,
        actorId: ctx.actorId,
        actorName: ctx.actorName,
        roleCode: ctx.actorRole,
        action: 'STAFF_INVITATION_RESENT',
        module: 'staff',
        description: `Resent invitation ${inv.inviteRef} to ${inv.fullName}`,
        resourceType: 'RetailerStaffInvitation',
        resourceId: String(inv._id),
      });

      await emitRetailerStaffEvent(ctx.shopId, 'staff:invitation-sent', {
        invitationId: String(inv._id),
        resent: true,
      });

      return ok(
        res,
        {
          invitation: inv,
          ...(process.env.NODE_ENV === 'test' ? { testActivationToken: rawToken } : {}),
        },
        'Invitation token regenerated'
      );
    })
  );

  router.post(
    '/invitations/:id/revoke',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.create', 'staff.suspend', 'staff.manage']);
      const inv = await RetailerStaffInvitation.findOneAndUpdate(
        { _id: String(req.params.id), shopId: ctx.shopId, status: 'pending' },
        { $set: { status: 'revoked', revokedBy: ctx.actorId, revokedAt: new Date() } },
        { new: true }
      );
      if (!inv) throw new AppError(404, 'Pending invitation not found', 'INVITATION_NOT_FOUND');
      await RetailerStaffMember.updateOne({ _id: inv.staffMemberId }, { $set: { invitationStatus: 'revoked' } });
      return ok(res, inv, 'Invitation revoked');
    })
  );

  // 9. Roles Management
  router.get(
    '/roles',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.roles.manage', 'staff.manage']);
      const roles = await listRetailerStaffRoles(ctx.shopId);
      return ok(res, { roles, availablePermissions: RETAILER_PERMISSIONS });
    })
  );

  router.post(
    '/roles',
    validate(
      z.object({
        name: z.string().min(2).max(80),
        nameHi: z.string().max(80).optional(),
        description: z.string().max(300).optional(),
        permissions: z.array(z.enum(RETAILER_PERMISSIONS)).min(1),
        sourceRoleId: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.roles.manage', 'staff.manage']);
      const role = await createOrDuplicateStaffRole({ ctx, ...req.body });
      return ok(res, role, 'Custom staff role created', 201);
    })
  );

  router.post(
    '/roles/:roleId/duplicate',
    validate(z.object({ name: z.string().min(2).max(80).optional() }).optional()),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.roles.manage', 'staff.manage']);
      const src = await RetailerStaffRole.findOne({ _id: String(req.params.roleId), shopId: ctx.shopId }).lean();
      if (!src) throw new AppError(404, 'Source role not found', 'ROLE_NOT_FOUND');
      const role = await createOrDuplicateStaffRole({
        ctx,
        name: req.body?.name || `${src.name} Copy`,
        description: src.description,
        permissions: src.permissions,
        sourceRoleId: String(src._id),
      });
      return ok(res, role, 'Role duplicated', 201);
    })
  );

  router.patch(
    '/roles/:roleId',
    validate(
      z.object({
        name: z.string().min(2).max(80).optional(),
        nameHi: z.string().max(80).optional(),
        description: z.string().max(300).optional(),
        permissions: z.array(z.enum(RETAILER_PERMISSIONS)).min(1).optional(),
        isActive: z.boolean().optional(),
        reassignToRoleCode: z.string().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.roles.manage', 'staff.permissions.manage', 'staff.manage']);
      const role = await updateOrRetireStaffRole({ ctx, roleId: String(req.params.roleId), patch: req.body });
      return ok(res, role, 'Staff role updated');
    })
  );

  router.delete(
    '/roles/:roleId',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.roles.manage', 'staff.manage']);
      const resData = await deleteCustomStaffRole({
        ctx,
        roleId: String(req.params.roleId),
        reassignToRoleCode:
          typeof req.query.reassignToRoleCode === 'string' ? req.query.reassignToRoleCode : undefined,
      });
      return ok(res, resData, 'Custom role deleted');
    })
  );

  // 10. Activity Logs (Immutable, Filterable, Exportable)
  router.get(
    '/activity-logs',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.logs.view', 'staff.manage']);
      const data = await listRetailerStaffActivityLogs({
        shopId: ctx.shopId,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        staffId: typeof req.query.staffId === 'string' ? req.query.staffId : undefined,
        module: typeof req.query.module === 'string' ? req.query.module : undefined,
        actionType: typeof req.query.actionType === 'string' ? req.query.actionType : undefined,
        outcome: (typeof req.query.outcome === 'string' ? req.query.outcome : 'all') as 'all' | 'success' | 'failure',
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return ok(res, data);
    })
  );

  router.post(
    '/activity-logs/export',
    validate(
      z.object({
        format: z.enum(['csv', 'xlsx', 'pdf']).default('csv'),
        filters: z.record(z.string()).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.logs.view', 'reports.export', 'staff.manage']);
      const { buffer, rowCount } = await exportRetailerStaffLogs({
        ctx,
        format: req.body.format,
        filters: req.body.filters,
      });
      await recordImmutableStaffAudit({
        shopId: ctx.shopId,
        actorId: ctx.actorId,
        actorName: ctx.actorName,
        roleCode: ctx.actorRole,
        action: 'STAFF_LOGS_EXPORTED',
        module: 'staff',
        description: `Exported ${rowCount} activity log records as ${req.body.format.toUpperCase()}`,
        ipAddress: req.ip,
      });
      const ct =
        req.body.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : req.body.format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf';
      res.setHeader('Content-Type', ct);
      res.setHeader('Content-Disposition', `attachment; filename="staff_activity_logs.${req.body.format}"`);
      return res.send(buffer);
    })
  );

  // Explicit immutability block on API surface
  router.patch('/activity-logs/:id', (_req, _res, next) => {
    next(new AppError(403, 'Staff activity audit logs are immutable and cannot be edited', 'AUDIT_IMMUTABLE'));
  });
  router.delete('/activity-logs/:id', (_req, _res, next) => {
    next(new AppError(403, 'Staff activity audit logs are immutable and cannot be deleted', 'AUDIT_IMMUTABLE'));
  });

  // 11. Sessions & Login History + Revocation
  router.get(
    '/sessions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.sessions.manage', 'staff.manage']);
      const data = await listRetailerStaffSessions(
        ctx.shopId,
        typeof req.query.staffId === 'string' ? req.query.staffId : undefined
      );
      return ok(res, data);
    })
  );

  router.post(
    '/sessions/:sessionId/revoke',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.sessions.manage', 'staff.manage']);
      const sess = await revokeSingleStaffSession({ ctx, sessionId: String(req.params.sessionId) });
      return ok(res, sess, 'Session revoked cleanly');
    })
  );

  router.post(
    '/members/:memberId/revoke-sessions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.sessions.manage', 'staff.manage']);
      const resData = await revokeAllMemberSessions({ ctx, memberId: String(req.params.memberId) });
      return ok(res, resData, 'All active staff sessions revoked');
    })
  );

  // 12. Performance Metrics (Real Recorded Activities Only)
  router.get(
    '/performance',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.manage']);
      const data = await getRetailerStaffPerformance({
        shopId: ctx.shopId,
        staffId: typeof req.query.staffId === 'string' ? req.query.staffId : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      return ok(res, data);
    })
  );

  // 13. Notifications & Settings
  router.get(
    '/notifications',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'staff.manage']);
      const items = await listRetailerStaffNotifications(ctx.shopId, ctx.actorId);
      return ok(res, { notifications: items });
    })
  );

  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['staff.view', 'settings.manage', 'staff.manage']);
      const settings = await getOrCreateStaffSettings(ctx.shopId);
      return ok(res, { settings });
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        defaultInvitationExpiryHours: z.number().int().min(1).max(720).optional(),
        requireInvitationActivation: z.boolean().optional(),
        maxActiveSessionsPerStaff: z.number().int().min(1).max(20).optional(),
        autoRevokeSessionsOnSuspend: z.boolean().optional(),
        notifyOwnerOnSensitiveAction: z.boolean().optional(),
        notifyStaffOnRoleChange: z.boolean().optional(),
        allowStaffSelfPasswordReset: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveStaffCtx(req, ['settings.manage', 'staff.manage']);
      const settings = await RetailerStaffSettings.findOneAndUpdate(
        { shopId: ctx.shopId },
        { $set: { ...req.body, updatedBy: ctx.actorId, updatedByName: ctx.actorName } },
        { upsert: true, new: true }
      );
      await recordImmutableStaffAudit({
        shopId: ctx.shopId,
        actorId: ctx.actorId,
        actorName: ctx.actorName,
        roleCode: ctx.actorRole,
        action: 'STAFF_SETTINGS_UPDATED',
        module: 'staff',
        description: 'Updated retailer staff security & invitation settings',
        details: req.body,
        ipAddress: req.ip,
      });
      return ok(res, { settings }, 'Staff settings saved');
    })
  );

  return router;
}
