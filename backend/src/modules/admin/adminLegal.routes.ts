import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { CommissionRule } from '../../models/Enterprise.js';
import { AgreementTemplate } from '../../models/EnterpriseGovernance.js';
import {
  AGREEMENT_TYPES,
  LEGAL_AGREEMENT_STATUSES,
  LegalAgreement,
  LegalAgreementAcceptance,
  LegalAgreementAuditLog,
  LegalAgreementRenewal,
  LegalAgreementVersion,
} from '../../models/LegalAgreementManagement.js';
import { LenderAgreement, LenderProfile } from '../../models/LenderManagement.js';
import { User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  computeAgreementHash,
  generateAgreementPdfBuffer,
  getLegalDashboardData,
  getOrCreateLegalSettings,
  recordAgreementAudit,
  resolvePartnerContext,
  snapshotAgreementVersion,
  syncExpiredAgreements,
  validateAndResolvePlaceholders,
} from '../../services/legalAgreementService.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function isSuperAdminReq(req: AuthenticatedRequest): boolean {
  return Boolean(req.user?.roles.includes('super_admin') || req.adminStaffRoleCode === 'super_admin');
}

// 1. SIDEBAR COUNTS FOR ALL 14 LEGAL-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('agreements.view'),
  asyncHandler(async (_req, res) => {
    await syncExpiredAgreements();
    const in30d = new Date(Date.now() + 30 * 86400000);
    const [
      total,
      retailerCount,
      wholesalerCount,
      lenderCount,
      platformCount,
      commissionCount,
      templateCount,
      signedCount,
      pendingCount,
      expiryCount,
      versionCount,
      acceptanceCount,
      auditCount,
    ] = await Promise.all([
      LegalAgreement.countDocuments(),
      LegalAgreement.countDocuments({ agreementType: 'retailer' }),
      LegalAgreement.countDocuments({ agreementType: 'wholesaler' }),
      LegalAgreement.countDocuments({ agreementType: 'lender' }),
      LegalAgreement.countDocuments({ agreementType: 'platform' }),
      LegalAgreement.countDocuments({ agreementType: 'commission' }),
      AgreementTemplate.countDocuments({ isArchived: { $ne: true } }),
      LegalAgreement.countDocuments({ status: { $in: ['accepted', 'active'] } }),
      LegalAgreement.countDocuments({ status: { $in: ['issued', 'pending_acceptance'] } }),
      LegalAgreement.countDocuments({
        $or: [{ status: 'expired' }, { expiryDate: { $lte: in30d } }],
      }),
      LegalAgreementVersion.countDocuments(),
      LegalAgreementAcceptance.countDocuments(),
      LegalAgreementAuditLog.countDocuments(),
    ]);

    return ok(res, {
      'legal-dashboard': total,
      'legal-retailer': retailerCount,
      'legal-wholesaler': wholesalerCount,
      'legal-lender': lenderCount,
      'legal-platform': platformCount,
      'legal-commission': commissionCount,
      'legal-templates': templateCount,
      'legal-signed': signedCount,
      'legal-pending': pendingCount,
      'legal-expiry': expiryCount,
      'legal-versions': versionCount,
      'legal-acceptances': acceptanceCount,
      'legal-audit-logs': auditCount,
      'legal-settings': 1,
    });
  })
);

// 2. LEGAL DASHBOARD & PARTNER OPTIONS METADATA
router.get(
  '/dashboard',
  requirePermission('agreements.view'),
  asyncHandler(async (_req, res) => {
    const data = await getLegalDashboardData();
    return ok(res, data);
  })
);

router.get(
  '/partners-meta',
  requirePermission('agreements.view'),
  asyncHandler(async (_req, res) => {
    const [shops, wholesalers, lenders, users, rules] = await Promise.all([
      Shop.find().select('name businessName city pincode ownerId').limit(80).lean(),
      Wholesaler.find().select('companyName businessName city pincode ownerId').limit(80).lean(),
      LenderProfile.find().select('lenderCode lenderName registeredBusinessName onboardingStatus productionStatus').limit(80).lean(),
      User.find({ status: 'active' }).select('fullName mobile email activeRole').limit(80).lean(),
      CommissionRule.find({ isActive: true }).select('code name channel feeMode rateBps fixedPaise').limit(60).lean(),
    ]);
    return ok(res, { shops, wholesalers, lenders, users, commissionRules: rules });
  })
);

// 3. REUSABLE AGREEMENT TEMPLATES
router.get(
  '/templates',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.agreementType && req.query.agreementType !== 'all') q.agreementType = req.query.agreementType;
    if (req.query.archived !== '1') q.isArchived = { $ne: true };
    const items = await AgreementTemplate.find(q).sort({ agreementType: 1, code: 1, version: -1 }).lean();
    return ok(res, { items });
  })
);

