import { Router, Response } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { savePrivateKycDocument } from '../../integrations/cloudinary.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import { AgreementTemplate, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { LegalAgreement } from '../../models/LegalAgreementManagement.js';
import { SupportTicket } from '../../models/Platform.js';
import { TicketMessage } from '../../models/SupportDisputeManagement.js';
import { Session, User } from '../../models/User.js';
import { WholesalerBankAccount } from '../../models/WholesaleFinance.js';
import { WholesalerLogisticsSettings } from '../../models/WholesaleLogistics.js';
import {
  WholesalerAccountPreference,
  WholesalerNotificationPreference,
  WholesalerSecurityProfile,
  WholesalerSettingsAuditLog,
} from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import { computeSlaDeadlines, getOrCreateSupportSettings, recordSupportAudit } from '../../services/supportDisputeService.js';
import { syncPrimaryBankToWholesalerProfile } from '../../services/wholesaleFinanceService.js';
import { ensureDefaultWholesalerWarehouse } from '../../services/wholesaleInventoryEngine.js';
import { encryptSensitive, generateRef, sha256 } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildCsvBuffer } from '../../utils/reportExporters.js';
import {
  assertWarehouseAccess,
  csvCell,
  resolveApprovedWholesalerActor,
} from './wholesalerAuthHelper.js';
import { attachWholesalerSignedDocUrls } from './wholesalers.routes.js';

const router = Router();

const ALLOWED_DOC_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const uploadDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
      return cb(new AppError(400, 'Only JPG, JPEG, PNG, WEBP, or PDF files (max 5MB) are allowed', 'INVALID_FILE_TYPE'));
    }
    cb(null, true);
  },
});

const SENSITIVE_COMPANY_FIELDS = ['companyName', 'gstin', 'panNumber', 'cinNumber', 'registrationType', 'businessType'] as const;

async function writeSettingsAudit(params: {
  wholesalerId: Types.ObjectId;
  section: string;
  action: string;
  summary: string;
  changes?: Record<string, unknown>;
  actorId: Types.ObjectId;
  actorName: string;
  req: AuthenticatedRequest;
}) {
  await WholesalerSettingsAuditLog.create({
    wholesalerId: params.wholesalerId,
    section: params.section,
    action: params.action,
    summary: params.summary,
    changes: params.changes,
    actorId: params.actorId,
    actorName: params.actorName,
    ipAddress: params.req.ip,
  });
  await recordAudit({
    actorId: params.actorId,
    actorRole: 'wholesaler',
    action: `WS_SETTINGS_${params.action.toUpperCase()}`,
    resourceType: 'Wholesaler',
    resourceId: String(params.wholesalerId),
    req: params.req,
    details: { section: params.section, summary: params.summary, ...(params.changes || {}) },
  });
}

function serializeBankAccount(doc: Record<string, unknown>) {
  const obj = { ...doc };
  delete obj.accountNumberEncrypted;
  delete obj.accountNumberHash;
  return obj;
}

async function getOrCreateNotifPrefs(wholesalerId: Types.ObjectId, userId: Types.ObjectId) {
  let doc = await WholesalerNotificationPreference.findOne({ wholesalerId, userId });
  if (!doc) {
    doc = await WholesalerNotificationPreference.create({ wholesalerId, userId });
  }
  return doc;
}

async function getOrCreateAccountPrefs(wholesalerId: Types.ObjectId, userId: Types.ObjectId) {
  let doc = await WholesalerAccountPreference.findOne({ userId });
  if (!doc) {
    doc = await WholesalerAccountPreference.create({ wholesalerId, userId });
  }
  return doc;
}

async function getOrCreateLogisticsSettings(wholesalerId: Types.ObjectId, serviceablePincodes: string[]) {
  let doc = await WholesalerLogisticsSettings.findOne({ wholesalerId });
  if (!doc) {
    doc = await WholesalerLogisticsSettings.create({ wholesalerId, serviceablePincodes });
  }
  return doc;
}

async function syncWholesalerServiceAreas(
  wholesaler: Awaited<ReturnType<typeof resolveApprovedWholesalerActor>>['wholesaler'],
  actorId: Types.ObjectId
) {
  const configs = Array.isArray(wholesaler.serviceAreaConfigs) ? wholesaler.serviceAreaConfigs : [];
  const activePincodes = Array.from(
    new Set(
      configs
        .filter((c) => c && c.isActive !== false && c.deliveryAvailable !== false && /^\d{6}$/.test(String(c.pincode || '').trim()))
        .map((c) => String(c.pincode).trim())
    )
  );
  // Preserve primary hub pincode if no explicit active override removed it and configs was empty
  const merged = activePincodes.length > 0 || configs.length > 0
    ? activePincodes
    : (wholesaler.serviceablePincodes || []).filter((p) => /^\d{6}$/.test(p));

  wholesaler.serviceablePincodes = merged;
  await wholesaler.save();

  await WholesalerLogisticsSettings.findOneAndUpdate(
    { wholesalerId: wholesaler._id },
    { $set: { serviceablePincodes: merged, updatedBy: actorId } },
    { upsert: true, new: true }
  );
  return merged;
}

router.use(authenticate, requireRole('wholesaler'));

