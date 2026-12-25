import bcrypt from 'bcryptjs';
import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { AuditLog } from '../../models/Platform.js';
import { LoginHistory } from '../../models/RbacManagement.js';
import { Session, User, UserRole } from '../../models/User.js';
import { InventoryBatch, StockTransfer } from '../../models/WholesaleInventory.js';
import {
  WHOLESALER_STAFF_PERMISSIONS,
  WholesalerRole,
  WholesalerStaffMember,
} from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  dispatchStockTransferWorkflow,
  ensureDefaultWholesalerWarehouse,
  getInventorySettingsDoc,
  receiveStockTransferWorkflow,
} from '../../services/wholesaleInventoryEngine.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildCsvBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import {
  assertWarehouseAccess,
  resolveApprovedWholesalerActor,
} from './wholesalerAuthHelper.js';

const router = Router();

const PRESET_ROLES: Array<{
  roleCode: string;
  name: string;
  description: string;
  permissions: (typeof WHOLESALER_STAFF_PERMISSIONS)[number][];
  restrictToAssignedWarehouses: boolean;
}> = [
  {
    roleCode: 'OPS_MANAGER',
    name: 'Operations Manager',
    description: 'Full operational oversight across orders, inventory, exports, and approvals.',
    permissions: ['view', 'create', 'edit', 'approve', 'export', 'manage_inventory', 'manage_orders'],
    restrictToAssignedWarehouses: false,
  },
  {
    roleCode: 'WAREHOUSE_SUPERVISOR',
    name: 'Warehouse & Inventory Supervisor',
    description: 'Manages stock movements, batches, and inter-warehouse transfers for assigned godowns.',
    permissions: ['view', 'create', 'edit', 'manage_inventory', 'export'],
    restrictToAssignedWarehouses: true,
  },
  {
    roleCode: 'FINANCE_CLERK',
    name: 'Finance & Billing Specialist',
    description: 'Manages GST invoices, settlements, payouts, credit reconciliations, and finance reports.',
    permissions: ['view', 'create', 'edit', 'export', 'manage_finance'],
    restrictToAssignedWarehouses: false,
  },
  {
    roleCode: 'DISPATCH_COORDINATOR',
    name: 'Dispatch & Order Coordinator',
    description: 'Handles B2B order acceptance, packing, dispatches, and delivery confirmations.',
    permissions: ['view', 'edit', 'manage_orders'],
    restrictToAssignedWarehouses: true,
  },
  {
    roleCode: 'VIEW_ANALYST',
    name: 'Catalog & Report Analyst',
    description: 'Read-only access to catalog, stock, and non-sensitive operational reports.',
    permissions: ['view'],
    restrictToAssignedWarehouses: false,
  },
];

async function ensureDefaultWholesalerRoles(wholesalerId: Types.ObjectId) {
  const count = await WholesalerRole.countDocuments({ wholesalerId });
  if (count > 0) return;
  for (const r of PRESET_ROLES) {
    try {
      await WholesalerRole.create({
        wholesalerId,
        roleCode: r.roleCode,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        restrictToAssignedWarehouses: r.restrictToAssignedWarehouses,
        isSystemPreset: true,
        isActive: true,
      });
    } catch {
      // Ignore concurrent initialization
    }
  }
}

// 1. Unified Module Dashboard Summary
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await Promise.all([ensureDefaultWholesalerRoles(wId), ensureDefaultWholesalerWarehouse(wId)]);

    const [staff, roles, warehouses, inventories, transfers, activeSessions] = await Promise.all([
      WholesalerStaffMember.find({ wholesalerId: wId }).lean(),
      WholesalerRole.find({ wholesalerId: wId }).lean(),
      WholesalerWarehouse.find({ wholesalerId: wId }).lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).select('availableStock reservedStock warehouseStocks').lean(),
      StockTransfer.find({ wholesalerId: wId }).select('status requestedQty').lean(),
      Session.countDocuments({
        userId: { $in: [actor.wholesaler.ownerId, ...((actor.wholesaler.staffIds || []) as Types.ObjectId[])] },
        revokedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      }),
    ]);

    const visibleWarehouses =
      !actor.isOwner && actor.restrictToAssignedWarehouses
        ? warehouses.filter((w) => actor.assignedWarehouseIds.includes(String(w._id)))
        : warehouses;

    const totalCapacityUnits = visibleWarehouses.reduce((s, w) => s + (w.capacityUnits || 0), 0);
    const totalAllocatedUnits = inventories.reduce(
      (s, i) =>
        s +
        (i.warehouseStocks || []).reduce((wsSum, ws) => {
          if (!actor.isOwner && actor.restrictToAssignedWarehouses && !actor.assignedWarehouseIds.includes(String(ws.warehouseId))) {
            return wsSum;
          }
          return wsSum + (ws.qty || 0);
        }, 0),
      0
    );

    return ok(res, {
      kpis: {
        totalStaff: staff.length,
        activeStaff: staff.filter((s) => s.isActive).length,
        inactiveStaff: staff.filter((s) => !s.isActive).length,
        totalRoles: roles.length,
        totalWarehouses: visibleWarehouses.length,
        activeWarehouses: visibleWarehouses.filter((w) => w.isActive).length,
        totalCapacityUnits,
        totalAllocatedUnits,
        pendingTransfers: transfers.filter((t) => ['requested', 'approved', 'dispatched', 'in_transit'].includes(t.status)).length,
        completedTransfers: transfers.filter((t) => ['received', 'completed'].includes(t.status)).length,
        activeSessions,
      },
      actor: {
        isOwner: actor.isOwner,
        roleName: actor.roleName,
        permissions: actor.permissions,
        restrictToAssignedWarehouses: actor.restrictToAssignedWarehouses,
        assignedWarehouseIds: actor.assignedWarehouseIds,
      },
    });
  })
);

