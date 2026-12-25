import fs from 'fs';
import { Router } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { AdminStaffAssignment, AdminStaffRole } from '../../models/Enterprise.js';
import { B2BDispute, OrderDispute } from '../../models/Orders.js';
import { ContactEnquiry, SupportTicket } from '../../models/Platform.js';
import {
  DISPUTE_KINDS,
  DISPUTE_RESOLUTION_OUTCOMES,
  SUPPORT_DEPARTMENTS,
  SupportAuditLog,
  SupportDispute,
  TicketAttachment,
  TicketCategoryConfig,
  TicketEscalation,
  TicketMessage,
} from '../../models/SupportDisputeManagement.js';
import { User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import {
  assertValidTicketTransition,
  computeSlaDeadlines,
  computeSlaState,
  ensureDefaultTicketCategories,
  getOrCreateSupportSettings,
  getSupportDashboardData,
  normalizePriorityKey,
  recordSupportAudit,
  resolvePrivateSupportPath,
  runAutoSlaEscalations,
  savePrivateSupportAttachment,
  verifyDisputeAuthoritativeRecord,
} from '../../services/supportDisputeService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function isSuperAdminReq(req: AuthenticatedRequest): boolean {
  return Boolean(req.user?.roles.includes('super_admin') || req.adminStaffRoleCode === 'super_admin');
}

function maskMobile(mobile?: string): string {
  const m = String(mobile || '').trim();
  if (m.length < 6) return m;
  return `${m.slice(0, 2)}••••${m.slice(-4)}`;
}

// 1. SIDEBAR COUNTS FOR ALL 22 sup-* ITEMS
router.get(
  '/sidebar-counts',
  requirePermission('support.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [
      total,
      customer,
      retailer,
      wholesaler,
      payDisputes,
      credDisputes,
      ordDisputes,
      b2cOrdDisp,
      b2bOrdDisp,
      refDisputes,
      mine,
      unassigned,
      pending,
      inProgress,
      escalated,
      resolved,
      closed,
      categories,
      escalations,
      audits,
    ] = await Promise.all([
      SupportTicket.countDocuments(),
      SupportTicket.countDocuments({ ticketType: 'customer' }),
      SupportTicket.countDocuments({ ticketType: 'retailer' }),
      SupportTicket.countDocuments({ ticketType: 'wholesaler' }),
      SupportDispute.countDocuments({ disputeKind: 'payment' }),
      SupportDispute.countDocuments({ disputeKind: 'credit' }),
      SupportDispute.countDocuments({ disputeKind: 'order' }),
      OrderDispute.countDocuments(),
      B2BDispute.countDocuments(),
      SupportDispute.countDocuments({ disputeKind: 'refund' }),
      SupportTicket.countDocuments({ assignedTo: req.user!._id, status: { $nin: ['resolved', 'closed'] } }),
      SupportTicket.countDocuments({ assignedTo: { $exists: false }, status: { $nin: ['resolved', 'closed', 'rejected'] } }),
      SupportTicket.countDocuments({ status: { $in: ['pending', 'under_review', 'waiting_for_customer', 'waiting_for_internal'] } }),
      SupportTicket.countDocuments({ status: 'in_progress' }),
      SupportTicket.countDocuments({ status: 'escalated' }),
      SupportTicket.countDocuments({ status: 'resolved' }),
      SupportTicket.countDocuments({ status: { $in: ['closed', 'rejected'] } }),
      TicketCategoryConfig.countDocuments({ isActive: true }),
      TicketEscalation.countDocuments(),
      SupportAuditLog.countDocuments(),
    ]);

    return ok(res, {
      'sup-dashboard': total,
      'sup-customer': customer,
      'sup-retailer': retailer,
      'sup-wholesaler': wholesaler,
      'sup-dispute-payment': payDisputes,
      'sup-dispute-credit': credDisputes,
      'sup-dispute-order': ordDisputes + b2cOrdDisp + b2bOrdDisp,
      'sup-dispute-refund': refDisputes,
      'sup-all': total,
      'sup-mine': mine,
      'sup-unassigned': unassigned,
      'sup-pending': pending,
      'sup-in-progress': inProgress,
      'sup-escalated': escalated,
      'sup-resolved': resolved,
      'sup-closed': closed,
      'sup-categories': categories,
      'sup-assignment': unassigned,
      'sup-sla': escalations,
      'sup-reports': total + payDisputes + credDisputes + ordDisputes + refDisputes,
      'sup-audit-logs': audits,
      'sup-settings': 1,
    });
  })
);

// 2. SUPPORT DASHBOARD (13 KPIs + CHARTS + LIVE SECTIONS)
router.get(
  '/dashboard',
  requirePermission('support.view'),
  asyncHandler(async (_req, res) => {
    const data = await getSupportDashboardData();
    return ok(res, data);
  })
);