// ──────────────────────────────────────────────────────────────────────────────
// 1. SETTINGS DASHBOARD OVERVIEW
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;

    const [
      warehouses,
      bankAccounts,
      logisticsSettings,
      notifPrefs,
      accountPrefs,
      securityProfile,
      templates,
      signedAgreements,
      assignedAgreements,
      openTicketsCount,
      totalTicketsCount,
      activeSessionsCount,
      recentAudit,
    ] = await Promise.all([
      WholesalerWarehouse.find({ wholesalerId: w._id }).lean(),
      WholesalerBankAccount.find({ wholesalerId: w._id, isActive: true }).lean(),
      getOrCreateLogisticsSettings(w._id, w.serviceablePincodes || []),
      getOrCreateNotifPrefs(w._id, actor.actorId),
      getOrCreateAccountPrefs(w._id, actor.actorId),
      WholesalerSecurityProfile.findOne({ wholesalerId: w._id }).lean(),
      AgreementTemplate.find({ agreementType: { $in: ['wholesaler', 'platform', 'commission'] }, isActive: true }).lean(),
      SignedAgreement.find({ partyId: w._id }).lean(),
      LegalAgreement.find({
        $or: [{ partnerId: w._id }, { recipientUserId: w.ownerId }],
        agreementType: { $in: ['wholesaler', 'platform', 'commission'] },
      }).lean(),
      SupportTicket.countDocuments({ userId: actor.actorId, status: { $in: ['open', 'in_progress', 'awaiting_response'] } }),
      SupportTicket.countDocuments({ userId: actor.actorId }),
      Session.countDocuments({ userId: actor.actorId, isRevoked: false, expiresAt: { $gt: new Date() } }),
      WholesalerSettingsAuditLog.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).limit(12).lean(),
    ]);

    const docs = attachWholesalerSignedDocUrls(w.documents || []);
    const verifiedDocs = docs.filter((d) => d.status === 'verified').length;
    const pendingDocs = docs.filter((d) => d.status !== 'verified').length;
    const verifiedBanks = bankAccounts.filter((b) => b.verificationStatus === 'verified').length;
    const unsignedTemplates = templates.filter(
      (t) => !signedAgreements.some((s) => String(s.templateId) === String(t._id) && s.templateVersion === t.version && s.status === 'signed')
    ).length;
    const pendingAssignedAgreements = assignedAgreements.filter((a) => ['issued', 'pending_acceptance'].includes(String(a.status))).length;

    const checks = [
      Boolean(w.companyName && w.gstin && w.panNumber && w.address && w.city && w.state),
      verifiedDocs >= 2 || docs.length >= 2,
      bankAccounts.length > 0 && verifiedBanks > 0,
      warehouses.some((wh) => wh.isActive !== false),
      (w.serviceablePincodes || []).length > 0,
      Boolean(logisticsSettings.enabledMethods?.length),
      unsignedTemplates === 0 && pendingAssignedAgreements === 0,
      Boolean(securityProfile?.twoFactorEnabled),
    ];
    const completenessPct = Math.round((checks.filter(Boolean).length / checks.length) * 100);

    return ok(res, {
      completenessPct,
      companySummary: {
        companyName: w.companyName,
        wholesalerCode: w.wholesalerCode,
        verificationStatus: w.verificationStatus || 'pending',
        approvalStatus: w.approvalStatus,
        accountStatus: w.accountStatus || 'active',
        gstin: w.gstin || '',
        panNumber: w.panNumber || '',
        city: w.city,
        state: w.state,
        pincode: w.pincode,
      },
      counts: {
        documentsTotal: docs.length,
        documentsVerified: verifiedDocs,
        documentsPending: pendingDocs,
        bankAccountsTotal: bankAccounts.length,
        bankAccountsVerified: verifiedBanks,
        warehousesTotal: warehouses.length,
        warehousesActive: warehouses.filter((wh) => wh.isActive !== false).length,
        servicePincodesCount: (w.serviceablePincodes || []).length,
        pendingAgreements: unsignedTemplates + pendingAssignedAgreements,
        openSupportTickets: openTicketsCount,
        totalSupportTickets: totalTicketsCount,
        activeSessions: activeSessionsCount,
      },
      securitySummary: {
        twoFactorEnabled: Boolean(securityProfile?.twoFactorEnabled),
        lastPasswordChangedAt: securityProfile?.passwordLastChangedAt || null,
      },
      notificationChannels: notifPrefs.channels,
      preferences: accountPrefs,
      recentAudit,
    });
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 2. COMPANY PROFILE
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/company-profile',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const recentAudit = await WholesalerSettingsAuditLog.find({ wholesalerId: w._id, section: 'company_profile' })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    return ok(res, {
      profile: {
        wholesalerCode: w.wholesalerCode,
        companyName: w.companyName,
        businessType: w.businessType || w.category,
        registrationType: w.registrationType || '',
        gstin: w.gstin || '',
        panNumber: w.panNumber || '',
        cinNumber: w.cinNumber || '',
        fssaiNumber: w.fssaiNumber || '',
        establishmentDate: w.establishmentDate || null,
        businessDescription: w.description || '',
        website: w.website || '',
        email: w.email || '',
        alternateEmail: w.alternateEmail || '',
        mobile: w.mobile || '',
        alternateMobile: w.alternateMobile || '',
        ownerName: w.ownerDetails?.fullName || '',
        address: w.address || '',
        city: w.city || '',
        state: w.state || '',
        pincode: w.pincode || '',
        profileImageUrl: w.profileImageUrl || w.companyLogoUrl || '',
        verificationStatus: w.verificationStatus || 'pending',
        approvalStatus: w.approvalStatus,
        wholesaleCategories: w.wholesaleCategories || [],
        operatingSince: w.operatingSince || null,
      },
      recentAudit,
    });
  })
);

router.patch(
  '/company-profile',
  validate(
    z.object({
      companyName: z.string().min(2).max(160).optional(),
      businessType: z.string().min(2).max(120).optional(),
      registrationType: z.string().max(120).optional(),
      gstin: z.string().max(24).optional(),
      panNumber: z.string().max(20).optional(),
      cinNumber: z.string().max(32).optional(),
      fssaiNumber: z.string().max(32).optional(),
      establishmentDate: z.string().optional().nullable(),
      businessDescription: z.string().max(2000).optional(),
      website: z.string().max(300).optional(),
      email: z.string().email().optional().or(z.literal('')),
      alternateEmail: z.string().email().optional().or(z.literal('')),
      alternateMobile: z.string().max(20).optional(),
      ownerName: z.string().max(120).optional(),
      address: z.string().min(4).max(300).optional(),
      city: z.string().min(2).max(80).optional(),
      state: z.string().min(2).max(80).optional(),
      pincode: z.string().regex(/^\d{6}$/, 'PIN code must be 6 digits').optional(),
      profileImageUrl: z.string().max(500).optional(),
      wholesaleCategories: z.array(z.string()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const body = req.body as Record<string, unknown>;

    const changedFields: string[] = [];
    let sensitiveChanged = false;

    const applyField = (key: string, targetKey = key) => {
      if (body[key] === undefined) return;
      const currentVal = String((w as unknown as Record<string, unknown>)[targetKey] ?? '');
      const nextVal = body[key] === null ? '' : String(body[key]).trim();
      if (currentVal !== nextVal) {
        changedFields.push(targetKey);
        if ((SENSITIVE_COMPANY_FIELDS as readonly string[]).includes(targetKey)) {
          sensitiveChanged = true;
        }
        (w as unknown as Record<string, unknown>)[targetKey] = nextVal;
      }
    };

    applyField('companyName');
    applyField('businessType');
    applyField('registrationType');
    if (body.gstin !== undefined) {
      const nextGstin = String(body.gstin).toUpperCase().trim();
      if (nextGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(nextGstin)) {
        throw new AppError(400, 'Invalid GSTIN format', 'VALIDATION_ERROR');
      }
      if ((w.gstin || '') !== nextGstin) {
        changedFields.push('gstin');
        sensitiveChanged = true;
        w.gstin = nextGstin;
      }
    }
    if (body.panNumber !== undefined) {
      const nextPan = String(body.panNumber).toUpperCase().trim();
      if (nextPan && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(nextPan)) {
        throw new AppError(400, 'Invalid PAN format', 'VALIDATION_ERROR');
      }
      if ((w.panNumber || '') !== nextPan) {
        changedFields.push('panNumber');
        sensitiveChanged = true;
        w.panNumber = nextPan;
      }
    }
    applyField('cinNumber');
    applyField('fssaiNumber');
    applyField('businessDescription', 'description');
    applyField('website');
    applyField('email');
    applyField('alternateEmail');
    applyField('alternateMobile');
    applyField('address');
    applyField('city');
    applyField('state');
    applyField('pincode');
    if (body.profileImageUrl !== undefined) {
      const nextImg = String(body.profileImageUrl || '').trim();
      if (w.profileImageUrl !== nextImg) {
        w.profileImageUrl = nextImg;
        w.companyLogoUrl = nextImg;
        changedFields.push('profileImageUrl');
      }
    }
    if (body.establishmentDate !== undefined) {
      w.establishmentDate = body.establishmentDate ? new Date(String(body.establishmentDate)) : undefined;
      changedFields.push('establishmentDate');
    }
    if (body.ownerName !== undefined) {
      w.ownerDetails = {
        fullName: String(body.ownerName).trim(),
        mobile: w.ownerDetails?.mobile || w.mobile,
        ...(w.ownerDetails || {}),
      };
      w.ownerDetails.fullName = String(body.ownerName).trim();
      changedFields.push('ownerName');
    }
    if (Array.isArray(body.wholesaleCategories)) {
      w.wholesaleCategories = body.wholesaleCategories.map(String);
      changedFields.push('wholesaleCategories');
    }

    if (sensitiveChanged && w.verificationStatus === 'verified') {
      w.verificationStatus = 'additional_docs_required';
      w.verificationNotes = 'Sensitive legal/tax registration fields modified via Settings — Admin re-verification required.';
    }

    await w.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'company_profile',
      action: 'COMPANY_PROFILE_UPDATED',
      summary: sensitiveChanged
        ? `Updated company profile (${changedFields.join(', ')}) — triggered re-verification`
        : `Updated company profile (${changedFields.join(', ') || 'no diff'})`,
      changes: { changedFields, sensitiveChanged, verificationStatus: w.verificationStatus },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.company_profile.updated',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: {
        wholesalerId: String(w._id),
        changedFields,
        sensitiveChanged,
        verificationStatus: w.verificationStatus,
      },
    });

    return ok(
      res,
      {
        companyName: w.companyName,
        verificationStatus: w.verificationStatus,
        sensitiveReverificationTriggered: sensitiveChanged,
        changedFields,
      },
      sensitiveChanged
        ? 'Company profile saved. Sensitive legal/tax fields changed — KYC re-verification required.'
        : 'Company profile updated cleanly.'
    );
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 3. BUSINESS DOCUMENTS & KYC
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/documents',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const docs = attachWholesalerSignedDocUrls(actor.wholesaler.documents || []);
    return ok(res, {
      verificationStatus: actor.wholesaler.verificationStatus || 'pending',
      documents: docs,
    });
  })
);