// 2. Role Management (List, Create, Update + Sync Staff Permissions, Delete)
router.get(
  '/roles',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    await ensureDefaultWholesalerRoles(actor.wholesaler._id);
    const [roles, staff] = await Promise.all([
      WholesalerRole.find({ wholesalerId: actor.wholesaler._id }).sort({ isSystemPreset: -1, name: 1 }).lean(),
      WholesalerStaffMember.find({ wholesalerId: actor.wholesaler._id }).select('roleId roleName').lean(),
    ]);
    const counts = new Map<string, number>();
    for (const s of staff) {
      const k = s.roleId ? String(s.roleId) : s.roleName;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return ok(res, {
      roles: roles.map((r) => ({
        ...r,
        staffCount: counts.get(String(r._id)) ?? counts.get(r.name) ?? 0,
      })),
      availablePermissions: [...WHOLESALER_STAFF_PERMISSIONS],
    });
  })
);

router.post(
  '/roles',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      roleCode: z.string().trim().min(2).max(30).optional(),
      name: z.string().trim().min(2).max(80),
      description: z.string().max(300).optional().default(''),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).min(1),
      restrictToAssignedWarehouses: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can create staff roles', 'OWNER_ONLY');
    }
    const roleCode = (req.body.roleCode || generateRef('ROLE')).toUpperCase().replace(/\s+/g, '_');
    const role = await WholesalerRole.create({
      wholesalerId: actor.wholesaler._id,
      roleCode,
      name: req.body.name,
      description: req.body.description,
      permissions: req.body.permissions,
      restrictToAssignedWarehouses: req.body.restrictToAssignedWarehouses,
      isSystemPreset: false,
      isActive: true,
      createdBy: actor.actorId,
    });
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_ROLE_CREATED',
      resourceType: 'WholesalerRole',
      resourceId: String(role._id),
      req,
      details: { roleCode: role.roleCode, permissions: role.permissions },
    });
    return ok(res, role, `Role "${role.name}" created`, 201);
  })
);

router.patch(
  '/roles/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(80).optional(),
      description: z.string().max(300).optional(),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).min(1).optional(),
      restrictToAssignedWarehouses: z.boolean().optional(),
      isActive: z.boolean().optional(),
      syncAssignedStaff: z.boolean().optional().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can modify roles', 'OWNER_ONLY');
    }
    const { syncAssignedStaff, ...patch } = req.body;
    const role = await WholesalerRole.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      { $set: { ...patch, updatedBy: actor.actorId } },
      { new: true }
    );
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');

    if (syncAssignedStaff) {
      const staffPatch: Record<string, unknown> = { roleName: role.name };
      if (patch.permissions) staffPatch.permissions = role.permissions;
      if (typeof patch.restrictToAssignedWarehouses === 'boolean') {
        staffPatch.restrictToAssignedWarehouses = role.restrictToAssignedWarehouses;
      }
      await WholesalerStaffMember.updateMany(
        { wholesalerId: actor.wholesaler._id, $or: [{ roleId: role._id }, { roleName: role.name }] },
        { $set: staffPatch }
      );
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_ROLE_UPDATED',
      resourceType: 'WholesalerRole',
      resourceId: String(role._id),
      req,
      details: patch,
    });
    return ok(res, role, 'Role permissions updated & synced');
  })
);