const createTemplateSchema = z.object({
  code: z.string().trim().min(2).max(60).transform((s) => s.toUpperCase()),
  agreementType: z.enum(AGREEMENT_TYPES),
  title: z.string().trim().min(3).max(180),
  titleHi: z.string().trim().max(180).optional(),
  description: z.string().trim().max(400).optional(),
  body: z.string().min(10),
  bodyHi: z.string().optional(),
  requiredFields: z.array(z.string()).default([]),
  signatoryInfo: z.string().max(240).optional(),
  acceptanceRequirements: z.string().max(300).optional(),
  expiresAt: z.string().optional(),
});

router.post(
  '/templates',
  requirePermission('agreements.manage_templates'),
  validate(createTemplateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    // Validate placeholders strictly before saving template
    validateAndResolvePlaceholders(req.body.body, {});
    if (req.body.bodyHi) validateAndResolvePlaceholders(req.body.bodyHi, {});

    const code = req.body.code.toUpperCase();
    const latest = await AgreementTemplate.findOne({ code }).sort({ version: -1 });
    const nextVersion = latest ? latest.version + 1 : 1;
    await AgreementTemplate.updateMany({ code, isActive: true }, { isActive: false });

    const template = await AgreementTemplate.create({
      ...req.body,
      code,
      version: nextVersion,
      expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : undefined,
      isActive: true,
      isArchived: false,
      createdByName: req.user?.fullName || 'Admin',
    });

    await recordAgreementAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'TEMPLATE_CREATED',
      newState: `${code}@v${nextVersion}`,
      reason: `Saved agreement template ${code} v${nextVersion}`,
      ipAddress: req.ip,
    });

    return ok(res, { template }, 'Agreement template saved cleanly', 201);
  })
);

router.post(
  '/templates/:id/duplicate',
  requirePermission('agreements.manage_templates'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid template id', 'INVALID_ID');
    const src = await AgreementTemplate.findById(id).lean();
    if (!src) throw new AppError(404, 'Template not found', 'NOT_FOUND');

    const newCode = `${src.code}_COPY_${Date.now().toString().slice(-4)}`;
    const copy = await AgreementTemplate.create({
      code: newCode,
      agreementType: src.agreementType,
      title: `${src.title} (Copy)`,
      titleHi: src.titleHi,
      description: src.description,
      body: src.body,
      bodyHi: src.bodyHi,
      version: 1,
      requiredFields: src.requiredFields,
      signatoryInfo: src.signatoryInfo,
      acceptanceRequirements: src.acceptanceRequirements,
      isActive: true,
      createdByName: req.user?.fullName || 'Admin',
    });
    return ok(res, { template: copy }, 'Template duplicated', 201);
  })
);

router.post(
  '/templates/:id/archive',
  requirePermission('agreements.manage_templates'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid template id', 'INVALID_ID');
    const tpl = await AgreementTemplate.findByIdAndUpdate(id, { isActive: false, isArchived: true }, { new: true });
    if (!tpl) throw new AppError(404, 'Template not found', 'NOT_FOUND');
    return ok(res, { template: tpl }, 'Template archived');
  })
);

// 4. LIST AGREEMENTS, ACCEPTED RECORDS, PENDING, EXPIRY, VERSIONS, AUDIT
router.get(
  '/agreements',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    await syncExpiredAgreements();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};

    if (req.query.agreementType && req.query.agreementType !== 'all') q.agreementType = String(req.query.agreementType);
    if (req.query.status && req.query.status !== 'all') {
      const st = String(req.query.status);
      if (st === 'pending_group') q.status = { $in: ['issued', 'pending_acceptance'] };
      else if (st === 'signed_group') q.status = { $in: ['accepted', 'active'] };
      else q.status = st;
    }
    if (req.query.lenderCode) q.lenderCode = String(req.query.lenderCode).toUpperCase();
    if (req.query.expiringWithinDays) {
      const days = Math.max(1, Number(req.query.expiringWithinDays) || 30);
      q.expiryDate = { $gt: new Date(), $lte: new Date(Date.now() + days * 86400000) };
    }
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { agreementRef: { $regex: s, $options: 'i' } },
        { title: { $regex: s, $options: 'i' } },
        { partnerName: { $regex: s, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      LegalAgreement.find(q).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      LegalAgreement.countDocuments(q),
    ]);

    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/agreements/:id',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const q = Types.ObjectId.isValid(id) ? { _id: id } : { agreementRef: id };
    const agreement = await LegalAgreement.findOne(q).lean();
    if (!agreement) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const [versions, acceptances, audits, renewals] = await Promise.all([
      LegalAgreementVersion.find({ agreementId: agreement._id }).sort({ versionNumber: -1 }).lean(),
      LegalAgreementAcceptance.find({ agreementId: agreement._id }).sort({ acceptedAt: -1 }).lean(),
      LegalAgreementAuditLog.find({ agreementId: agreement._id }).sort({ createdAt: -1 }).limit(30).lean(),
      LegalAgreementRenewal.find({ agreementId: agreement._id }).sort({ createdAt: -1 }).lean(),
    ]);

    return ok(res, { agreement, versions, acceptances, audits, renewals });
  })
);

