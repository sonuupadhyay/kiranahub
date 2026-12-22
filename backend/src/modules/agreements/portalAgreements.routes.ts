import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import {
  LegalAgreement,
  LegalAgreementAcceptance,
  LegalAgreementVersion,
} from '../../models/LegalAgreementManagement.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  generateAgreementPdfBuffer,
  getOrCreateLegalSettings,
  recordAgreementAudit,
  syncExpiredAgreements,
} from '../../services/legalAgreementService.js';
import { notificationService } from '../../services/notifications.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

router.use(authenticate);

async function resolveOwnedPartnerIds(userId: Types.ObjectId) {
  const [shops, wholesalers] = await Promise.all([
    Shop.find({ ownerId: userId }).select('_id').lean(),
    Wholesaler.find({ ownerId: userId }).select('_id').lean(),
  ]);
  return {
    shopIds: shops.map((s) => s._id),
    wholesalerIds: wholesalers.map((w) => w._id),
  };
}

async function assertRecipientAccess(req: AuthenticatedRequest, ag: { recipientUserId?: unknown; partnerId?: unknown; partnerType: string }) {
  const uid = String(req.user!._id);
  if (ag.recipientUserId && String(ag.recipientUserId) === uid) return;
  const owned = await resolveOwnedPartnerIds(req.user!._id);
  if (ag.partnerType === 'shop' && ag.partnerId && owned.shopIds.some((id) => String(id) === String(ag.partnerId))) return;
  if (ag.partnerType === 'wholesaler' && ag.partnerId && owned.wholesalerIds.some((id) => String(id) === String(ag.partnerId))) return;
  if (ag.partnerType === 'platform') return;
  throw new AppError(403, 'You are not authorized to access this partner agreement', 'AGREEMENT_ACCESS_DENIED');
}

// 1. LIST ONLY AGREEMENTS ASSIGNED TO AUTHENTICATED PARTNER / USER
router.get(
  '/my',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncExpiredAgreements();
    const owned = await resolveOwnedPartnerIds(req.user!._id);

    const items = await LegalAgreement.find({
      status: { $nin: ['draft', 'review', 'rejected'] },
      $or: [
        { recipientUserId: req.user!._id },
        ...(owned.shopIds.length ? [{ partnerType: 'shop', partnerId: { $in: owned.shopIds } }] : []),
        ...(owned.wholesalerIds.length ? [{ partnerType: 'wholesaler', partnerId: { $in: owned.wholesalerIds } }] : []),
      ],
    })
      .sort({ updatedAt: -1 })
      .lean();

    const agIds = items.map((a) => a._id);
    const acceptances = agIds.length
      ? await LegalAgreementAcceptance.find({
          agreementId: { $in: agIds },
          recipientUserId: req.user!._id,
        }).lean()
      : [];

    const accByKey = new Map(acceptances.map((a) => [`${String(a.agreementId)}:${a.agreementVersion}`, a]));
    const settings = await getOrCreateLegalSettings();

    return ok(res, {
      items: items.map((a) => ({
        ...a,
        myAcceptance: accByKey.get(`${String(a._id)}:${a.version}`) || null,
      })),
      defaultDeclarationText: settings.defaultDeclarationText,
      defaultDeclarationTextHi: settings.defaultDeclarationTextHi,
    });
  })
);

// 2. RETRIEVE ASSIGNED AGREEMENT DETAIL (EXACT VERSION SNAPSHOT)
router.get(
  '/my/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id).lean();
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    await assertRecipientAccess(req, ag);
    if (['draft', 'review', 'rejected'].includes(ag.status)) {
      throw new AppError(403, 'Agreement has not been issued for acceptance', 'NOT_ISSUED');
    }

    const myAcceptance = await LegalAgreementAcceptance.findOne({
      agreementId: ag._id,
      agreementVersion: ag.version,
      recipientUserId: req.user!._id,
    }).lean();

    return ok(res, { agreement: ag, myAcceptance });
  })
);

// 3. RECORD VERIFIED DIGITAL ACCEPTANCE OR DECLINE (SERVER TIMESTAMP + HASH + IP + UA)
const acceptSchema = z.object({
  decision: z.enum(['accepted', 'declined']).default('accepted'),
  declarationChecked: z.boolean().optional(),
  declineReason: z.string().trim().max(300).optional(),
  deviceInfo: z.string().max(120).optional(),
});