router.delete(
  '/roles/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) throw new AppError(403, 'Only owner can delete custom roles', 'OWNER_ONLY');
    const role = await WholesalerRole.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');
    if (role.isSystemPreset) {
      throw new AppError(400, 'System preset roles cannot be deleted; edit or deactivate instead', 'PRESET_ROLE_LOCKED');
    }
    const assignedCount = await WholesalerStaffMember.countDocuments({ wholesalerId: actor.wholesaler._id, roleId: role._id });
    if (assignedCount > 0) {
      throw new AppError(400, `Reassign ${assignedCount} staff member(s) before deleting this role`, 'ROLE_IN_USE');
    }
    await role.deleteOne();
    return ok(res, { _id: req.params.id }, 'Custom role deleted');
  })
);

// 3. Staff CRUD + Role/Permission/Warehouse Assignment + Session Revocation
router.get(
  '/staff',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await ensureDefaultWholesalerRoles(wId);
    const [staff, roles, warehouses] = await Promise.all([
      WholesalerStaffMember.find({ wholesalerId: wId }).sort({ createdAt: -1 }).lean(),
      WholesalerRole.find({ wholesalerId: wId }).lean(),
      WholesalerWarehouse.find({ wholesalerId: wId }).select('_id code name city pincode isPrimary isActive').lean(),
    ]);
    return ok(res, {
      staff,
      roles,
      warehouses,
      availablePermissions: [...WHOLESALER_STAFF_PERMISSIONS],
      isOwner: actor.isOwner,
    });
  })
);

router.post(
  '/staff',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      fullName: z.string().trim().min(2).max(120),
      mobile: z.string().regex(/^[6-9]\d{9}$/, 'Valid 10-digit Indian mobile number required'),
      email: z.string().email().optional().or(z.literal('')),
      password: z.string().min(6).optional(),
      roleId: z.string().optional(),
      roleName: z.string().trim().min(2).default('Operations Manager'),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).optional(),
      assignedWarehouseIds: z.array(z.string()).default([]),
      restrictToAssignedWarehouses: z.boolean().default(false),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can add staff members', 'OWNER_ONLY');
    }
    const w = actor.wholesaler;

    let resolvedRole = null;
    if (req.body.roleId && Types.ObjectId.isValid(req.body.roleId)) {
      resolvedRole = await WholesalerRole.findOne({ _id: req.body.roleId, wholesalerId: w._id }).lean();
      if (!resolvedRole) throw new AppError(404, 'Selected role not found', 'ROLE_NOT_FOUND');
    }

    const validPerms = req.body.permissions && req.body.permissions.length > 0
      ? req.body.permissions
      : resolvedRole?.permissions || ['view'];
    const validWhIds: Types.ObjectId[] = [];
    for (const whId of req.body.assignedWarehouseIds || []) {
      if (Types.ObjectId.isValid(whId)) {
        const exists = await WholesalerWarehouse.exists({ _id: whId, wholesalerId: w._id });
        if (exists) validWhIds.push(new Types.ObjectId(whId));
      }
    }

    let staffUser = await User.findOne({ mobile: req.body.mobile });
    if (!staffUser) {
      const passwordHash = await bcrypt.hash(req.body.password || 'Staff@1234', 12);
      staffUser = await User.create({
        fullName: req.body.fullName.trim(),
        mobile: req.body.mobile,
        email: req.body.email ? req.body.email.trim().toLowerCase() : undefined,
        passwordHash,
        roles: ['wholesaler'],
        activeRole: 'wholesaler',
        status: 'active',
      });
    } else if (!staffUser.roles.includes('wholesaler')) {
      staffUser.roles.push('wholesaler');
      await staffUser.save();
    }

    await UserRole.findOneAndUpdate(
      { userId: staffUser._id, role: 'wholesaler' },
      { userId: staffUser._id, role: 'wholesaler', approvalStatus: 'approved' },
      { upsert: true }
    );

    if (!w.staffIds.some((id) => String(id) === String(staffUser!._id))) {
      w.staffIds.push(staffUser._id);
      await w.save();
    }

    const member = await WholesalerStaffMember.findOneAndUpdate(
      { wholesalerId: w._id, userId: staffUser._id },
      {
        $setOnInsert: { staffCode: generateRef('WST') },
        $set: {
          wholesalerId: w._id,
          userId: staffUser._id,
          fullName: req.body.fullName.trim(),
          mobile: req.body.mobile,
          email: req.body.email ? req.body.email.trim().toLowerCase() : staffUser.email,
          roleId: resolvedRole?._id,
          roleName: resolvedRole?.name || req.body.roleName.trim(),
          permissions: validPerms,
          assignedWarehouseIds: validWhIds,
          restrictToAssignedWarehouses:
            typeof req.body.restrictToAssignedWarehouses === 'boolean'
              ? req.body.restrictToAssignedWarehouses
              : Boolean(resolvedRole?.restrictToAssignedWarehouses),
          notes: req.body.notes,
          isActive: true,
          addedBy: actor.actorId,
        },
        $push: {
          statusHistory: {
            action: 'ADDED_OR_UPDATED',
            actorId: actor.actorId,
            actorName: actor.actorName,
            reason: `Assigned role ${resolvedRole?.name || req.body.roleName}`,
            timestamp: new Date(),
          },
        },
      },
      { upsert: true, new: true }
    );

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_STAFF_ADDED',
      resourceType: 'WholesalerStaffMember',
      resourceId: String(member._id),
      req,
      details: { mobile: member.mobile, roleName: member.roleName, permissions: member.permissions },
    });

    return ok(res, member, 'Staff member added and role assigned', 201);
  })
);

