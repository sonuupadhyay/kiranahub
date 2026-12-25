import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { LenderApiLog, LenderProduct, LenderWebhookEvent } from '../../models/CreditManagement.js';
import {
  LenderApplication,
  LenderConfig,
  LenderFacility,
  LenderRepayment,
  LenderUtilization,
} from '../../models/Finance.js';
import {
  AGREEMENT_STATUSES,
  LenderAgreement,
  LenderApiConfiguration,
  LenderCredentialVault,
  LenderIntegrationEvent,
  LenderIntegrationHealth,
  LenderProfile,
  LenderSandboxTest,
  LenderWebhookConfig,
  ONBOARDING_STATUSES,
} from '../../models/LenderManagement.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  approveAndActivateProduction,
  executeLenderApiCall,
  getOrCreateLenderSettings,
  recordLenderIntegrationEvent,
  storeEncryptedLenderCredentials,
  syncLenderProfilesFromConfigs,
  verifyAndIngestLenderWebhook,
} from '../../services/lenderIntegration.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function sendExport(
  res: Response,
  format: string,
  filenameBase: string,
  headers: string[],
  rows: Array<Array<string | number>>
) {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  if (format === 'xls' || format === 'excel') {
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xls"`);
    return res.status(200).send(`\uFEFF${csv}`);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
  return res.status(200).send(`\uFEFF${csv}`);
}

// 1. SIDEBAR COUNTS FOR ALL 16 LND-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => {
    await syncLenderProfilesFromConfigs();
    const [
      totalProfiles,
      pendingOnboarding,
      apiConfigs,
      vaults,
      sandboxTests,
      prodActive,
      webhooks,
      apiLogs,
      unhealthy,
      products,
      agreements,
      events,
    ] = await Promise.all([
      LenderProfile.countDocuments(),
      LenderProfile.countDocuments({ onboardingStatus: { $in: ['draft', 'submitted', 'under_review', 'additional_info_required'] } }),
      LenderApiConfiguration.countDocuments(),
      LenderCredentialVault.countDocuments({ status: 'active' }),
      LenderSandboxTest.countDocuments(),
      LenderProfile.countDocuments({ productionStatus: 'active' }),
      LenderWebhookConfig.countDocuments(),
      LenderApiLog.countDocuments(),
      LenderIntegrationHealth.countDocuments({ status: { $in: ['degraded', 'unavailable', 'auth_error', 'config_error'] } }),
      LenderProduct.countDocuments({ status: 'active' }),
      LenderAgreement.countDocuments(),
      LenderIntegrationEvent.countDocuments(),
    ]);

    return ok(res, {
      'lnd-onboarding': pendingOnboarding,
      'lnd-directory': totalProfiles,
      'lnd-profiles': totalProfiles,
      'lnd-api-config': apiConfigs,
      'lnd-credentials': vaults,
      'lnd-sandbox': sandboxTests,
      'lnd-production': prodActive,
      'lnd-webhooks': webhooks,
      'lnd-api-logs': apiLogs,
      'lnd-health': unhealthy,
      'lnd-products': products,
      'lnd-agreements': agreements,
      'lnd-events': events,
    });
  })
);

// 2. LENDER DASHBOARD (ALL 15 METRICS)
router.get(
  '/dashboard',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => {
    await syncLenderProfilesFromConfigs();
    const now = new Date();
    const [profiles, apiConfigs, healthRows, apiFailures, webhookFailures, activeProducts, expiredAgreements, pendingAgreements, recentEvents] = await Promise.all([
      LenderProfile.find().lean(),
      LenderApiConfiguration.find().lean(),
      LenderIntegrationHealth.find().lean(),
      LenderApiLog.countDocuments({ success: false }),
      LenderWebhookEvent.countDocuments({ processingStatus: { $in: ['rejected', 'failed'] } }),
      LenderProduct.countDocuments({ status: 'active' }),
      LenderAgreement.countDocuments({ $or: [{ status: 'expired' }, { effectiveEndDate: { $lt: now } }] }),
      LenderAgreement.countDocuments({ status: { $in: ['uploaded', 'under_review'] } }),
      LenderIntegrationEvent.find().sort({ createdAt: -1 }).limit(12).lean(),
    ]);

    const sandboxConfigured = apiConfigs.filter((c) => c.environment === 'sandbox').length;
    const productionConfigured = apiConfigs.filter((c) => c.environment === 'production').length;
    const healthyIntegrations = healthRows.filter((h) => h.status === 'healthy').length;
    const unhealthyIntegrations = healthRows.filter((h) => ['degraded', 'unavailable', 'auth_error', 'config_error'].includes(h.status)).length;

    return ok(res, {
      kpis: {
        totalRegisteredLenders: profiles.length,
        activeLenders: profiles.filter((p) => p.onboardingStatus === 'active').length,
        inactiveLenders: profiles.filter((p) => ['suspended', 'rejected', 'draft'].includes(p.onboardingStatus)).length,
        pendingOnboarding: profiles.filter((p) => ['submitted', 'under_review', 'additional_info_required'].includes(p.onboardingStatus)).length,
        approvedLenders: profiles.filter((p) => p.onboardingStatus === 'approved' || p.onboardingStatus === 'active').length,
        rejectedLenders: profiles.filter((p) => p.onboardingStatus === 'rejected').length,
        sandboxConfigured,
        productionConfigured,
        healthyIntegrations,
        unhealthyIntegrations,
        apiConnectionFailures: apiFailures,
        webhookFailures,
        activeLenderProducts: activeProducts,
        expiredAgreements,
        agreementsAwaitingApproval: pendingAgreements,
      },
      healthRows,
      recentEvents,
    });
  })
);