// 5. CREATE AGREEMENT (From Template or Direct Draft + Safe Placeholder Resolution)
const createAgreementSchema = z.object({
  agreementType: z.enum(AGREEMENT_TYPES),
  subType: z.string().trim().max(60).optional(),
  title: z.string().trim().min(3).max(180),
  titleHi: z.string().trim().max(180).optional(),
  templateId: z.string().optional(),
  partnerType: z.enum(['shop', 'wholesaler', 'lender', 'business_buyer', 'user', 'platform']),
  partnerId: z.string().optional(),
  partnerName: z.string().optional(),
  lenderCode: z.string().optional(),
  recipientUserId: z.string().optional(),
  commissionRuleId: z.string().optional(),
  cmsSlug: z.string().optional(),
  draftContent: z.string().optional(),
  draftContentHi: z.string().optional(),
  effectiveDate: z.string().optional(),
  expiryDate: z.string().optional(),
  signatories: z
    .array(
      z.object({
        name: z.string().min(2),
        role: z.string().min(2),
        organization: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
      })
    )
    .optional(),
  commissionTerms: z
    .object({
      calculationMethod: z.enum(['percentage', 'fixed', 'tier', 'custom']).optional(),
      rateBps: z.number().min(0).max(5000).optional(),
      fixedPaise: z.number().min(0).optional(),
      commissionType: z.string().optional(),
      linkedRuleCode: z.string().optional(),
      notes: z.string().optional(),
    })
    .optional(),
});

