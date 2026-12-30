import fs from 'fs';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { resolvePrivateKycPath, savePrivateKycDocument } from '../../integrations/cloudinary.js';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { authLimiter, validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop } from '../../models/Business.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import {
  LegalAgreement,
  LegalAgreementAcceptance,
  LegalAgreementVersion,
} from '../../models/LegalAgreementManagement.js';
import { AuditLog, SupportTicket } from '../../models/Platform.js';
import { LoginHistory } from '../../models/RbacManagement.js';
import {
  RetailerBankAccount,
  RetailerDeliverySlot,
  RetailerStaffAuditLog,
} from '../../models/RetailerErp.js';
import { Session, User } from '../../models/User.js';
import { createSessionTokens } from '../auth/auth.routes.js';
import { publishDomainEvent } from '../../services/events.js';
import { syncExpiredAgreements } from '../../services/legalAgreementService.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { notificationService } from '../../services/notifications.js';
import { emitRetailerDashboardEvent, getShopTenantUserIds } from '../../services/retailerDashboardService.js';
import { getOrCreateRetailerDeliverySettings } from '../../services/retailerDeliveryService.js';
import { sanitizeBankAccountView, syncLegacyShopBankAccount } from '../../services/retailerFinanceService.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

const ALLOWED_DOC_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const uploadBusinessDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
      cb(new AppError(400, 'Only JPG, JPEG, PNG, WEBP, or PDF files (max 5MB) are allowed', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

const SUPPORTED_DOC_TYPES = [
  'gst_certificate',
  'pan_card',
  'business_registration',
  'shop_license',
  'fssai_license',
  'other',
] as const;

const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function buildDefaultNotificationPrefs() {
  return {
    orders: true,
    orderAcceptance: true,
    orderCancellation: true,
    deliveryUpdates: true,
    paymentUpdates: true,
    lowStock: true,
    b2bOrders: true,
    khataDue: true,
    wholesalerCredit: true,
    payouts: true,
    staffSecurityAlerts: true,
    documentUpdates: true,
    promotions: true,
    inAppEnabled: true,
    smsEnabled: true,
    emailEnabled: true,
    pushEnabled: false,
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
  };
}

function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters long';
  if (!/[A-Z]/.test(pw)) return 'Password must contain at least one uppercase letter';
  if (!/[a-z]/.test(pw)) return 'Password must contain at least one lowercase letter';
  if (!/\d/.test(pw)) return 'Password must contain at least one numeric digit';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must contain at least one special character';
  return null;
}

function enrichShopDocument(
  d: {
    docId?: string;
    docType: string;
    name: string;
    url?: string;
    fileKey?: string;
    storageType?: string;
    mimeType?: string;
    sizeBytes?: number;
    status: string;
    rejectionReason?: string;
    version?: number;
    previousVersions?: unknown[];
    verifiedAt?: Date;
    expiresAt?: Date;
    uploadedAt: Date;
  },
  now: Date
) {
  const docId = d.docId || `DOC-${String(d.docType).toUpperCase()}`;
  const expiresAtDate = d.expiresAt ? new Date(d.expiresAt) : null;
  const daysUntilExpiry = expiresAtDate ? Math.ceil((expiresAtDate.getTime() - now.getTime()) / 86400000) : null;
  const isExpired = Boolean(expiresAtDate && expiresAtDate.getTime() < now.getTime());
  const isExpiringSoon = Boolean(!isExpired && daysUntilExpiry !== null && daysUntilExpiry <= 30);
  const effectiveStatus = isExpired && d.status === 'verified' ? 'expired' : d.status;

  return {
    docId,
    docType: d.docType,
    name: d.name,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    storageType: d.storageType || 'local_private',
    status: effectiveStatus,
    rejectionReason: d.rejectionReason || null,
    version: d.version || 1,
    previousVersionsCount: (d.previousVersions || []).length,
    verifiedAt: d.verifiedAt || null,
    expiresAt: d.expiresAt || null,
    daysUntilExpiry,
    isExpired,
    isExpiringSoon,
    uploadedAt: d.uploadedAt,
    // Strictly private authenticated view URL (never a raw public URL)
    viewUrl: `/api/retailer/settings/documents/${encodeURIComponent(docId)}/view`,
  };
}

async function recordSettingsChangeAudit(params: {
  shopId: Types.ObjectId;
  req: AuthenticatedRequest;
  roleCode: string;
  action: string;
  module: 'settings' | 'security' | 'documents' | 'store';
  description: string;
  details?: Record<string, unknown>;
}) {
  await RetailerStaffAuditLog.create({
    shopId: params.shopId,
    actorId: params.req.user!._id,
    actorName: params.req.user!.fullName,
    roleCode: params.roleCode,
    action: params.action,
    module: params.module,
    description: params.description,
    resourceType: 'Shop',
    resourceId: String(params.shopId),
    details: params.details || {},
    ipAddress: params.req.ip,
    outcome: 'success',
  }).catch(() => undefined);

  await recordAudit({
    actorId: params.req.user!._id,
    actorRole: params.req.user!.activeRole,
    action: params.action,
    resourceType: 'Shop',
    resourceId: String(params.shopId),
    details: params.details,
    req: params.req,
  }).catch(() => undefined);
}

export function createRetailerSettingsRouter() {
  const r = Router();

  // 17.1 SETTINGS DASHBOARD (Real Database Aggregations Across All 9 Settings Pillars)
  r.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode, permissions } = await resolveRetailerShopAccess(req.user!._id, [
        'settings.manage',
        'store.manage',
        'dashboard.view',
      ]);

      await syncExpiredAgreements().catch(() => undefined);
      const now = new Date();
      const user = await User.findById(req.user!._id).select('twoFactorEnabled passwordUpdatedAt lastLoginAt').lean();

      const [
        bankAccounts,
        deliverySettings,
        deliverySlotsCount,
        legalAgreements,
        openTicketsCount,
        totalTicketsCount,
        activeSessionsCount,
        failedLoginsCount,
        recentAuditLogs,
      ] = await Promise.all([
        syncLegacyShopBankAccount(shop),
        getOrCreateRetailerDeliverySettings(shop._id),
        RetailerDeliverySlot.countDocuments({ shopId: shop._id, isActive: true }),
        LegalAgreement.find({
          status: { $nin: ['draft', 'review', 'rejected'] },
          $or: [{ recipientUserId: shop.ownerId }, { partnerType: 'shop', partnerId: shop._id }],
        }).lean(),
        SupportTicket.countDocuments({
          userId: req.user!._id,
          status: { $in: ['new', 'open', 'in_progress', 'waiting_on_user', 'awaiting_response', 'escalated', 'reopened'] },
        }),
        SupportTicket.countDocuments({ userId: req.user!._id }),
        Session.countDocuments({ userId: req.user!._id, revokedAt: { $exists: false }, expiresAt: { $gt: now } }),
        LoginHistory.countDocuments({
          userId: req.user!._id,
          loginStatus: { $in: ['failed', 'locked', 'deactivated_attempt'] },
          createdAt: { $gte: new Date(Date.now() - 30 * 86400000) },
        }),
        RetailerStaffAuditLog.find({
          shopId: shop._id,
          module: { $in: ['settings', 'security', 'documents', 'store', 'delivery', 'finance'] },
        })
          .sort({ createdAt: -1 })
          .limit(20)
          .lean(),
      ]);

      // Store Profile Completion %
      const profileChecks = [
        Boolean(shop.name),
        Boolean(shop.description && shop.description.trim().length >= 5),
        Boolean(shop.shopType),
        Boolean(shop.shopPhotoUrl),
        Boolean(shop.mobile),
        Boolean(shop.ownerEmail),
        Boolean(shop.address),
        Boolean(shop.city && shop.state && shop.pincode),
        Boolean(shop.operatingHours?.open && shop.operatingHours?.close),
      ];
      const storeProfileCompletionPct = Math.round((profileChecks.filter(Boolean).length / profileChecks.length) * 100);

      // Bank verification status
      const primaryBank = bankAccounts.find((b) => (b as { isPrimary?: boolean }).isPrimary) || bankAccounts[0] || null;
      const verifiedBanksCount = bankAccounts.filter(
        (b) => (b as { verificationStatus?: string }).verificationStatus === 'verified'
      ).length;

      // Business Documents summary
      const enrichedDocs = (shop.documents || []).map((d) => enrichShopDocument(d, now));
      const docsVerified = enrichedDocs.filter((d) => d.status === 'verified').length;
      const docsPending = enrichedDocs.filter((d) => ['submitted', 'under_review'].includes(d.status)).length;
      const docsRejected = enrichedDocs.filter((d) => ['rejected', 'additional_info_required'].includes(d.status)).length;
      const docsExpired = enrichedDocs.filter((d) => d.isExpired || d.status === 'expired').length;
      const docsExpiringSoon = enrichedDocs.filter((d) => d.isExpiringSoon).length;

      // PIN Code coverage
      const activePincodesCount = (shop.serviceablePincodes || []).length;
      const serviceAreaRulesCount = (shop.serviceAreaConfigs || []).filter((c) => c.isActive !== false).length;

      // Agreements summary
      const agIds = legalAgreements.map((a) => a._id);
      const acceptances = agIds.length
        ? await LegalAgreementAcceptance.find({
            agreementId: { $in: agIds },
            recipientUserId: shop.ownerId,
            acceptanceStatus: 'accepted',
          }).lean()
        : [];
      const accKeys = new Set(acceptances.map((a) => `${String(a.agreementId)}:${a.agreementVersion}`));
      const acceptedAgreementsCount = legalAgreements.filter((a) => accKeys.has(`${String(a._id)}:${a.version}`)).length;
      const pendingAgreementsCount = Math.max(0, legalAgreements.length - acceptedAgreementsCount);

      // Notification status
      const notifPrefs = { ...buildDefaultNotificationPrefs(), ...(shop.notificationPrefs || {}) };

      // Build actionable pending verification items
      const pendingVerifications: Array<{
        key: string;
        title: string;
        titleHi: string;
        severity: 'high' | 'medium' | 'low';
        targetSection: string;
      }> = [];

      if (storeProfileCompletionPct < 100) {
        pendingVerifications.push({
          key: 'store_profile_incomplete',
          title: `Store profile is ${storeProfileCompletionPct}% complete — finish logo/email/description`,
          titleHi: `स्टोर प्रोफ़ाइल ${storeProfileCompletionPct}% पूर्ण है — लोगो/ईमेल/विवरण पूरा करें`,
          severity: 'low',
          targetSection: 'stg_store_profile',
        });
      }
      if (!primaryBank || (primaryBank as { verificationStatus?: string }).verificationStatus !== 'verified') {
        pendingVerifications.push({
          key: 'bank_verification',
          title: primaryBank
            ? `Primary bank account (${(primaryBank as { verificationStatus?: string }).verificationStatus?.replace(/_/g, ' ')}) awaiting verification`
            : 'No settlement bank account added yet',
          titleHi: primaryBank
            ? 'प्राथमिक बैंक खाता सत्यापन के लिए लंबित है'
            : 'अभी तक कोई सेटलमेंट बैंक खाता नहीं जोड़ा गया है',
          severity: 'high',
          targetSection: 'stg_bank_details',
        });
      }
      if (docsRejected > 0 || docsExpired > 0 || enrichedDocs.length === 0) {
        pendingVerifications.push({
          key: 'documents_action',
          title:
            enrichedDocs.length === 0
              ? 'Submit GST / PAN / Shop License KYC documents'
              : `${docsRejected} rejected and ${docsExpired} expired business document(s) require resubmission`,
          titleHi:
            enrichedDocs.length === 0
              ? 'GST / PAN / शॉप लाइसेंस दस्तावेज़ अपलोड करें'
              : `${docsRejected} अस्वीकृत व ${docsExpired} समाप्त दस्तावेज़ पुनः अपलोड करें`,
          severity: 'high',
          targetSection: 'stg_business_documents',
        });
      } else if (docsExpiringSoon > 0) {
        pendingVerifications.push({
          key: 'documents_expiring',
          title: `${docsExpiringSoon} verified document(s) expiring within 30 days`,
          titleHi: `${docsExpiringSoon} दस्तावेज़ 30 दिनों के भीतर समाप्त होने वाले हैं`,
          severity: 'medium',
          targetSection: 'stg_business_documents',
        });
      }
      if (activePincodesCount === 0) {
        pendingVerifications.push({
          key: 'pincode_coverage_empty',
          title: 'Add at least one serviceable PIN code so customers can discover your store',
          titleHi: 'कम से कम एक सेवा योग्य पिन कोड जोड़ें',
          severity: 'high',
          targetSection: 'stg_pincode_coverage',
        });
      }
      if (pendingAgreementsCount > 0) {
        pendingVerifications.push({
          key: 'legal_agreements_pending',
          title: `${pendingAgreementsCount} updated platform legal agreement(s) await your explicit acceptance`,
          titleHi: `${pendingAgreementsCount} कानूनी समझौते आपकी स्वीकृति के लिए लंबित हैं`,
          severity: 'medium',
          targetSection: 'stg_legal_agreements',
        });
      }
      if (!user?.twoFactorEnabled) {
        pendingVerifications.push({
          key: 'security_2fa',
          title: 'Two-Factor Authentication (2FA) is currently disabled — recommended for owner protection',
          titleHi: 'सुरक्षा बढ़ाने के लिए टू-फैक्टर ऑथेंटिकेशन (2FA) सक्रिय करें',
          severity: 'medium',
          targetSection: 'stg_security',
        });
      }

      return ok(res, {
        isOwner,
        roleCode,
        canManageSettings: isOwner || permissions.includes('settings.manage'),
        summary: {
          storeProfileCompletionPct,
          storeOpen: shop.isOpen !== false && !shop.temporarilyClosed,
          acceptingOrders: shop.acceptingOrders !== false,
          bank: {
            accountsCount: bankAccounts.length,
            verifiedCount: verifiedBanksCount,
            primaryStatus: (primaryBank as { verificationStatus?: string } | null)?.verificationStatus || 'not_submitted',
            primaryMasked: (primaryBank as { accountNumberMasked?: string } | null)?.accountNumberMasked || null,
            primaryBankName: (primaryBank as { bankName?: string } | null)?.bankName || null,
          },
          documents: {
            total: enrichedDocs.length,
            verified: docsVerified,
            pending: docsPending,
            rejected: docsRejected,
            expired: docsExpired,
            expiringSoon: docsExpiringSoon,
          },
          pincodeCoverage: {
            activePincodesCount,
            serviceAreaRulesCount,
            primaryPincode: shop.pincode,
          },
          notifications: {
            inAppEnabled: notifPrefs.inAppEnabled !== false,
            emailEnabled: Boolean(notifPrefs.emailEnabled),
            smsEnabled: Boolean(notifPrefs.smsEnabled),
            pushEnabled: Boolean(notifPrefs.pushEnabled),
            quietHoursEnabled: Boolean(notifPrefs.quietHoursEnabled),
          },
          delivery: {
            homeDeliveryAvailable: shop.deliveryAvailable !== false,
            pickupAvailable: shop.pickupAvailable !== false,
            deliveryRadiusKm: shop.deliveryRadiusKm ?? 6,
            deliveryFeePaise: shop.deliveryFeePaise ?? 0,
            freeDeliveryAbovePaise: shop.freeDeliveryAbovePaise ?? 49900,
            activeSlotsCount: deliverySlotsCount,
            autoAssignEnabled: Boolean(deliverySettings.autoAssignEnabled),
          },
          agreements: {
            totalIssued: legalAgreements.length,
            accepted: acceptedAgreementsCount,
            pending: pendingAgreementsCount,
          },
          support: {
            openTickets: openTicketsCount,
            totalTickets: totalTicketsCount,
          },
          security: {
            twoFactorEnabled: Boolean(user?.twoFactorEnabled),
            passwordUpdatedAt: user?.passwordUpdatedAt || null,
            lastLoginAt: user?.lastLoginAt || null,
            activeSessionsCount,
            failedLogins30d: failedLoginsCount,
          },
        },
        pendingVerifications,
        recentChanges: recentAuditLogs,
      });
    })
  );

  // 17.4 BUSINESS DOCUMENTS (Private Storage, Expiry Tracking, Resubmission History)
  r.get(
    '/documents',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['documents.manage', 'settings.manage']);
      const now = new Date();
      const documents = (shop.documents || []).map((d) => enrichShopDocument(d, now));
      const reminders = documents
        .filter((d) => d.isExpired || d.isExpiringSoon)
        .map((d) => ({
          docId: d.docId,
          docType: d.docType,
          name: d.name,
          isExpired: d.isExpired,
          daysUntilExpiry: d.daysUntilExpiry,
          expiresAt: d.expiresAt,
        }));

      return ok(res, {
        verificationStatus: shop.verificationStatus || 'pending',
        requestedDocuments: shop.requestedDocuments || [],
        documents,
        expiryReminders: reminders,
      });
    })
  );

  r.post(
    '/documents',
    uploadBusinessDoc.single('file'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, ['documents.manage', 'settings.manage']);
      if (!req.file) {
        throw new AppError(400, 'Please attach a JPG, PNG, WEBP, or PDF file (max 5MB)', 'FILE_REQUIRED');
      }

      const rawDocType = String(req.body.docType || 'other').trim();
      const docType = (SUPPORTED_DOC_TYPES as readonly string[]).includes(rawDocType) ? rawDocType : 'other';
      const displayName = String(req.body.name || req.file.originalname || `${docType}.pdf`).trim().slice(0, 140);

      let expiresAt: Date | undefined;
      if (req.body.expiresAt && String(req.body.expiresAt).trim()) {
        const parsed = new Date(String(req.body.expiresAt).trim());
        if (Number.isNaN(parsed.getTime())) {
          throw new AppError(400, 'Invalid document expiry date', 'INVALID_EXPIRY_DATE');
        }
        expiresAt = parsed;
      }

      const saved = await savePrivateKycDocument({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalName: req.file.originalname,
        folder: `retailers/${String(shop._id)}/kyc`,
      });

      shop.documents = shop.documents || [];
      const existingIdx = shop.documents.findIndex((d) => d.docType === docType);
      const docId = existingIdx >= 0 && shop.documents[existingIdx].docId
        ? shop.documents[existingIdx].docId!
        : `DOC-${randomUUID().slice(0, 8).toUpperCase()}`;

      if (existingIdx >= 0) {
        const prev = shop.documents[existingIdx];
        const prevVersions = prev.previousVersions || [];
        prevVersions.push({
          url: prev.url,
          fileKey: prev.fileKey,
          uploadedAt: prev.uploadedAt,
          status: prev.status,
        });
        shop.documents[existingIdx] = {
          docId,
          docType,
          name: displayName,
          url: saved.url,
          fileKey: saved.fileKey,
          publicId: saved.publicId,
          storageType: saved.storageType,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          // Document submission never self-verifies — requires Admin KYC review
          status: 'submitted',
          rejectionReason: undefined,
          version: (prev.version || 1) + 1,
          previousVersions: prevVersions,
          expiresAt,
          uploadedAt: new Date(),
        };
      } else {
        shop.documents.push({
          docId,
          docType,
          name: displayName,
          url: saved.url,
          fileKey: saved.fileKey,
          publicId: saved.publicId,
          storageType: saved.storageType,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          status: 'submitted',
          version: 1,
          previousVersions: [],
          expiresAt,
          uploadedAt: new Date(),
        });
      }

      if (shop.verificationStatus === 'rejected' || shop.verificationStatus === 'additional_docs_required') {
        shop.verificationStatus = 'under_review';
      }
      await shop.save();

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'BUSINESS_DOCUMENT_UPLOADED',
        module: 'documents',
        description: `Uploaded ${docType} (${displayName}) for KYC verification`,
        details: { docId, docType, fileKey: saved.fileKey, expiresAt },
      });

      const tenantIds = await getShopTenantUserIds(shop._id, shop.ownerId);
      await publishDomainEvent({
        eventType: 'retailer:document-updated',
        aggregateType: 'Shop',
        aggregateId: String(shop._id),
        payload: { shopId: String(shop._id), docId, docType, status: 'submitted' },
        targetRoles: ['admin', 'super_admin'],
        targetUserIds: tenantIds,
      }).catch(() => undefined);

      await notificationService.dispatch({
        userId: shop.ownerId,
        event: 'DOCUMENT_SUBMITTED',
        title: 'Business Document Submitted for Review',
        titleHi: 'दस्तावेज़ समीक्षा के लिए सबमिट किया गया',
        message: `${displayName} (${docType.replace(/_/g, ' ')}) is queued for Admin KYC verification.`,
        category: 'system',
        dedupeKey: `ret_doc_${shop._id}_${docId}_${Date.now()}`,
      }).catch(() => undefined);

      const now = new Date();
      const updated = shop.documents.find((d) => d.docId === docId)!;
      return ok(res, enrichShopDocument(updated, now), 'Document uploaded securely and queued for Admin review', 201);
    })
  );

  r.get(
    '/documents/:docId/view',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['documents.manage', 'settings.manage']);
      const docId = String(req.params.docId || '');
      const doc = (shop.documents || []).find(
        (d) => d.docId === docId || `DOC-${String(d.docType).toUpperCase()}` === docId
      );
      if (!doc) throw new AppError(404, 'Business document not found', 'DOCUMENT_NOT_FOUND');

      if (doc.fileKey && doc.storageType !== 'cloudinary') {
        const filePath = resolvePrivateKycPath(doc.fileKey);
        if (!fs.existsSync(filePath)) {
          throw new AppError(404, 'Stored document file is unavailable', 'FILE_NOT_FOUND');
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${pathSafeName(doc.name)}"`);
        return res.sendFile(filePath);
      }

      if (doc.url && /^https?:\/\//i.test(doc.url)) {
        return res.redirect(doc.url);
      }
      throw new AppError(404, 'Private document file unavailable', 'FILE_NOT_FOUND');
    })
  );

  // 17.5 PIN CODE COVERAGE SEARCH & BULK IMPORT (Reusing PincodeServiceArea + LocationNode + shop.serviceAreaConfigs)
  r.get(
    '/pincodes/search',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await resolveRetailerShopAccess(req.user!._id, ['store.manage', 'settings.manage', 'dashboard.view']);
      const q = String(req.query.q || '').trim();
      const filter: Record<string, unknown> = {};
      if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ pincode: rx }, { areaName: rx }, { city: rx }, { state: rx }, { district: rx }];
      }
      const areas = await PincodeServiceArea.find(filter)
        .select('pincode areaName district city state isServiceable b2cServiceable retailerAvailable deliveryChargePaise minOrderPaise')
        .sort({ pincode: 1 })
        .limit(40)
        .lean();
      return ok(res, { items: areas });
    })
  );

  r.post(
    '/pincodes/bulk',
    validate(
      z.object({
        pincodes: z.array(z.string()).min(1).max(50),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, ['store.manage', 'settings.manage']);
      shop.serviceAreaConfigs = shop.serviceAreaConfigs || [];
      shop.serviceablePincodes = shop.serviceablePincodes || [];

      const existingSet = new Set([...shop.serviceablePincodes, ...shop.serviceAreaConfigs.map((c) => c.pincode)]);
      const added: string[] = [];
      const skipped: Array<{ pincode: string; reason: string }> = [];
      const rejected: Array<{ pincode: string; reason: string }> = [];

      for (const raw of req.body.pincodes) {
        const pin = String(raw || '').trim();
        if (!/^\d{6}$/.test(pin)) {
          rejected.push({ pincode: pin, reason: 'Invalid 6-digit Indian PIN code format' });
          continue;
        }
        if (existingSet.has(pin)) {
          skipped.push({ pincode: pin, reason: 'Already configured' });
          continue;
        }
        const masterPin = await PincodeServiceArea.findOne({ pincode: pin }).lean();
        const locSvc = await checkLocationServiceability({ pincode: pin, portal: 'b2c' });
        if (masterPin && (masterPin.isServiceable === false || masterPin.b2cServiceable === false || masterPin.retailerAvailable === false)) {
          rejected.push({ pincode: pin, reason: 'Admin zone policy disables B2C delivery in this PIN code' });
          continue;
        }

        existingSet.add(pin);
        shop.serviceAreaConfigs.push({
          pincode: pin,
          locality: masterPin?.areaName || locSvc.area?.name || '',
          city: masterPin?.city || locSvc.city?.name || shop.city,
          state: masterPin?.state || locSvc.state?.name || shop.state,
          deliveryAvailable: true,
          estimatedDeliveryMins: masterPin?.estimatedDeliveryMins ?? shop.estimatedDeliveryMins ?? 25,
          isActive: true,
          updatedAt: new Date(),
          updatedBy: req.user!._id,
        });
        shop.serviceablePincodes.push(pin);
        added.push(pin);
      }

      if (added.length > 0) {
        await shop.save();
        await recordSettingsChangeAudit({
          shopId: shop._id,
          req,
          roleCode,
          action: 'PINCODE_BULK_IMPORTED',
          module: 'settings',
          description: `Added ${added.length} serviceable PIN code(s)`,
          details: { added, skippedCount: skipped.length, rejectedCount: rejected.length },
        });
        const tenantIds = await getShopTenantUserIds(shop._id, shop.ownerId);
        await publishDomainEvent({
          eventType: 'retailer:serviceable-pincodes-updated',
          aggregateType: 'Shop',
          aggregateId: String(shop._id),
          payload: { shopId: String(shop._id), added },
          targetRoles: ['customer', 'admin', 'super_admin'],
          targetUserIds: tenantIds,
        }).catch(() => undefined);
      }

      return ok(res, { added, skipped, rejected, totalActive: shop.serviceablePincodes.length }, `Imported ${added.length} PIN code(s)`);
    })
  );

  // 17.6 NOTIFICATION SETTINGS (All 13 Categories, 4 Channels, Quiet Hours, Mandatory Security Rule)
  r.get(
    '/notifications',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['settings.manage', 'store.manage', 'dashboard.view']);
      const prefs = {
        ...buildDefaultNotificationPrefs(),
        ...(shop.notificationPrefs || {}),
        // Critical security & transactional alerts remain strictly enforced
        staffSecurityAlerts: true,
      };
      return ok(res, {
        preferences: prefs,
        providerStatus: {
          inApp: { configured: true, status: 'operational' },
          email: { configured: Boolean(process.env.SMTP_HOST), status: process.env.SMTP_HOST ? 'configured' : 'unconfigured' },
          sms: { configured: Boolean(env.SMS_PROVIDER_URL), status: env.SMS_PROVIDER_URL ? 'configured' : 'unconfigured' },
          push: { configured: false, status: 'unsupported_by_server' },
        },
      });
    })
  );

  r.put(
    '/notifications',
    validate(
      z.object({
        orders: z.boolean().optional(),
        orderAcceptance: z.boolean().optional(),
        orderCancellation: z.boolean().optional(),
        deliveryUpdates: z.boolean().optional(),
        paymentUpdates: z.boolean().optional(),
        lowStock: z.boolean().optional(),
        b2bOrders: z.boolean().optional(),
        khataDue: z.boolean().optional(),
        wholesalerCredit: z.boolean().optional(),
        payouts: z.boolean().optional(),
        staffSecurityAlerts: z.boolean().optional(),
        documentUpdates: z.boolean().optional(),
        promotions: z.boolean().optional(),
        inAppEnabled: z.boolean().optional(),
        smsEnabled: z.boolean().optional(),
        emailEnabled: z.boolean().optional(),
        pushEnabled: z.boolean().optional(),
        quietHoursEnabled: z.boolean().optional(),
        quietHoursStart: z.string().regex(HHMM_REGEX).optional(),
        quietHoursEnd: z.string().regex(HHMM_REGEX).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, ['settings.manage', 'store.manage']);
      const merged = {
        ...buildDefaultNotificationPrefs(),
        ...(shop.notificationPrefs || {}),
        ...req.body,
        // Policy rule: critical security alerts & in-app delivery cannot be disabled
        staffSecurityAlerts: true,
        inAppEnabled: true,
      };
      shop.notificationPrefs = merged;
      await shop.save();

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'NOTIFICATION_PREFERENCES_UPDATED',
        module: 'settings',
        description: 'Updated retailer channel, category, and quiet-hour notification preferences',
        details: {
          emailEnabled: merged.emailEnabled,
          smsEnabled: merged.smsEnabled,
          quietHoursEnabled: merged.quietHoursEnabled,
        },
      });

      const tenantIds = await getShopTenantUserIds(shop._id, shop.ownerId);
      await publishDomainEvent({
        eventType: 'retailer:notification-settings-updated',
        aggregateType: 'Shop',
        aggregateId: String(shop._id),
        payload: { shopId: String(shop._id), preferences: merged },
        targetUserIds: tenantIds,
      }).catch(() => undefined);

      return ok(res, { preferences: merged }, 'Notification preferences saved (security alerts remain enforced)');
    })
  );

  r.post(
    '/notifications/reset',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, ['settings.manage', 'store.manage']);
      const defaults = buildDefaultNotificationPrefs();
      shop.notificationPrefs = defaults;
      await shop.save();

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'NOTIFICATION_PREFERENCES_RESET',
        module: 'settings',
        description: 'Restored default notification preferences',
      });

      return ok(res, { preferences: defaults }, 'Default notification preferences restored');
    })
  );

  // 17.8 LEGAL AGREEMENTS HISTORY & RE-ACCEPTANCE METADATA
  r.get(
    '/agreements',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['settings.manage', 'store.manage', 'dashboard.view']);
      await syncExpiredAgreements().catch(() => undefined);

      const agreements = await LegalAgreement.find({
        status: { $nin: ['draft', 'review', 'rejected'] },
        $or: [{ recipientUserId: shop.ownerId }, { partnerType: 'shop', partnerId: shop._id }],
      })
        .sort({ updatedAt: -1 })
        .lean();

      const agIds = agreements.map((a) => a._id);
      const [acceptances, versions] = agIds.length
        ? await Promise.all([
            LegalAgreementAcceptance.find({ agreementId: { $in: agIds } }).sort({ acceptedAt: -1 }).lean(),
            LegalAgreementVersion.find({ agreementId: { $in: agIds } }).sort({ versionNumber: -1 }).lean(),
          ])
        : [[], []];

      return ok(res, {
        agreements: agreements.map((a) => {
          const itemVersions = versions.filter((v) => String(v.agreementId) === String(a._id));
          const itemAcceptances = acceptances.filter((acc) => String(acc.agreementId) === String(a._id));
          const currentVersionAccepted = itemAcceptances.find(
            (acc) => acc.agreementVersion === a.version && acc.acceptanceStatus === 'accepted'
          );
          return {
            ...a,
            requiresAcceptance: !currentVersionAccepted && ['issued', 'pending_acceptance', 'active'].includes(a.status),
            currentAcceptance: currentVersionAccepted || null,
            versions: itemVersions,
            acceptanceHistory: itemAcceptances,
          };
        }),
        legacyAccepted: shop.acceptedAgreements || [],
      });
    })
  );

  // 17.10 SECURITY CENTER (Password, 2FA Owner-Guarded, Active Sessions, Login History, Logout All)
  r.get(
    '/security',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode } = await resolveRetailerShopAccess(req.user!._id, [
        'settings.manage',
        'staff.sessions.manage',
        'dashboard.view',
      ]);

      const user = await User.findById(req.user!._id)
        .select('fullName mobile twoFactorEnabled passwordUpdatedAt lastLoginAt tokenVersion')
        .lean();
      if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

      const currentRefreshHash =
        typeof req.cookies?.refreshToken === 'string' && req.cookies.refreshToken
          ? req.cookies.refreshToken
          : null;

      const [sessions, loginHistory, securityAuditLogs, staffSecurityLogs] = await Promise.all([
        Session.find({
          userId: req.user!._id,
          revokedAt: { $exists: false },
          expiresAt: { $gt: new Date() },
        })
          .select('userAgent deviceLabel ipAddress rememberDevice expiresAt createdAt')
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
        LoginHistory.find({ userId: req.user!._id })
          .select('portal loginStatus failureReason ipAddress device browser os createdAt')
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
        AuditLog.find({
          actorId: req.user!._id,
          action: {
            $in: [
              'PASSWORD_CHANGED',
              'PASSWORD_RESET_OTP_VERIFIED',
              'SECURITY_SETTINGS_UPDATED',
              'ALL_SESSIONS_REVOKED',
              'RETAILER_2FA_UPDATED',
              'RETAILER_SESSION_REVOKED',
            ],
          },
        })
          .select('action resourceType details ipAddress createdAt')
          .sort({ createdAt: -1 })
          .limit(25)
          .lean(),
        RetailerStaffAuditLog.find({
          shopId: shop._id,
          module: { $in: ['security', 'auth', 'staff'] },
        })
          .sort({ createdAt: -1 })
          .limit(25)
          .lean(),
      ]);

      const failedAttemptsCount = loginHistory.filter((l) =>
        ['failed', 'locked', 'deactivated_attempt'].includes(l.loginStatus)
      ).length;

      return ok(res, {
        isOwner,
        roleCode,
        accountSecurity: {
          twoFactorEnabled: Boolean(user.twoFactorEnabled),
          passwordUpdatedAt: user.passwordUpdatedAt || null,
          lastLoginAt: user.lastLoginAt || null,
          tokenVersion: user.tokenVersion || 0,
          activeSessionsCount: sessions.length,
          failedAttemptsCount,
        },
        activeSessions: sessions.map((s) => ({
          ...s,
          isCurrentCookiePresent: Boolean(currentRefreshHash),
        })),
        loginHistory,
        securityEvents: securityAuditLogs,
        storeSecurityAudit: staffSecurityLogs,
      });
    })
  );

  r.post(
    '/security/change-password',
    authLimiter,
    validate(
      z.object({
        currentPassword: z.string().min(4),
        newPassword: z.string().min(8).max(100),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id);
      const strengthError = validatePasswordStrength(req.body.newPassword);
      if (strengthError) {
        throw new AppError(400, strengthError, 'WEAK_PASSWORD');
      }

      const user = await User.findById(req.user!._id).select('+passwordHash');
      if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

      if (user.passwordHash) {
        const match = await bcrypt.compare(req.body.currentPassword, user.passwordHash);
        if (!match) {
          throw new AppError(401, 'Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
        }
        const same = await bcrypt.compare(req.body.newPassword, user.passwordHash);
        if (same) {
          throw new AppError(400, 'New password must be different from the current password', 'PASSWORD_REUSE');
        }
      }

      user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
      user.passwordUpdatedAt = new Date();
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save();

      // Revoke all existing sessions & issue a fresh token for the caller's current session
      await Session.updateMany(
        { userId: user._id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } }
      );
      const freshTokens = await createSessionTokens(user, req, res, true, req.auth?.activeRole || 'retail_shopkeeper');

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'PASSWORD_CHANGED',
        module: 'security',
        description: `${user.fullName} changed account password; previous sessions invalidated`,
      });

      await notificationService.dispatch({
        userId: user._id,
        event: 'SECURITY_PASSWORD_CHANGED',
        title: 'Account Password Updated',
        titleHi: 'खाता पासवर्ड बदल दिया गया',
        message: 'Your RashanHub retailer account password was changed and previous sessions were logged out.',
        category: 'security',
      }).catch(() => undefined);

      await emitRetailerDashboardEvent({
        shopId: shop._id,
        ownerId: shop.ownerId,
        eventType: 'retailer:settings-updated',
        aggregateType: 'User',
        aggregateId: String(user._id),
        payload: { section: 'security', action: 'password_changed' },
      }).catch(() => undefined);

      return ok(
        res,
        {
          changed: true,
          passwordUpdatedAt: user.passwordUpdatedAt,
          accessToken: freshTokens.accessToken,
          refreshToken: freshTokens.refreshToken,
        },
        'Password updated securely and prior sessions invalidated'
      );
    })
  );

  r.post(
    '/security/2fa',
    authLimiter,
    validate(z.object({ enabled: z.boolean() })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode } = await resolveRetailerShopAccess(req.user!._id);
      if (!isOwner) {
        throw new AppError(
          403,
          'Only the registered store owner can change owner-level Two-Factor Authentication settings.',
          'OWNER_ONLY_SECURITY'
        );
      }

      const user = await User.findById(req.user!._id);
      if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

      user.twoFactorEnabled = req.body.enabled;
      await user.save();

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'RETAILER_2FA_UPDATED',
        module: 'security',
        description: `Two-factor authentication ${req.body.enabled ? 'enabled' : 'disabled'} by store owner`,
        details: { enabled: req.body.enabled },
      });

      await notificationService.dispatch({
        userId: user._id,
        event: 'SECURITY_2FA_UPDATED',
        title: `2FA ${req.body.enabled ? 'Enabled' : 'Disabled'}`,
        titleHi: `टू-फैक्टर ऑथेंटिकेशन ${req.body.enabled ? 'सक्रिय' : 'बंद'}`,
        message: `Two-Factor Authentication on your store owner account was ${req.body.enabled ? 'enabled' : 'disabled'}.`,
        category: 'security',
      }).catch(() => undefined);

      await publishDomainEvent({
        eventType: 'retailer:settings-updated',
        aggregateType: 'Shop',
        aggregateId: String(shop._id),
        payload: { shopId: String(shop._id), section: 'security', twoFactorEnabled: req.body.enabled },
        targetUserIds: [String(user._id)],
      }).catch(() => undefined);

      return ok(res, { twoFactorEnabled: user.twoFactorEnabled }, `Two-Factor Authentication ${req.body.enabled ? 'enabled' : 'disabled'}`);
    })
  );

  r.post(
    '/security/sessions/:sessionId/revoke',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id);
      const id = String(req.params.sessionId || '');
      if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid session id', 'INVALID_ID');

      const sess = await Session.findOneAndUpdate(
        { _id: id, userId: req.user!._id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
        { new: true }
      );
      if (!sess) throw new AppError(404, 'Active session not found', 'SESSION_NOT_FOUND');

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'RETAILER_SESSION_REVOKED',
        module: 'security',
        description: `Revoked session (${sess.deviceLabel || sess.ipAddress || String(sess._id)})`,
        details: { sessionId: String(sess._id) },
      });

      await publishDomainEvent({
        eventType: 'SESSION_REVOKED',
        aggregateType: 'Session',
        aggregateId: String(sess._id),
        payload: { shopId: String(shop._id), sessionId: String(sess._id) },
        targetUserIds: [String(req.user!._id)],
      }).catch(() => undefined);

      return ok(res, { revoked: true, sessionId: String(sess._id) }, 'Session revoked');
    })
  );

  r.post(
    '/security/logout-all',
    authLimiter,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode } = await resolveRetailerShopAccess(req.user!._id);
      if (!isOwner && roleCode === 'shop_owner') {
        throw new AppError(403, 'Unauthorized', 'FORBIDDEN');
      }

      await Promise.all([
        Session.updateMany({ userId: req.user!._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } }),
        User.updateOne({ _id: req.user!._id }, { $inc: { tokenVersion: 1 } }),
      ]);

      await recordSettingsChangeAudit({
        shopId: shop._id,
        req,
        roleCode,
        action: 'ALL_SESSIONS_REVOKED',
        module: 'security',
        description: 'Logged out from all active devices and incremented tokenVersion',
      });

      await publishDomainEvent({
        eventType: 'SESSION_REVOKED',
        aggregateType: 'User',
        aggregateId: String(req.user!._id),
        payload: { shopId: String(shop._id), allDevices: true },
        targetUserIds: [String(req.user!._id)],
      }).catch(() => undefined);

      res.clearCookie('refreshToken', {
        path: '/api/auth',
        sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
        secure: env.NODE_ENV === 'production',
      });

      return ok(res, { revokedAll: true }, 'Logged out from all active devices');
    })
  );

  return r;
}

function pathSafeName(name: string): string {
  return String(name || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
}