router.patch(
  '/staff/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      roleId: z.string().optional(),
      roleName: z.string().trim().min(2).optional(),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).min(1).optional(),
      assignedWarehouseIds: z.array(z.string()).optional(),
      restrictToAssignedWarehouses: z.boolean().optional(),
      isActive: z.boolean().optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can modify staff access', 'OWNER_ONLY');
    }

    const patch: Record<string, unknown> = {};
    if (req.body.roleId && Types.ObjectId.isValid(req.body.roleId)) {
      const r = await WholesalerRole.findOne({ _id: req.body.roleId, wholesalerId: actor.wholesaler._id }).lean();
      if (!r) throw new AppError(404, 'Role not found', 'ROLE_NOT_FOUND');
      patch.roleId = r._id;
      patch.roleName = r.name;
      if (!req.body.permissions) patch.permissions = r.permissions;
    }
    if (req.body.roleName) patch.roleName = req.body.roleName;
    if (req.body.permissions) patch.permissions = req.body.permissions;
    if (req.body.assignedWarehouseIds) {
      const validIds: Types.ObjectId[] = [];
      for (const id of req.body.assignedWarehouseIds) {
        if (Types.ObjectId.isValid(id)) {
          const ex = await WholesalerWarehouse.exists({ _id: id, wholesalerId: actor.wholesaler._id });
          if (ex) validIds.push(new Types.ObjectId(id));
        }
      }
      patch.assignedWarehouseIds = validIds;
    }
    if (typeof req.body.restrictToAssignedWarehouses === 'boolean') {
      patch.restrictToAssignedWarehouses = req.body.restrictToAssignedWarehouses;
    }
    if (typeof req.body.isActive === 'boolean') patch.isActive = req.body.isActive;
    if (req.body.notes !== undefined) patch.notes = req.body.notes;

    const member = await WholesalerStaffMember.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      {
        $set: patch,
        $push: {
          statusHistory: {
            action: typeof req.body.isActive === 'boolean' ? (req.body.isActive ? 'REACTIVATED' : 'DEACTIVATED') : 'PERMISSIONS_UPDATED',
            actorId: actor.actorId,
            actorName: actor.actorName,
            reason: `Updated by ${actor.actorName}`,
            timestamp: new Date(),
          },
        },
      },
      { new: true }
    );
    if (!member) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    if (typeof req.body.isActive === 'boolean') {
      const w = actor.wholesaler;
      if (!req.body.isActive) {
        w.staffIds = w.staffIds.filter((id) => String(id) !== String(member.userId));
        await Session.updateMany({ userId: member.userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
        await User.updateOne({ _id: member.userId }, { $inc: { tokenVersion: 1 } });
        await publishDomainEvent({
          eventType: 'SESSION_REVOKED',
          aggregateType: 'User',
          aggregateId: String(member.userId),
          payload: { wholesalerId: String(w._id), reason: 'Staff deactivated' },
        }).catch(() => {});
      } else if (!w.staffIds.some((id) => String(id) === String(member.userId))) {
        w.staffIds.push(member.userId);
      }
      await w.save();
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_STAFF_UPDATED',
      resourceType: 'WholesalerStaffMember',
      resourceId: String(member._id),
      req,
      details: req.body,
    });

    return ok(res, member, 'Staff profile and access updated');
  })
);