router.post(
  '/agreements',
  requirePermission('agreements.create'),
  validate(createAgreementSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const partner = await resolvePartnerContext({
      partnerType: req.body.partnerType,
      partnerId: req.body.partnerId,
      lenderCode: req.body.lenderCode,
      recipientUserId: req.body.recipientUserId,
      partnerName: req.body.partnerName,
    });

    const agreementRef = generateRef('AGR');
    const effDate = req.body.effectiveDate ? new Date(req.body.effectiveDate) : new Date();
    const expDate = req.body.expiryDate ? new Date(req.body.expiryDate) : undefined;
    if (expDate && effDate && expDate.getTime() <= effDate.getTime()) {
      throw new AppError(400, 'Expiry date must be after effective date', 'INVALID_DATE_RANGE');
    }

    let tplDoc: any = null;
    let rawBody = req.body.draftContent || '';
    let rawBodyHi = req.body.draftContentHi || '';
    if (req.body.templateId) {
      if (!Types.ObjectId.isValid(req.body.templateId)) throw new AppError(400, 'Invalid templateId', 'INVALID_ID');
      tplDoc = await AgreementTemplate.findById(req.body.templateId).lean();
      if (!tplDoc) throw new AppError(404, 'Agreement template not found', 'TEMPLATE_NOT_FOUND');
      if (!rawBody) rawBody = tplDoc.body;
      if (!rawBodyHi) rawBodyHi = tplDoc.bodyHi || '';
    }
    if (!rawBody.trim()) throw new AppError(400, 'Agreement content is required', 'CONTENT_REQUIRED');

    const commDesc = req.body.commissionTerms
      ? `${req.body.commissionTerms.calculationMethod || 'custom'} ${req.body.commissionTerms.rateBps ? `${(req.body.commissionTerms.rateBps / 100).toFixed(2)}%` : req.body.commissionTerms.fixedPaise ? `₹${(req.body.commissionTerms.fixedPaise / 100).toFixed(2)}` : ''} (${req.body.commissionTerms.linkedRuleCode || 'Advisory'})`
      : 'Standard Platform Schedule';

    const placeholderValues: Record<string, string> = {
      agreement_id: agreementRef,
      agreement_version: 'v1',
      partner_name: partner.partnerName,
      partner_email: partner.recipientEmail,
      partner_mobile: partner.recipientMobile,
      business_name: partner.businessName,
      business_address: partner.businessAddress,
      effective_date: effDate.toISOString().slice(0, 10),
      expiry_date: expDate ? expDate.toISOString().slice(0, 10) : 'No Fixed Expiry',
      commission_terms: commDesc,
    };

    const resolvedSnapshot = validateAndResolvePlaceholders(
      rawBody,
      placeholderValues,
      tplDoc?.requiredFields || []
    );
    const resolvedSnapshotHi = rawBodyHi ? validateAndResolvePlaceholders(rawBodyHi, placeholderValues) : '';
    const contentHash = computeAgreementHash({
      agreementRef,
      version: 1,
      resolvedText: resolvedSnapshot,
      partnerName: partner.partnerName,
      effectiveDate: effDate,
      expiryDate: expDate,
    });

    const agreement = await LegalAgreement.create({
      agreementRef,
      agreementType: req.body.agreementType,
      subType: req.body.subType || 'standard',
      title: req.body.title,
      titleHi: req.body.titleHi || tplDoc?.titleHi || '',
      templateId: tplDoc?._id,
      templateCode: tplDoc?.code,
      templateVersion: tplDoc?.version,
      partnerType: req.body.partnerType,
      partnerId: partner.partnerObjId,
      partnerName: partner.partnerName,
      lenderCode: partner.lenderCode,
      commissionRuleId:
        req.body.commissionRuleId && Types.ObjectId.isValid(req.body.commissionRuleId)
          ? new Types.ObjectId(req.body.commissionRuleId)
          : undefined,
      cmsSlug: req.body.cmsSlug,
      recipientUserId: partner.recipientUserId,
      recipientEmail: partner.recipientEmail,
      recipientMobile: partner.recipientMobile,
      version: 1,
      draftContent: rawBody,
      draftContentHi: rawBodyHi,
      immutableSnapshot: resolvedSnapshot,
      immutableSnapshotHi: resolvedSnapshotHi,
      contentHash,
      signatories: req.body.signatories || [],
      commissionTerms: req.body.commissionTerms,
      status: 'draft',
      effectiveDate: effDate,
      expiryDate: expDate,
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Admin',
      updatedBy: req.user!._id,
      updatedByName: req.user?.fullName || 'Admin',
    });

    await snapshotAgreementVersion({
      agreement,
      resolvedSnapshot,
      resolvedSnapshotHi,
      contentHash,
      changeSummary: tplDoc ? `Generated from ${tplDoc.code} v${tplDoc.version}` : 'Initial draft created',
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    await recordAgreementAudit({
      agreementId: agreement._id,
      agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_CREATED',
      newState: 'draft',
      reason: 'Agreement draft generated cleanly',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'AGREEMENT_CREATED',
      aggregateType: 'LegalAgreement',
      aggregateId: String(agreement._id),
      payload: { agreementRef, agreementType: agreement.agreementType },
      targetRoles: ['super_admin', 'admin'],
    });

    return ok(res, { agreement }, 'Agreement draft created cleanly', 201);
  })
);

// 6. EDIT DRAFT OR CREATE NEW VERSION FOR REVISIONS
router.patch(
  '/agreements/:id',
  requirePermission('agreements.edit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    if (!['draft', 'rejected'].includes(ag.status)) {
      throw new AppError(
        400,
        `Cannot silently edit an agreement in "${ag.status}" state. Create a new version instead.`,
        'IMMUTABLE_VERSION'
      );
    }

    if (req.body.title) ag.title = String(req.body.title).trim();
    if (req.body.titleHi !== undefined) ag.titleHi = String(req.body.titleHi);
    if (req.body.draftContent) ag.draftContent = String(req.body.draftContent);
    if (req.body.draftContentHi !== undefined) ag.draftContentHi = String(req.body.draftContentHi);
    if (req.body.effectiveDate) ag.effectiveDate = new Date(req.body.effectiveDate);
    if (req.body.expiryDate) ag.expiryDate = new Date(req.body.expiryDate);
    if (req.body.signatories) ag.signatories = req.body.signatories;

    const resolvedSnapshot = validateAndResolvePlaceholders(ag.draftContent, {
      agreement_id: ag.agreementRef,
      agreement_version: `v${ag.version}`,
      partner_name: ag.partnerName,
      partner_email: ag.recipientEmail || '',
      partner_mobile: ag.recipientMobile || '',
      business_name: ag.partnerName,
      business_address: '',
      effective_date: ag.effectiveDate ? ag.effectiveDate.toISOString().slice(0, 10) : '',
      expiry_date: ag.expiryDate ? ag.expiryDate.toISOString().slice(0, 10) : 'No Fixed Expiry',
      commission_terms: ag.commissionTerms?.linkedRuleCode || 'Standard',
    });
    const resolvedSnapshotHi = ag.draftContentHi ? validateAndResolvePlaceholders(ag.draftContentHi, {
      agreement_id: ag.agreementRef,
      agreement_version: `v${ag.version}`,
      partner_name: ag.partnerName,
    }) : '';

    const contentHash = computeAgreementHash({
      agreementRef: ag.agreementRef,
      version: ag.version,
      resolvedText: resolvedSnapshot,
      partnerName: ag.partnerName,
      effectiveDate: ag.effectiveDate,
      expiryDate: ag.expiryDate,
    });

    ag.immutableSnapshot = resolvedSnapshot;
    ag.immutableSnapshotHi = resolvedSnapshotHi;
    ag.contentHash = contentHash;
    ag.status = 'draft';
    ag.updatedBy = req.user!._id;
    ag.updatedByName = req.user?.fullName || 'Admin';
    await ag.save();

    await snapshotAgreementVersion({
      agreement: ag,
      resolvedSnapshot,
      resolvedSnapshotHi,
      contentHash,
      changeSummary: req.body.changeSummary || `Updated draft v${ag.version}`,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_EDITED',
      previousState: ag.status,
      newState: 'draft',
      reason: req.body.changeSummary || 'Draft revised',
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, 'Agreement draft updated');
  })
);