router.post(
  '/documents/upload',
  uploadDoc.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await resolveApprovedWholesalerActor(req, 'edit');
    if (!req.file) throw new AppError(400, 'Please attach a JPG, PNG, WEBP, or PDF document', 'FILE_REQUIRED');
    const saved = await savePrivateKycDocument({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalName: req.file.originalname,
      folder: 'kiranasetu/wholesaler-settings-docs',
    });
    const [withSigned] = attachWholesalerSignedDocUrls([saved]);
    return ok(res, withSigned, 'Document uploaded to secure vault', 201);
  })
);

router.post(
  '/documents',
  validate(
    z.object({
      docType: z.string().min(2).max(60),
      name: z.string().min(2).max(160),
      fileKey: z.string().min(4),
      url: z.string().optional(),
      storageType: z.enum(['local_private', 'cloudinary']).default('local_private'),
      mimeType: z.string().optional(),
      sizeBytes: z.number().int().min(1).optional(),
      documentNumber: z.string().max(80).optional(),
      expiryDate: z.string().optional(),
      submitNow: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const body = req.body;
    const docId = generateRef('WSDOC');
    const existingIdx = (w.documents || []).findIndex(
      (d) => d.docType === body.docType && d.status !== 'verified'
    );

    const newEntry = {
      docId,
      docType: body.docType,
      name: body.name,
      fileKey: body.fileKey,
      url: body.url || `/api/wholesalers/documents/file/${encodeURIComponent(body.fileKey)}`,
      storageType: body.storageType,
      mimeType: body.mimeType || 'application/pdf',
      sizeBytes: body.sizeBytes || 0,
      documentNumber: body.documentNumber || '',
      expiryDate: body.expiryDate ? new Date(body.expiryDate) : undefined,
      verified: false,
      status: body.submitNow ? ('submitted' as const) : ('not_submitted' as const),
      uploadedAt: new Date(),
      version: existingIdx >= 0 ? Number((w.documents[existingIdx].version || 1) + 1) : 1,
    };

    if (existingIdx >= 0) {
      const prev = w.documents[existingIdx];
      const history = Array.isArray(prev.previousVersions) ? [...prev.previousVersions] : [];
      history.push({ url: prev.url, fileKey: prev.fileKey, uploadedAt: prev.uploadedAt, status: prev.status });
      Object.assign(w.documents[existingIdx], newEntry, { previousVersions: history, docId: prev.docId || docId });
    } else {
      w.documents.push(newEntry as never);
    }

    await w.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'documents',
      action: 'DOCUMENT_UPLOADED',
      summary: `Uploaded ${body.docType} document (${body.name})`,
      changes: { docType: body.docType, docId: existingIdx >= 0 ? w.documents[existingIdx].docId : docId, status: newEntry.status },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.document.uploaded',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), docType: body.docType, status: newEntry.status },
    });

    return ok(res, { documents: attachWholesalerSignedDocUrls(w.documents) }, 'Business document saved', 201);
  })
);

router.post(
  '/documents/:docId/submit',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const target = (w.documents || []).find(
      (d) => d.docId === req.params.docId || String((d as { _id?: Types.ObjectId })._id || '') === req.params.docId
    );
    if (!target) throw new AppError(404, 'Document not found', 'NOT_FOUND');
    if (target.status === 'verified') {
      throw new AppError(400, 'Verified document does not need resubmission', 'ALREADY_VERIFIED');
    }
    target.status = 'submitted';
    await w.save();

    await publishDomainEvent({
      eventType: 'settings.document.uploaded',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), docId: req.params.docId, status: 'submitted' },
    });

    return ok(res, { documents: attachWholesalerSignedDocUrls(w.documents) }, 'Document submitted for Admin verification');
  })
);

router.delete(
  '/documents/:docId',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const idx = (w.documents || []).findIndex(
      (d) => d.docId === req.params.docId || String((d as { _id?: Types.ObjectId })._id || '') === req.params.docId
    );
    if (idx < 0) throw new AppError(404, 'Document not found', 'NOT_FOUND');
    const doc = w.documents[idx];
    if (doc.status === 'verified') {
      throw new AppError(400, 'Verified documents cannot be deleted directly', 'CANNOT_DELETE_VERIFIED_DOC');
    }
    w.documents.splice(idx, 1);
    await w.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'documents',
      action: 'DOCUMENT_DELETED',
      summary: `Removed unverified document ${doc.docType} (${doc.name})`,
      changes: { docId: req.params.docId, docType: doc.docType },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    return ok(res, { documents: attachWholesalerSignedDocUrls(w.documents) }, 'Document removed');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 4. BANK DETAILS (AES-256-GCM Encrypted + Re-verification Enforcement)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/bank-accounts',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rows = await WholesalerBankAccount.find({ wholesalerId: actor.wholesaler._id, isActive: true })
      .sort({ isPrimary: -1, createdAt: -1 })
      .lean();
    return ok(res, rows.map((r) => serializeBankAccount(r as unknown as Record<string, unknown>)));
  })
);