// 3. LENDER ONBOARDING & DIRECTORY & PROFILES
router.get(
  '/directory',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    await syncLenderProfilesFromConfigs();
    const { page, limit, skip } = parsePagination(req.query);
    const search = String(req.query.search || '').trim().toLowerCase();
    const instType = String(req.query.institutionType || 'all');
    const onbStatus = String(req.query.onboardingStatus || 'all');
    const prodStatus = String(req.query.productionStatus || 'all');
    const healthFilter = String(req.query.apiHealth || 'all');
    const agrFilter = String(req.query.agreementStatus || 'all');

    const [profiles, apiConfigs, healthRows, products, agreements] = await Promise.all([
      LenderProfile.find().sort({ updatedAt: -1 }).lean(),
      LenderApiConfiguration.find().select('lenderCode environment status').lean(),
      LenderIntegrationHealth.find().lean(),
      LenderProduct.aggregate([{ $match: { status: 'active' } }, { $group: { _id: '$lenderCode', count: { $sum: 1 } } }]),
      LenderAgreement.find().sort({ createdAt: -1 }).lean(),
    ]);

    const prodMap = new Map(products.map((p) => [p._id, p.count]));

    let rows = profiles.map((p) => {
      const sbCfg = apiConfigs.find((c) => c.lenderCode === p.lenderCode && c.environment === 'sandbox');
      const prCfg = apiConfigs.find((c) => c.lenderCode === p.lenderCode && c.environment === 'production');
      const h = healthRows.find((r) => r.lenderCode === p.lenderCode && r.environment === (p.productionStatus === 'active' ? 'production' : 'sandbox')) || healthRows.find((r) => r.lenderCode === p.lenderCode);
      const agr = agreements.find((a) => a.lenderCode === p.lenderCode);
      const primaryContact = (p.contacts || [])[0];
      return {
        ...p,
        contactPerson: primaryContact?.fullName || '—',
        sandboxStatus: sbCfg ? sbCfg.status : 'not_configured',
        apiHealth: h?.status || 'unknown',
        activeProductsCount: prodMap.get(p.lenderCode) || 0,
        agreementStatus: agr?.status || 'none',
      };
    });

    if (instType !== 'all') rows = rows.filter((r) => r.institutionType === instType);
    if (onbStatus !== 'all') rows = rows.filter((r) => r.onboardingStatus === onbStatus);
    if (prodStatus !== 'all') rows = rows.filter((r) => r.productionStatus === prodStatus);
    if (healthFilter !== 'all') rows = rows.filter((r) => r.apiHealth === healthFilter);
    if (agrFilter !== 'all') rows = rows.filter((r) => r.agreementStatus === agrFilter);
    if (search) {
      rows = rows.filter(
        (r) =>
          r.lenderName.toLowerCase().includes(search) ||
          r.lenderCode.toLowerCase().includes(search) ||
          r.lenderId.toLowerCase().includes(search) ||
          r.registrationNumber.toLowerCase().includes(search)
      );
    }

    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'lender-directory',
        ['Lender ID', 'Code', 'Lender Name', 'Institution Type', 'Reg Number', 'Email', 'Phone', 'Onboarding', 'Production', 'API Health', 'Products', 'Agreement'],
        rows.map((r) => [
          r.lenderId,
          r.lenderCode,
          r.lenderName,
          r.institutionType,
          r.registrationNumber,
          r.officialEmail,
          r.officialPhone,
          r.onboardingStatus,
          r.productionStatus,
          r.apiHealth,
          r.activeProductsCount,
          r.agreementStatus,
        ])
      );
    }

    return ok(res, rows.slice(skip, skip + limit), 'Success', 200, {
      total: rows.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(rows.length / limit)),
    });
  })
);