// 7. WORKFLOW TRANSITIONS: SUBMIT REVIEW -> APPROVE/REJECT -> ISSUE -> ACTIVATE -> TERMINATE
router.post(
  '/agreements/:id/submit-review',
  requirePermission('agreements.edit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');
    if (!['draft', 'rejected'].includes(ag.status)) {
      throw new AppError(400, `Cannot submit for review from status "${ag.status}"`, 'INVALID_TRANSITION');
    }

    const prev = ag.status;
    ag.status = 'review';
    ag.rejectionReason = undefined;
    await ag.save();
    await LegalAgreementVersion.updateMany({ agreementId: ag._id, versionNumber: ag.version }, { status: 'review' });
    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_SUBMITTED_REVIEW',
      previousState: prev,
      newState: 'review',
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, 'Submitted agreement for legal review');
  })
);

router.post(
  '/agreements/:id/decision',
  requirePermission('agreements.approve'),
  validate(
    z.object({
      decision: z.enum(['approved', 'rejected']),
      rejectionReason: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');
    if (ag.status !== 'review' && ag.status !== 'draft') {
      throw new AppError(400, `Agreement in "${ag.status}" status cannot be approved/rejected`, 'INVALID_TRANSITION');
    }

    const settings = await getOrCreateLegalSettings();
    if (settings.preventSelfApproval && !isSuperAdminReq(req) && String(ag.createdBy) === String(req.user!._id)) {
      throw new AppError(403, 'Creator cannot approve their own agreement', 'SELF_APPROVAL_FORBIDDEN');
    }

    if (req.body.decision === 'rejected' && !req.body.rejectionReason?.trim()) {
      throw new AppError(400, 'Provide rejection reason', 'REASON_REQUIRED');
    }

    const prev = ag.status;
    if (req.body.decision === 'approved') {
      ag.status = 'approved';
      ag.approvedBy = req.user!._id;
      ag.approvedByName = req.user?.fullName || 'Approver';
      ag.approvedAt = new Date();
      ag.rejectionReason = undefined;
    } else {
      ag.status = 'rejected';
      ag.rejectionReason = req.body.rejectionReason;
    }
    await ag.save();

    await LegalAgreementVersion.updateMany(
      { agreementId: ag._id, versionNumber: ag.version },
      { status: ag.status, approvedBy: ag.approvedBy, approvedByName: ag.approvedByName, approvedAt: ag.approvedAt }
    );

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: req.body.decision === 'approved' ? 'AGREEMENT_APPROVED' : 'AGREEMENT_REJECTED',
      previousState: prev,
      newState: ag.status,
      reason: req.body.rejectionReason || 'Legal review decision recorded',
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, `Agreement ${ag.status}`);
  })
);

router.post(
  '/agreements/:id/issue',
  requirePermission('agreements.issue'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const settings = await getOrCreateLegalSettings();
    if (settings.requireApprovalBeforeIssue && ag.status !== 'approved') {
      throw new AppError(400, 'Agreement must be approved prior to issuance', 'APPROVAL_REQUIRED');
    }
    if (!['approved', 'draft', 'review'].includes(ag.status)) {
      throw new AppError(400, `Cannot issue agreement from status "${ag.status}"`, 'INVALID_TRANSITION');
    }

    const prev = ag.status;
    ag.status = 'pending_acceptance';
    ag.issuedAt = new Date();
    ag.sentAt = new Date();
    ag.reminderCount = (ag.reminderCount || 0) + 1;
    ag.lastReminderSentAt = new Date();
    await ag.save();

    await LegalAgreementVersion.updateMany(
      { agreementId: ag._id, versionNumber: ag.version },
      { status: 'pending_acceptance', issuedAt: ag.issuedAt }
    );

    if (ag.recipientUserId) {
      await notificationService.dispatch({
        userId: ag.recipientUserId,
        event: 'AGREEMENT_ISSUED',
        title: `Legal Agreement Issued: ${ag.title} (v${ag.version})`,
        message: `Agreement ${ag.agreementRef} is awaiting your review and digital acceptance.`,
      });
    }

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_ISSUED',
      previousState: prev,
      newState: 'pending_acceptance',
      reason: 'Issued to recipient for digital acceptance',
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'AGREEMENT_ISSUED',
      aggregateType: 'LegalAgreement',
      aggregateId: String(ag._id),
      payload: { agreementRef: ag.agreementRef, recipientUserId: ag.recipientUserId },
    });

    return ok(res, { agreement: ag }, 'Agreement issued cleanly and awaiting acceptance');
  })
);