// 4. Multiple Warehouses (Enforces warehouse-level RBAC scoping for restricted staff)
router.get(
  '/warehouses',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    await ensureDefaultWholesalerWarehouse(wId);
    const warehouses = await WholesalerWarehouse.find({ wholesalerId: wId }).sort({ isPrimary: -1, createdAt: 1 }).lean();
    const visible =
      !actor.isOwner && actor.restrictToAssignedWarehouses
        ? warehouses.filter((w) => actor.assignedWarehouseIds.includes(String(w._id)))
        : warehouses;
    return ok(res, visible);
  })
);

router.post(
  '/warehouses',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      code: z.string().trim().min(2).max(20),
      name: z.string().trim().min(2).max(120),
      address: z.string().trim().min(5).max(300),
      city: z.string().trim().default('Bhopal'),
      state: z.string().trim().default('Madhya Pradesh'),
      pincode: z.string().regex(/^\d{6}$/),
      assignedZoneCode: z.string().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional().default([]),
      managerName: z.string().optional(),
      managerMobile: z.string().optional(),
      capacityUnits: z.number().int().min(0).default(10000),
      isPrimary: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    if (req.body.isPrimary) {
      await WholesalerWarehouse.updateMany({ wholesalerId: actor.wholesaler._id }, { $set: { isPrimary: false } });
    }
    const wh = await WholesalerWarehouse.create({
      wholesalerId: actor.wholesaler._id,
      ...req.body,
      code: req.body.code.toUpperCase().trim(),
    });
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_WAREHOUSE_CREATED',
      resourceType: 'WholesalerWarehouse',
      resourceId: String(wh._id),
      req,
      details: { code: wh.code, city: wh.city, pincode: wh.pincode },
    });
    await publishDomainEvent({
      eventType: 'WHOLESALER_WAREHOUSE_UPDATED',
      aggregateType: 'WholesalerWarehouse',
      aggregateId: String(wh._id),
      payload: { wholesalerId: String(actor.wholesaler._id), code: wh.code },
    }).catch(() => {});
    return ok(res, wh, `Warehouse ${wh.code} created`, 201);
  })
);

router.patch(
  '/warehouses/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().trim().min(2).max(120).optional(),
      address: z.string().trim().min(3).max(300).optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      managerName: z.string().optional(),
      managerMobile: z.string().optional(),
      capacityUnits: z.number().int().min(0).optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).optional(),
      isPrimary: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    assertWarehouseAccess(actor, String(req.params.id));
    if (req.body.isPrimary) {
      await WholesalerWarehouse.updateMany({ wholesalerId: actor.wholesaler._id }, { $set: { isPrimary: false } });
    }
    const wh = await WholesalerWarehouse.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      { $set: req.body },
      { new: true }
    );
    if (!wh) throw new AppError(404, 'Warehouse not found', 'NOT_FOUND');
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_WAREHOUSE_UPDATED',
      resourceType: 'WholesalerWarehouse',
      resourceId: String(wh._id),
      req,
      details: req.body,
    });
    return ok(res, wh, 'Warehouse updated');
  })
);

