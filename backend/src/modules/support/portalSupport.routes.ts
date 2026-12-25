import fs from 'fs';
import { Router } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { SupportTicket } from '../../models/Platform.js';
import {
  DISPUTE_KINDS,
  SupportDispute,
  TicketAttachment,
  TicketMessage,
} from '../../models/SupportDisputeManagement.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import {
  computeSlaDeadlines,
  getOrCreateSupportSettings,
  recordSupportAudit,
  resolvePrivateSupportPath,
  savePrivateSupportAttachment,
  serializeTicketForPortal,
  verifyDisputeAuthoritativeRecord,
} from '../../services/supportDisputeService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

router.use(authenticate);

function inferTicketType(activeRole?: string) {
  if (activeRole === 'retail_shopkeeper') return 'retailer' as const;
  if (activeRole === 'wholesaler') return 'wholesaler' as const;
  return 'customer' as const;
}

function inferPortalSource(activeRole?: string) {
  if (activeRole === 'retail_shopkeeper') return 'retailer' as const;
  if (activeRole === 'wholesaler') return 'wholesaler' as const;
  if (activeRole === 'business_buyer') return 'business_buyer' as const;
  return 'customer' as const;
}

// 1. PORTAL USER TICKETS LIST (Strictly creator-scoped & stripped of internal notes)
router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tickets = await SupportTicket.find({ userId: req.user!._id }).sort({ createdAt: -1 }).lean();
    const tIds = tickets.map((t) => t._id);
    const [msgs, atts] = tIds.length
      ? await Promise.all([
          TicketMessage.find({ ticketId: { $in: tIds }, isInternal: false }).sort({ createdAt: 1 }).lean(),
          TicketAttachment.find({ ticketId: { $in: tIds }, isInternalOnly: false }).sort({ createdAt: -1 }).lean(),
        ])
      : [[], []];

    const sanitized = tickets.map((t) =>
      serializeTicketForPortal(
        t,
        msgs.filter((m) => String(m.ticketId) === String(t._id)),
        atts.filter((a) => String(a.ticketId) === String(t._id))
      )
    );
    return ok(res, sanitized);
  })
);

// 2. PORTAL TICKET DETAIL (Strict Ownership Check + Strips Internal Notes)
router.get(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (id === 'disputes') return res.status(404).end();
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');

    const ticket = await SupportTicket.findById(id).lean();
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'You are not authorized to access another user ticket', 'TICKET_ACCESS_DENIED');
    }

    const [msgs, atts] = await Promise.all([
      TicketMessage.find({ ticketId: ticket._id, isInternal: false }).sort({ createdAt: 1 }).lean(),
      TicketAttachment.find({ ticketId: ticket._id, isInternalOnly: false }).sort({ createdAt: -1 }).lean(),
    ]);
    return ok(res, serializeTicketForPortal(ticket, msgs, atts));
  })
);

// 3. CREATE TICKET FROM CUSTOMER / RETAILER / WHOLESALER / BUSINESS BUYER PORTALS
const createPortalTicketSchema = z.object({
  category: z
    .enum([
      'order',
      'payment',
      'credit',
      'lending',
      'seller',
      'other',
      'order_issue',
      'payment_issue',
      'refund_issue',
      'delivery_issue',
      'product_quality',
      'missing_products',
      'damaged_products',
      'account_issue',
      'wallet_issue',
      'credit_issue',
      'registration_login',
      'product_listing',
      'inventory',
      'commission',
      'payout',
      'technical',
    ])
    .default('other'),
  subject: z.string().min(3).max(200),
  description: z.string().min(5).max(2500),
  orderId: z.string().optional(),
  relatedOrderNumber: z.string().optional(),
  preferredContactMethod: z.enum(['in_app', 'email', 'sms', 'phone']).default('in_app'),
  city: z.string().max(80).optional(),
  pincode: z.string().max(12).optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical', 'urgent']).optional(),
  attachments: z.array(z.string()).max(5).optional(),
});