// 3. ACTIVE SUPPORT STAFF & WORKLOAD METADATA
router.get(
  '/staff-meta',
  requirePermission('support.view'),
  asyncHandler(async (_req, res) => {
    const [assignments, roles, tickets] = await Promise.all([
      AdminStaffAssignment.find({ status: 'active' }).populate('userId', 'fullName email mobile status activeRole').lean(),
      AdminStaffRole.find().lean(),
      SupportTicket.find({ status: { $nin: ['resolved', 'closed', 'rejected'] }, assignedTo: { $exists: true } })
        .select('assignedTo')
        .lean(),
    ]);

    const workload = new Map<string, number>();
    for (const t of tickets) {
      const k = String(t.assignedTo);
      workload.set(k, (workload.get(k) || 0) + 1);
    }

    const roleMap = new Map(roles.map((r) => [r.code, r]));
    const staff = assignments
      .filter((a) => {
        const u = a.userId as unknown as { status?: string } | null;
        return u && u.status === 'active';
      })
      .map((a) => {
        const u = a.userId as unknown as { _id: Types.ObjectId; fullName: string; email?: string; mobile?: string };
        const role = roleMap.get(a.staffRoleCode);
        return {
          userId: String(u._id),
          fullName: u.fullName,
          email: u.email,
          staffRoleCode: a.staffRoleCode,
          department: a.department || role?.department || 'Customer Support',
          openTicketCount: workload.get(String(u._id)) || 0,
        };
      });

    return ok(res, { staff, departments: SUPPORT_DEPARTMENTS });
  })
);

// 4. LIST & GET TICKETS (Supports filtering by type, status, assignee, search, city, pincode)
router.get(
  '/tickets',
  requirePermission('support.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};

    if (req.query.ticketType && req.query.ticketType !== 'all') q.ticketType = String(req.query.ticketType);
    if (req.query.priority && req.query.priority !== 'all') q.priority = String(req.query.priority);
    if (req.query.department && req.query.department !== 'all') q.department = String(req.query.department);
    if (req.query.city) q.city = { $regex: String(req.query.city).trim(), $options: 'i' };
    if (req.query.pincode) q.pincode = String(req.query.pincode).trim();

    const queue = String(req.query.queue || '');
    if (queue === 'mine') q.assignedTo = req.user!._id;
    else if (queue === 'unassigned') q.assignedTo = { $exists: false };
    else if (queue === 'pending') {
      q.status = { $in: ['pending', 'under_review', 'waiting_for_customer', 'waiting_for_internal'] };
    } else if (queue === 'closed') {
      q.status = { $in: ['closed', 'rejected'] };
    } else if (req.query.status && req.query.status !== 'all') {
      q.status = String(req.query.status);
    }

    if (req.query.assignedTo && Types.ObjectId.isValid(String(req.query.assignedTo))) {
      q.assignedTo = new Types.ObjectId(String(req.query.assignedTo));
    }
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { ticketNumber: { $regex: s, $options: 'i' } },
        { subject: { $regex: s, $options: 'i' } },
        { relatedOrderNumber: { $regex: s, $options: 'i' } },
        { assignedToName: { $regex: s, $options: 'i' } },
      ];
    }

    const [rows, total] = await Promise.all([
      SupportTicket.find(q)
        .populate('userId', 'fullName email mobile activeRole')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SupportTicket.countDocuments(q),
    ]);

    const items = rows.map((r: any) => {
      const u = r.userId as { _id?: Types.ObjectId; fullName?: string; email?: string; mobile?: string; activeRole?: string } | null;
      return {
        ...r,
        creatorName: u?.fullName || 'User',
        creatorEmail: u?.email || '',
        creatorMobileMasked: maskMobile(u?.mobile),
        slaStateComputed: computeSlaState(r),
      };
    });

    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/tickets/:id',
  requirePermission('support.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const q = Types.ObjectId.isValid(id) ? { _id: id } : { ticketNumber: id };
    const ticket = await SupportTicket.findOne(q)
      .populate('userId', 'fullName email mobile activeRole')
      .lean();
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const [messages, attachments, escalations, audits] = await Promise.all([
      TicketMessage.find({ ticketId: ticket._id }).sort({ createdAt: 1 }).lean(),
      TicketAttachment.find({ ticketId: ticket._id }).sort({ createdAt: -1 }).lean(),
      TicketEscalation.find({ ticketId: ticket._id }).sort({ createdAt: -1 }).lean(),
      SupportAuditLog.find({ ticketId: ticket._id }).sort({ createdAt: -1 }).limit(40).lean(),
    ]);

    const u = ticket.userId as unknown as { fullName?: string; email?: string; mobile?: string; activeRole?: string } | null;
    return ok(res, {
      ticket: {
        ...ticket,
        creatorName: u?.fullName || 'User',
        creatorEmail: u?.email || '',
        creatorMobileMasked: maskMobile(u?.mobile),
        slaStateComputed: computeSlaState(ticket),
      },
      messages,
      attachments,
      escalations,
      audits,
    });
  })
);

// 5. ADMIN CREATE TICKET ON BEHALF OF USER / PARTNER
router.post(
  '/tickets',
  requirePermission('support.create'),
  validate(
    z.object({
      userId: z.string().optional(),
      ticketType: z.enum(['customer', 'retailer', 'wholesaler', 'payment', 'credit', 'order', 'refund']).default('customer'),
      category: z.string().default('other'),
      priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
      department: z.string().optional(),
      subject: z.string().min(3).max(200),
      description: z.string().min(5).max(3000),
      relatedOrderNumber: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const targetUserId =
      req.body.userId && Types.ObjectId.isValid(req.body.userId)
        ? new Types.ObjectId(req.body.userId)
        : req.user!._id;

    const settings = await getOrCreateSupportSettings();
    const { firstResponseDeadline, slaDeadline } = computeSlaDeadlines(settings, req.body.priority);

    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: targetUserId,
      ticketType: req.body.ticketType,
      portalSource: 'admin',
      category: req.body.category,
      priority: req.body.priority,
      department: req.body.department || 'Customer Support',
      subject: req.body.subject,
      description: req.body.description,
      relatedOrderNumber: req.body.relatedOrderNumber,
      status: 'open',
      firstResponseDeadline,
      slaDeadline,
      slaStatus: 'within_sla',
      statusHistory: [
        {
          newStatus: 'open',
          actorId: req.user!._id,
          actorName: req.user?.fullName || 'Admin',
          notes: 'Ticket created in Admin Support Center',
          timestamp: new Date(),
        },
      ],
    });

    await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user?.fullName || 'Admin',
      senderRole: req.adminStaffRoleCode || 'admin',
      isInternal: false,
      body: req.body.description,
      deliveryStatus: 'recorded',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'TICKET_CREATED',
      newState: 'open',
      reason: 'Created by authorized staff',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_CREATED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, ticketType: ticket.ticketType },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
    });

    return ok(res, { ticket }, 'Support ticket created cleanly', 201);
  })
);