router.post(
  '/agreements/:id/remind',
  requirePermission('agreements.manage_expiry'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const settings = await getOrCreateLegalSettings();
    const cooldownMs = (settings.reminderCooldownHours || 24) * 3600000;
    if (ag.lastReminderSentAt && Date.now() - ag.lastReminderSentAt.getTime() < cooldownMs && !req.body?.overrideCooldown) {
      throw new AppError(429, 'Reminder already dispatched within cooldown window', 'REMINDER_COOLDOWN');
    }

    if (!ag.recipientUserId) {
      throw new AppError(400, 'No linked recipient user account available for notification', 'NO_RECIPIENT_USER');
    }

    await notificationService.dispatch({
      userId: ag.recipientUserId,
      event: ag.status === 'expired' || (ag.expiryDate && ag.expiryDate.getTime() - Date.now() < 30 * 86400000)
        ? 'AGREEMENT_EXPIRY_REMINDER'
        : 'AGREEMENT_ACCEPTANCE_REMINDER',
      title: `Action Required: ${ag.title} (${ag.agreementRef})`,
      message: `Please review ${ag.agreementRef} v${ag.version}. Current status: ${ag.status}.`,
    });

    ag.lastReminderSentAt = new Date();
    ag.reminderCount = (ag.reminderCount || 0) + 1;
    await ag.save();

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'AGREEMENT_REMINDER_SENT',
      reason: `Sent notification #${ag.reminderCount}`,
      ipAddress: req.ip,
    });

    return ok(res, { reminderCount: ag.reminderCount, lastReminderSentAt: ag.lastReminderSentAt }, 'Reminder dispatched');
  })
);

router.post(
  '/agreements/:id/cancel-issue',
  requirePermission('agreements.issue'),
  validate(z.object({ reason: z.string().trim().min(3).max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');
    if (!['issued', 'pending_acceptance'].includes(ag.status)) {
      throw new AppError(400, `Cannot cancel issuance from status "${ag.status}"`, 'INVALID_TRANSITION');
    }

    const prev = ag.status;
    ag.status = 'draft';
    ag.issuedAt = undefined;
    await ag.save();

    await LegalAgreementVersion.updateMany(
      { agreementId: ag._id, versionNumber: ag.version },
      { status: 'draft' }
    );
    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_ISSUANCE_WITHDRAWN',
      previousState: prev,
      newState: 'draft',
      reason: req.body?.reason || 'Issuance withdrawn before recipient acceptance',
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, 'Agreement issuance cancelled cleanly');
  })
);

router.post(
  '/agreements/:id/terminate',
  requirePermission('agreements.terminate'),
  validate(z.object({ reason: z.string().trim().min(5).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const prev = ag.status;
    ag.status = 'terminated';
    ag.terminatedAt = new Date();
    ag.terminationReason = req.body.reason;
    await ag.save();

    await LegalAgreementVersion.updateMany({ agreementId: ag._id, versionNumber: ag.version }, { status: 'terminated' });
    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_TERMINATED',
      previousState: prev,
      newState: 'terminated',
      reason: req.body.reason,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'AGREEMENT_TERMINATED',
      aggregateType: 'LegalAgreement',
      aggregateId: String(ag._id),
      payload: { agreementRef: ag.agreementRef },
    });

    return ok(res, { agreement: ag }, 'Agreement terminated cleanly (historical acceptances preserved)');
  })
);