router.post(
  '/bank-accounts',
  validate(
    z.object({
      holderName: z.string().min(2).max(120),
      bankName: z.string().min(2).max(120),
      accountNumber: z.string().min(6).max(24),
      ifscCode: z.string().regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid 11-character IFSC code'),
      branchName: z.string().min(2).max(120),
      accountType: z.enum(['current', 'savings', 'od_cc']).default('current'),
      isPrimary: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const rawAcct = req.body.accountNumber.trim();
    const acctHash = sha256(`${w._id}:${rawAcct}`);
    const masked = `${'X'.repeat(Math.max(4, rawAcct.length - 4))}${rawAcct.slice(-4)}`;
    const ifsc = req.body.ifscCode.toUpperCase().trim();

    const dup = await WholesalerBankAccount.findOne({
      wholesalerId: w._id,
      accountNumberHash: acctHash,
      ifscCode: ifsc,
      isActive: true,
    });
    if (dup) throw new AppError(409, 'This bank account is already registered', 'DUPLICATE_BANK_ACCOUNT');

    const count = await WholesalerBankAccount.countDocuments({ wholesalerId: w._id, isActive: true });
    const makePrimary = req.body.isPrimary || count === 0;
    if (makePrimary) {
      await WholesalerBankAccount.updateMany({ wholesalerId: w._id, isActive: true }, { $set: { isPrimary: false } });
    }

    const created = await WholesalerBankAccount.create({
      wholesalerId: w._id,
      holderName: req.body.holderName.trim(),
      bankName: req.body.bankName.trim(),
      accountNumberMasked: masked,
      accountNumberEncrypted: encryptSensitive(rawAcct),
      accountNumberHash: acctHash,
      ifscCode: ifsc,
      branchName: req.body.branchName.trim(),
      accountType: req.body.accountType,
      verificationStatus: 'pending',
      isPrimary: makePrimary,
      isActive: true,
      createdBy: actor.actorId,
      history: [{ action: 'created', actorId: actor.actorId, actorName: actor.actorName, notes: 'Added via Settings' }],
    });

    if (makePrimary) {
      await syncPrimaryBankToWholesalerProfile(w._id);
    }

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'bank_details',
      action: 'BANK_ACCOUNT_ADDED',
      summary: `Added bank account ${req.body.bankName} (${masked})`,
      changes: { bankAccountId: String(created._id), ifscCode: ifsc, accountNumberMasked: masked },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.bank_account.updated',
      aggregateType: 'WholesalerBankAccount',
      aggregateId: String(created._id),
      payload: { wholesalerId: String(w._id), verificationStatus: created.verificationStatus, accountNumberMasked: masked },
    });

    return ok(res, serializeBankAccount(created.toObject() as unknown as Record<string, unknown>), 'Bank account encrypted and saved', 201);
  })
);

router.patch(
  '/bank-accounts/:id',
  validate(
    z.object({
      holderName: z.string().min(2).max(120).optional(),
      bankName: z.string().min(2).max(120).optional(),
      accountNumber: z.string().min(6).max(24).optional(),
      ifscCode: z.string().regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid 11-character IFSC code').optional(),
      branchName: z.string().min(2).max(120).optional(),
      accountType: z.enum(['current', 'savings', 'od_cc']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const bank = await WholesalerBankAccount.findOne({ _id: req.params.id, wholesalerId: w._id, isActive: true }).select('+accountNumberEncrypted +accountNumberHash');
    if (!bank) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    if (req.body.holderName !== undefined) bank.holderName = req.body.holderName.trim();
    if (req.body.bankName !== undefined) bank.bankName = req.body.bankName.trim();
    if (req.body.branchName !== undefined) bank.branchName = req.body.branchName.trim();
    if (req.body.accountType !== undefined) bank.accountType = req.body.accountType;
    if (req.body.ifscCode !== undefined) bank.ifscCode = req.body.ifscCode.toUpperCase().trim();
    if (req.body.accountNumber !== undefined) {
      const rawAcct = req.body.accountNumber.trim();
      bank.accountNumberMasked = `${'X'.repeat(Math.max(4, rawAcct.length - 4))}${rawAcct.slice(-4)}`;
      bank.accountNumberEncrypted = encryptSensitive(rawAcct);
      bank.accountNumberHash = sha256(`${w._id}:${rawAcct}`);
    }

    // Modifying any bank account detail mandates re-verification before payouts can use it
    bank.verificationStatus = 'reverification_required';
    bank.verifiedAt = undefined;
    bank.verifiedBy = undefined;
    bank.verifiedByName = undefined;
    bank.history.push({
      action: 'edited_reverification_required',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: 'Account details edited in Settings — payout blocked until re-verified',
      timestamp: new Date(),
    });
    await bank.save();

    if (bank.isPrimary) {
      await syncPrimaryBankToWholesalerProfile(w._id);
    }

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'bank_details',
      action: 'BANK_ACCOUNT_EDITED',
      summary: `Edited bank account ${bank.bankName} (${bank.accountNumberMasked}) — re-verification required`,
      changes: { bankAccountId: String(bank._id), verificationStatus: bank.verificationStatus },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.bank_account.updated',
      aggregateType: 'WholesalerBankAccount',
      aggregateId: String(bank._id),
      payload: { wholesalerId: String(w._id), verificationStatus: bank.verificationStatus },
    });

    return ok(
      res,
      serializeBankAccount(bank.toObject() as unknown as Record<string, unknown>),
      'Bank details updated. Re-verification is required before payout disbursement.'
    );
  })
);

router.post(
  '/bank-accounts/:id/set-primary',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const target = await WholesalerBankAccount.findOne({ _id: req.params.id, wholesalerId: w._id, isActive: true });
    if (!target) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');

    const hasOtherVerified = await WholesalerBankAccount.exists({
      wholesalerId: w._id,
      _id: { $ne: target._id },
      isActive: true,
      verificationStatus: 'verified',
    });
    if (hasOtherVerified && target.verificationStatus !== 'verified') {
      throw new AppError(400, 'Please verify this account before replacing an already verified primary settlement account', 'UNVERIFIED_PRIMARY_SWITCH');
    }

    await WholesalerBankAccount.updateMany({ wholesalerId: w._id, isActive: true }, { $set: { isPrimary: false } });
    target.isPrimary = true;
    target.history.push({ action: 'set_primary', actorId: actor.actorId, actorName: actor.actorName, timestamp: new Date() });
    await target.save();
    await syncPrimaryBankToWholesalerProfile(w._id);

    await publishDomainEvent({
      eventType: 'settings.bank_account.updated',
      aggregateType: 'WholesalerBankAccount',
      aggregateId: String(target._id),
      payload: { wholesalerId: String(w._id), isPrimary: true },
    });

    return ok(res, serializeBankAccount(target.toObject() as unknown as Record<string, unknown>), 'Primary settlement bank account updated');
  })
);

router.delete(
  '/bank-accounts/:id',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const target = await WholesalerBankAccount.findOne({ _id: req.params.id, wholesalerId: w._id, isActive: true });
    if (!target) throw new AppError(404, 'Bank account not found', 'NOT_FOUND');
    if (target.isPrimary) {
      throw new AppError(400, 'Cannot remove your primary settlement bank account. Set another account as primary first.', 'CANNOT_DELETE_PRIMARY');
    }
    target.isActive = false;
    target.history.push({ action: 'deactivated', actorId: actor.actorId, actorName: actor.actorName, timestamp: new Date() });
    await target.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'bank_details',
      action: 'BANK_ACCOUNT_REMOVED',
      summary: `Removed secondary bank account ${target.bankName} (${target.accountNumberMasked})`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });
    return ok(res, { removedId: String(target._id) }, 'Bank account removed');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 5. WAREHOUSE SETTINGS (Reuses WholesalerWarehouse & RBAC warehouse access)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/warehouses',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    await ensureDefaultWholesalerWarehouse(w._id);
    const warehouses = await WholesalerWarehouse.find({ wholesalerId: w._id }).sort({ isDefault: -1, createdAt: 1 }).lean();
    const visible = actor.restrictToAssignedWarehouses
      ? warehouses.filter((wh) => actor.assignedWarehouseIds.includes(String(wh._id)))
      : warehouses;
    return ok(res, visible);
  })
);