// 5. Warehouse Inventory Overview & Export
router.get(
  '/warehouse-inventory',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const formatParam = req.query.export ? String(req.query.export).toLowerCase() : '';
    const actor = await resolveApprovedWholesalerActor(req, formatParam ? 'export' : 'view');
    const wId = actor.wholesaler._id;
    const requestedWhId = req.query.warehouseId && req.query.warehouseId !== 'all' ? String(req.query.warehouseId) : '';
    if (requestedWhId) assertWarehouseAccess(actor, requestedWhId);

    const [warehouses, inventories, products, batches] = await Promise.all([
      WholesalerWarehouse.find({ wholesalerId: wId }).sort({ isPrimary: -1, createdAt: 1 }).lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wId }).lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: wId }).select('_id name sku unit wholesalePricePaise').lean(),
      InventoryBatch.find({ wholesalerId: wId, status: { $in: ['active', 'near_expiry'] } }).lean(),
    ]);

    const pMap = new Map(products.map((p) => [String(p._id), p]));
    const whMap = new Map(warehouses.map((w) => [String(w._id), w]));

    const rows: Array<{
      warehouseId: string;
      warehouseCode: string;
      warehouseName: string;
      productId: string;
      productName: string;
      sku: string;
      unit: string;
      qty: number;
      reservedStock: number;
      lowStockThreshold: number;
      batchCount: number;
      stockValuePaise: number;
      isLowStock: boolean;
    }> = [];

    const utilizationByWh = new Map<string, number>();

    for (const inv of inventories) {
      const p = pMap.get(String(inv.productId));
      if (!p) continue;
      const wsEntries = inv.warehouseStocks || [];
      for (const ws of wsEntries) {
        const whId = String(ws.warehouseId);
        if (!actor.isOwner && actor.restrictToAssignedWarehouses && !actor.assignedWarehouseIds.includes(whId)) {
          continue;
        }
        utilizationByWh.set(whId, (utilizationByWh.get(whId) || 0) + (ws.qty || 0));
        if (requestedWhId && whId !== requestedWhId) continue;

        const q = String(req.query.search || '').trim().toLowerCase();
        const whDoc = whMap.get(whId);
        if (q && !`${p.name} ${p.sku} ${whDoc?.name || ws.warehouseName || ''}`.toLowerCase().includes(q)) continue;

        const bCount = batches.filter((b) => String(b.productId) === String(p._id) && String(b.warehouseId) === whId).length;
        const unitPrice = p.wholesalePricePaise || 0;
        const thresh = inv.lowStockThreshold || 10;
        rows.push({
          warehouseId: whId,
          warehouseCode: whDoc?.code || 'WH',
          warehouseName: whDoc?.name || ws.warehouseName || 'Warehouse',
          productId: String(p._id),
          productName: p.name,
          sku: p.sku,
          unit: p.unit,
          qty: ws.qty || 0,
          reservedStock: inv.reservedStock || 0,
          lowStockThreshold: thresh,
          batchCount: bCount,
          stockValuePaise: (ws.qty || 0) * unitPrice,
          isLowStock: (ws.qty || 0) <= thresh,
        });
      }
    }

    if (formatParam === 'csv' || formatParam === 'xlsx') {
      const headers = ['Warehouse Code', 'Warehouse Name', 'Product Name', 'SKU', 'Unit', 'Qty', 'Batches', 'Stock Value (INR)'];
      const expRows = rows.map((r) => [
        r.warehouseCode,
        r.warehouseName,
        r.productName,
        r.sku,
        r.unit,
        r.qty,
        r.batchCount,
        Number((r.stockValuePaise / 100).toFixed(2)),
      ]);
      if (formatParam === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Warehouse Inventory Report', summaryRows: [['Total Rows', rows.length]], headers, rows: expRows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="warehouse-inventory.xlsx"');
        return res.status(200).send(buf);
      }
      const buf = buildCsvBuffer(headers, expRows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="warehouse-inventory.csv"');
      return res.status(200).send(buf);
    }

    const warehouseSummaries = warehouses
      .filter((w) => actor.isOwner || !actor.restrictToAssignedWarehouses || actor.assignedWarehouseIds.includes(String(w._id)))
      .map((w) => {
        const used = utilizationByWh.get(String(w._id)) || 0;
        const cap = w.capacityUnits || 10000;
        return {
          ...w,
          utilizedUnits: used,
          utilizationPct: cap > 0 ? Math.min(100, Math.round((used / cap) * 1000) / 10) : 0,
        };
      });

    return ok(res, { warehouses: warehouseSummaries, items: rows });
  })
);

// 6. Warehouse Transfers (Respects Warehouse-Scope Access Control)
router.get(
  '/transfers',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);
    const items = await StockTransfer.find(filter)
      .populate('productId', 'name sku unit')
      .populate('sourceWarehouseId', 'name code')
      .populate('destinationWarehouseId', 'name code')
      .sort({ createdAt: -1 })
      .lean();
    const visible =
      !actor.isOwner && actor.restrictToAssignedWarehouses
        ? items.filter(
            (t) =>
              actor.assignedWarehouseIds.includes(String((t.sourceWarehouseId as { _id?: unknown })?._id || t.sourceWarehouseId)) ||
              actor.assignedWarehouseIds.includes(String((t.destinationWarehouseId as { _id?: unknown })?._id || t.destinationWarehouseId))
          )
        : items;
    return ok(res, visible);
  })
);