// 6. ASSIGN / REASSIGN STAFF & DEPARTMENT (Enforces Active Staff Check!)
router.post(
  '/tickets/:id/assign',
  requirePermission('support.assign'),
  validate(
    z.object({
      assignedTo: z.string().optional(),
      department: z.string().optional(),
      reason: z.string().max(240).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const prevAssignee = ticket.assignedTo ? String(ticket.assignedTo) : undefined;
    if (prevAssignee && !req.adminPermissions?.includes('support.reassign') && !isSuperAdminReq(req)) {
      throw new AppError(403, 'Permission support.reassign required to reassign an already assigned ticket', 'REASSIGN_DENIED');
    }

    if (!req.body.assignedTo) {
      ticket.assignedTo = undefined;
      ticket.assignedToName = undefined;
      if (req.body.department) ticket.department = req.body.department;
      await ticket.save();
      await recordSupportAudit({
        ticketId: ticket._id,
        ticketNumber: ticket.ticketNumber,
        actorId: req.user!._id,
        actorName: req.user?.fullName,
        action: 'TICKET_UNASSIGNED',
        previousState: prevAssignee,
        reason: req.body.reason || 'Unassigned cleanly',
        ipAddress: req.ip,
      });
      return ok(res, { ticket }, 'Ticket unassigned cleanly');
    }

    if (!Types.ObjectId.isValid(req.body.assignedTo)) throw new AppError(400, 'Invalid staff user id', 'INVALID_STAFF_ID');
    const staffUser = await User.findById(req.body.assignedTo).lean();
    const assignment = await AdminStaffAssignment.findOne({ userId: req.body.assignedTo }).lean();
    if (!staffUser || staffUser.status !== 'active' || (assignment && assignment.status !== 'active')) {
      throw new AppError(400, 'Cannot assign ticket to an inactive or deactivated staff account', 'INACTIVE_STAFF');
    }

    ticket.assignedTo = staffUser._id as Types.ObjectId;
    ticket.assignedToName = staffUser.fullName;
    ticket.assignedAt = new Date();
    if (req.body.department) ticket.department = req.body.department;
    if (['new', 'open', 'pending'].includes(ticket.status)) {
      const prevStatus = ticket.status;
      ticket.status = 'assigned';
      ticket.statusHistory = ticket.statusHistory || [];
      ticket.statusHistory.push({
        previousStatus: prevStatus,
        newStatus: 'assigned',
        actorId: req.user!._id,
        actorName: req.user?.fullName || 'Manager',
        notes: `Assigned to ${staffUser.fullName}`,
        timestamp: new Date(),
      });
    }
    await ticket.save();

    await notificationService.dispatch({
      userId: staffUser._id,
      event: prevAssignee ? 'SUPPORT_TICKET_REASSIGNED' : 'SUPPORT_TICKET_ASSIGNED',
      title: `Ticket Assigned: ${ticket.ticketNumber}`,
      message: `${ticket.subject} (${ticket.priority}) has been assigned to you.`,
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: prevAssignee ? 'TICKET_REASSIGNED' : 'TICKET_ASSIGNED',
      previousState: prevAssignee,
      newState: `${staffUser.fullName} (${ticket.department})`,
      reason: req.body.reason || 'Assigned via Admin Support Console',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_ASSIGNED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, assignedTo: String(staffUser._id), assignedToName: staffUser.fullName },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId), String(staffUser._id)],
    });

    return ok(res, { ticket }, `Assigned to ${staffUser.fullName}`);
  })
);

// 7. PRIORITY CHANGE
router.post(
  '/tickets/:id/priority',
  requirePermission('support.change_priority'),
  validate(
    z.object({
      priority: z.enum(['low', 'medium', 'high', 'critical']),
      reason: z.string().trim().min(3).max(240),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const prev = ticket.priority || 'medium';
    ticket.priority = req.body.priority;
    ticket.priorityReason = req.body.reason;
    ticket.priorityHistory = ticket.priorityHistory || [];
    ticket.priorityHistory.push({
      previousPriority: prev,
      newPriority: req.body.priority,
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Staff',
      timestamp: new Date(),
    });

    const settings = await getOrCreateSupportSettings();
    const { firstResponseDeadline, slaDeadline } = computeSlaDeadlines(settings, req.body.priority, ticket.createdAt);
    ticket.firstResponseDeadline = firstResponseDeadline;
    ticket.slaDeadline = slaDeadline;
    ticket.slaStatus = computeSlaState(ticket);
    await ticket.save();

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'PRIORITY_CHANGED',
      previousState: prev,
      newState: req.body.priority,
      reason: req.body.reason,
      ipAddress: req.ip,
    });

    return ok(res, { ticket }, `Priority updated to ${req.body.priority}`);
  })
);