router.patch(
  '/warehouses/:id',
  validate(
    z.object({
      name: z.string().min(2).max(120).optional(),
      address: z.string().min(4).max(300).optional(),
      city: z.string().min(2).max(80).optional(),
      state: z.string().min(2).max(80).optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      managerName: z.string().max(120).optional(),
      managerMobile: z.string().max(24).optional(),
      contactEmail: z.string().email().optional().or(z.literal('')),
      operatingHours: z.object({ open: z.string().max(12), close: z.string().max(12) }).optional(),
      dispatchCutoffTime: z.string().max(12).optional(),
      isPrimary: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const warehouseId = String(req.params.id);
    assertWarehouseAccess(actor, warehouseId);
    const w = actor.wholesaler;
    const wh = await WholesalerWarehouse.findOne({ _id: warehouseId, wholesalerId: w._id });
    if (!wh) throw new AppError(404, 'Warehouse not found', 'NOT_FOUND');

    if (req.body.isActive === false && wh.isPrimary) {
      throw new AppError(400, 'Assign another warehouse as primary before deactivating this one', 'CANNOT_DEACTIVATE_DEFAULT_WAREHOUSE');
    }
    if (req.body.isPrimary) {
      await WholesalerWarehouse.updateMany({ wholesalerId: w._id }, { $set: { isPrimary: false } });
      wh.isPrimary = true;
    }

    const keys = ['name', 'address', 'city', 'state', 'pincode', 'managerName', 'managerMobile', 'contactEmail', 'operatingHours', 'dispatchCutoffTime', 'isActive'] as const;
    for (const k of keys) {
      if (req.body[k] !== undefined) {
        (wh as unknown as Record<string, unknown>)[k] = req.body[k];
      }
    }
    await wh.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'warehouses',
      action: 'WAREHOUSE_SETTINGS_UPDATED',
      summary: `Updated warehouse ${wh.name} (${wh.code})`,
      changes: { warehouseId: String(wh._id), ...req.body },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.warehouse.updated',
      aggregateType: 'WholesalerWarehouse',
      aggregateId: String(wh._id),
      payload: { wholesalerId: String(w._id), warehouseId: String(wh._id), isActive: wh.isActive },
    });

    return ok(res, wh, 'Warehouse settings updated');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 6. SERVICE PIN CODES & SERVICEABLE LOCATIONS (Synced with Checkout & Logistics)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/service-areas',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const warehouses = await WholesalerWarehouse.find({ wholesalerId: w._id, isActive: true }).select('_id name code city pincode').lean();

    const configs = Array.isArray(w.serviceAreaConfigs) && w.serviceAreaConfigs.length > 0
      ? w.serviceAreaConfigs
      : (w.serviceablePincodes || []).map((pin) => ({
          pincode: pin,
          city: w.city,
          state: w.state,
          deliveryAvailable: true,
          warehouseId: warehouses[0]?._id,
          estimatedDeliveryHours: w.dispatchTimeHours || 24,
          minOrderPaise: w.minOrderPaise || 0,
          deliveryChargePaise: w.deliveryChargePaise || 0,
          isActive: true,
        }));

    return ok(res, {
      areas: configs,
      activePincodes: w.serviceablePincodes || [],
      warehouses,
    });
  })
);

router.post(
  '/service-areas',
  validate(
    z.object({
      pincode: z.string().regex(/^\d{6}$/, 'PIN code must be 6 digits'),
      city: z.string().min(2).max(80).optional(),
      state: z.string().min(2).max(80).optional(),
      deliveryAvailable: z.boolean().default(true),
      warehouseId: z.string().optional(),
      estimatedDeliveryHours: z.number().int().min(1).max(720).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      deliveryChargePaise: z.number().int().min(0).optional(),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    if (req.body.warehouseId) {
      assertWarehouseAccess(actor, req.body.warehouseId);
    }

    const existing = Array.isArray(w.serviceAreaConfigs) ? [...w.serviceAreaConfigs] : [];
    const pin = String(req.body.pincode).trim();
    const idx = existing.findIndex((c) => c.pincode === pin);
    const payload = {
      pincode: pin,
      city: req.body.city?.trim() || w.city,
      state: req.body.state?.trim() || w.state,
      deliveryAvailable: Boolean(req.body.deliveryAvailable),
      warehouseId: req.body.warehouseId ? new Types.ObjectId(req.body.warehouseId) : undefined,
      estimatedDeliveryHours: req.body.estimatedDeliveryHours ?? w.dispatchTimeHours ?? 24,
      minOrderPaise: req.body.minOrderPaise ?? w.minOrderPaise ?? 0,
      deliveryChargePaise: req.body.deliveryChargePaise ?? w.deliveryChargePaise ?? 0,
      isActive: Boolean(req.body.isActive),
      updatedAt: new Date(),
      updatedBy: actor.actorId,
    };

    if (idx >= 0) existing[idx] = payload;
    else existing.push(payload);

    w.serviceAreaConfigs = existing;
    const syncedPincodes = await syncWholesalerServiceAreas(w, actor.actorId);

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'service_pincodes',
      action: idx >= 0 ? 'SERVICE_AREA_UPDATED' : 'SERVICE_AREA_ADDED',
      summary: `${idx >= 0 ? 'Updated' : 'Added'} serviceability for PIN ${pin}`,
      changes: { pincode: pin, isActive: payload.isActive, deliveryAvailable: payload.deliveryAvailable },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.serviceability.updated',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), pincode: pin, activePincodesCount: syncedPincodes.length },
    });

    return ok(res, { areas: w.serviceAreaConfigs, activePincodes: syncedPincodes }, `Serviceability saved for ${pin}`, 201);
  })
);

router.patch(
  '/service-areas/:pincode',
  validate(
    z.object({
      city: z.string().min(2).max(80).optional(),
      state: z.string().min(2).max(80).optional(),
      deliveryAvailable: z.boolean().optional(),
      warehouseId: z.string().optional().nullable(),
      estimatedDeliveryHours: z.number().int().min(1).max(720).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      deliveryChargePaise: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const pin = String(req.params.pincode).trim();
    const list = Array.isArray(w.serviceAreaConfigs) ? [...w.serviceAreaConfigs] : [];
    const idx = list.findIndex((c) => c.pincode === pin);
    if (idx < 0) {
      if ((w.serviceablePincodes || []).includes(pin)) {
        list.push({ pincode: pin, city: w.city, state: w.state, deliveryAvailable: true, isActive: true });
      } else {
        throw new AppError(404, 'Service PIN code entry not found', 'NOT_FOUND');
      }
    }
    const targetIdx = list.findIndex((c) => c.pincode === pin);
    Object.assign(list[targetIdx], {
      ...req.body,
      warehouseId: req.body.warehouseId === null ? undefined : req.body.warehouseId ? new Types.ObjectId(req.body.warehouseId) : list[targetIdx].warehouseId,
      updatedAt: new Date(),
      updatedBy: actor.actorId,
    });
    w.serviceAreaConfigs = list;
    const syncedPincodes = await syncWholesalerServiceAreas(w, actor.actorId);

    await publishDomainEvent({
      eventType: 'settings.serviceability.updated',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), pincode: pin, activePincodesCount: syncedPincodes.length },
    });

    return ok(res, { areas: w.serviceAreaConfigs, activePincodes: syncedPincodes }, `Updated PIN ${pin}`);
  })
);

router.delete(
  '/service-areas/:pincode',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const pin = String(req.params.pincode).trim();
    const existing = Array.isArray(w.serviceAreaConfigs) ? [...w.serviceAreaConfigs] : [];
    w.serviceAreaConfigs = existing.filter((c) => c.pincode !== pin);
    w.serviceablePincodes = (w.serviceablePincodes || []).filter((p) => p !== pin);
    const syncedPincodes = await syncWholesalerServiceAreas(w, actor.actorId);

    await publishDomainEvent({
      eventType: 'settings.serviceability.updated',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), removedPincode: pin, activePincodesCount: syncedPincodes.length },
    });

    return ok(res, { areas: w.serviceAreaConfigs, activePincodes: syncedPincodes }, `Removed PIN ${pin}`);
  })
);