router.post(
  '/onboarding',
  requirePermission('lenders.onboard'),
  validate(
    z.object({
      lenderCode: z.string().min(3).max(40),
      lenderName: z.string().min(2),
      registeredBusinessName: z.string().min(2),
      institutionType: z.enum(['nbfc', 'bank', 'fintech', 'supply_chain_financier', 'other']).default('nbfc'),
      registrationNumber: z.string().min(3),
      regulatoryRegistrationDetails: z.string().optional(),
      taxRegistrationNumber: z.string().optional(),
      website: z.string().optional(),
      officialEmail: z.string().email(),
      officialPhone: z.string().min(6),
      address: z
        .object({
          line1: z.string().optional(),
          city: z.string().optional(),
          state: z.string().optional(),
          pincode: z.string().optional(),
          country: z.string().optional(),
        })
        .optional(),
      contacts: z
        .array(
          z.object({
            role: z.enum(['primary', 'technical', 'finance', 'compliance']).default('primary'),
            fullName: z.string().min(2),
            designation: z.string().optional(),
            email: z.string().optional(),
            mobile: z.string().optional(),
          })
        )
        .default([]),
      integrationMeta: z
        .object({
          integrationType: z.enum(['rest_api', 'oauth_webhook', 'sdk', 'hybrid']).default('rest_api'),
          apiDocumentationUrl: z.string().optional(),
          protocol: z.enum(['https_rest', 'graphql']).default('https_rest'),
          authMethod: z.enum(['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token']).default('api_key'),
          sandboxAvailable: z.boolean().default(true),
          productionAvailable: z.boolean().default(false),
          webhookSupport: z.boolean().default(true),
          supportedApiVersion: z.string().default('v1'),
        })
        .optional(),
      submitImmediately: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.lenderCode.toUpperCase().trim();
    const dupCode = await LenderProfile.findOne({ lenderCode: code }).lean();
    if (dupCode) throw new AppError(409, `Lender code "${code}" is already registered`, 'DUPLICATE_LENDER_CODE');
    const dupReg = await LenderProfile.findOne({ registrationNumber: req.body.registrationNumber.trim() }).lean();
    if (dupReg) throw new AppError(409, `Registration number "${req.body.registrationNumber}" is already onboarded`, 'DUPLICATE_REGISTRATION');

    // Never auto-activate on onboarding submission; keep inactive in LenderConfig until approved!
    const cfg = await LenderConfig.findOneAndUpdate(
      { code },
      {
        $setOnInsert: {
          code,
          name: req.body.lenderName,
          rbiRegulatedEntityName: req.body.registeredBusinessName,
          isMock: false,
          isActive: false,
          environment: 'sandbox',
        },
      },
      { upsert: true, new: true }
    );

    const initialStatus = req.body.submitImmediately ? 'submitted' : 'draft';
    const profile = await LenderProfile.create({
      lenderId: generateRef('LNDID'),
      lenderCode: code,
      lenderConfigId: cfg._id,
      lenderName: req.body.lenderName,
      registeredBusinessName: req.body.registeredBusinessName,
      institutionType: req.body.institutionType,
      registrationNumber: req.body.registrationNumber.trim(),
      regulatoryRegistrationDetails: req.body.regulatoryRegistrationDetails || '',
      taxRegistrationNumber: req.body.taxRegistrationNumber || '',
      website: req.body.website || '',
      officialEmail: req.body.officialEmail,
      officialPhone: req.body.officialPhone,
      address: req.body.address || {},
      contacts: req.body.contacts || [],
      integrationMeta: req.body.integrationMeta || {},
      onboardingStatus: initialStatus,
      productionStatus: 'not_configured',
      onboardingHistory: [
        {
          previousStatus: '',
          status: initialStatus,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          note: req.body.submitImmediately ? 'Onboarding submitted for review' : 'Saved as draft',
          timestamp: new Date(),
        },
      ],
      createdBy: req.user!._id,
      updatedBy: req.user!._id,
    });

    await recordLenderIntegrationEvent({
      lenderCode: code,
      eventType: 'LENDER_ONBOARDING_CREATED',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      newState: initialStatus,
      result: 'success',
      summary: `Created lender onboarding ${code} (${initialStatus})`,
    });
    await publishDomainEvent({ eventType: 'LENDER_ONBOARDING_UPDATED', aggregateType: 'LenderProfile', aggregateId: String(profile._id), payload: { lenderCode: code, onboardingStatus: initialStatus }, targetRoles: ['super_admin', 'finance_manager'] });

    return ok(res, profile, 'Lender onboarding saved (inactive until approved)', 201);
  })
);

router.post(
  '/onboarding/:code/documents',
  requirePermission('lenders.onboard'),
  validate(
    z.object({
      docType: z.enum(['business_verification', 'authorization', 'compliance', 'other']).default('business_verification'),
      title: z.string().min(2),
      fileUrl: z.string().min(3),
      fileKey: z.string().optional(),
      mimeType: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code).toUpperCase();
    const profile = await LenderProfile.findOne({ lenderCode: code });
    if (!profile) throw new AppError(404, 'Lender profile not found', 'NOT_FOUND');

    profile.documents.push({
      docType: req.body.docType,
      title: req.body.title,
      fileUrl: req.body.fileUrl,
      fileKey: req.body.fileKey || '',
      mimeType: req.body.mimeType || 'application/pdf',
      reviewStatus: 'pending',
      uploadedAt: new Date(),
    });
    await profile.save();
    return ok(res, profile, 'Verification document attached', 201);
  })
);

router.post(
  '/onboarding/:code/transition',
  requirePermission('lenders.approve_onboarding'),
  validate(
    z.object({
      status: z.enum(ONBOARDING_STATUSES),
      reason: z.string().min(3).max(500),
      verifyDocumentIndex: z.number().int().min(0).optional(),
      verifyDocumentStatus: z.enum(['verified', 'rejected']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code).toUpperCase();
    const profile = await LenderProfile.findOne({ lenderCode: code });
    if (!profile) throw new AppError(404, 'Lender profile not found', 'NOT_FOUND');

    const prev = profile.onboardingStatus;
    if (typeof req.body.verifyDocumentIndex === 'number' && profile.documents[req.body.verifyDocumentIndex]) {
      profile.documents[req.body.verifyDocumentIndex].reviewStatus = req.body.verifyDocumentStatus || 'verified';
      profile.documents[req.body.verifyDocumentIndex].reviewNote = req.body.reason;
      profile.documents[req.body.verifyDocumentIndex].reviewedBy = req.user!._id;
      profile.documents[req.body.verifyDocumentIndex].reviewedAt = new Date();
    }

    profile.onboardingStatus = req.body.status;
    if (req.body.status === 'rejected') profile.rejectionReason = req.body.reason;
    profile.onboardingHistory.push({
      previousStatus: prev,
      status: req.body.status,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      note: req.body.reason,
      timestamp: new Date(),
    });
    profile.updatedBy = req.user!._id;
    await profile.save();

    if (req.body.status === 'rejected' || req.body.status === 'suspended') {
      await LenderConfig.updateOne({ code }, { $set: { isActive: false } });
    }

    await recordLenderIntegrationEvent({
      lenderCode: code,
      eventType: 'ONBOARDING_TRANSITION',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      previousState: prev,
      newState: req.body.status,
      result: 'success',
      summary: `Onboarding ${code}: ${prev} -> ${req.body.status} (${req.body.reason})`,
    });
    await publishDomainEvent({ eventType: 'LENDER_ONBOARDING_UPDATED', aggregateType: 'LenderProfile', aggregateId: String(profile._id), payload: { lenderCode: code, onboardingStatus: req.body.status }, targetRoles: ['super_admin', 'finance_manager'] });

    return ok(res, profile, `Onboarding status updated to ${req.body.status}`);
  })
);

router.get(
  '/profiles/:code',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const [profile, apiConfigs, credentials, agreements, healthRows, events] = await Promise.all([
      LenderProfile.findOne({ lenderCode: code }).lean(),
      LenderApiConfiguration.find({ lenderCode: code }).lean(),
      LenderCredentialVault.find({ lenderCode: code }).lean(),
      LenderAgreement.find({ lenderCode: code }).sort({ createdAt: -1 }).lean(),
      LenderIntegrationHealth.find({ lenderCode: code }).lean(),
      LenderIntegrationEvent.find({ lenderCode: code }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);
    if (!profile) throw new AppError(404, 'Lender profile not found', 'NOT_FOUND');
    return ok(res, { profile, apiConfigs, credentials, agreements, healthRows, events });
  })
);

router.patch(
  '/profiles/:code',
  requirePermission('lenders.onboard'),
  validate(
    z.object({
      lenderName: z.string().min(2).optional(),
      website: z.string().optional(),
      officialEmail: z.string().email().optional(),
      officialPhone: z.string().optional(),
      changeReason: z.string().min(3).max(300),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code).toUpperCase();
    const profile = await LenderProfile.findOne({ lenderCode: code });
    if (!profile) throw new AppError(404, 'Lender profile not found', 'NOT_FOUND');

    profile.profileHistory.push({
      version: profile.version,
      snapshot: {
        lenderName: profile.lenderName,
        website: profile.website,
        officialEmail: profile.officialEmail,
        officialPhone: profile.officialPhone,
      },
      changedByName: req.user!.fullName,
      changeReason: req.body.changeReason,
      changedAt: new Date(),
    });
    if (req.body.lenderName) profile.lenderName = req.body.lenderName;
    if (req.body.website !== undefined) profile.website = req.body.website;
    if (req.body.officialEmail) profile.officialEmail = req.body.officialEmail;
    if (req.body.officialPhone) profile.officialPhone = req.body.officialPhone;
    profile.version += 1;
    profile.updatedBy = req.user!._id;
    await profile.save();

    await recordLenderIntegrationEvent({
      lenderCode: code,
      eventType: 'PROFILE_UPDATED',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      newState: `v${profile.version}`,
      result: 'success',
      summary: `Profile updated to v${profile.version}: ${req.body.changeReason}`,
    });
    return ok(res, profile, 'Lender profile updated with version history');
  })
);

// 4. API CONFIGURATION (SANDBOX & PRODUCTION SEPARATE)
router.get(
  '/api-configs',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    if (req.query.environment && req.query.environment !== 'all') q.environment = String(req.query.environment);
    const items = await LenderApiConfiguration.find(q).sort({ updatedAt: -1 }).lean();
    return ok(res, items);
  })
);