// 8. VALIDATED STATUS TRANSITIONS, ESCALATION & REOPEN
router.post(
  '/tickets/:id/status',
  requirePermission('support.change_status'),
  validate(
    z.object({
      status: z.enum([
        'new',
        'open',
        'pending',
        'under_review',
        'assigned',
        'in_progress',
        'waiting_for_customer',
        'waiting_for_retailer',
        'waiting_for_internal',
        'escalated',
        'resolved',
        'rejected',
        'closed',
        'reopened',
      ]),
      notes: z.string().trim().max(500).optional(),
      resolutionNotes: z.string().trim().max(1500).optional(),
      expectedResolutionAt: z.string().datetime().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const nextStatus = req.body.status;
    if (nextStatus === 'resolved' && !req.adminPermissions?.includes('support.resolve') && !isSuperAdminReq(req)) {
      throw new AppError(403, 'Permission support.resolve required', 'FORBIDDEN');
    }
    if (nextStatus === 'closed' && !req.adminPermissions?.includes('support.close') && !isSuperAdminReq(req)) {
      throw new AppError(403, 'Permission support.close required', 'FORBIDDEN');
    }
    if (nextStatus === 'reopened' && !req.adminPermissions?.includes('support.reopen') && !isSuperAdminReq(req)) {
      throw new AppError(403, 'Permission support.reopen required', 'FORBIDDEN');
    }

    assertValidTicketTransition(ticket.status, nextStatus);

    const prevStatus = ticket.status;
    ticket.status = nextStatus;
    if (nextStatus === 'resolved') {
      ticket.resolvedAt = new Date();
      ticket.resolvedBy = req.user!._id;
      ticket.resolvedByName = req.user?.fullName || 'Support';
      if (req.body.resolutionNotes) ticket.resolutionNotes = req.body.resolutionNotes;
    } else if (nextStatus === 'closed') {
      ticket.closedAt = new Date();
    }
    if (req.body.expectedResolutionAt) {
      ticket.expectedResolutionAt = new Date(req.body.expectedResolutionAt);
    }
    ticket.slaStatus = computeSlaState(ticket);
    ticket.statusHistory = ticket.statusHistory || [];
    ticket.statusHistory.push({
      previousStatus: prevStatus,
      newStatus: nextStatus,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Support',
      actorRole: req.adminStaffRoleCode || req.user?.activeRole || 'support',
      notes: req.body.notes || req.body.resolutionNotes,
      timestamp: new Date(),
    });
    await ticket.save();

    if (['under_review', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'resolved', 'closed', 'reopened'].includes(nextStatus)) {
      await notificationService.dispatch({
        userId: ticket.userId,
        event: `SUPPORT_TICKET_${nextStatus.toUpperCase()}`,
        title: `Ticket ${ticket.ticketNumber}: ${nextStatus.replace(/_/g, ' ').toUpperCase()}`,
        message: req.body.resolutionNotes || req.body.notes || `Your support ticket status changed to ${nextStatus.replace(/_/g, ' ')}.`,
        dedupeKey: `tkt_st_${ticket._id}_${nextStatus}_${ticket.statusHistory.length}`,
        metadata: { ticketId: String(ticket._id), ticketNumber: ticket.ticketNumber, status: nextStatus },
      });
    }

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'STATUS_CHANGED',
      previousState: prevStatus,
      newState: nextStatus,
      reason: req.body.notes || req.body.resolutionNotes || 'Status transition validated',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: nextStatus === 'resolved' ? 'SUPPORT_TICKET_RESOLVED' : 'SUPPORT_TICKET_REPLIED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, status: nextStatus },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId)],
    });
    await publishDomainEvent({
      eventType: 'support:ticket_updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, status: nextStatus },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId)],
    });

    return ok(res, { ticket }, `Status updated to ${nextStatus}`);
  })
);

router.post(
  '/tickets/:id/escalate',
  requirePermission('support.escalate'),
  validate(
    z.object({
      toTeam: z.string().min(2).max(100),
      reason: z.string().min(5).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const prevStatus = ticket.status;
    assertValidTicketTransition(prevStatus, 'escalated');
    ticket.status = 'escalated';
    ticket.escalationLevel = (ticket.escalationLevel || 0) + 1;
    ticket.escalatedToTeam = req.body.toTeam;
    ticket.escalatedAt = new Date();
    ticket.escalatedReason = req.body.reason;
    ticket.department = req.body.toTeam;
    ticket.statusHistory = ticket.statusHistory || [];
    ticket.statusHistory.push({
      previousStatus: prevStatus,
      newStatus: 'escalated',
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Support',
      notes: `Escalated L${ticket.escalationLevel} to ${req.body.toTeam}: ${req.body.reason}`,
      timestamp: new Date(),
    });
    await ticket.save();

    const escalation = await TicketEscalation.create({
      escalationRef: generateRef('ESC'),
      ticketId: ticket._id,
      level: ticket.escalationLevel,
      fromTeam: ticket.department,
      toTeam: req.body.toTeam,
      reason: req.body.reason,
      autoTriggered: false,
      escalatedBy: req.user!._id,
      escalatedByName: req.user?.fullName || 'Support',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'TICKET_ESCALATED',
      previousState: prevStatus,
      newState: `escalated (L${ticket.escalationLevel} -> ${req.body.toTeam})`,
      reason: req.body.reason,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_ESCALATED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, toTeam: req.body.toTeam },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId)],
    });

    return ok(res, { ticket, escalation }, `Ticket escalated to ${req.body.toTeam}`);
  })
);