// 8. VERSIONING, COMPARISON, RESTORE AS DRAFT & RENEWAL
router.post(
  '/agreements/:id/new-version',
  requirePermission('agreements.manage_versions'),
  validate(
    z.object({
      changeSummary: z.string().trim().min(3).max(240),
      draftContent: z.string().optional(),
      draftContentHi: z.string().optional(),
      effectiveDate: z.string().optional(),
      expiryDate: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const prevVersion = ag.version;
    const nextVersion = prevVersion + 1;
    const prevExpiry = ag.expiryDate;
    const newEff = req.body.effectiveDate ? new Date(req.body.effectiveDate) : ag.effectiveDate || new Date();
    const newExp = req.body.expiryDate ? new Date(req.body.expiryDate) : ag.expiryDate;

    const rawBody = req.body.draftContent || ag.draftContent;
    const rawBodyHi = req.body.draftContentHi ?? ag.draftContentHi ?? '';
    const resolved = validateAndResolvePlaceholders(rawBody, {
      agreement_id: ag.agreementRef,
      agreement_version: `v${nextVersion}`,
      partner_name: ag.partnerName,
      partner_email: ag.recipientEmail || '',
      partner_mobile: ag.recipientMobile || '',
      business_name: ag.partnerName,
      business_address: '',
      effective_date: newEff.toISOString().slice(0, 10),
      expiry_date: newExp ? newExp.toISOString().slice(0, 10) : 'No Fixed Expiry',
      commission_terms: ag.commissionTerms?.linkedRuleCode || 'Standard',
    });
    const hash = computeAgreementHash({
      agreementRef: ag.agreementRef,
      version: nextVersion,
      resolvedText: resolved,
      partnerName: ag.partnerName,
      effectiveDate: newEff,
      expiryDate: newExp,
    });

    const prevStatus = ag.status;
    ag.version = nextVersion;
    ag.draftContent = rawBody;
    ag.draftContentHi = rawBodyHi;
    ag.immutableSnapshot = resolved;
    ag.immutableSnapshotHi = rawBodyHi ? validateAndResolvePlaceholders(rawBodyHi, { agreement_id: ag.agreementRef, agreement_version: `v${nextVersion}`, partner_name: ag.partnerName }) : '';
    ag.contentHash = hash;
    ag.effectiveDate = newEff;
    ag.expiryDate = newExp;
    ag.status = 'draft';
    ag.approvedAt = undefined;
    ag.approvedBy = undefined;
    ag.approvedByName = undefined;
    ag.issuedAt = undefined;
    ag.acceptedAt = undefined;
    ag.updatedBy = req.user!._id;
    ag.updatedByName = req.user?.fullName || 'Admin';
    await ag.save();

    await snapshotAgreementVersion({
      agreement: ag,
      resolvedSnapshot: resolved,
      resolvedSnapshotHi: ag.immutableSnapshotHi,
      contentHash: hash,
      changeSummary: req.body.changeSummary,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    if (prevStatus === 'expired' || req.body.expiryDate) {
      await LegalAgreementRenewal.create({
        renewalRef: generateRef('REN'),
        agreementId: ag._id,
        agreementRef: ag.agreementRef,
        previousVersion: prevVersion,
        newVersion: nextVersion,
        previousExpiryDate: prevExpiry,
        proposedExpiryDate: newExp,
        initiatedBy: req.user!._id,
        initiatedByName: req.user?.fullName || 'Admin',
        reason: req.body.changeSummary,
        status: 'initiated',
      });
    }

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      action: 'AGREEMENT_NEW_VERSION',
      previousState: `v${prevVersion}:${prevStatus}`,
      newState: `v${nextVersion}:draft`,
      reason: req.body.changeSummary,
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, `Created new draft version v${nextVersion}`);
  })
);

router.post(
  '/agreements/:id/versions/:versionNumber/restore',
  requirePermission('agreements.manage_versions'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const verNum = Number(req.params.versionNumber);
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const [ag, srcVer] = await Promise.all([
      LegalAgreement.findById(id),
      LegalAgreementVersion.findOne({ agreementId: id, versionNumber: verNum }).lean(),
    ]);
    if (!ag || !srcVer) throw new AppError(404, 'Agreement or version not found', 'NOT_FOUND');

    const nextVersion = ag.version + 1;
    const hash = computeAgreementHash({
      agreementRef: ag.agreementRef,
      version: nextVersion,
      resolvedText: srcVer.resolvedSnapshot,
      partnerName: ag.partnerName,
      effectiveDate: ag.effectiveDate,
      expiryDate: ag.expiryDate,
    });

    ag.version = nextVersion;
    ag.draftContent = srcVer.resolvedSnapshot;
    ag.draftContentHi = srcVer.resolvedSnapshotHi;
    ag.immutableSnapshot = srcVer.resolvedSnapshot;
    ag.immutableSnapshotHi = srcVer.resolvedSnapshotHi;
    ag.contentHash = hash;
    ag.status = 'draft';
    ag.approvedAt = undefined;
    ag.approvedBy = undefined;
    ag.issuedAt = undefined;
    ag.acceptedAt = undefined;
    await ag.save();

    await snapshotAgreementVersion({
      agreement: ag,
      resolvedSnapshot: srcVer.resolvedSnapshot,
      resolvedSnapshotHi: srcVer.resolvedSnapshotHi,
      contentHash: hash,
      changeSummary: `Restored v${verNum} as new draft v${nextVersion}`,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'AGREEMENT_VERSION_RESTORED',
      previousState: `v${verNum}`,
      newState: `v${nextVersion}:draft`,
      reason: `Restored historical version v${verNum} cleanly without overwriting historical records`,
      ipAddress: req.ip,
    });

    return ok(res, { agreement: ag }, `Version v${verNum} restored as draft v${nextVersion}`);
  })
);

router.get(
  '/versions',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.agreementId && Types.ObjectId.isValid(String(req.query.agreementId))) {
      q.agreementId = new Types.ObjectId(String(req.query.agreementId));
    }
    const items = await LegalAgreementVersion.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { items });
  })
);