router.post(
  '/service-areas/import',
  validate(
    z.object({
      csvText: z.string().optional(),
      entries: z
        .array(
          z.object({
            pincode: z.string().regex(/^\d{6}$/),
            city: z.string().optional(),
            state: z.string().optional(),
            estimatedDeliveryHours: z.number().int().min(1).max(720).optional(),
            minOrderPaise: z.number().int().min(0).optional(),
            deliveryChargePaise: z.number().int().min(0).optional(),
            deliveryAvailable: z.boolean().optional(),
          })
        )
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;

    const parsedRows: Array<{
      pincode: string;
      city?: string;
      state?: string;
      estimatedDeliveryHours?: number;
      minOrderPaise?: number;
      deliveryChargePaise?: number;
      deliveryAvailable: boolean;
      isActive: boolean;
    }> = [];

    if (Array.isArray(req.body.entries)) {
      for (const e of req.body.entries) {
        parsedRows.push({
          pincode: e.pincode,
          city: e.city || w.city,
          state: e.state || w.state,
          estimatedDeliveryHours: e.estimatedDeliveryHours ?? w.dispatchTimeHours ?? 24,
          minOrderPaise: e.minOrderPaise ?? w.minOrderPaise ?? 0,
          deliveryChargePaise: e.deliveryChargePaise ?? w.deliveryChargePaise ?? 0,
          deliveryAvailable: e.deliveryAvailable ?? true,
          isActive: true,
        });
      }
    } else if (req.body.csvText) {
      const lines = String(req.body.csvText)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        if (/^pincode/i.test(line)) continue;
        const [pinRaw, city, state, hrs, minRs, chgRs] = line.split(',').map((s) => s.trim());
        if (!/^\d{6}$/.test(pinRaw || '')) continue;
        parsedRows.push({
          pincode: pinRaw,
          city: city || w.city,
          state: state || w.state,
          estimatedDeliveryHours: Number(hrs) > 0 ? Math.min(720, Math.round(Number(hrs))) : w.dispatchTimeHours || 24,
          minOrderPaise: Number(minRs) >= 0 ? Math.round(Number(minRs) * 100) : w.minOrderPaise || 0,
          deliveryChargePaise: Number(chgRs) >= 0 ? Math.round(Number(chgRs) * 100) : w.deliveryChargePaise || 0,
          deliveryAvailable: true,
          isActive: true,
        });
      }
    }

    if (parsedRows.length === 0) {
      throw new AppError(400, 'Provide valid 6-digit PIN codes in CSV or JSON list', 'VALIDATION_ERROR');
    }

    const map = new Map<string, NonNullable<typeof w.serviceAreaConfigs>[number]>();
    for (const c of w.serviceAreaConfigs || []) map.set(c.pincode, c);
    for (const r of parsedRows) map.set(r.pincode, { ...r, updatedAt: new Date(), updatedBy: actor.actorId });

    w.serviceAreaConfigs = Array.from(map.values());
    const syncedPincodes = await syncWholesalerServiceAreas(w, actor.actorId);

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'service_pincodes',
      action: 'SERVICE_AREAS_IMPORTED',
      summary: `Imported ${parsedRows.length} service PIN code entries`,
      changes: { importedCount: parsedRows.length, totalActive: syncedPincodes.length },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.serviceability.updated',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      payload: { wholesalerId: String(w._id), activePincodesCount: syncedPincodes.length },
    });

    return ok(res, { importedCount: parsedRows.length, areas: w.serviceAreaConfigs, activePincodes: syncedPincodes }, `Imported ${parsedRows.length} service PIN codes`);
  })
);