// 9. PUBLIC REPLIES & PRIVATE INTERNAL NOTES (Strictly isolated!)
router.post(
  '/tickets/:id/reply',
  requirePermission('support.reply'),
  validate(z.object({ message: z.string().trim().min(2).max(2000), requestMoreInfo: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    if (!ticket.firstResponseAt) ticket.firstResponseAt = new Date();
    if (req.body.requestMoreInfo && ['open', 'assigned', 'in_progress'].includes(ticket.status)) {
      ticket.status = 'waiting_for_customer';
    } else if (['new', 'open', 'assigned'].includes(ticket.status)) {
      ticket.status = 'in_progress';
    }

    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: req.user!._id,
      senderName: req.user?.fullName || 'Support Agent',
      senderRole: req.adminStaffRoleCode || 'admin',
      message: req.body.message,
      isInternal: false,
      createdAt: new Date(),
    });
    await ticket.save();

    const dispatchRes = await notificationService.dispatch({
      userId: ticket.userId,
      event: req.body.requestMoreInfo ? 'SUPPORT_INFO_REQUESTED' : 'SUPPORT_PUBLIC_REPLY',
      title: `Support Reply: ${ticket.ticketNumber}`,
      message: req.body.message.slice(0, 200),
    });

    const msgDoc = await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user?.fullName || 'Support Agent',
      senderRole: req.adminStaffRoleCode || 'admin',
      isInternal: false,
      body: req.body.message,
      deliveryStatus: (dispatchRes as { skipped?: boolean })?.skipped ? 'recorded' : 'dispatched',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'PUBLIC_REPLY_SENT',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_REPLIED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId)],
    });
    await publishDomainEvent({
      eventType: 'support:ticket_updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, status: ticket.status },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(ticket.userId)],
    });

    return ok(res, { ticket, message: msgDoc }, 'Public reply sent & logged', 201);
  })
);

router.post(
  '/tickets/:id/internal-note',
  requirePermission('support.internal_note'),
  validate(z.object({ note: z.string().trim().min(2).max(2000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    ticket.internalNotes = ticket.internalNotes
      ? `${ticket.internalNotes}\n[${new Date().toISOString()} ${req.user?.fullName}]: ${req.body.note}`
      : `[${new Date().toISOString()} ${req.user?.fullName}]: ${req.body.note}`;
    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: req.user!._id,
      senderName: req.user?.fullName || 'Internal Staff',
      senderRole: req.adminStaffRoleCode || 'admin',
      message: req.body.note,
      isInternal: true,
      createdAt: new Date(),
    });
    await ticket.save();

    const noteDoc = await TicketMessage.create({
      messageRef: generateRef('NOTE'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user?.fullName || 'Internal Staff',
      senderRole: req.adminStaffRoleCode || 'admin',
      isInternal: true,
      body: req.body.note,
      deliveryStatus: 'internal_only',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'INTERNAL_NOTE_ADDED',
      ipAddress: req.ip,
    });

    return ok(res, { note: noteDoc }, 'Private internal note recorded cleanly', 201);
  })
);

// 10. PRIVATE ATTACHMENT UPLOAD & RBAC-PROTECTED DOWNLOAD
router.post(
  '/tickets/:id/attachments',
  requirePermission('support.reply'),
  upload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id).lean();
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (!req.file) throw new AppError(400, 'File is required', 'FILE_REQUIRED');

    const att = await savePrivateSupportAttachment({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalName: req.file.originalname,
      ownerUserId: ticket.userId,
      uploadedBy: req.user!._id,
      uploadedByName: req.user?.fullName || 'Staff',
      uploadedByRole: req.adminStaffRoleCode || 'admin',
      ticketId: ticket._id,
      isInternalOnly: req.body?.isInternalOnly === 'true' || req.body?.isInternalOnly === true,
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'ATTACHMENT_UPLOADED',
      metadata: { attachmentRef: att.attachmentRef, mimeType: att.mimeType, sizeBytes: att.sizeBytes },
      ipAddress: req.ip,
    });

    return ok(res, { attachment: att }, 'Secure attachment saved', 201);
  })
);

router.get(
  '/attachments/:attId/download',
  requirePermission('support.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const attId = String(req.params.attId || '');
    if (!Types.ObjectId.isValid(attId)) throw new AppError(400, 'Invalid attachment id', 'INVALID_ID');
    const att = await TicketAttachment.findById(attId).lean();
    if (!att) throw new AppError(404, 'Attachment not found', 'NOT_FOUND');

    const filePath = resolvePrivateSupportPath(att.fileKey);
    if (!fs.existsSync(filePath)) throw new AppError(404, 'Attachment file missing on storage', 'FILE_MISSING');

    await recordSupportAudit({
      ticketId: att.ticketId,
      disputeId: att.disputeId,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'ATTACHMENT_DOWNLOADED',
      metadata: { attachmentRef: att.attachmentRef },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${att.originalName}"`);
    return res.status(200).send(fs.readFileSync(filePath));
  })
);

// 11. DISPUTES: PAYMENT, CREDIT (ISOLATED A/B/C), ORDER (B2C/B2B), REFUND
router.get(
  '/disputes',
  requirePermission('disputes.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.disputeKind && req.query.disputeKind !== 'all') q.disputeKind = String(req.query.disputeKind);
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    if (req.query.creditSystem && req.query.creditSystem !== 'all') q.creditSystem = String(req.query.creditSystem);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { disputeRef: { $regex: s, $options: 'i' } },
        { orderNumber: { $regex: s, $options: 'i' } },
        { transactionRef: { $regex: s, $options: 'i' } },
        { complainantName: { $regex: s, $options: 'i' } },
      ];
    }

    const [items, total, legacyOrderDisputes, legacyB2bDisputes] = await Promise.all([
      SupportDispute.find(q).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      SupportDispute.countDocuments(q),
      req.query.disputeKind === 'order' ? OrderDispute.find().sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
      req.query.disputeKind === 'order' ? B2BDispute.find().sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
    ]);

    return ok(res, { items, total, page, limit, legacyOrderDisputes, legacyB2bDisputes });
  })
);