router.post(
  '/my/:id/respond',
  validate(acceptSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncExpiredAgreements();
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id);
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    await assertRecipientAccess(req, ag);

    if (ag.status === 'expired' || (ag.expiryDate && ag.expiryDate.getTime() < Date.now())) {
      ag.status = 'expired';
      await ag.save();
      throw new AppError(400, 'Cannot respond to an expired agreement', 'AGREEMENT_EXPIRED');
    }
    if (ag.status === 'terminated' || ['draft', 'review', 'rejected'].includes(ag.status)) {
      throw new AppError(400, `Agreement cannot be accepted in status "${ag.status}"`, 'INVALID_AGREEMENT_STATUS');
    }

    const duplicate = await LegalAgreementAcceptance.findOne({
      agreementId: ag._id,
      agreementVersion: ag.version,
      recipientUserId: req.user!._id,
    }).lean();
    if (duplicate) {
      throw new AppError(409, 'Acceptance/decline already recorded for this exact agreement version', 'DUPLICATE_ACCEPTANCE');
    }

    const settings = await getOrCreateLegalSettings();
    const decision = req.body.decision;
    if (decision === 'accepted' && req.body.declarationChecked !== true) {
      throw new AppError(400, 'Required digital acceptance declaration checkbox must be confirmed', 'DECLARATION_REQUIRED');
    }
    if (decision === 'declined' && !req.body.declineReason?.trim()) {
      throw new AppError(400, 'Provide a reason when declining an agreement', 'DECLINE_REASON_REQUIRED');
    }

    // Server-side authoritative timestamp (ignores any client-supplied timestamp fields)
    const serverNow = new Date();
    const ua = String(req.headers['user-agent'] || '').slice(0, 220);

    const acceptance = await LegalAgreementAcceptance.create({
      acceptanceRef: generateRef('ACC'),
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      agreementVersion: ag.version,
      agreementType: ag.agreementType,
      partnerName: ag.partnerName,
      contentHash: ag.contentHash || '',
      recipientUserId: req.user!._id,
      recipientName: req.user!.fullName,
      recipientEmail: req.user!.email || ag.recipientEmail,
      recipientMobile: req.user!.mobile,
      acceptanceStatus: decision,
      acceptedAt: serverNow,
      ipAddress: req.ip,
      userAgent: ua,
      deviceInfo: req.body.deviceInfo || (/mobile|android|iphone/i.test(ua) ? 'Mobile' : 'Desktop'),
      sessionRef: req.auth?.sub,
      declarationText: settings.defaultDeclarationText,
      verificationMethod: 'checkbox_authenticated_session',
      declineReason: decision === 'declined' ? req.body.declineReason : undefined,
    });

    const prevStatus = ag.status;
    if (decision === 'accepted') {
      const effectiveNowOrPast = !ag.effectiveDate || ag.effectiveDate.getTime() <= serverNow.getTime();
      ag.status = effectiveNowOrPast ? 'active' : 'accepted';
      ag.acceptedAt = serverNow;
    } else {
      ag.status = 'rejected';
      ag.rejectionReason = req.body.declineReason;
    }
    await ag.save();

    await LegalAgreementVersion.updateMany(
      { agreementId: ag._id, versionNumber: ag.version },
      { status: ag.status, acceptedAt: ag.acceptedAt }
    );

    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      action: decision === 'accepted' ? 'AGREEMENT_ACCEPTED' : 'AGREEMENT_DECLINED',
      previousState: prevStatus,
      newState: ag.status,
      reason: decision === 'declined' ? req.body.declineReason : 'Verified digital checkbox acceptance recorded',
      ipAddress: req.ip,
      metadata: {
        acceptanceRef: acceptance.acceptanceRef,
        contentHash: ag.contentHash,
        version: ag.version,
        verificationMethod: 'checkbox_authenticated_session',
      },
    });

    if (ag.createdBy) {
      await notificationService.dispatch({
        userId: ag.createdBy,
        event: decision === 'accepted' ? 'AGREEMENT_ACCEPTED' : 'AGREEMENT_DECLINED',
        title: `Agreement ${ag.agreementRef} ${decision.toUpperCase()}`,
        message: `${req.user!.fullName} recorded "${decision}" for ${ag.title} v${ag.version}.`,
      });
    }

    await publishDomainEvent({
      eventType: decision === 'accepted' ? 'AGREEMENT_ACCEPTED' : 'AGREEMENT_DECLINED',
      aggregateType: 'LegalAgreement',
      aggregateId: String(ag._id),
      payload: { agreementRef: ag.agreementRef, acceptanceRef: acceptance.acceptanceRef },
      targetRoles: ['super_admin', 'admin'],
    });

    return ok(res, { agreement: ag, acceptance }, `Agreement ${decision} cleanly`, 201);
  })
);

// 4. DOWNLOAD EXACT ACCEPTED VERSION PDF (AUTHORIZED RECIPIENT ONLY)
router.get(
  '/my/:id/pdf',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid agreement id', 'INVALID_ID');
    const ag = await LegalAgreement.findById(id).lean();
    if (!ag) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');

    await assertRecipientAccess(req, ag);
    const requestedVersion = req.query.version ? Number(req.query.version) : ag.version;

    const [verDoc, accDocs] = await Promise.all([
      LegalAgreementVersion.findOne({ agreementId: ag._id, versionNumber: requestedVersion }).lean(),
      LegalAgreementAcceptance.find({
        agreementId: ag._id,
        agreementVersion: requestedVersion,
        recipientUserId: req.user!._id,
      }).lean(),
    ]);

    const pdf = generateAgreementPdfBuffer({
      agreement: ag,
      versionDoc: verDoc,
      acceptanceDocs: accDocs,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'PORTAL_AGREEMENT_PDF_DOWNLOADED',
      resourceType: 'LegalAgreement',
      resourceId: ag.agreementRef,
      req,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${ag.agreementRef}-v${requestedVersion}.pdf"`);
    return res.status(200).send(pdf);
  })
);

export default router;