router.post(
  '/transfers',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      sourceWarehouseId: z.string().min(1),
      destinationWarehouseId: z.string().min(1),
      productId: z.string().min(1),
      requestedQty: z.number().int().min(1),
      reason: z.string().trim().max(300).optional(),
      remarks: z.string().trim().max(500).optional(),
      immediateDispatch: z.boolean().optional().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const wId = actor.wholesaler._id;
    assertWarehouseAccess(actor, req.body.sourceWarehouseId);
    assertWarehouseAccess(actor, req.body.destinationWarehouseId);

    if (req.body.sourceWarehouseId === req.body.destinationWarehouseId) {
      throw new AppError(400, 'Source and destination warehouses cannot be the same', 'SAME_WAREHOUSE');
    }

    const [srcWh, dstWh, product, inv, settings] = await Promise.all([
      WholesalerWarehouse.findOne({ _id: req.body.sourceWarehouseId, wholesalerId: wId }).lean(),
      WholesalerWarehouse.findOne({ _id: req.body.destinationWarehouseId, wholesalerId: wId }).lean(),
      Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', sellerId: wId }).lean(),
      Inventory.findOne({ sellerType: 'wholesaler', sellerId: wId, productId: req.body.productId }).lean(),
      getInventorySettingsDoc(wId),
    ]);
    if (!srcWh || !dstWh) throw new AppError(404, 'Warehouse not found for this wholesaler', 'WAREHOUSE_NOT_FOUND');
    if (!product || !inv) throw new AppError(404, 'Product inventory not found', 'PRODUCT_NOT_FOUND');

    const srcQty = (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === String(srcWh._id))?.qty ?? 0;
    if (srcQty < req.body.requestedQty) {
      throw new AppError(400, `Insufficient stock in ${srcWh.name} (available ${srcQty})`, 'INSUFFICIENT_WAREHOUSE_STOCK');
    }

    const initialStatus = settings.requireTransferApproval && !req.body.immediateDispatch ? 'requested' : 'approved';
    let transfer = await StockTransfer.create({
      transferId: generateRef('TRF'),
      wholesalerId: wId,
      sourceWarehouseId: srcWh._id,
      destinationWarehouseId: dstWh._id,
      productId: product._id,
      requestedQty: req.body.requestedQty,
      reason: req.body.reason || 'Inter-warehouse stock transfer',
      remarks: req.body.remarks,
      status: initialStatus,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
      approvedBy: initialStatus === 'approved' ? actor.actorId : undefined,
    });

    if (req.body.immediateDispatch && initialStatus === 'approved') {
      const dispOut = await dispatchStockTransferWorkflow({
        transferId: String(transfer._id),
        wholesalerId: wId,
        actorId: actor.actorId,
        actorName: actor.actorName,
      });
      transfer = dispOut.transfer;
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_WAREHOUSE_TRANSFER_CREATED',
      resourceType: 'StockTransfer',
      resourceId: String(transfer._id),
      req,
      details: { transferId: transfer.transferId, qty: req.body.requestedQty, status: transfer.status },
    });

    return ok(res, transfer, `Warehouse transfer ${transfer.transferId} created (${transfer.status})`, 201);
  })
);