router.get(
  '/disputes/:id',
  requirePermission('disputes.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const q = Types.ObjectId.isValid(id) ? { _id: id } : { disputeRef: id };
    const dispute = await SupportDispute.findOne(q).lean();
    if (!dispute) throw new AppError(404, 'Dispute not found', 'NOT_FOUND');

    const [messages, attachments, audits] = await Promise.all([
      TicketMessage.find({ disputeId: dispute._id }).sort({ createdAt: 1 }).lean(),
      TicketAttachment.find({ disputeId: dispute._id }).sort({ createdAt: -1 }).lean(),
      SupportAuditLog.find({ disputeId: dispute._id }).sort({ createdAt: -1 }).limit(40).lean(),
    ]);
    return ok(res, { dispute, messages, attachments, audits });
  })
);

const createDisputeSchema = z.object({
  disputeKind: z.enum(DISPUTE_KINDS),
  subType: z.string().min(2).max(100),
  userType: z.enum(['customer', 'retailer', 'wholesaler', 'business_buyer']).default('customer'),
  complainantId: z.string().optional(),
  transactionRef: z.string().optional(),
  paymentMethod: z.string().optional(),
  refundNumber: z.string().optional(),
  orderId: z.string().optional(),
  orderNumber: z.string().optional(),
  creditSystem: z.enum(['customer_retailer', 'retailer_wholesaler', 'third_party_lender']).optional(),
  creditAccountId: z.string().optional(),
  lenderApplicationId: z.string().optional(),
  disputedAmountRupees: z.number().min(0).default(0),
  disputedQty: z.number().min(0).optional(),
  description: z.string().min(5).max(3000),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
});

router.post(
  '/disputes',
  requirePermission('disputes.create'),
  validate(createDisputeSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const uid =
      req.body.complainantId && Types.ObjectId.isValid(req.body.complainantId)
        ? new Types.ObjectId(req.body.complainantId)
        : req.user!._id;
    const compUser = await User.findById(uid).select('fullName mobile').lean();
    if (!compUser) throw new AppError(404, 'Complainant user not found', 'USER_NOT_FOUND');

    const verified = await verifyDisputeAuthoritativeRecord({
      disputeKind: req.body.disputeKind,
      transactionRef: req.body.transactionRef,
      orderNumber: req.body.orderNumber,
      orderId: req.body.orderId,
      refundNumber: req.body.refundNumber,
      creditSystem: req.body.creditSystem,
      creditAccountId: req.body.creditAccountId,
      lenderApplicationId: req.body.lenderApplicationId,
      userId: uid,
    });

    const dispute = await SupportDispute.create({
      disputeRef: generateRef('DSP'),
      disputeKind: req.body.disputeKind,
      subType: req.body.subType,
      userType: req.body.userType,
      complainantId: uid,
      complainantName: compUser.fullName,
      complainantMobile: maskMobile(compUser.mobile),
      transactionRef: req.body.transactionRef,
      paymentId: verified.paymentId,
      paymentMethod: req.body.paymentMethod,
      refundId: verified.refundId,
      refundNumber: req.body.refundNumber,
      orderId: verified.orderId,
      orderNumber: verified.orderNumber,
      orderType: verified.orderType,
      orderedQty: verified.orderedQty,
      deliveredQty: verified.deliveredQty,
      disputedQty: req.body.disputedQty,
      creditSystem: req.body.creditSystem,
      creditAccountId: verified.creditAccountId,
      lenderApplicationId: verified.lenderApplicationId,
      lenderCode: verified.lenderCode,
      creditorName: verified.creditorName,
      dueDate: verified.dueDate,
      disputedAmountPaise: Math.round((req.body.disputedAmountRupees || 0) * 100),
      verifiedAmountPaise: verified.verifiedAmountPaise,
      requestedRefundPaise: verified.requestedRefundPaise,
      approvedRefundPaise: verified.approvedRefundPaise,
      processedRefundPaise: verified.processedRefundPaise,
      verifiedStatusSnapshot: verified.verifiedStatusSnapshot,
      verificationSummary: verified.verificationSummary,
      description: req.body.description,
      priority: req.body.priority,
      department:
        req.body.disputeKind === 'payment' || req.body.disputeKind === 'refund'
          ? 'Finance Support'
          : req.body.disputeKind === 'credit'
          ? 'Credit Support'
          : 'Dispute Resolution',
      status: 'under_investigation',
    });

    await recordSupportAudit({
      disputeId: dispute._id,
      disputeRef: dispute.disputeRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'DISPUTE_OPENED',
      newState: 'under_investigation',
      reason: verified.verificationSummary,
      ipAddress: req.ip,
    });

    return ok(res, { dispute }, 'Dispute recorded with authoritative ledger snapshot', 201);
  })
);