router.put(
  '/api-configs',
  requirePermission('lenders.configure_api'),
  validate(
    z.object({
      lenderCode: z.string().min(3),
      environment: z.enum(['sandbox', 'production']),
      integrationName: z.string().min(2),
      baseUrl: z.string().url(),
      apiVersion: z.string().default('v1'),
      authType: z.enum(['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token']).default('api_key'),
      requestFormat: z.enum(['json', 'form']).default('json'),
      responseFormat: z.enum(['json']).default('json'),
      timeoutMs: z.number().int().min(500).max(60000).default(8000),
      retryMaxAttempts: z.number().int().min(0).max(5).default(2),
      retryBackoffMs: z.number().int().min(50).max(10000).default(300),
      rateLimitPerMinute: z.number().int().min(1).default(120),
      supportedEndpoints: z.record(z.string()).optional(),
      status: z.enum(['draft', 'active', 'suspended']).default('active'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.lenderCode.toUpperCase().trim();
    const profile = await LenderProfile.findOne({ lenderCode: code });
    if (!profile) throw new AppError(404, `Lender "${code}" not found`, 'LENDER_NOT_FOUND');

    const existing = await LenderApiConfiguration.findOne({ lenderCode: code, environment: req.body.environment });
    let doc;
    if (existing) {
      existing.configHistory.push({
        version: existing.version,
        baseUrl: existing.baseUrl,
        apiVersion: existing.apiVersion,
        changedByName: req.user!.fullName,
        changedAt: new Date(),
      });
      Object.assign(existing, req.body, {
        lenderCode: code,
        supportedEndpoints: { ...(existing.supportedEndpoints || {}), ...(req.body.supportedEndpoints || {}) },
        version: existing.version + 1,
        updatedBy: req.user!._id,
      });
      doc = await existing.save();
    } else {
      doc = await LenderApiConfiguration.create({
        configRef: generateRef('LAPICFG'),
        ...req.body,
        lenderCode: code,
        updatedBy: req.user!._id,
      });
    }

    if (req.body.environment === 'production' && profile.productionStatus === 'not_configured') {
      profile.productionStatus = 'configured';
      await profile.save();
    }

    await recordLenderIntegrationEvent({
      lenderCode: code,
      eventType: 'API_CONFIG_SAVED',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      newState: `${req.body.environment} v${doc.version}`,
      result: 'success',
      summary: `Saved ${req.body.environment} API config (${req.body.apiVersion})`,
    });
    await publishDomainEvent({ eventType: 'LENDER_API_CONFIG_UPDATED', aggregateType: 'LenderApiConfiguration', aggregateId: String(doc._id), payload: { lenderCode: code, environment: req.body.environment }, targetRoles: ['super_admin', 'finance_manager'] });

    return ok(res, doc, 'Lender API configuration saved');
  })
);

// 5. ENCRYPTED CREDENTIAL VAULT (MASKED READS ONLY; WRITE-ONLY SECRETS)
router.get(
  '/credentials',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    // Schema fields clientIdEnc/clientSecretEnc/etc are select:false; return only maskedPreview & rotationHistory!
    const items = await LenderCredentialVault.find(q).sort({ updatedAt: -1 }).lean();
    return ok(res, items);
  })
);