router.post(
  '/transfers/:id/dispatch',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const trf = await StockTransfer.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!trf) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    assertWarehouseAccess(actor, String(trf.sourceWarehouseId));
    const out = await dispatchStockTransferWorkflow({
      transferId: String(req.params.id),
      wholesalerId: actor.wholesaler._id,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Transfer ${out.transfer.transferId} dispatched`);
  })
);

router.post(
  '/transfers/:id/receive',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ receivedQty: z.number().int().min(0), discrepancyNotes: z.string().trim().max(400).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const trf = await StockTransfer.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!trf) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    assertWarehouseAccess(actor, String(trf.destinationWarehouseId));
    const out = await receiveStockTransferWorkflow({
      transferId: String(req.params.id),
      wholesalerId: actor.wholesaler._id,
      receivedQty: req.body.receivedQty,
      discrepancyNotes: req.body.discrepancyNotes,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    return ok(res, out, `Transfer ${out.transfer.transferId} received (${out.transfer.status})`);
  })
);

// 7. Unified Staff Activity Stream & CSV Export
router.get(
  '/activity',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const isCsv = String(req.query.export || '').toLowerCase() === 'csv';
    const actor = await resolveApprovedWholesalerActor(req, isCsv ? 'export' : 'view');
    const wId = actor.wholesaler._id;
    const staff = await WholesalerStaffMember.find({ wholesalerId: wId }).select('userId fullName roleName mobile').lean();
    const userIds = [actor.wholesaler.ownerId, ...staff.map((s) => s.userId)];

    const actorFilter = req.query.userId && Types.ObjectId.isValid(String(req.query.userId))
      ? new Types.ObjectId(String(req.query.userId))
      : undefined;

    const [auditLogs, movements, loginEvents] = await Promise.all([
      AuditLog.find({ actorId: actorFilter ? actorFilter : { $in: userIds } })
        .populate('actorId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
      StockMovement.find({ sellerId: wId, ...(actorFilter ? { createdBy: actorFilter } : {}) })
        .populate('productId', 'name sku')
        .sort({ createdAt: -1 })
        .limit(60)
        .lean(),
      LoginHistory.find({ userId: actorFilter ? actorFilter : { $in: userIds } })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);

    const feed = [
      ...auditLogs.map((a) => {
        const u = a.actorId as unknown as { _id?: unknown; fullName?: string; mobile?: string } | undefined;
        return {
          _id: `aud:${a._id}`,
          source: 'audit',
          actorId: String(u?._id || a.actorId || ''),
          actorName: u?.fullName || a.actorRole || 'Member',
          action: a.action,
          resource: `${a.resourceType || ''} ${a.resourceId || ''}`.trim(),
          summary: JSON.stringify(a.details || {}),
          timestamp: (a as { createdAt?: Date }).createdAt || new Date(),
        };
      }),
      ...movements.map((m) => {
        const p = m.productId as unknown as { name?: string; sku?: string } | undefined;
        return {
          _id: `mov:${m._id}`,
          source: 'inventory',
          actorId: String(m.createdBy || ''),
          actorName: m.staffMemberName || 'Warehouse Staff',
          action: `INVENTORY_${String(m.type).toUpperCase()}`,
          resource: `${p?.name || 'SKU'} (${m.warehouseName || 'Warehouse'})`,
          summary: `Delta ${m.deltaQty} · ${m.notes || ''}`,
          timestamp: (m as { createdAt?: Date }).createdAt || new Date(),
        };
      }),
      ...loginEvents.map((l) => ({
        _id: `lgn:${l._id}`,
        source: 'auth',
        actorId: String(l.userId || ''),
        actorName: l.fullName || l.mobile || l.email || 'Staff Account',
        action: `LOGIN_${String(l.loginStatus || 'unknown').toUpperCase()}`,
        resource: `IP ${l.ipAddress || 'unknown'}`,
        summary: l.failureReason || `${l.portal || 'wholesaler'} · ${l.browser || l.device || 'session'}`,
        timestamp: l.createdAt || new Date(),
      })),
    ]
      .filter((row) => {
        const q = String(req.query.search || '').trim().toLowerCase();
        if (!q) return true;
        return `${row.actorName} ${row.action} ${row.resource} ${row.summary}`.toLowerCase().includes(q);
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 120);

    if (isCsv) {
      const headers = ['Timestamp', 'Source', 'Actor', 'Action', 'Resource', 'Summary'];
      const csvRows = feed.map((r) => [new Date(r.timestamp).toISOString(), r.source, r.actorName, r.action, r.resource, r.summary]);
      const buf = buildCsvBuffer(headers, csvRows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-staff-activity.csv"');
      return res.status(200).send(buf);
    }

    return ok(res, { events: feed, teamMembers: staff });
  })
);

// 8. Access Control Matrix, Live Sessions & Instant Revocation
router.get(
  '/access-control',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wId = actor.wholesaler._id;
    const [staff, roles, warehouses] = await Promise.all([
      WholesalerStaffMember.find({ wholesalerId: wId }).sort({ createdAt: -1 }).lean(),
      WholesalerRole.find({ wholesalerId: wId }).lean(),
      WholesalerWarehouse.find({ wholesalerId: wId }).select('_id code name city isPrimary').lean(),
    ]);
    const userIds = [actor.wholesaler.ownerId, ...staff.map((s) => s.userId)];
    const sessions = await Session.find({ userId: { $in: userIds } })
      .populate('userId', 'fullName mobile activeRole')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return ok(res, {
      staff,
      roles,
      warehouses,
      sessions,
      availablePermissions: [...WHOLESALER_STAFF_PERMISSIONS],
      isOwner: actor.isOwner,
    });
  })
);

router.post(
  '/access-control/sessions/:sessionId/revoke',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can revoke sessions', 'OWNER_ONLY');
    }
    const staff = await WholesalerStaffMember.find({ wholesalerId: actor.wholesaler._id }).select('userId').lean();
    const teamUserIds = [actor.wholesaler.ownerId, ...staff.map((s) => s.userId)];
    const session = await Session.findOneAndUpdate(
      { _id: req.params.sessionId, userId: { $in: teamUserIds }, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!session) throw new AppError(404, 'Active session not found for this team', 'NOT_FOUND');

    await User.updateOne({ _id: session.userId }, { $inc: { tokenVersion: 1 } });
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_SESSION_REVOKED',
      resourceType: 'Session',
      resourceId: String(session._id),
      req,
      details: { targetUserId: String(session.userId) },
    });
    await publishDomainEvent({
      eventType: 'SESSION_REVOKED',
      aggregateType: 'Session',
      aggregateId: String(session._id),
      payload: { wholesalerId: String(actor.wholesaler._id), targetUserId: String(session.userId) },
    }).catch(() => {});

    return ok(res, session, 'Session terminated and JWT tokenVersion rotated');
  })
);

export default router;