router.post(
  '/disputes/:id/propose-resolution',
  requirePermission('disputes.resolve'),
  validate(
    z.object({
      outcome: z.enum(DISPUTE_RESOLUTION_OUTCOMES),
      summary: z.string().min(5).max(1000),
      findings: z.string().min(3).max(1500).optional(),
      resolutionAmountRupees: z.number().min(0).optional(),
      linkedActionRef: z.string().max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid dispute id', 'INVALID_ID');
    const dispute = await SupportDispute.findById(id);
    if (!dispute) throw new AppError(404, 'Dispute not found', 'NOT_FOUND');

    const settings = await getOrCreateSupportSettings();
    const prev = dispute.status;
    dispute.findings = req.body.findings || dispute.findings;
    dispute.resolution = {
      outcome: req.body.outcome,
      summary: req.body.summary,
      resolutionAmountPaise:
        req.body.resolutionAmountRupees !== undefined ? Math.round(req.body.resolutionAmountRupees * 100) : undefined,
      linkedActionRef: req.body.linkedActionRef,
      proposedBy: req.user!._id,
      proposedByName: req.user?.fullName || 'Investigator',
      proposedAt: new Date(),
    };
    dispute.status = settings.requireApprovalForFinancialDisputes ? 'resolution_proposed' : 'resolved';
    if (dispute.status === 'resolved') dispute.resolution.resolvedAt = new Date();
    await dispute.save();

    await recordSupportAudit({
      disputeId: dispute._id,
      disputeRef: dispute.disputeRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'DISPUTE_RESOLUTION_PROPOSED',
      previousState: prev,
      newState: dispute.status,
      reason: `${req.body.outcome}: ${req.body.summary}`,
      ipAddress: req.ip,
    });

    return ok(res, { dispute }, 'Dispute resolution proposal recorded cleanly');
  })
);

router.post(
  '/disputes/:id/decision',
  requirePermission('disputes.approve'),
  validate(
    z.object({
      decision: z.enum(['approved', 'rejected']),
      rejectionReason: z.string().max(400).optional(),
      linkedActionRef: z.string().max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid dispute id', 'INVALID_ID');
    const dispute = await SupportDispute.findById(id);
    if (!dispute) throw new AppError(404, 'Dispute not found', 'NOT_FOUND');

    const settings = await getOrCreateSupportSettings();
    if (
      settings.preventSelfApprovalOnDisputes &&
      !isSuperAdminReq(req) &&
      dispute.resolution?.proposedBy &&
      String(dispute.resolution.proposedBy) === String(req.user!._id)
    ) {
      throw new AppError(403, 'Proposer cannot self-approve their own financial dispute resolution', 'SELF_APPROVAL_FORBIDDEN');
    }

    const prev = dispute.status;
    if (req.body.decision === 'approved') {
      dispute.status = 'resolved';
      dispute.resolution = {
        ...(dispute.resolution || { outcome: 'other', summary: 'Approved by authority' }),
        approvedBy: req.user!._id,
        approvedByName: req.user?.fullName || 'Approver',
        approvedAt: new Date(),
        resolvedAt: new Date(),
        linkedActionRef: req.body.linkedActionRef || dispute.resolution?.linkedActionRef,
      };
    } else {
      if (!req.body.rejectionReason?.trim()) {
        throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
      }
      dispute.status = 'rejected';
      if (dispute.resolution) dispute.resolution.rejectedReason = req.body.rejectionReason;
    }
    await dispute.save();

    await notificationService.dispatch({
      userId: dispute.complainantId,
      event: req.body.decision === 'approved' ? 'DISPUTE_RESOLVED' : 'DISPUTE_REJECTED',
      title: `Dispute ${dispute.disputeRef}: ${dispute.status.toUpperCase()}`,
      message:
        req.body.decision === 'approved'
          ? dispute.resolution?.summary || 'Your dispute has been resolved cleanly.'
          : req.body.rejectionReason || 'Your dispute claim was rejected after verification.',
    });

    await recordSupportAudit({
      disputeId: dispute._id,
      disputeRef: dispute.disputeRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: req.body.decision === 'approved' ? 'DISPUTE_APPROVED_RESOLVED' : 'DISPUTE_REJECTED',
      previousState: prev,
      newState: dispute.status,
      reason: req.body.rejectionReason || dispute.resolution?.summary,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_DISPUTE_UPDATED',
      aggregateType: 'SupportDispute',
      aggregateId: String(dispute._id),
      payload: { disputeRef: dispute.disputeRef, status: dispute.status },
    });

    return ok(res, { dispute }, `Dispute ${dispute.status}`);
  })
);

// 12. CATEGORIES, SLA, ESCALATIONS, REPORTS, EXPORTS, AUDIT LOGS & SETTINGS
router.get(
  '/categories',
  requirePermission('support.view'),
  asyncHandler(async (_req, res) => {
    await ensureDefaultTicketCategories();
    const items = await TicketCategoryConfig.find().sort({ code: 1 }).lean();
    return ok(res, { items });
  })
);

router.post(
  '/categories',
  requirePermission('support.manage_sla'),
  validate(
    z.object({
      code: z.string().min(2).max(40),
      name: z.string().min(2).max(100),
      nameHi: z.string().optional(),
      department: z.string().default('Customer Support'),
      defaultPriority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
      firstResponseTargetMins: z.number().int().min(5).default(120),
      resolutionTargetMins: z.number().int().min(15).default(1440),
    })
  ),
  asyncHandler(async (req, res) => {
    const code = req.body.code.toLowerCase().trim();
    const cat = await TicketCategoryConfig.findOneAndUpdate({ code }, { ...req.body, code }, { upsert: true, new: true });
    return ok(res, { category: cat }, 'Category saved cleanly', 201);
  })
);

router.get(
  '/sla',
  requirePermission('support.view'),
  asyncHandler(async (_req, res) => {
    const [settings, escalations] = await Promise.all([
      getOrCreateSupportSettings(),
      TicketEscalation.find().sort({ createdAt: -1 }).limit(60).lean(),
    ]);
    return ok(res, { settings, escalations });
  })
);

router.put(
  '/sla',
  requirePermission('support.manage_sla'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateSupportSettings();
    const allowed = [
      'priorityTargets',
      'businessHoursStart',
      'businessHoursEnd',
      'businessDays',
      'autoEscalateOnOverdue',
      'escalationTargetTeam',
      'reopenWindowDays',
      'maxAttachmentSizeMb',
      'requireApprovalForFinancialDisputes',
      'preventSelfApprovalOnDisputes',
    ] as const;
    for (const k of allowed) {
      if (req.body[k] !== undefined) (settings as any)[k] = req.body[k];
    }
    settings.updatedBy = req.user?._id;
    settings.updatedByName = req.user?.fullName || 'Admin';
    await settings.save();

    await recordSupportAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'SUPPORT_SLA_UPDATED',
      reason: 'Updated SLA & support governance settings',
      ipAddress: req.ip,
    });
    return ok(res, { settings }, 'SLA & Support settings updated');
  })
);