router.post(
  '/credentials',
  requirePermission('lenders.manage_credentials'),
  validate(
    z.object({
      lenderCode: z.string().min(3),
      environment: z.enum(['sandbox', 'production']),
      authType: z.enum(['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token']).default('api_key'),
      clientId: z.string().optional(),
      clientSecret: z.string().optional(),
      apiKey: z.string().optional(),
      apiSecret: z.string().optional(),
      accessToken: z.string().optional(),
      refreshToken: z.string().optional(),
      certificate: z.string().optional(),
      privateKey: z.string().optional(),
      webhookSecret: z.string().optional(),
      reason: z.string().min(3).max(300).default('Credential setup / rotation'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const saved = await storeEncryptedLenderCredentials({
      ...req.body,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, saved, 'Encrypted lender credentials stored securely', 201);
  })
);

router.post(
  '/credentials/:id/revoke',
  requirePermission('lenders.manage_credentials'),
  validate(z.object({ reason: z.string().min(3).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const vault = await LenderCredentialVault.findById(req.params.id);
    if (!vault) throw new AppError(404, 'Credential vault entry not found', 'NOT_FOUND');
    vault.status = 'revoked';
    vault.rotationHistory.push({
      version: vault.version,
      action: 'revoked',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      reason: req.body.reason,
      timestamp: new Date(),
    });
    await vault.save();
    await recordLenderIntegrationEvent({
      lenderCode: vault.lenderCode,
      eventType: 'CREDENTIAL_REVOKED',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      previousState: 'active',
      newState: 'revoked',
      result: 'success',
      summary: `Revoked ${vault.environment} credentials (v${vault.version}): ${req.body.reason}`,
    });
    return ok(res, vault.toObject(), 'Credentials revoked');
  })
);

// 6. SANDBOX TESTING (REAL OUTBOUND HTTP CALLS; ZERO FABRICATED PASSES)
router.get(
  '/sandbox-tests',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const [items, total] = await Promise.all([
      LenderSandboxTest.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LenderSandboxTest.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/sandbox-tests/run',
  requirePermission('lenders.test_sandbox'),
  validate(
    z.object({
      lenderCode: z.string().min(3),
      testType: z.enum(['auth', 'health', 'products', 'submit_application', 'application_status', 'credit_limit', 'utilization', 'repayment_info', 'webhook']),
      method: z.enum(['GET', 'POST']).optional(),
      pathOverride: z.string().optional(),
      payload: z.record(z.unknown()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await executeLenderApiCall({
      lenderCode: req.body.lenderCode,
      environment: 'sandbox',
      testType: req.body.testType,
      method: req.body.method,
      pathOverride: req.body.pathOverride,
      payload: req.body.payload,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, result.success ? 'Sandbox API test passed' : `Sandbox API returned ${result.httpStatus}: ${result.errorDetails}`);
  })
);

// 7. PRODUCTION CONFIGURATION & GATED ACTIVATION APPROVAL
router.get(
  '/production',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => {
    await syncLenderProfilesFromConfigs();
    const [profiles, prodConfigs, prodVaults, agreements] = await Promise.all([
      LenderProfile.find().lean(),
      LenderApiConfiguration.find({ environment: 'production' }).lean(),
      LenderCredentialVault.find({ environment: 'production' }).lean(),
      LenderAgreement.find({ status: { $in: ['approved', 'active'] } }).lean(),
    ]);
    const rows = profiles.map((p) => {
      const cfg = prodConfigs.find((c) => c.lenderCode === p.lenderCode);
      const vault = prodVaults.find((v) => v.lenderCode === p.lenderCode && v.status === 'active');
      const agr = agreements.find((a) => a.lenderCode === p.lenderCode && new Date(a.effectiveEndDate) >= new Date());
      return {
        lenderCode: p.lenderCode,
        lenderName: p.lenderName,
        onboardingStatus: p.onboardingStatus,
        sandboxTestedPassed: p.sandboxTestedPassed,
        hasApprovedAgreement: Boolean(agr),
        hasProdConfig: Boolean(cfg),
        hasProdCredentials: Boolean(vault),
        prodBaseUrl: cfg?.baseUrl || '',
        prodApiVersion: cfg?.apiVersion || 'v1',
        productionStatus: p.productionStatus,
        productionApprovedAt: p.productionApprovedAt,
        productionApprovedByName: p.productionApprovedByName,
      };
    });
    return ok(res, rows);
  })
);

router.post(
  '/production/:code/action',
  requirePermission('lenders.approve_production'),
  validate(
    z.object({
      action: z.enum(['activate', 'suspend', 'deactivate', 'emergency_disable', 'reconnect']),
      reason: z.string().min(3).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await approveAndActivateProduction({
      lenderCode: String(req.params.code),
      action: req.body.action,
      reason: req.body.reason,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, updated, `Production status updated (${updated.productionStatus})`);
  })
);

// 8. WEBHOOK CONFIG & VERIFIED INGESTION
router.get(
  '/webhooks',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => ok(res, await LenderWebhookConfig.find().sort({ updatedAt: -1 }).lean()))
);

router.put(
  '/webhooks',
  requirePermission('lenders.configure_api'),
  validate(
    z.object({
      lenderCode: z.string().min(3),
      environment: z.enum(['sandbox', 'production']).default('sandbox'),
      webhookUrl: z.string().url(),
      subscribedEvents: z.array(z.string()).min(1),
      authMethod: z.enum(['hmac_signature', 'bearer_token', 'mutual_tls']).default('hmac_signature'),
      signatureMethod: z.enum(['hmac_sha256', 'hmac_sha512']).default('hmac_sha256'),
      replayWindowSeconds: z.number().int().min(30).max(3600).default(300),
      retryMaxAttempts: z.number().int().min(0).max(10).default(3),
      timeoutMs: z.number().int().min(500).max(30000).default(5000),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.lenderCode.toUpperCase().trim();
    const cfg = await LenderWebhookConfig.findOneAndUpdate(
      { lenderCode: code, environment: req.body.environment },
      {
        $setOnInsert: { configRef: generateRef('LWHK') },
        $set: { ...req.body, lenderCode: code, updatedBy: req.user!._id },
      },
      { upsert: true, new: true }
    );
    await LenderConfig.updateOne({ code }, { $set: { webhookUrl: req.body.webhookUrl } });
    return ok(res, cfg, 'Webhook configuration saved');
  })
);

router.get(
  '/webhook-events',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const [items, total] = await Promise.all([
      LenderWebhookEvent.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LenderWebhookEvent.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.post(
  '/webhook/ingest',
  requirePermission('lenders.configure_api'),
  asyncHandler(async (req, res) => {
    const signature = String(req.headers['x-lender-signature'] || '');
    const timestampHeader = req.headers['x-lender-timestamp'] ? String(req.headers['x-lender-timestamp']) : undefined;
    const result = await verifyAndIngestLenderWebhook({
      webhookEventId: String(req.body?.webhookEventId || req.body?.webhookId || ''),
      lenderCode: String(req.body?.lenderCode || ''),
      eventType: String(req.body?.eventType || 'STATUS_UPDATE'),
      applicationNumber: String(req.body?.applicationNumber || ''),
      externalReference: req.body?.externalReference,
      status: req.body?.status,
      approvedLimitPaise: req.body?.approvedLimitPaise,
      outstandingPaise: req.body?.outstandingPaise,
      rawBody: JSON.stringify(req.body || {}),
      signature,
      timestampHeader,
      payload: req.body || {},
    });
    return ok(res, result, result.duplicate ? 'Duplicate webhook ignored' : 'Webhook verified & processed');
  })
);

// 9. API LOGS & INTEGRATION HEALTH
router.get(
  '/api-logs',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    if (req.query.environment && req.query.environment !== 'all') q.environment = String(req.query.environment);
    if (req.query.success === 'true') q.success = true;
    else if (req.query.success === 'false') q.success = false;
    const [items, total] = await Promise.all([
      LenderApiLog.find(q).sort({ checkedAt: -1 }).skip(skip).limit(limit).lean(),
      LenderApiLog.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.get(
  '/health',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => {
    await syncLenderProfilesFromConfigs();
    return ok(res, await LenderIntegrationHealth.find().sort({ updatedAt: -1 }).lean());
  })
);

router.post(
  '/health/:code/check',
  requirePermission('lenders.test_sandbox'),
  validate(z.object({ environment: z.enum(['sandbox', 'production']).default('sandbox') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await executeLenderApiCall({
      lenderCode: String(req.params.code),
      environment: req.body.environment,
      testType: 'health',
      method: 'GET',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, result, result.success ? 'Lender health check passed' : `Health check failed (${result.httpStatus})`);
  })
);

// 10. LENDER PRODUCTS SYNC
router.get(
  '/products',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    return ok(res, await LenderProduct.find(q).sort({ lenderCode: 1, version: -1 }).lean());
  })
);

router.post(
  '/products/sync/:code',
  requirePermission('lenders.configure_api'),
  validate(z.object({ environment: z.enum(['sandbox', 'production']).default('sandbox') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code).toUpperCase();
    const resCall = await executeLenderApiCall({
      lenderCode: code,
      environment: req.body.environment,
      testType: 'products',
      method: 'GET',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    if (!resCall.success) {
      throw new AppError(502, `Product sync failed: ${resCall.errorDetails}`, 'LENDER_PRODUCT_SYNC_FAILED');
    }
    const rawList = Array.isArray((resCall.data as any)?.products)
      ? (resCall.data as any).products
      : Array.isArray(resCall.data)
        ? resCall.data
        : [];
    const lender = await LenderConfig.findOne({ code }).lean();
    let syncedCount = 0;
    for (const p of rawList) {
      if (!p?.productCode || !p?.name) continue;
      await LenderProduct.findOneAndUpdate(
        { productCode: String(p.productCode).toUpperCase() },
        {
          $set: {
            lenderId: lender?._id,
            lenderCode: code,
            lenderName: lender?.name || code,
            name: String(p.name),
            eligibleApplicantType: p.eligibleApplicantType || 'retailer',
            minAmountPaise: Number(p.minAmountPaise || 50000),
            maxAmountPaise: Number(p.maxAmountPaise || 50000000),
            tenureOptionsDays: Array.isArray(p.tenureOptionsDays) ? p.tenureOptionsDays : [30, 60, 90],
            aprBps: Number(p.aprBps || 0),
            processingFeeBps: Number(p.processingFeeBps || 0),
            interestInfo: String(p.interestInfo || ''),
            feesAndChargesInfo: String(p.feesAndChargesInfo || ''),
            conditions: String(p.conditions || ''),
            source: 'api_sync',
            status: 'active',
          },
        },
        { upsert: true }
      );
      syncedCount += 1;
    }
    return ok(res, { syncedCount, httpStatus: resCall.httpStatus }, `Synchronized ${syncedCount} product(s) from lender API`);
  })
);

router.patch(
  '/products/:id/status',
  requirePermission('lenders.agreements'),
  validate(z.object({ status: z.enum(['active', 'inactive', 'archived']) })),
  asyncHandler(async (req, res) => {
    const p = await LenderProduct.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
    if (!p) throw new AppError(404, 'Lender product not found', 'NOT_FOUND');
    return ok(res, p, 'Product status updated');
  })
);

// 11. LENDER AGREEMENTS
router.get(
  '/agreements',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    return ok(res, await LenderAgreement.find(q).sort({ createdAt: -1 }).lean());
  })
);

router.post(
  '/agreements',
  requirePermission('lenders.agreements'),
  validate(
    z.object({
      lenderCode: z.string().min(3),
      title: z.string().min(3),
      agreementType: z.enum(['master_lending', 'dsa', 'co_lending', 'api_terms', 'sla', 'nda']).default('master_lending'),
      agreementNumber: z.string().min(2),
      effectiveStartDate: z.string(),
      effectiveEndDate: z.string(),
      documentUrl: z.string().optional(),
      documentKey: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.lenderCode.toUpperCase().trim();
    const agr = await LenderAgreement.create({
      agreementRef: generateRef('LAGR'),
      lenderCode: code,
      title: req.body.title,
      agreementType: req.body.agreementType,
      agreementNumber: req.body.agreementNumber,
      effectiveStartDate: new Date(req.body.effectiveStartDate),
      effectiveEndDate: new Date(req.body.effectiveEndDate),
      documentUrl: req.body.documentUrl || '',
      documentKey: req.body.documentKey || '',
      status: 'uploaded',
      history: [{ status: 'uploaded', actorName: req.user!.fullName, note: 'Agreement uploaded (pending approval)', timestamp: new Date() }],
    });
    await recordLenderIntegrationEvent({
      lenderCode: code,
      eventType: 'AGREEMENT_UPLOADED',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      newState: 'uploaded',
      result: 'success',
      summary: `Uploaded agreement ${agr.agreementRef} (${agr.title})`,
    });
    return ok(res, agr, 'Lender agreement uploaded (approval required before production)', 201);
  })
);

router.post(
  '/agreements/:id/transition',
  requirePermission('lenders.agreements'),
  validate(z.object({ status: z.enum(AGREEMENT_STATUSES), reason: z.string().min(3).max(400) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const agr = await LenderAgreement.findById(req.params.id);
    if (!agr) throw new AppError(404, 'Agreement not found', 'NOT_FOUND');
    const prev = agr.status;
    agr.status = req.body.status;
    if (req.body.status === 'approved' || req.body.status === 'active') {
      agr.approvedBy = req.user!._id;
      agr.approvedByName = req.user!.fullName;
      agr.approvedAt = new Date();
    } else if (req.body.status === 'rejected') {
      agr.rejectionReason = req.body.reason;
    }
    agr.history.push({ status: req.body.status, actorName: req.user!.fullName, note: req.body.reason, timestamp: new Date() });
    await agr.save();
    await recordLenderIntegrationEvent({
      lenderCode: agr.lenderCode,
      eventType: 'AGREEMENT_TRANSITION',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      previousState: prev,
      newState: req.body.status,
      result: 'success',
      summary: `Agreement ${agr.agreementRef}: ${prev} -> ${req.body.status}`,
    });
    await publishDomainEvent({ eventType: 'LENDER_AGREEMENT_UPDATED', aggregateType: 'LenderAgreement', aggregateId: String(agr._id), payload: { lenderCode: agr.lenderCode, status: req.body.status }, targetRoles: ['super_admin', 'finance_manager'] });
    return ok(res, agr, `Agreement ${req.body.status}`);
  })
);

// 12. INTEGRATION EVENTS, REPORTS & SETTINGS
router.get(
  '/events',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const [items, total] = await Promise.all([
      LenderIntegrationEvent.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      LenderIntegrationEvent.countDocuments(q),
    ]);
    return ok(res, items, 'Success', 200, { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.get(
  '/reports',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    await syncLenderProfilesFromConfigs();
    const [profiles, healthRows, agreements, products] = await Promise.all([
      LenderProfile.find().lean(),
      LenderIntegrationHealth.find().lean(),
      LenderAgreement.find().lean(),
      LenderProduct.find({ status: 'active' }).lean(),
    ]);
    const report = profiles.map((p) => {
      const h = healthRows.find((r) => r.lenderCode === p.lenderCode);
      const agrCount = agreements.filter((a) => a.lenderCode === p.lenderCode && ['approved', 'active'].includes(a.status)).length;
      const prodCount = products.filter((pr) => pr.lenderCode === p.lenderCode).length;
      return {
        lenderCode: p.lenderCode,
        lenderName: p.lenderName,
        institutionType: p.institutionType,
        onboardingStatus: p.onboardingStatus,
        productionStatus: p.productionStatus,
        healthStatus: h?.status || 'unknown',
        totalRequests: h?.totalRequests || 0,
        failedRequests: h?.failedRequests || 0,
        activeProducts: prodCount,
        approvedAgreements: agrCount,
      };
    });
    if (req.query.export === 'csv' || req.query.export === 'xls') {
      return sendExport(
        res,
        String(req.query.export),
        'lender-integration-report',
        ['Code', 'Name', 'Type', 'Onboarding', 'Production', 'Health', 'API Calls', 'API Failures', 'Products', 'Agreements'],
        report.map((r) => [
          r.lenderCode,
          r.lenderName,
          r.institutionType,
          r.onboardingStatus,
          r.productionStatus,
          r.healthStatus,
          r.totalRequests,
          r.failedRequests,
          r.activeProducts,
          r.approvedAgreements,
        ])
      );
    }
    return ok(res, report);
  })
);

router.get(
  '/settings',
  requirePermission('lenders.view'),
  asyncHandler(async (_req, res) => ok(res, await getOrCreateLenderSettings()))
);

router.put(
  '/settings',
  requirePermission('lenders.settings'),
  validate(
    z.object({
      requireDualApprovalForProduction: z.boolean().optional(),
      requireSandboxTestsBeforeProduction: z.boolean().optional(),
      webhookReplayToleranceSeconds: z.number().int().min(30).max(3600).optional(),
      defaultApiTimeoutMs: z.number().int().min(500).max(60000).optional(),
      defaultRetryAttempts: z.number().int().min(0).max(5).optional(),
      logRetentionDays: z.number().int().min(7).max(365).optional(),
      agreementExpiryAlertDays: z.number().int().min(1).max(180).optional(),
      enforceTlsForLenders: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateLenderSettings();
    Object.assign(settings, req.body, { updatedBy: req.user!._id, updatedByName: req.user!.fullName });
    await settings.save();
    await recordAudit({ actorId: req.user!._id, actorRole: req.adminStaffRoleCode, action: 'LENDER_SETTINGS_UPDATED', resourceType: 'LenderGlobalSettings', resourceId: String(settings._id), req });
    return ok(res, settings, 'Lender settings updated');
  })
);

// 13. MONITORING APIS (Strict Admin Boundary: Read-only & KYC masked; never self-approve or alter lender limits)
router.get(
  '/applications',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') q.status = String(req.query.status);
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const apps = await LenderApplication.find(q)
      .populate('applicantId', 'fullName mobile')
      .select('-kycRedirectUrl') // Never expose ephemeral KYC token URLs to general admins
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, apps);
  })
);

router.get(
  '/kyc-monitoring',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.kycStatus && req.query.kycStatus !== 'all') q.kycStatus = String(req.query.kycStatus);
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const apps = await LenderApplication.find(q)
      .populate('applicantId', 'fullName mobile')
      .select('applicationNumber lenderCode kycStatus kycMethod kycSessionRef kycExpiresAt kycFailureReason kycVerifiedAt status applicantId createdAt')
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();
    return ok(res, apps);
  })
);

router.get(
  '/facilities',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    if (req.query.facilityStatus && req.query.facilityStatus !== 'all') q.facilityStatus = String(req.query.facilityStatus);
    const items = await LenderFacility.find(q)
      .populate('customerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.get(
  '/utilizations',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    if (req.query.refundOnly === 'true') q.refundStatus = { $ne: 'none' };
    const items = await LenderUtilization.find(q)
      .populate('customerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

router.get(
  '/repayments',
  requirePermission('lenders.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.lenderCode && req.query.lenderCode !== 'all') q.lenderCode = String(req.query.lenderCode).toUpperCase();
    const items = await LenderRepayment.find(q)
      .populate('customerId', 'fullName mobile')
      .sort({ dueDate: -1 })
      .limit(200)
      .lean();
    return ok(res, items);
  })
);

export default router;
