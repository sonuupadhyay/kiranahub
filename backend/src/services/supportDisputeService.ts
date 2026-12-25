import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Types } from 'mongoose';
import {
  ISupportTicket,
  SupportTicket,
} from '../models/Platform.js';
import {
  SupportAuditLog,
  SupportDispute,
  SupportSLASettings,
  TicketAttachment,
  TicketCategoryConfig,
  TicketEscalation,
  TicketMessage,
} from '../models/SupportDisputeManagement.js';
import {
  LenderApplication,
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
} from '../models/Finance.js';
import { B2BDispute, Order, OrderDispute, PurchaseOrder } from '../models/Orders.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';

const PRIVATE_SUPPORT_DIR = path.resolve(process.cwd(), 'private_support');

const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

export function hasValidMagicBytes(buf: Buffer, mime: string): boolean {
  if (!buf || buf.length < 4) return false;
  if (mime === 'application/pdf') return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mime === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function resolvePrivateSupportPath(fileKey: string): string {
  const clean = path.basename(fileKey).replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean || clean !== fileKey) {
    throw new AppError(400, 'Invalid attachment key', 'INVALID_ATTACHMENT_KEY');
  }
  return path.join(PRIVATE_SUPPORT_DIR, clean);
}

export async function savePrivateSupportAttachment(params: {
  buffer: Buffer;
  mimetype: string;
  originalName: string;
  ownerUserId: Types.ObjectId | string;
  uploadedBy: Types.ObjectId | string;
  uploadedByName: string;
  uploadedByRole: string;
  ticketId?: Types.ObjectId | string;
  disputeId?: Types.ObjectId | string;
  isInternalOnly?: boolean;
}) {
  const settings = await getOrCreateSupportSettings();
  const maxBytes = (settings.maxAttachmentSizeMb || 5) * 1024 * 1024;
  if (params.buffer.length > maxBytes) {
    throw new AppError(400, `Attachment exceeds ${settings.maxAttachmentSizeMb}MB size limit`, 'FILE_TOO_LARGE');
  }
  const ext = ALLOWED_MIME_EXT[params.mimetype];
  if (!ext) {
    throw new AppError(400, 'Unsupported file format. Only PDF, JPG, PNG, and WebP are permitted.', 'INVALID_MIME');
  }
  if (!hasValidMagicBytes(params.buffer, params.mimetype)) {
    throw new AppError(400, 'Uploaded file content does not match declared MIME signature', 'INVALID_FILE_SIGNATURE');
  }

  fs.mkdirSync(PRIVATE_SUPPORT_DIR, { recursive: true });
  const fileKey = `sup_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(PRIVATE_SUPPORT_DIR, fileKey), params.buffer);

  const safeOrig = path.basename(params.originalName || `evidence${ext}`).replace(/[^a-zA-Z0-9._ -]/g, '_');
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

  return TicketAttachment.create({
    attachmentRef: generateRef('ATT'),
    ticketId: params.ticketId ? new Types.ObjectId(String(params.ticketId)) : undefined,
    disputeId: params.disputeId ? new Types.ObjectId(String(params.disputeId)) : undefined,
    ownerUserId: new Types.ObjectId(String(params.ownerUserId)),
    uploadedBy: new Types.ObjectId(String(params.uploadedBy)),
    uploadedByName: params.uploadedByName || 'User',
    uploadedByRole: params.uploadedByRole || 'customer',
    isInternalOnly: Boolean(params.isInternalOnly),
    fileKey,
    originalName: safeOrig,
    mimeType: params.mimetype,
    sizeBytes: params.buffer.length,
    sha256,
  });
}

export async function getOrCreateSupportSettings() {
  let s = await SupportSLASettings.findOne({ key: 'default' });
  if (!s) {
    try {
      s = await SupportSLASettings.create({ key: 'default' });
    } catch {
      s = await SupportSLASettings.findOne({ key: 'default' });
    }
  }
  return s!;
}

export async function ensureDefaultTicketCategories() {
  const existing = await TicketCategoryConfig.countDocuments();
  if (existing > 0) return;
  await TicketCategoryConfig.insertMany([
    { code: 'account_issue', name: 'Account & Registration', nameHi: 'खाता और पंजीकरण', department: 'Customer Support', defaultPriority: 'medium', firstResponseTargetMins: 120, resolutionTargetMins: 1440 },
    { code: 'order_issue', name: 'Order Issues', nameHi: 'ऑर्डर समस्याएं', department: 'Customer Support', defaultPriority: 'medium', firstResponseTargetMins: 90, resolutionTargetMins: 1440 },
    { code: 'delivery_issue', name: 'Delivery & Dispatch', nameHi: 'डिलीवरी और डिस्पैच', department: 'Retailer Support', defaultPriority: 'high', firstResponseTargetMins: 60, resolutionTargetMins: 720 },
    { code: 'payment_issue', name: 'Payment Discrepancy', nameHi: 'भुगतान विवाद', department: 'Payment Support', defaultPriority: 'high', firstResponseTargetMins: 45, resolutionTargetMins: 480 },
    { code: 'refund_issue', name: 'Refund Delays & Disputes', nameHi: 'रिफंड विवाद', department: 'Finance Support', defaultPriority: 'high', firstResponseTargetMins: 60, resolutionTargetMins: 720 },
    { code: 'credit_issue', name: 'Credit & Khata', nameHi: 'क्रेडिट व खाता', department: 'Credit Support', defaultPriority: 'high', firstResponseTargetMins: 60, resolutionTargetMins: 720 },
    { code: 'commission', name: 'Commission & Payouts', nameHi: 'कमीशन व पेआउट', department: 'Finance Support', defaultPriority: 'high', firstResponseTargetMins: 90, resolutionTargetMins: 1440 },
    { code: 'technical', name: 'Technical & API', nameHi: 'तकनीकी सहायता', department: 'Technical Support', defaultPriority: 'medium', firstResponseTargetMins: 120, resolutionTargetMins: 1440 },
    { code: 'other', name: 'General Support', nameHi: 'सामान्य सहायता', department: 'Customer Support', defaultPriority: 'low', firstResponseTargetMins: 240, resolutionTargetMins: 2880 },
  ]);
}

const VALID_TICKET_TRANSITIONS: Record<string, Set<string>> = {
  new: new Set(['open', 'under_review', 'assigned', 'in_progress', 'escalated', 'rejected']),
  open: new Set(['under_review', 'assigned', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'rejected']),
  pending: new Set(['open', 'under_review', 'assigned', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'rejected']),
  under_review: new Set(['assigned', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'rejected']),
  assigned: new Set(['under_review', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'open']),
  in_progress: new Set(['waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'assigned']),
  waiting_for_customer: new Set(['in_progress', 'waiting_for_retailer', 'waiting_for_internal', 'escalated', 'resolved', 'closed']),
  waiting_for_retailer: new Set(['in_progress', 'waiting_for_customer', 'waiting_for_internal', 'escalated', 'resolved', 'closed']),
  waiting_for_internal: new Set(['in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'escalated', 'resolved']),
  escalated: new Set(['assigned', 'in_progress', 'waiting_for_customer', 'waiting_for_retailer', 'waiting_for_internal', 'resolved', 'rejected']),
  resolved: new Set(['closed', 'reopened']),
  rejected: new Set(['closed', 'reopened']),
  closed: new Set(['reopened']),
  reopened: new Set(['open', 'under_review', 'assigned', 'in_progress', 'escalated', 'resolved']),
};

export function assertValidTicketTransition(currentStatus: string, nextStatus: string) {
  if (currentStatus === nextStatus) return;
  const allowed = VALID_TICKET_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.has(nextStatus)) {
    throw new AppError(
      400,
      `Invalid ticket status transition from "${currentStatus}" to "${nextStatus}"`,
      'INVALID_STATUS_TRANSITION'
    );
  }
}

export function normalizePriorityKey(p?: string): 'low' | 'medium' | 'high' | 'critical' {
  if (p === 'urgent' || p === 'critical') return 'critical';
  if (p === 'high') return 'high';
  if (p === 'low') return 'low';
  return 'medium';
}

export function computeSlaDeadlines(
  settings: Awaited<ReturnType<typeof getOrCreateSupportSettings>>,
  priority?: string,
  fromDate = new Date()
) {
  const key = normalizePriorityKey(priority);
  const targets = settings.priorityTargets[key] || settings.priorityTargets.medium;
  return {
    firstResponseDeadline: new Date(fromDate.getTime() + targets.firstResponseMins * 60000),
    slaDeadline: new Date(fromDate.getTime() + targets.resolutionMins * 60000),
  };
}

export function computeSlaState(ticket: {
  status: string;
  slaDeadline?: Date | string;
  resolvedAt?: Date | string;
}): 'within_sla' | 'approaching_deadline' | 'overdue' | 'resolved_within_sla' | 'resolved_outside_sla' {
  if (!ticket.slaDeadline) return 'within_sla';
  const deadline = new Date(ticket.slaDeadline).getTime();
  if (['resolved', 'closed', 'rejected'].includes(ticket.status)) {
    const resTime = ticket.resolvedAt ? new Date(ticket.resolvedAt).getTime() : Date.now();
    return resTime <= deadline ? 'resolved_within_sla' : 'resolved_outside_sla';
  }
  const remaining = deadline - Date.now();
  if (remaining < 0) return 'overdue';
  if (remaining <= 2 * 3600000) return 'approaching_deadline';
  return 'within_sla';
}

export async function recordSupportAudit(params: {
  ticketId?: Types.ObjectId | string;
  ticketNumber?: string;
  disputeId?: Types.ObjectId | string;
  disputeRef?: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  actorRole?: string;
  action: string;
  previousState?: string;
  newState?: string;
  reason?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}) {
  await SupportAuditLog.create({
    auditRef: generateRef('SAUD'),
    ticketId: params.ticketId ? new Types.ObjectId(String(params.ticketId)) : undefined,
    ticketNumber: params.ticketNumber,
    disputeId: params.disputeId ? new Types.ObjectId(String(params.disputeId)) : undefined,
    disputeRef: params.disputeRef,
    actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    actorName: params.actorName || 'System',
    actorRole: params.actorRole,
    action: params.action,
    previousState: params.previousState,
    newState: params.newState,
    reason: params.reason,
    ipAddress: params.ipAddress,
    metadata: params.metadata,
  });
}

// Strict portal sanitizer: NEVER expose internal notes or private staff metadata to portals
export function serializeTicketForPortal(
  ticket: Record<string, any>,
  messages: Array<Record<string, any>> = [],
  attachments: Array<Record<string, any>> = []
) {
  const { internalNotes: _hidden, ...rest } = ticket;
  const safeConversation = (ticket.conversationHistory || []).filter((c: { isInternal?: boolean }) => !c.isInternal);
  const safeMessages = messages.filter((m) => !m.isInternal);
  const safeAttachments = attachments.filter((a) => !a.isInternalOnly);
  return {
    ...rest,
    conversationHistory: safeConversation,
    messages: safeMessages,
    attachmentsMeta: safeAttachments,
  };
}

export async function verifyDisputeAuthoritativeRecord(params: {
  disputeKind: 'payment' | 'credit' | 'order' | 'refund';
  transactionRef?: string;
  orderNumber?: string;
  orderId?: string;
  refundNumber?: string;
  creditSystem?: 'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender';
  creditAccountId?: string;
  lenderApplicationId?: string;
  userId: Types.ObjectId;
}) {
  let paymentId: Types.ObjectId | undefined;
  let refundId: Types.ObjectId | undefined;
  let orderId: Types.ObjectId | undefined;
  let orderNumber = params.orderNumber;
  let orderType: 'b2c' | 'b2b' | undefined;
  let verifiedAmountPaise: number | undefined;
  let requestedRefundPaise: number | undefined;
  let approvedRefundPaise: number | undefined;
  let processedRefundPaise: number | undefined;
  let verifiedStatusSnapshot = 'UNVERIFIED_REFERENCE';
  let verificationSummary = 'No matching backend financial/order record located for the provided reference.';
  let orderedQty: number | undefined;
  let deliveredQty: number | undefined;
  let creditAccountId: Types.ObjectId | undefined;
  let lenderApplicationId: Types.ObjectId | undefined;
  let lenderCode: string | undefined;
  let creditorName: string | undefined;
  let dueDate: Date | undefined;

  if (params.disputeKind === 'payment' && params.transactionRef) {
    const pay = await Payment.findOne({ paymentRef: params.transactionRef.trim() }).lean();
    if (pay) {
      paymentId = pay._id as Types.ObjectId;
      orderId = pay.orderId;
      verifiedAmountPaise = pay.amountPaise;
      verifiedStatusSnapshot = `PAYMENT_${String(pay.status).toUpperCase()}`;
      verificationSummary = `Authoritative Payment ${pay.paymentRef}: mode=${pay.mode}, amount=₹${(pay.amountPaise / 100).toFixed(2)}, status=${pay.status}, webhookVerified=${pay.webhookVerified}`;
    }
  } else if (params.disputeKind === 'refund') {
    const refQuery: Record<string, unknown> = {};
    if (params.refundNumber) refQuery.refundRef = params.refundNumber.trim();
    else if (params.transactionRef) refQuery.originalTransactionRef = params.transactionRef.trim();
    const rf = Object.keys(refQuery).length > 0 ? await Refund.findOne(refQuery).lean() : null;
    if (rf) {
      refundId = rf._id as Types.ObjectId;
      paymentId = rf.paymentId;
      orderId = rf.orderId;
      requestedRefundPaise = rf.amountPaise;
      verifiedAmountPaise = rf.amountPaise;
      approvedRefundPaise = ['approved', 'initiated', 'processed', 'confirmed'].includes(rf.status) ? rf.amountPaise : 0;
      processedRefundPaise = ['processed', 'confirmed'].includes(rf.status) ? rf.amountPaise : 0;
      verifiedStatusSnapshot = `REFUND_${String(rf.status).toUpperCase()}`;
      verificationSummary = `Authoritative Refund ${rf.refundRef}: status=${rf.status}, amount=₹${(rf.amountPaise / 100).toFixed(2)}, gatewayRefundId=${rf.gatewayRefundId || 'none'}`;
    }
  } else if (params.disputeKind === 'order') {
    const b2c = params.orderId && Types.ObjectId.isValid(params.orderId)
      ? await Order.findById(params.orderId).lean()
      : params.orderNumber
      ? await Order.findOne({ orderNumber: params.orderNumber.trim() }).lean()
      : null;
    if (b2c) {
      orderId = b2c._id as Types.ObjectId;
      orderNumber = b2c.orderNumber;
      orderType = 'b2c';
      verifiedAmountPaise = b2c.totalPaise;
      orderedQty = (b2c.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
      deliveredQty = b2c.status === 'delivered' ? orderedQty : 0;
      verifiedStatusSnapshot = `B2C_ORDER_${String(b2c.status).toUpperCase()}`;
      verificationSummary = `Authoritative B2C Order ${b2c.orderNumber}: status=${b2c.status}, payment=${b2c.paymentStatus}, itemsQty=${orderedQty}, total=₹${(b2c.totalPaise / 100).toFixed(2)}`;
    } else if (params.orderNumber || (params.orderId && Types.ObjectId.isValid(params.orderId))) {
      const po = params.orderId && Types.ObjectId.isValid(params.orderId)
        ? await PurchaseOrder.findById(params.orderId).lean()
        : await PurchaseOrder.findOne({ poNumber: params.orderNumber?.trim() }).lean();
      if (po) {
        orderId = po._id as Types.ObjectId;
        orderNumber = po.poNumber;
        orderType = 'b2b';
        verifiedAmountPaise = po.totalPaise;
        orderedQty = (po.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
        deliveredQty = po.status === 'converted_to_order' ? orderedQty : 0;
        verifiedStatusSnapshot = `B2B_PO_${String(po.status).toUpperCase()}`;
        verificationSummary = `Authoritative B2B PO ${po.poNumber}: status=${po.status}, ordered=${orderedQty}, received=${deliveredQty}, total=₹${(po.totalPaise / 100).toFixed(2)}`;
      }
    }
  } else if (params.disputeKind === 'credit') {
    if (params.creditSystem === 'customer_retailer') {
      const acc = params.creditAccountId && Types.ObjectId.isValid(params.creditAccountId)
        ? await ShopkeeperCreditAccount.findById(params.creditAccountId).populate('shopId', 'name').lean()
        : await ShopkeeperCreditAccount.findOne({ customerId: params.userId }).populate('shopId', 'name').lean();
      if (acc) {
        creditAccountId = acc._id as Types.ObjectId;
        verifiedAmountPaise = acc.outstandingPaise;
        dueDate = acc.nextDueDate;
        creditorName = (acc.shopId as { name?: string } | null)?.name || 'Retailer Shop';
        verifiedStatusSnapshot = `KHATA_${String(acc.status).toUpperCase()}`;
        verificationSummary = `System A (Customer-Retailer Khata): limit=₹${(acc.creditLimitPaise / 100).toFixed(2)}, outstanding=₹${(acc.outstandingPaise / 100).toFixed(2)}, status=${acc.status}`;
      }
    } else if (params.creditSystem === 'retailer_wholesaler') {
      const acc = params.creditAccountId && Types.ObjectId.isValid(params.creditAccountId)
        ? await SupplierCreditAccount.findById(params.creditAccountId).populate('wholesalerId', 'companyName').lean()
        : await SupplierCreditAccount.findOne({ buyerId: params.userId }).populate('wholesalerId', 'companyName').lean();
      if (acc) {
        creditAccountId = acc._id as Types.ObjectId;
        verifiedAmountPaise = acc.outstandingPaise;
        dueDate = acc.nextDueDate;
        creditorName = (acc.wholesalerId as { companyName?: string } | null)?.companyName || 'Wholesaler';
        verifiedStatusSnapshot = `SUPPLIER_CREDIT_${String(acc.status).toUpperCase()}`;
        verificationSummary = `System B (Retailer-Wholesaler Credit): limit=₹${(acc.creditLimitPaise / 100).toFixed(2)}, outstanding=₹${(acc.outstandingPaise / 100).toFixed(2)}, status=${acc.status}`;
      }
    } else if (params.creditSystem === 'third_party_lender') {
      const app = params.lenderApplicationId && Types.ObjectId.isValid(params.lenderApplicationId)
        ? await LenderApplication.findById(params.lenderApplicationId).lean()
        : await LenderApplication.findOne({ applicantId: params.userId }).sort({ createdAt: -1 }).lean();
      if (app) {
        lenderApplicationId = app._id as Types.ObjectId;
        lenderCode = app.lenderCode;
        creditorName = app.lenderCode;
        verifiedAmountPaise = app.outstandingPaise;
        verifiedStatusSnapshot = `LENDER_${String(app.status).toUpperCase()}`;
        verificationSummary = `System C (Lender ${app.lenderCode} • ${app.applicationNumber}): approved=₹${(app.approvedLimitPaise / 100).toFixed(2)}, outstanding=₹${(app.outstandingPaise / 100).toFixed(2)}, status=${app.status}`;
      }
    }
  }

  return {
    paymentId,
    refundId,
    orderId,
    orderNumber,
    orderType,
    orderedQty,
    deliveredQty,
    verifiedAmountPaise,
    requestedRefundPaise,
    approvedRefundPaise,
    processedRefundPaise,
    verifiedStatusSnapshot,
    verificationSummary,
    creditAccountId,
    lenderApplicationId,
    lenderCode,
    creditorName,
    dueDate,
  };
}

export async function runAutoSlaEscalations(actorName = 'SLA Scheduler') {
  const settings = await getOrCreateSupportSettings();
  const now = new Date();
  const approachingThreshold = new Date(now.getTime() + 2 * 3600000);

  // Update approaching SLA status
  await SupportTicket.updateMany(
    {
      status: { $nin: ['resolved', 'closed', 'rejected'] },
      slaDeadline: { $gt: now, $lte: approachingThreshold },
      slaStatus: { $ne: 'approaching_deadline' },
    },
    { $set: { slaStatus: 'approaching_deadline' } }
  );

  const overdueTickets = await SupportTicket.find({
    status: { $nin: ['resolved', 'closed', 'rejected'] },
    slaDeadline: { $lt: now },
  });

  let escalatedCount = 0;
  for (const t of overdueTickets) {
    const needsEscalation = settings.autoEscalateOnOverdue && t.status !== 'escalated';
    const prevStatus = t.status;
    t.slaStatus = 'overdue';
    if (needsEscalation) {
      t.status = 'escalated';
      t.escalationLevel = (t.escalationLevel || 0) + 1;
      t.escalatedToTeam = settings.escalationTargetTeam || 'Dispute Resolution';
      t.escalatedAt = now;
      t.escalatedReason = 'Automatically escalated due to breached SLA deadline';
      t.statusHistory = t.statusHistory || [];
      t.statusHistory.push({
        previousStatus: prevStatus,
        newStatus: 'escalated',
        notes: t.escalatedReason,
        actorName,
        timestamp: now,
      });
      await TicketEscalation.create({
        escalationRef: generateRef('ESC'),
        ticketId: t._id,
        level: t.escalationLevel,
        fromTeam: t.department,
        toTeam: t.escalatedToTeam,
        reason: t.escalatedReason,
        autoTriggered: true,
        escalatedByName: actorName,
      });
      await recordSupportAudit({
        ticketId: t._id,
        ticketNumber: t.ticketNumber,
        actorName,
        action: 'SLA_AUTO_ESCALATED',
        previousState: prevStatus,
        newState: 'escalated',
        reason: t.escalatedReason,
      });
      escalatedCount += 1;
    }
    await t.save();
  }
  return { overdueChecked: overdueTickets.length, escalatedCount };
}

export async function getSupportDashboardData() {
  await ensureDefaultTicketCategories();
  const [tickets, disputes, orderDisputeCount, b2bDisputeCount, staffRows] = await Promise.all([
    SupportTicket.find().sort({ createdAt: -1 }).lean(),
    SupportDispute.find().sort({ createdAt: -1 }).lean(),
    OrderDispute.countDocuments({ status: { $nin: ['resolved', 'closed', 'rejected'] } }),
    B2BDispute.countDocuments({ status: { $nin: ['resolved', 'closed', 'rejected'] } }),
    User.find({ activeRole: { $in: ['super_admin', 'admin'] }, status: 'active' }).select('fullName').lean(),
  ]);

  const now = Date.now();
  const isPendingStatus = (s: string) => ['pending', 'under_review', 'waiting_for_customer', 'waiting_for_internal'].includes(s);
  const isOpenStatus = (s: string) => !['resolved', 'closed', 'rejected'].includes(s);

  const overdueTickets = tickets.filter((t) => isOpenStatus(t.status) && t.slaDeadline && new Date(t.slaDeadline).getTime() < now);
  const approachingSla = tickets.filter((t) => {
    if (!isOpenStatus(t.status) || !t.slaDeadline) return false;
    const rem = new Date(t.slaDeadline).getTime() - now;
    return rem >= 0 && rem <= 2 * 3600000;
  });

  // Real averages in minutes
  const respDiffs = tickets
    .filter((t) => t.firstResponseAt && t.createdAt)
    .map((t) => (new Date(t.firstResponseAt!).getTime() - new Date(t.createdAt!).getTime()) / 60000);
  const resDiffs = tickets
    .filter((t) => t.resolvedAt && t.createdAt)
    .map((t) => (new Date(t.resolvedAt!).getTime() - new Date(t.createdAt!).getTime()) / 60000);

  const avgFirstResponseMins = respDiffs.length ? Math.round(respDiffs.reduce((a, b) => a + b, 0) / respDiffs.length) : 0;
  const avgResolutionMins = resDiffs.length ? Math.round(resDiffs.reduce((a, b) => a + b, 0) / resDiffs.length) : 0;

  // Monthly / daily chart grouping from real records
  const dateMap = new Map<string, { date: string; created: number; resolved: number; escalated: number }>();
  for (const t of tickets) {
    const d = t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : 'Unknown';
    const cur = dateMap.get(d) || { date: d, created: 0, resolved: 0, escalated: 0 };
    cur.created += 1;
    if (['resolved', 'closed'].includes(t.status)) cur.resolved += 1;
    if (t.status === 'escalated' || (t.escalationLevel || 0) > 0) cur.escalated += 1;
    dateMap.set(d, cur);
  }

  const countBy = (arr: Array<Record<string, any>>, key: string, fallback = 'other') => {
    const m = new Map<string, number>();
    for (const item of arr) {
      const k = String(item[key] || fallback);
      m.set(k, (m.get(k) || 0) + 1);
    }
    return Array.from(m.entries()).map(([name, count]) => ({ name, count }));
  };

  const staffWorkloadMap = new Map<string, number>();
  for (const t of tickets) {
    if (isOpenStatus(t.status) && t.assignedToName) {
      staffWorkloadMap.set(t.assignedToName, (staffWorkloadMap.get(t.assignedToName) || 0) + 1);
    }
  }

  const activeDisputesCount =
    disputes.filter((d) => !['resolved', 'closed', 'rejected'].includes(d.status)).length +
    orderDisputeCount +
    b2bDisputeCount;

  return {
    kpis: {
      totalTickets: tickets.length,
      newTickets: tickets.filter((t) => ['new', 'open'].includes(t.status)).length,
      openTickets: tickets.filter((t) => isOpenStatus(t.status)).length,
      unassignedTickets: tickets.filter((t) => isOpenStatus(t.status) && !t.assignedTo).length,
      assignedTickets: tickets.filter((t) => isOpenStatus(t.status) && Boolean(t.assignedTo)).length,
      inProgressTickets: tickets.filter((t) => t.status === 'in_progress').length,
      waitingCustomer: tickets.filter((t) => t.status === 'waiting_for_customer').length,
      waitingInternal: tickets.filter((t) => t.status === 'waiting_for_internal').length,
      escalatedTickets: tickets.filter((t) => t.status === 'escalated').length,
      resolvedTickets: tickets.filter((t) => t.status === 'resolved').length,
      closedTickets: tickets.filter((t) => t.status === 'closed').length,
      overdueTickets: overdueTickets.length,
      activeDisputes: activeDisputesCount,
      avgFirstResponseMins,
      avgResolutionMins,
      activeSupportStaffCount: staffRows.length,
    },
    charts: {
      ticketsOverTime: Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      byCategory: countBy(tickets, 'category'),
      byPriority: countBy(tickets, 'priority', 'medium'),
      byStatus: countBy(tickets, 'status', 'open'),
      byUserType: [
        { name: 'Customer', count: tickets.filter((t) => t.ticketType === 'customer').length },
        { name: 'Retailer', count: tickets.filter((t) => t.ticketType === 'retailer').length },
        { name: 'Wholesaler', count: tickets.filter((t) => t.ticketType === 'wholesaler').length },
      ],
      responseVsResolution: [
        { metric: 'Avg First Response (m)', minutes: avgFirstResponseMins },
        { metric: 'Avg Resolution (m)', minutes: avgResolutionMins },
      ],
      staffWorkload: Array.from(staffWorkloadMap.entries()).map(([staff, openCount]) => ({ staff, openCount })),
      disputesByKind: [
        { kind: 'Payment', count: disputes.filter((d) => d.disputeKind === 'payment').length },
        { kind: 'Credit', count: disputes.filter((d) => d.disputeKind === 'credit').length },
        { kind: 'Order', count: disputes.filter((d) => d.disputeKind === 'order').length + orderDisputeCount + b2bDisputeCount },
        { kind: 'Refund', count: disputes.filter((d) => d.disputeKind === 'refund').length },
      ],
    },
    sections: {
      recentlyCreated: tickets.slice(0, 8),
      highPriority: tickets.filter((t) => ['high', 'critical', 'urgent'].includes(String(t.priority)) && isOpenStatus(t.status)).slice(0, 8),
      awaitingAssignment: tickets.filter((t) => isOpenStatus(t.status) && !t.assignedTo).slice(0, 8),
      approachingSla: approachingSla.slice(0, 8),
      overdueList: overdueTickets.slice(0, 8),
      recentlyResolvedDisputes: disputes.filter((d) => ['resolved', 'closed'].includes(d.status)).slice(0, 8),
      pendingQueueCount: tickets.filter((t) => isPendingStatus(t.status)).length,
    },
  };
}