router.post(
  '/sla/run-escalations',
  requirePermission('support.manage_sla'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await runAutoSlaEscalations(req.user?.fullName || 'Admin SLA Trigger');
    return ok(res, result, 'SLA deadline check executed');
  })
);

router.get(
  '/reports',
  requirePermission('support.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.ticketType && req.query.ticketType !== 'all') q.ticketType = String(req.query.ticketType);
    if (req.query.priority && req.query.priority !== 'all') q.priority = String(req.query.priority);
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    if (req.query.department && req.query.department !== 'all') q.department = String(req.query.department);
    if (req.query.city) q.city = { $regex: String(req.query.city), $options: 'i' };
    if (req.query.pincode) q.pincode = String(req.query.pincode);

    const dq: Record<string, unknown> = {};
    if (req.query.disputeKind && req.query.disputeKind !== 'all') dq.disputeKind = String(req.query.disputeKind);

    const [tickets, disputes] = await Promise.all([
      SupportTicket.find(q).sort({ createdAt: -1 }).limit(300).lean(),
      SupportDispute.find(dq).sort({ createdAt: -1 }).limit(300).lean(),
    ]);

    const slaCompliantCount = tickets.filter(
      (t) => computeSlaState(t) === 'resolved_within_sla' || computeSlaState(t) === 'within_sla'
    ).length;

    return ok(res, {
      summary: {
        totalTickets: tickets.length,
        totalDisputes: disputes.length,
        slaCompliantRatePct: tickets.length ? Math.round((slaCompliantCount / tickets.length) * 100) : 100,
        reopenedCount: tickets.filter((t) => t.status === 'reopened').length,
      },
      tickets: tickets.slice(0, 100),
      disputes: disputes.slice(0, 100),
    });
  })
);

router.get(
  '/reports/export',
  requirePermission('support.export'),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase();
    const tickets = await SupportTicket.find().sort({ createdAt: -1 }).limit(400).lean();
    const headers = ['Ticket Number', 'Type', 'Category', 'Priority', 'Department', 'Status', 'Assignee', 'SLA State', 'Created At'];
    const rows = tickets.map((t) => [
      t.ticketNumber,
      t.ticketType || 'customer',
      t.category,
      normalizePriorityKey(t.priority),
      t.department || '-',
      t.status,
      t.assignedToName || 'Unassigned',
      computeSlaState(t),
      t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 19) : '-',
    ]);

    if (format === 'xlsx') {
      const buf = buildXlsxBuffer({
        title: 'RasahanHub Support & Dispute Report',
        summaryRows: [['Total Exported Tickets', tickets.length]],
        headers,
        rows,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="support-dispute-report.xlsx"');
      return res.status(200).send(buf);
    }

    if (format === 'pdf') {
      const buf = buildPdfBuffer({
        title: 'Support & Dispute Management Report',
        category: 'SUPPORT_ANALYTICS',
        dateRangeLabel: 'All Recorded Tickets',
        appliedFiltersLabel: 'Live DB Export',
        generatedAt: new Date().toISOString(),
        summaryItems: [['Total Tickets', tickets.length]],
        headers,
        rows,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="support-dispute-report.pdf"');
      return res.status(200).send(buf);
    }

    const buf = buildCsvBuffer(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="support-dispute-report.csv"');
    return res.status(200).send(buf);
  })
);

router.get(
  '/audit-logs',
  requirePermission('support.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.ref) {
      const s = String(req.query.ref).trim().toUpperCase();
      q.$or = [{ ticketNumber: s }, { disputeRef: s }];
    }
    const [items, total] = await Promise.all([
      SupportAuditLog.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      SupportAuditLog.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/contact-enquiries',
  requirePermission('support.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    const items = await ContactEnquiry.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { items });
  })
);

router.patch(
  '/contact-enquiries/:id',
  requirePermission('support.reply'),
  validate(
    z.object({
      status: z.enum(['new', 'in_review', 'responded', 'closed']),
      adminNotes: z.string().trim().max(1000).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await ContactEnquiry.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status: req.body.status,
          ...(req.body.adminNotes !== undefined ? { adminNotes: req.body.adminNotes } : {}),
          respondedBy: req.user!._id,
          respondedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!updated) throw new AppError(404, 'Contact enquiry not found', 'NOT_FOUND');
    return ok(res, updated, 'Contact enquiry updated');
  })
);

export default router;