router.post(
  '/',
  validate(createPortalTicketSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateSupportSettings();
    // Server policy: prevent non-admin portal users from arbitrarily forcing critical unless category is payment/refund
    let effectivePriority = req.body.priority || 'medium';
    if (effectivePriority === 'critical' || effectivePriority === 'urgent') {
      effectivePriority = ['payment', 'payment_issue', 'refund_issue'].includes(req.body.category) ? 'high' : 'medium';
    }
    const { firstResponseDeadline, slaDeadline } = computeSlaDeadlines(settings, effectivePriority);
    const department =
      req.body.category.includes('payment') || req.body.category.includes('refund') || req.body.category === 'payout'
        ? 'Payment Support'
        : req.body.category.includes('credit') || req.body.category === 'lending'
        ? 'Credit Support'
        : req.user!.activeRole === 'retail_shopkeeper'
        ? 'Retailer Support'
        : req.user!.activeRole === 'wholesaler'
        ? 'Wholesaler Support'
        : 'Customer Support';

    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: req.user!._id,
      ticketType: inferTicketType(req.user!.activeRole),
      portalSource: inferPortalSource(req.user!.activeRole),
      category: req.body.category,
      subject: req.body.subject,
      description: req.body.description,
      orderId: req.body.orderId && Types.ObjectId.isValid(req.body.orderId) ? req.body.orderId : undefined,
      relatedOrderNumber: req.body.relatedOrderNumber,
      preferredContactMethod: req.body.preferredContactMethod,
      city: req.body.city,
      pincode: req.body.pincode,
      priority: effectivePriority,
      department,
      attachments: req.body.attachments || [],
      firstResponseDeadline,
      slaDeadline,
      slaStatus: 'within_sla',
      conversationHistory: [
        {
          senderId: req.user!._id,
          senderName: req.user!.fullName,
          senderRole: req.user!.activeRole,
          message: req.body.description,
          isInternal: false,
          createdAt: new Date(),
        },
      ],
      statusHistory: [
        {
          newStatus: 'open',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          notes: `Submitted via ${inferPortalSource(req.user!.activeRole)} portal`,
          timestamp: new Date(),
        },
      ],
    });

    await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      isInternal: false,
      body: req.body.description,
      deliveryStatus: 'recorded',
    });

    await notificationService.dispatch({
      userId: req.user!._id,
      event: 'SUPPORT_TICKET_CREATED',
      title: `Support Ticket Registered: ${ticket.ticketNumber}`,
      message: `${ticket.subject} has been queued with ${department}.`,
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      action: 'PORTAL_TICKET_CREATED',
      newState: 'open',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_CREATED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, ticketType: ticket.ticketType },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
    });

    return ok(res, serializeTicketForPortal(ticket.toObject()), 'Support ticket created', 201);
  })
);

// 4. PORTAL PUBLIC REPLY / FOLLOW-UP
router.post(
  '/:id/reply',
  validate(z.object({ message: z.string().min(2).max(2000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized ticket reply attempt', 'TICKET_ACCESS_DENIED');
    }

    const prevStatus = ticket.status;
    ticket.description = `${ticket.description}\n\n[Customer Follow-up]: ${req.body.message}`;
    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      message: req.body.message,
      isInternal: false,
      createdAt: new Date(),
    });

    if (ticket.status === 'closed' || ticket.status === 'resolved') {
      const settings = await getOrCreateSupportSettings();
      const closedTime = (ticket.closedAt || ticket.resolvedAt || ticket.updatedAt || new Date()).getTime();
      const reopenWindowMs = (settings.reopenWindowDays || 7) * 86400000;
      if (Date.now() - closedTime > reopenWindowMs) {
        throw new AppError(400, 'Ticket reopen window has expired. Please open a new ticket.', 'REOPEN_WINDOW_EXPIRED');
      }
      ticket.status = 'reopened';
      ticket.statusHistory = ticket.statusHistory || [];
      ticket.statusHistory.push({
        previousStatus: prevStatus,
        newStatus: 'reopened',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.user!.activeRole,
        notes: 'Reopened via user follow-up reply',
        timestamp: new Date(),
      });
    } else if (ticket.status === 'waiting_for_customer') {
      ticket.status = 'in_progress';
    }
    await ticket.save();

    await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      isInternal: false,
      body: req.body.message,
      deliveryStatus: 'recorded',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      action: 'PORTAL_USER_REPLIED',
      previousState: prevStatus,
      newState: ticket.status,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_TICKET_REPLIED',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(req.user!._id)],
    });
    await publishDomainEvent({
      eventType: 'support:ticket_updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, status: ticket.status },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(req.user!._id)],
    });

    return ok(res, serializeTicketForPortal(ticket.toObject()), 'Follow-up added to ticket');
  })
);