router.get(
  '/service-areas/export',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const w = actor.wholesaler;
    const rows = (w.serviceAreaConfigs && w.serviceAreaConfigs.length > 0
      ? w.serviceAreaConfigs
      : (w.serviceablePincodes || []).map((p) => ({
          pincode: p,
          city: w.city,
          state: w.state,
          estimatedDeliveryHours: w.dispatchTimeHours || 24,
          minOrderPaise: w.minOrderPaise || 0,
          deliveryChargePaise: w.deliveryChargePaise || 0,
          deliveryAvailable: true,
          isActive: true,
        }))
    ).map((r) => [
      csvCell(r.pincode),
      csvCell(r.city || ''),
      csvCell(r.state || ''),
      csvCell(r.estimatedDeliveryHours ?? 24),
      csvCell(((r.minOrderPaise || 0) / 100).toFixed(2)),
      csvCell(((r.deliveryChargePaise || 0) / 100).toFixed(2)),
      csvCell(r.deliveryAvailable ? 'Yes' : 'No'),
      csvCell(r.isActive ? 'Active' : 'Inactive'),
    ]);

    const csv = buildCsvBuffer(
      ['PIN Code', 'City', 'State', 'Est Delivery Hours', 'Min Order (INR)', 'Delivery Charge (INR)', 'Delivery Available', 'Status'],
      rows
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="wholesaler-service-pincodes-${w.wholesalerCode || 'export'}.csv"`);
    return res.status(200).send(csv);
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 7. DELIVERY CONFIGURATION
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/delivery',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const settings = await getOrCreateLogisticsSettings(w._id, w.serviceablePincodes || []);
    return ok(res, {
      settings,
      wholesalerDefaults: {
        deliveryAvailable: w.deliveryAvailable,
        deliveryRadiusKm: settings.deliveryRadiusKm ?? w.deliveryRadiusKm ?? 25,
        deliveryDays: settings.deliveryWorkingDays?.length ? settings.deliveryWorkingDays : w.deliveryDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        dispatchTimeHours: w.dispatchTimeHours || 24,
        minOrderPaise: settings.minOrderPaise ?? w.minOrderPaise ?? 0,
        deliveryChargePaise: settings.defaultDeliveryChargePaise ?? w.deliveryChargePaise ?? 0,
        freeDeliveryAbovePaise: settings.freeDeliveryAbovePaise ?? w.freeDeliveryAbovePaise ?? 0,
      },
    });
  })
);

router.patch(
  '/delivery',
  validate(
    z.object({
      enabledMethods: z.array(z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup'])).min(1).optional(),
      deliveryPartners: z.array(z.string().min(1)).optional(),
      deliveryRadiusKm: z.number().min(1).max(2000).optional(),
      deliveryWorkingDays: z.array(z.string()).min(1).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      defaultDeliveryChargePaise: z.number().int().min(0).optional(),
      freeDeliveryAbovePaise: z.number().int().min(0).optional(),
      dispatchCutoffHour: z.number().int().min(0).max(23).optional(),
      estimatedDaysDefault: z.number().int().min(1).max(30).optional(),
      dispatchTimeHours: z.number().int().min(1).max(720).optional(),
      requireProofOfDelivery: z.boolean().optional(),
      requireOtpConfirmation: z.boolean().optional(),
      allowPartialDelivery: z.boolean().optional(),
      maxFailedAttempts: z.number().int().min(1).max(10).optional(),
      chargePolicy: z.enum(['first_dispatch', 'pro_rata_partial', 'every_dispatch']).optional(),
      deliveryAvailable: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const settings = await getOrCreateLogisticsSettings(w._id, w.serviceablePincodes || []);

    const fields = [
      'enabledMethods',
      'deliveryPartners',
      'deliveryRadiusKm',
      'deliveryWorkingDays',
      'minOrderPaise',
      'defaultDeliveryChargePaise',
      'freeDeliveryAbovePaise',
      'dispatchCutoffHour',
      'estimatedDaysDefault',
      'requireProofOfDelivery',
      'requireOtpConfirmation',
      'allowPartialDelivery',
      'maxFailedAttempts',
      'chargePolicy',
    ] as const;

    for (const f of fields) {
      if (req.body[f] !== undefined) {
        (settings as unknown as Record<string, unknown>)[f] = req.body[f];
      }
    }
    settings.updatedBy = actor.actorId;
    await settings.save();

    if (req.body.deliveryAvailable !== undefined) w.deliveryAvailable = req.body.deliveryAvailable;
    if (req.body.deliveryRadiusKm !== undefined) w.deliveryRadiusKm = req.body.deliveryRadiusKm;
    if (req.body.deliveryWorkingDays !== undefined) w.deliveryDays = req.body.deliveryWorkingDays;
    if (req.body.minOrderPaise !== undefined) w.minOrderPaise = req.body.minOrderPaise;
    if (req.body.defaultDeliveryChargePaise !== undefined) w.deliveryChargePaise = req.body.defaultDeliveryChargePaise;
    if (req.body.freeDeliveryAbovePaise !== undefined) w.freeDeliveryAbovePaise = req.body.freeDeliveryAbovePaise;
    if (req.body.dispatchTimeHours !== undefined) w.dispatchTimeHours = req.body.dispatchTimeHours;
    await w.save();

    await writeSettingsAudit({
      wholesalerId: w._id,
      section: 'delivery',
      action: 'DELIVERY_CONFIG_UPDATED',
      summary: 'Updated B2B delivery configuration & charges',
      changes: req.body,
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.delivery.updated',
      aggregateType: 'WholesalerLogisticsSettings',
      aggregateId: String(settings._id),
      payload: { wholesalerId: String(w._id), enabledMethods: settings.enabledMethods },
    });

    return ok(res, settings, 'Delivery configuration saved and synced');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 8. NOTIFICATION SETTINGS (Synced with User.notificationPrefs)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/notifications',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const prefs = await getOrCreateNotifPrefs(actor.wholesaler._id, actor.actorId);
    return ok(res, prefs);
  })
);

router.patch(
  '/notifications',
  validate(
    z.object({
      channels: z
        .object({
          inApp: z.boolean().optional(),
          email: z.boolean().optional(),
          sms: z.boolean().optional(),
          whatsapp: z.boolean().optional(),
        })
        .optional(),
      frequencyLimitPerHour: z.number().int().min(1).max(1000).optional(),
      events: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const prefs = await getOrCreateNotifPrefs(actor.wholesaler._id, actor.actorId);

    if (req.body.channels) {
      prefs.channels = { ...prefs.channels, ...req.body.channels };
    }
    if (req.body.frequencyLimitPerHour !== undefined) {
      prefs.frequencyLimitPerHour = req.body.frequencyLimitPerHour;
    }
    if (req.body.events) {
      const currentEvents = JSON.parse(JSON.stringify(prefs.events || {})) as Record<string, Record<string, boolean>>;
      for (const [group, map] of Object.entries(req.body.events as Record<string, Record<string, boolean>>)) {
        if (currentEvents[group]) {
          currentEvents[group] = { ...currentEvents[group], ...map };
        }
      }
      prefs.events = currentEvents as typeof prefs.events;
    }
    prefs.updatedBy = actor.actorId;
    await prefs.save();

    await User.updateOne(
      { _id: actor.actorId },
      {
        $set: {
          'notificationPrefs.inApp': prefs.channels.inApp,
          'notificationPrefs.email': prefs.channels.email,
          'notificationPrefs.sms': prefs.channels.sms,
          'notificationPrefs.whatsapp': prefs.channels.whatsapp,
        },
      }
    );

    await writeSettingsAudit({
      wholesalerId: actor.wholesaler._id,
      section: 'notifications',
      action: 'NOTIFICATION_PREFS_UPDATED',
      summary: 'Updated channel & alert notification preferences',
      changes: req.body,
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.notification.updated',
      aggregateType: 'WholesalerNotificationPreference',
      aggregateId: String(prefs._id),
      payload: { wholesalerId: String(actor.wholesaler._id), userId: String(actor.actorId), channels: prefs.channels },
    });

    return ok(res, prefs, 'Notification preferences saved');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 9. LEGAL AGREEMENTS & EXPLICIT ACCEPTANCE
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/legal-agreements',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const [templates, signed, assignedAgreements] = await Promise.all([
      AgreementTemplate.find({ agreementType: { $in: ['wholesaler', 'platform', 'commission'] }, isActive: true })
        .sort({ updatedAt: -1 })
        .lean(),
      SignedAgreement.find({ partyId: w._id }).sort({ signedAt: -1 }).lean(),
      LegalAgreement.find({
        $or: [{ partnerId: w._id }, { recipientUserId: w.ownerId }],
        agreementType: { $in: ['wholesaler', 'platform', 'commission'] },
      })
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    return ok(res, { templates, signed, assignedAgreements });
  })
);

router.post(
  '/legal-agreements/:templateId/accept',
  validate(
    z.object({
      declarationChecked: z.boolean(),
      signatureName: z.string().min(2).max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    if (!req.body.declarationChecked) {
      throw new AppError(400, 'Explicit agreement declaration acceptance is required', 'DECLARATION_REQUIRED');
    }
    const tpl = await AgreementTemplate.findById(req.params.templateId);
    if (!tpl) throw new AppError(404, 'Agreement template not found', 'NOT_FOUND');

    const signed = await SignedAgreement.findOneAndUpdate(
      { templateId: tpl._id, partyId: actor.wholesaler._id },
      {
        templateId: tpl._id,
        agreementType: tpl.agreementType,
        partyType: 'wholesaler',
        partyId: actor.wholesaler._id,
        partyName: actor.wholesaler.companyName,
        templateVersion: tpl.version,
        status: 'signed',
        signedAt: new Date(),
        acceptedIp: req.ip,
        acceptedByUserId: actor.actorId,
      },
      { upsert: true, new: true }
    );

    await writeSettingsAudit({
      wholesalerId: actor.wholesaler._id,
      section: 'legal_agreements',
      action: 'LEGAL_AGREEMENT_ACCEPTED',
      summary: `Accepted legal agreement "${tpl.title}" v${tpl.version}`,
      changes: { templateId: String(tpl._id), templateVersion: tpl.version, acceptedIp: req.ip },
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.legal_agreement.accepted',
      aggregateType: 'SignedAgreement',
      aggregateId: String(signed._id),
      payload: {
        wholesalerId: String(actor.wholesaler._id),
        templateId: String(tpl._id),
        templateVersion: tpl.version,
      },
    });

    return ok(res, signed, 'Legal agreement accepted & recorded with timestamp', 201);
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 10. SUPPORT TICKETS (Real-time Ticket & Reply Flow)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/support-tickets',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const status = req.query.status ? String(req.query.status) : undefined;
    const filter: Record<string, unknown> = { userId: actor.actorId };
    if (status && status !== 'all') filter.status = status;

    const tickets = await SupportTicket.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, tickets);
  })
);

router.post(
  '/support-tickets',
  validate(
    z.object({
      category: z.enum(['order', 'payment', 'credit', 'lending', 'seller', 'other', 'technical', 'billing', 'kyc']).default('seller'),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
      subject: z.string().min(3).max(200),
      description: z.string().min(5).max(4000),
      relatedOrderNumber: z.string().max(60).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const settings = await getOrCreateSupportSettings();
    const sla = computeSlaDeadlines(settings, req.body.priority);

    const mappedCategory = (['technical', 'billing', 'kyc'].includes(req.body.category) ? 'seller' : req.body.category) as
      | 'order'
      | 'payment'
      | 'credit'
      | 'lending'
      | 'seller'
      | 'other';

    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: actor.actorId,
      ticketType: 'wholesaler',
      category: mappedCategory,
      priority: req.body.priority,
      subject: req.body.subject.trim(),
      description: req.body.description.trim(),
      relatedOrderNumber: req.body.relatedOrderNumber?.trim(),
      linkedEntityType: 'Wholesaler',
      linkedEntityId: actor.wholesaler._id,
      linkedEntityRef: actor.wholesaler.wholesalerCode || actor.wholesaler.companyName,
      city: actor.wholesaler.city,
      pincode: actor.wholesaler.pincode,
      firstResponseDeadline: sla.firstResponseDeadline,
      slaDeadline: sla.slaDeadline,
      slaStatus: 'within_sla',
      statusHistory: [{ newStatus: 'open', actorId: actor.actorId, actorName: actor.actorName, timestamp: new Date() }],
    });

    await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: actor.actorId,
      senderName: actor.actorName,
      senderRole: 'wholesaler',
      isInternal: false,
      body: req.body.description.trim(),
    });

    await recordSupportAudit({
      ticketId: ticket._id,
      ticketNumber: ticket.ticketNumber,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: 'wholesaler',
      action: 'TICKET_CREATED',
      newState: 'open',
      reason: `Wholesaler created ticket ${ticket.ticketNumber}: ${ticket.subject}`,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'settings.support_ticket.created',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { wholesalerId: String(actor.wholesaler._id), ticketNumber: ticket.ticketNumber },
    });

    return ok(res, ticket, 'Support ticket created', 201);
  })
);

router.post(
  '/support-tickets/:id/replies',
  validate(z.object({ message: z.string().min(1).max(3000) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const ticket = await SupportTicket.findOne({ _id: req.params.id, userId: actor.actorId });
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');

    const msg = await TicketMessage.create({
      messageRef: generateRef('MSG'),
      ticketId: ticket._id,
      senderId: actor.actorId,
      senderName: actor.actorName,
      senderRole: 'wholesaler',
      isInternal: false,
      body: req.body.message.trim(),
    });

    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: actor.actorId,
      senderName: actor.actorName,
      senderRole: 'wholesaler',
      message: req.body.message.trim(),
      createdAt: new Date(),
    });
    if (ticket.status === 'resolved' || ticket.status === 'closed') {
      ticket.status = 'open';
    }
    await ticket.save();

    await publishDomainEvent({
      eventType: 'settings.support_ticket.updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { wholesalerId: String(actor.wholesaler._id), ticketNumber: ticket.ticketNumber },
    });

    return ok(res, { ticket, reply: msg }, 'Reply posted', 201);
  })
);

router.post(
  '/support-tickets/:id/reopen',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const ticket = await SupportTicket.findOne({ _id: req.params.id, userId: actor.actorId });
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    const prev = ticket.status;
    ticket.status = 'open';
    ticket.statusHistory = ticket.statusHistory || [];
    ticket.statusHistory.push({
      previousStatus: prev,
      newStatus: 'open',
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: 'Reopened from Wholesaler Settings',
      timestamp: new Date(),
    });
    await ticket.save();

    await publishDomainEvent({
      eventType: 'settings.support_ticket.updated',
      aggregateType: 'SupportTicket',
      aggregateId: String(ticket._id),
      payload: { wholesalerId: String(actor.wholesaler._id), ticketNumber: ticket.ticketNumber, status: 'open' },
    });

    return ok(res, ticket, 'Support ticket reopened');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 11. SECURITY SETTINGS OVERVIEW (Delegates granular 2FA/sessions to /security/*)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/security',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const profile = await WholesalerSecurityProfile.findOne({ wholesalerId: actor.wholesaler._id }).lean();
    const sessions = await Session.find({ userId: actor.actorId, isRevoked: false, expiresAt: { $gt: new Date() } })
      .sort({ lastActiveAt: -1 })
      .lean();
    return ok(res, {
      twoFactorEnabled: Boolean(profile?.twoFactorEnabled),
      loginAlertsEnabled: profile?.protectionPolicy?.loginAlertsEnabled ?? true,
      securityAlertsEnabled: profile?.protectionPolicy?.securityAlertsEnabled ?? true,
      sessionExpiryHours: profile?.protectionPolicy?.sessionExpiryHours ?? 24,
      idleTimeoutMinutes: profile?.protectionPolicy?.idleTimeoutMinutes ?? 480,
      lastPasswordChangedAt: profile?.passwordLastChangedAt || null,
      activeSessionsCount: sessions.length,
    });
  })
);

router.patch(
  '/security',
  validate(
    z.object({
      loginAlertsEnabled: z.boolean().optional(),
      securityAlertsEnabled: z.boolean().optional(),
      newDeviceVerification: z.boolean().optional(),
      suspiciousLoginDetection: z.boolean().optional(),
      sessionExpiryHours: z.number().int().min(1).max(720).optional(),
      idleTimeoutMinutes: z.number().int().min(5).max(1440).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const policyUpdates: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.body)) {
      if (v !== undefined) policyUpdates[`protectionPolicy.${k}`] = v;
    }
    const profile = await WholesalerSecurityProfile.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id },
      { $set: { ...policyUpdates, userId: actor.actorId } },
      { upsert: true, new: true }
    );

    await writeSettingsAudit({
      wholesalerId: actor.wholesaler._id,
      section: 'security',
      action: 'SECURITY_POLICY_UPDATED',
      summary: 'Updated wholesaler account security policy',
      changes: req.body,
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    await publishDomainEvent({
      eventType: 'settings.security.updated',
      aggregateType: 'WholesalerSecurityProfile',
      aggregateId: String(profile._id),
      payload: { wholesalerId: String(actor.wholesaler._id) },
    });

    return ok(res, profile, 'Security preferences updated');
  })
);

// ──────────────────────────────────────────────────────────────────────────────
// 12. ACCOUNT PREFERENCES (Language, Timezone, Date/Currency Formats, Dashboard)
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/preferences',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const prefs = await getOrCreateAccountPrefs(actor.wholesaler._id, actor.actorId);
    return ok(res, prefs);
  })
);

router.patch(
  '/preferences',
  validate(
    z.object({
      language: z.enum(['en', 'hi']).optional(),
      timezone: z.string().min(2).max(60).optional(),
      dateFormat: z.enum(['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY']).optional(),
      currencyDisplay: z.enum(['INR', 'INR_LAKHS']).optional(),
      defaultDashboardRange: z.enum(['today', '7d', '30d', 'this_month']).optional(),
      compactTables: z.boolean().optional(),
      showDashboardCharts3D: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const prefs = await getOrCreateAccountPrefs(actor.wholesaler._id, actor.actorId);

    const fields = [
      'language',
      'timezone',
      'dateFormat',
      'currencyDisplay',
      'defaultDashboardRange',
      'compactTables',
      'showDashboardCharts3D',
    ] as const;

    for (const f of fields) {
      if (req.body[f] !== undefined) {
        (prefs as unknown as Record<string, unknown>)[f] = req.body[f];
      }
    }
    await prefs.save();

    if (req.body.language !== undefined) {
      await User.updateOne({ _id: actor.actorId }, { $set: { preferredLanguage: req.body.language } });
    }

    await writeSettingsAudit({
      wholesalerId: actor.wholesaler._id,
      section: 'preferences',
      action: 'ACCOUNT_PREFERENCES_UPDATED',
      summary: `Updated account preferences (${Object.keys(req.body).join(', ')})`,
      changes: req.body,
      actorId: actor.actorId,
      actorName: actor.actorName,
      req,
    });

    return ok(res, prefs, 'Account preferences saved');
  })
);

export default router;