router.get(
  '/agreements/:id/versions/compare',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const v1Num = Number(req.query.v1);
    const v2Num = Number(req.query.v2);
    const [v1, v2] = await Promise.all([
      LegalAgreementVersion.findOne({ agreementId: id, versionNumber: v1Num }).lean(),
      LegalAgreementVersion.findOne({ agreementId: id, versionNumber: v2Num }).lean(),
    ]);
    if (!v1 || !v2) throw new AppError(404, 'Requested versions not found', 'VERSION_NOT_FOUND');
    return ok(res, { v1, v2 });
  })
);

// 9. ACCEPTANCE RECORDS, AUDIT LOGS, PDF EXPORT & SETTINGS
router.get(
  '/acceptances',
  requirePermission('agreements.acceptance.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.agreementType && req.query.agreementType !== 'all') q.agreementType = String(req.query.agreementType);
    if (req.query.acceptanceStatus && req.query.acceptanceStatus !== 'all') q.acceptanceStatus = String(req.query.acceptanceStatus);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { agreementRef: { $regex: s, $options: 'i' } },
        { acceptanceRef: { $regex: s, $options: 'i' } },
        { recipientName: { $regex: s, $options: 'i' } },
        { partnerName: { $regex: s, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      LegalAgreementAcceptance.find(q).sort({ acceptedAt: -1 }).skip(skip).limit(limit).lean(),
      LegalAgreementAcceptance.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/agreements/:id/pdf',
  requirePermission('agreements.export'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id).lean();
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    const requestedVersion = req.query.version ? Number(req.query.version) : ag.version;
    const [verDoc, accDocs] = await Promise.all([
      LegalAgreementVersion.findOne({ agreementId: ag._id, versionNumber: requestedVersion }).lean(),
      LegalAgreementAcceptance.find({ agreementId: ag._id, agreementVersion: requestedVersion }).sort({ acceptedAt: -1 }).lean(),
    ]);

    const pdfBuffer = generateAgreementPdfBuffer({
      agreement: ag,
      versionDoc: verDoc,
      acceptanceDocs: accDocs,
    });

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'AGREEMENT_PDF_DOWNLOADED',
      metadata: { version: requestedVersion },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${ag.agreementRef}-v${requestedVersion}.pdf"`);
    return res.status(200).send(pdfBuffer);
  })
);

router.get(
  '/audit-logs',
  requirePermission('agreements.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.action && req.query.action !== 'all') q.action = String(req.query.action);
    if (req.query.agreementRef) q.agreementRef = String(req.query.agreementRef).toUpperCase();
    const [items, total] = await Promise.all([
      LegalAgreementAuditLog.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LegalAgreementAuditLog.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

router.get(
  '/settings',
  requirePermission('agreements.view'),
  asyncHandler(async (_req, res) => {
    const settings = await getOrCreateLegalSettings();
    return ok(res, { settings });
  })
);

router.put(
  '/settings',
  requirePermission('agreements.manage_settings'),
  validate(
    z.object({
      requireApprovalBeforeIssue: z.boolean().optional(),
      preventSelfApproval: z.boolean().optional(),
      expiryReminderDays: z.array(z.number().int().min(1).max(365)).optional(),
      reminderCooldownHours: z.number().int().min(1).max(168).optional(),
      autoMarkExpiredOnSchedule: z.boolean().optional(),
      autoDeactivatePartnerOnExpiry: z.boolean().optional(),
      defaultDeclarationText: z.string().min(10).max(500).optional(),
      defaultDeclarationTextHi: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateLegalSettings();
    Object.assign(settings, req.body, {
      updatedBy: req.user?._id,
      updatedByName: req.user?.fullName || 'Admin',
    });
    await settings.save();
    await recordAgreementAudit({
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      action: 'LEGAL_SETTINGS_UPDATED',
      reason: 'Updated legal workflow & expiry policies',
      ipAddress: req.ip,
    });
    return ok(res, { settings }, 'Legal settings saved');
  })
);

export default router;