// 4B. SUPPORT TICKET RESOLUTION HISTORY, ELIGIBLE REOPEN & POST-RESOLUTION FEEDBACK
router.get(
  '/:id/history',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id).lean();
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized ticket history access', 'TICKET_ACCESS_DENIED');
    }
    return ok(res, {
      ticketId: String(ticket._id),
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
      assignedToName: ticket.assignedToName,
      assignedTeam: ticket.assignedTeam || ticket.department,
      expectedResolutionAt: ticket.expectedResolutionAt || null,
      resolutionNotes: ticket.resolutionNotes || null,
      customerFeedback: ticket.customerFeedback || null,
      statusHistory: ticket.statusHistory || [],
    });
  })
);

router.post(
  '/:id/reopen',
  validate(z.object({ reason: z.string().trim().min(5).max(500) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized ticket reopen attempt', 'TICKET_ACCESS_DENIED');
    }
    if (!['resolved', 'closed', 'rejected'].includes(ticket.status)) {
      throw new AppError(400, 'Only resolved, closed, or rejected tickets can be reopened', 'REOPEN_NOT_ELIGIBLE');
    }

    const settings = await getOrCreateSupportSettings();
    const closedTime = (ticket.closedAt || ticket.resolvedAt || ticket.updatedAt || new Date()).getTime();
    const reopenWindowMs = (settings.reopenWindowDays || 7) * 86400000;
    if (Date.now() - closedTime > reopenWindowMs) {
      throw new AppError(400, 'Ticket reopen window has expired. Please create a new ticket.', 'REOPEN_WINDOW_EXPIRED');
    }

    const prevStatus = ticket.status;
    ticket.status = 'reopened';
    ticket.statusHistory = ticket.statusHistory || [];
    ticket.statusHistory.push({
      previousStatus: prevStatus,
      newStatus: 'reopened',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      notes: req.body.reason,
      timestamp: new Date(),
    });
    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      message: `[Reopen Request]: ${req.body.reason}`,
      isInternal: false,
      createdAt: new Date(),
    });
    await ticket.save();

    await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      isInternal: false,
      body: `[Reopen Request]: ${req.body.reason}`,
      deliveryStatus: 'recorded',
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      action: 'PORTAL_TICKET_REOPENED',
      previousState: prevStatus,
      newState: 'reopened',
      reason: req.body.reason,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'support:ticket_updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { ticketNumber: ticket.ticketNumber, status: 'reopened' },
      targetRoles: ['super_admin', 'admin', 'customer_support'],
      targetUserIds: [String(req.user!._id)],
    });

    return ok(res, serializeTicketForPortal(ticket.toObject()), 'Ticket reopened successfully');
  })
);

router.post(
  '/:id/feedback',
  validate(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id);
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized feedback submission', 'TICKET_ACCESS_DENIED');
    }
    if (!['resolved', 'closed'].includes(ticket.status)) {
      throw new AppError(400, 'Feedback can only be submitted after resolution', 'NOT_RESOLVED');
    }
    ticket.customerFeedback = {
      rating: req.body.rating,
      comment: req.body.comment,
      submittedAt: new Date(),
    };
    await ticket.save();

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      action: 'CUSTOMER_FEEDBACK_SUBMITTED',
      newState: `${req.body.rating}/5`,
      reason: req.body.comment,
      ipAddress: req.ip,
    });

    return ok(res, serializeTicketForPortal(ticket.toObject()), 'Resolution feedback submitted');
  })
);

// 5. PORTAL PRIVATE ATTACHMENT UPLOAD & OWNERSHIP-PROTECTED DOWNLOAD
router.post(
  '/:id/attachments',
  upload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid ticket id', 'INVALID_ID');
    const ticket = await SupportTicket.findById(id).lean();
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    if (String(ticket.userId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized attachment upload attempt', 'TICKET_ACCESS_DENIED');
    }
    if (!req.file) throw new AppError(400, 'File is required', 'FILE_REQUIRED');

    const att = await savePrivateSupportAttachment({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalName: req.file.originalname,
      ownerUserId: req.user!._id,
      uploadedBy: req.user!._id,
      uploadedByName: req.user!.fullName,
      uploadedByRole: req.user!.activeRole,
      ticketId: ticket._id,
      isInternalOnly: false,
    });

    return ok(res, { attachment: att }, 'Attachment uploaded securely', 201);
  })
);

router.get(
  '/attachments/:attId/download',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const attId = String(req.params.attId || '');
    if (!Types.ObjectId.isValid(attId)) throw new AppError(400, 'Invalid attachment id', 'INVALID_ID');
    const att = await TicketAttachment.findById(attId).lean();
    if (!att) throw new AppError(404, 'Attachment not found', 'NOT_FOUND');
    if (att.isInternalOnly || String(att.ownerUserId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized attachment access', 'ATTACHMENT_ACCESS_DENIED');
    }
    const filePath = resolvePrivateSupportPath(att.fileKey);
    if (!fs.existsSync(filePath)) throw new AppError(404, 'Attachment file missing', 'FILE_MISSING');

    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${att.originalName}"`);
    return res.status(200).send(fs.readFileSync(filePath));
  })
);

// 6. PORTAL USER DISPUTES (PAYMENT, ISOLATED CREDIT SYSTEMS A/B/C, ORDER, REFUND)
router.get(
  '/disputes/my',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const items = await SupportDispute.find({ complainantId: req.user!._id }).sort({ createdAt: -1 }).lean();
    return ok(res, { items });
  })
);

router.post(
  '/disputes',
  validate(
    z.object({
      disputeKind: z.enum(DISPUTE_KINDS),
      subType: z.string().min(2).max(100),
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
      description: z.string().min(5).max(2500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.body.transactionRef) {
      const dup = await SupportDispute.findOne({
        complainantId: req.user!._id,
        disputeKind: req.body.disputeKind,
        transactionRef: req.body.transactionRef,
        status: { $nin: ['resolved', 'rejected', 'closed'] },
      }).lean();
      if (dup) {
        throw new AppError(409, `An active ${req.body.disputeKind} dispute (${dup.disputeRef}) already exists for this reference.`, 'DUPLICATE_DISPUTE');
      }
    }

    const verified = await verifyDisputeAuthoritativeRecord({
      disputeKind: req.body.disputeKind,
      transactionRef: req.body.transactionRef,
      orderNumber: req.body.orderNumber,
      orderId: req.body.orderId,
      refundNumber: req.body.refundNumber,
      creditSystem: req.body.creditSystem,
      creditAccountId: req.body.creditAccountId,
      lenderApplicationId: req.body.lenderApplicationId,
      userId: req.user!._id,
    });

    const dispute = await SupportDispute.create({
      disputeRef: generateRef('DSP'),
      disputeKind: req.body.disputeKind,
      subType: req.body.subType,
      userType: inferPortalSource(req.user!.activeRole),
      complainantId: req.user!._id,
      complainantName: req.user!.fullName,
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
      priority: req.body.disputeKind === 'payment' || req.body.disputeKind === 'refund' ? 'high' : 'medium',
      department:
        req.body.disputeKind === 'payment' || req.body.disputeKind === 'refund'
          ? 'Finance Support'
          : req.body.disputeKind === 'credit'
          ? 'Credit Support'
          : 'Dispute Resolution',
      status: 'new',
    });

    await recordSupportAudit({
      disputeId: dispute._id,
      disputeRef: dispute.disputeRef,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      action: 'PORTAL_DISPUTE_SUBMITTED',
      newState: 'new',
      reason: verified.verificationSummary,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'SUPPORT_DISPUTE_UPDATED',
      aggregateType: 'SupportDispute',
      aggregateId: String(dispute._id),
      payload: { disputeRef: dispute.disputeRef, disputeKind: dispute.disputeKind },
      targetRoles: ['super_admin', 'admin', 'customer_support', 'finance_staff'],
    });

    return ok(res, { dispute }, 'Dispute submitted for authoritative verification', 201);
  })
);

router.post(
  '/disputes/:id/evidence',
  validate(z.object({ note: z.string().min(3).max(1000) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid dispute id', 'INVALID_ID');
    const dispute = await SupportDispute.findById(id);
    if (!dispute) throw new AppError(404, 'Dispute not found', 'NOT_FOUND');
    if (String(dispute.complainantId) !== String(req.user!._id)) {
      throw new AppError(403, 'Unauthorized dispute evidence submission', 'DISPUTE_ACCESS_DENIED');
    }

    dispute.evidenceNotes.push({
      note: req.body.note,
      attachmentIds: [],
      submittedBy: req.user!._id,
      submittedByName: req.user!.fullName,
      createdAt: new Date(),
    });
    await dispute.save();

    await recordSupportAudit({
      disputeId: dispute._id,
      disputeRef: dispute.disputeRef,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      action: 'DISPUTE_EVIDENCE_ADDED',
      ipAddress: req.ip,
    });

    return ok(res, { dispute }, 'Additional evidence submitted');
  })
);

export default router;
