import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { lenderAdapter, notificationAdapter, paymentGatewayAdapter } from '../integrations/adapters.js';
import { LenderProduct } from '../models/CreditManagement.js';
import {
  FinancialLedgerEntry,
  ILenderApplication,
  ILenderFacility,
  LENDER_CONSENT_TYPES,
  LenderApplication,
  LenderConfig,
  LenderConsentRecord,
  LenderFacility,
  LenderRepayment,
  LenderTransaction,
  LenderUtilization,
  Payment,
} from '../models/Finance.js';
import {
  LenderApiConfiguration,
  LenderCredentialVault,
  LenderIntegrationHealth,
  LenderProfile,
} from '../models/LenderManagement.js';
import { User } from '../models/User.js';
import { generateRef, signHmac } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';
import { executeLenderApiCall } from './lenderIntegration.js';

export type ProviderConnectivity = 'connected_http' | 'sandbox_mock' | 'api_unconfigured' | 'unavailable';

async function resolveProviderConnectivity(lenderCode: string, environment?: 'sandbox' | 'production') {
  const code = lenderCode.toUpperCase();
  const lender = await LenderConfig.findOne({ code, isActive: true }).lean();
  if (!lender) {
    return { lender: null, profile: null, apiCfg: null, hasCreds: false, health: null, mode: 'unavailable' as ProviderConnectivity };
  }
  const envName = environment || lender.environment || 'sandbox';
  const [profile, apiCfg, credVault, health] = await Promise.all([
    LenderProfile.findOne({ lenderCode: code }).lean(),
    LenderApiConfiguration.findOne({ lenderCode: code, environment: envName, status: 'active' }).lean(),
    LenderCredentialVault.findOne({ lenderCode: code, environment: envName, status: 'active' }).select('_id maskedPreview').lean(),
    LenderIntegrationHealth.findOne({ lenderCode: code, environment: envName }).lean(),
  ]);

  if (apiCfg && apiCfg.baseUrl && credVault) {
    const mode: ProviderConnectivity = health?.status === 'unavailable' || health?.status === 'auth_error' ? 'unavailable' : 'connected_http';
    return { lender, profile, apiCfg, hasCreds: true, health, mode };
  }
  if (lender.isMock && env.LENDER_MODE === 'mock') {
    return { lender, profile, apiCfg: null, hasCreds: false, health, mode: 'sandbox_mock' as ProviderConnectivity };
  }
  return { lender, profile, apiCfg, hasCreds: Boolean(credVault), health, mode: 'api_unconfigured' as ProviderConnectivity };
}

export async function listAvailableLenderProducts(params: {
  applicantType?: 'customer' | 'retailer' | 'wholesaler' | 'b2c_personal' | 'b2b_business';
  pincode?: string;
  refreshFromProvider?: boolean;
}) {
  const lenders = await LenderConfig.find({ isActive: true }).lean();
  const lenderCodes = lenders.map((l) => l.code.toUpperCase());

  if (params.refreshFromProvider) {
    for (const l of lenders) {
      const conn = await resolveProviderConnectivity(l.code, l.environment);
      if (conn.mode === 'connected_http') {
        try {
          const callRes = await executeLenderApiCall({
            lenderCode: l.code,
            environment: (l.environment || 'sandbox') as 'sandbox' | 'production',
            testType: 'products',
            method: 'GET',
          });
          if (callRes.success) {
            const rawList = Array.isArray((callRes.data as any)?.products)
              ? (callRes.data as any).products
              : Array.isArray(callRes.data)
                ? callRes.data
                : [];
            for (const p of rawList) {
              if (!p?.productCode || !p?.name) continue;
              await LenderProduct.findOneAndUpdate(
                { productCode: String(p.productCode).toUpperCase() },
                {
                  $set: {
                    lenderId: l._id,
                    lenderCode: l.code.toUpperCase(),
                    lenderName: l.name,
                    lenderLogoUrl: p.lenderLogoUrl || '',
                    name: String(p.name),
                    productType: p.productType || 'credit_line',
                    eligibleApplicantType: p.eligibleApplicantType || 'b2c_personal',
                    minAmountPaise: Number(p.minAmountPaise || l.minAmountPaise || 50000),
                    maxAmountPaise: Number(p.maxAmountPaise || l.maxAmountPaise || 5000000),
                    tenureOptionsDays: Array.isArray(p.tenureOptionsDays) ? p.tenureOptionsDays : [15, 30, 60],
                    repaymentFrequency: p.repaymentFrequency || 'monthly',
                    aprBps: Number(p.aprBps || l.aprRangeBps?.min || 1800),
                    processingFeeBps: Number(p.processingFeeBps || 150),
                    processingFeePaise: Number(p.processingFeePaise || 0),
                    otherChargesPaise: Number(p.otherChargesPaise || 0),
                    taxOnChargesBps: Number(p.taxOnChargesBps ?? 1800),
                    interestInfo: String(p.interestInfo || ''),
                    feesAndChargesInfo: String(p.feesAndChargesInfo || ''),
                    eligibilityCriteria: String(p.eligibilityCriteria || ''),
                    supportedPincodes: Array.isArray(p.supportedPincodes) ? p.supportedPincodes : [],
                    kycRequirements: Array.isArray(p.kycRequirements) ? p.kycRequirements : ['Identity Verification'],
                    kycFlowType: p.kycFlowType || 'provider_api',
                    termsUrl: String(p.termsUrl || ''),
                    lateChargeInfo: String(p.lateChargeInfo || ''),
                    prepaymentConditions: String(p.prepaymentConditions || ''),
                    foreclosureConditions: String(p.foreclosureConditions || ''),
                    cancellationConditions: String(p.cancellationConditions || ''),
                    refundHandlingRules: String(p.refundHandlingRules || ''),
                    grievanceContact: String(p.grievanceContact || l.rbiRegulatedEntityName || ''),
                    conditions: String(p.conditions || ''),
                    lastSyncedAt: new Date(),
                    source: 'api_sync',
                    status: 'active',
                  },
                },
                { upsert: true }
              );
            }
            await publishDomainEvent({
              eventType: 'lender:products_updated',
              aggregateType: 'LenderProduct',
              aggregateId: l.code.toUpperCase(),
              targetRoles: ['customer', 'retail_shopkeeper', 'admin', 'super_admin'],
              payload: { lenderCode: l.code.toUpperCase() },
            });
          }
        } catch {
          // Recorded in health/logs inside executeLenderApiCall; preserve existing catalog cleanly without inventing items
        }
      }
    }
  }

  const productFilter: Record<string, unknown> = {
    status: 'active',
    ...(lenderCodes.length > 0 ? { lenderCode: { $in: lenderCodes } } : {}),
  };
  if (params.applicantType) {
    productFilter.eligibleApplicantType = {
      $in: params.applicantType === 'customer' ? ['customer', 'b2c_personal'] : [params.applicantType, 'customer', 'b2c_personal'],
    };
  }

  const products = await LenderProduct.find(productFilter).sort({ createdAt: -1 }).lean();
  const connEntries = await Promise.all(
    lenders.map(async (l) => [l.code.toUpperCase(), await resolveProviderConnectivity(l.code, l.environment)] as const)
  );
  const connMap = new Map(connEntries);

  const enrichedProducts = products
    .filter((p) => {
      if (!params.pincode || !Array.isArray(p.supportedPincodes) || p.supportedPincodes.length === 0) return true;
      return p.supportedPincodes.includes(params.pincode);
    })
    .map((p) => {
      const conn = connMap.get(String(p.lenderCode).toUpperCase());
      return {
        ...p,
        lenderName: p.lenderName || conn?.lender?.name || p.lenderCode,
        regulatedEntityName: conn?.lender?.rbiRegulatedEntityName || p.lenderName || p.lenderCode,
        environment: conn?.lender?.environment || 'sandbox',
        isTestData: conn?.mode === 'sandbox_mock',
        providerConnected: conn?.mode === 'connected_http' || conn?.mode === 'sandbox_mock',
        availabilityStatus: conn?.mode || 'unavailable',
        healthStatus: conn?.health?.status || conn?.lender?.healthStatus || 'unknown',
      };
    });

  const providers = lenders.map((l) => {
    const conn = connMap.get(l.code.toUpperCase());
    return {
      _id: l._id,
      code: l.code,
      name: l.name,
      rbiRegulatedEntityName: l.rbiRegulatedEntityName,
      environment: l.environment || 'sandbox',
      isMock: Boolean(l.isMock),
      isActive: l.isActive,
      providerConnected: conn?.mode === 'connected_http' || conn?.mode === 'sandbox_mock',
      availabilityStatus: conn?.mode || 'unavailable',
      healthStatus: conn?.health?.status || l.healthStatus || 'unknown',
      minAmountPaise: l.minAmountPaise,
      maxAmountPaise: l.maxAmountPaise,
      aprRangeBps: l.aprRangeBps,
      supportedTypes: l.supportedTypes,
    };
  });

  return { products: enrichedProducts, providers };
}

export async function getLenderProductTerms(productIdOrCode: string) {
  const query = Types.ObjectId.isValid(productIdOrCode)
    ? { _id: productIdOrCode }
    : { productCode: productIdOrCode.toUpperCase() };
  const product = await LenderProduct.findOne({ ...query, status: 'active' }).lean();
  if (!product) {
    throw new AppError(404, 'Lender credit product not found or inactive', 'LENDER_PRODUCT_NOT_FOUND');
  }
  const conn = await resolveProviderConnectivity(product.lenderCode);
  if (!conn.lender) {
    throw new AppError(404, 'Lending partner is currently inactive', 'LENDER_NOT_FOUND');
  }

  return {
    product,
    lender: {
      code: conn.lender.code,
      name: conn.lender.name,
      rbiRegulatedEntityName: conn.lender.rbiRegulatedEntityName,
      environment: conn.lender.environment || 'sandbox',
      isTestData: conn.mode === 'sandbox_mock',
      availabilityStatus: conn.mode,
      providerConnected: conn.mode === 'connected_http' || conn.mode === 'sandbox_mock',
    },
    terms: {
      termsType: 'indicative_until_lender_approval',
      indicativeMinAmountPaise: product.minAmountPaise,
      indicativeMaxAmountPaise: product.maxAmountPaise,
      aprBps: product.aprBps,
      interestInfo: product.interestInfo || `${(product.aprBps / 100).toFixed(2)}% p.a. reducing / per lender KFS`,
      processingFeeBps: product.processingFeeBps,
      processingFeePaise: product.processingFeePaise || 0,
      otherChargesPaise: product.otherChargesPaise || 0,
      taxOnChargesBps: product.taxOnChargesBps ?? 1800,
      tenureOptionsDays: product.tenureOptionsDays || [15, 30, 60, 90],
      repaymentFrequency: product.repaymentFrequency || 'monthly',
      lateChargeInfo: product.lateChargeInfo || 'As per regulated lender KFS & late payment schedule',
      prepaymentConditions: product.prepaymentConditions || 'Allowed subject to lender cooling-off and prepayment rules',
      foreclosureConditions: product.foreclosureConditions || 'As specified in lender KFS and loan agreement',
      cancellationConditions: product.cancellationConditions || 'Cooling-off cancellation governed by RBI Digital Lending Directions & lender policy',
      refundHandlingRules: product.refundHandlingRules || 'Order refunds are reconciled with the lender per original utilization reference',
      grievanceContact: product.grievanceContact || conn.lender.rbiRegulatedEntityName,
      termsUrl: product.termsUrl || '',
      kycRequirements: product.kycRequirements || [],
      kycFlowType: product.kycFlowType || 'provider_api',
      requiredConsents: [
        { consentType: 'data_sharing', consentVersion: 'v1.0', mandatory: true },
        { consentType: 'kyc_processing', consentVersion: 'v1.0', mandatory: true },
        { consentType: 'credit_assessment', consentVersion: 'v1.0', mandatory: true },
        { consentType: 'lender_terms', consentVersion: 'v1.0', mandatory: true },
        { consentType: 'communication', consentVersion: 'v1.0', mandatory: false },
      ],
    },
  };
}

export async function initiateLenderApplication(params: {
  customerId: Types.ObjectId;
  lenderCode: string;
  productId?: string;
  requestedAmountPaise: number;
  tenureDays: number;
  lendingType?: 'b2c_personal' | 'b2b_business';
  orderId?: string;
  idempotencyKey?: string;
}) {
  const code = params.lenderCode.toUpperCase();
  if (params.idempotencyKey) {
    const existing = await LenderApplication.findOne({ idempotencyKey: params.idempotencyKey, applicantId: params.customerId }).lean();
    if (existing) {
      return { application: existing, idempotentReplay: true };
    }
  }

  const conn = await resolveProviderConnectivity(code);
  if (!conn.lender) {
    throw new AppError(404, 'Selected lending partner unavailable', 'LENDER_NOT_FOUND');
  }
  if (conn.mode === 'api_unconfigured') {
    throw new AppError(
      503,
      `Lender integration for ${conn.lender.name} is not configured yet (missing API endpoint or encrypted credentials).`,
      'LENDER_API_UNCONFIGURED'
    );
  }
  if (conn.mode === 'unavailable') {
    throw new AppError(503, `${conn.lender.name} API is currently unavailable.`, 'LENDER_PROVIDER_UNAVAILABLE');
  }

  let product: any = null;
  if (params.productId && Types.ObjectId.isValid(params.productId)) {
    product = await LenderProduct.findOne({ _id: params.productId, lenderCode: code, status: 'active' }).lean();
    if (!product) {
      throw new AppError(404, 'Selected lender credit product is unavailable', 'LENDER_PRODUCT_UNAVAILABLE');
    }
  } else {
    product = await LenderProduct.findOne({ lenderCode: code, status: 'active' }).lean();
  }

  const minAmt = product?.minAmountPaise ?? conn.lender.minAmountPaise ?? 10000;
  const maxAmt = product?.maxAmountPaise ?? conn.lender.maxAmountPaise ?? 50000000;
  if (params.requestedAmountPaise < minAmt || params.requestedAmountPaise > maxAmt) {
    throw new AppError(
      400,
      `Requested amount must be between ₹${(minAmt / 100).toFixed(0)} and ₹${(maxAmt / 100).toFixed(0)} for this product.`,
      'AMOUNT_OUT_OF_RANGE'
    );
  }

  const appDoc = await LenderApplication.create({
    applicationNumber: generateRef('LND'),
    idempotencyKey: params.idempotencyKey || `lnd_init_${generateRef('IDEM')}`,
    applicantId: params.customerId,
    lendingType: params.lendingType || 'b2c_personal',
    ...(params.orderId && Types.ObjectId.isValid(params.orderId) ? { orderId: new Types.ObjectId(params.orderId) } : {}),
    lenderCode: code,
    productId: product?._id,
    productCode: product?.productCode,
    requestedAmountPaise: params.requestedAmountPaise,
    approvedLimitPaise: 0,
    outstandingPaise: 0,
    tenureDays: params.tenureDays,
    aprBps: product?.aprBps ?? conn.lender.aprRangeBps?.min ?? 1800,
    status: 'consent_pending',
    isTestData: conn.mode === 'sandbox_mock',
    kycStatus: 'not_started',
    kycMethod: product?.kycFlowType || 'provider_api',
    auditHistory: [
      {
        status: 'consent_pending',
        actorRole: 'customer',
        note: `Application drafted for ${product?.name || conn.lender.name} (${code})`,
        timestamp: new Date(),
      },
    ],
  });

  await Promise.all([
    notificationAdapter.notify({
      userId: params.customerId,
      event: 'LENDER_APP_STARTED',
      title: `Lender Application Started (${appDoc.applicationNumber})`,
      message: `Complete explicit consent & lender KYC with ${conn.lender.name} to submit your application.`,
      dedupeKey: `lnd_start_${appDoc.applicationNumber}`,
    }),
    publishDomainEvent({
      eventType: 'lender:application_created',
      aggregateType: 'LenderApplication',
      aggregateId: String(appDoc._id),
      targetUserIds: [String(params.customerId)],
      targetRoles: ['admin', 'super_admin'],
      payload: {
        applicationId: String(appDoc._id),
        applicationNumber: appDoc.applicationNumber,
        lenderCode: code,
        status: appDoc.status,
      },
    }),
  ]);

  return { application: appDoc.toObject(), idempotentReplay: false };
}

export async function recordLenderConsents(params: {
  customerId: Types.ObjectId;
  applicationId: string;
  ipAddress?: string;
  consents: Array<{
    consentType: (typeof LENDER_CONSENT_TYPES)[number];
    consentVersion?: string;
    mandatory?: boolean;
    accepted: boolean;
    termsSnapshotUrl?: string;
    evidenceText?: string;
  }>;
}) {
  const app = await LenderApplication.findOne({ _id: params.applicationId, applicantId: params.customerId });
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');

  const conn = await resolveProviderConnectivity(app.lenderCode);
  const mandatoryTypes: Array<(typeof LENDER_CONSENT_TYPES)[number]> = [
    'data_sharing',
    'kyc_processing',
    'credit_assessment',
    'lender_terms',
  ];

  // Record every consent explicitly (accepted OR declined)
  const savedRecords = [];
  for (const c of params.consents) {
    const rec = await LenderConsentRecord.create({
      consentRef: generateRef('CNS'),
      customerId: params.customerId,
      providerId: conn.lender?._id,
      lenderCode: app.lenderCode,
      productId: app.productId,
      productCode: app.productCode,
      applicationId: app._id,
      applicationNumber: app.applicationNumber,
      consentType: c.consentType,
      consentVersion: c.consentVersion || 'v1.0',
      mandatory: c.mandatory !== undefined ? c.mandatory : mandatoryTypes.includes(c.consentType),
      consentStatus: c.accepted ? 'accepted' : 'declined',
      termsSnapshotUrl: c.termsSnapshotUrl || '',
      evidenceText: c.evidenceText || `Explicit ${c.accepted ? 'acceptance' : 'decline'} of ${c.consentType}`,
      acceptedAt: c.accepted ? new Date() : undefined,
      ipAddress: params.ipAddress || '',
    });
    savedRecords.push(rec);
  }

  // Verify every mandatory consent has an active 'accepted' record
  const allAppConsents = await LenderConsentRecord.find({ applicationId: app._id, customerId: params.customerId }).lean();
  const missingMandatory = mandatoryTypes.filter(
    (mt) => !allAppConsents.some((r) => r.consentType === mt && r.consentStatus === 'accepted')
  );
  if (missingMandatory.length > 0) {
    app.status = 'consent_pending';
    app.auditHistory = [
      ...(app.auditHistory || []),
      {
        status: 'consent_pending',
        actorRole: 'customer',
        note: `Mandatory consent missing or declined: ${missingMandatory.join(', ')}`,
        timestamp: new Date(),
      },
    ];
    await app.save();
    throw new AppError(
      400,
      `All mandatory consents (${missingMandatory.join(', ')}) must be explicitly accepted to proceed.`,
      'MANDATORY_CONSENT_REQUIRED'
    );
  }

  app.consentCapturedAt = new Date();
  app.consentIp = params.ipAddress || '';
  app.consentRecordIds = savedRecords.map((r) => r._id);
  if (app.status === 'draft' || app.status === 'consent_pending') {
    app.status = app.kycStatus === 'verified' ? 'initiated' : 'kyc_pending';
  }
  app.auditHistory = [
    ...(app.auditHistory || []),
    {
      status: app.status,
      actorRole: 'customer',
      note: 'All mandatory lender consents accepted and recorded',
      timestamp: new Date(),
    },
  ];
  await app.save();

  await publishDomainEvent({
    eventType: 'lender:application_status_updated',
    aggregateType: 'LenderApplication',
    aggregateId: String(app._id),
    targetUserIds: [String(params.customerId)],
    payload: { applicationId: String(app._id), status: app.status },
  });

  return { application: app.toObject(), consents: savedRecords.map((r) => r.toObject()) };
}

export async function withdrawLenderConsent(params: {
  customerId: Types.ObjectId;
  consentId: string;
  reason?: string;
}) {
  const rec = await LenderConsentRecord.findOne({ _id: params.consentId, customerId: params.customerId });
  if (!rec) throw new AppError(404, 'Consent record not found', 'NOT_FOUND');
  if (rec.consentStatus === 'withdrawn') {
    return { consent: rec.toObject(), applicationUpdated: false };
  }

  rec.consentStatus = 'withdrawn';
  rec.withdrawnAt = new Date();
  rec.withdrawalReason = params.reason || 'Withdrawn by customer';
  await rec.save();

  let appUpdated = false;
  if (rec.applicationId && rec.mandatory) {
    const app = await LenderApplication.findById(rec.applicationId);
    if (app && ['draft', 'consent_pending', 'kyc_pending', 'kyc_in_progress', 'kyc_failed', 'initiated'].includes(app.status)) {
      app.status = 'cancelled';
      app.rejectionReason = 'Mandatory customer consent withdrawn prior to approval';
      app.auditHistory = [
        ...(app.auditHistory || []),
        { status: 'cancelled', actorRole: 'customer', note: `Consent ${rec.consentRef} withdrawn`, timestamp: new Date() },
      ];
      await app.save();
      appUpdated = true;
    }
  }

  return { consent: rec.toObject(), applicationUpdated: appUpdated };
}

async function assertConsentsComplete(app: ILenderApplication) {
  const consents = await LenderConsentRecord.find({
    applicationId: app._id,
    customerId: app.applicantId,
    consentStatus: 'accepted',
  }).lean();
  const required: Array<(typeof LENDER_CONSENT_TYPES)[number]> = [
    'data_sharing',
    'kyc_processing',
    'credit_assessment',
    'lender_terms',
  ];
  const acceptedSet = new Set(consents.map((c) => c.consentType));
  const missing = required.filter((r) => !acceptedSet.has(r));
  if (missing.length > 0 || !app.consentCapturedAt) {
    throw new AppError(400, 'Mandatory borrower consents must be accepted before continuing', 'CONSENT_REQUIRED');
  }
}

export async function initiateLenderKyc(params: {
  customerId: Types.ObjectId;
  applicationId: string;
  kycMethod?: 'redirect' | 'embedded' | 'provider_api' | 'document_upload' | 'video_kyc';
  redirectReturnUrl?: string;
}) {
  const app = await LenderApplication.findOne({ _id: params.applicationId, applicantId: params.customerId });
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
  await assertConsentsComplete(app);

  const conn = await resolveProviderConnectivity(app.lenderCode);
  if (!conn.lender) throw new AppError(404, 'Lending partner unavailable', 'LENDER_NOT_FOUND');
  if (conn.mode === 'api_unconfigured') {
    throw new AppError(503, `Lender KYC API for ${app.lenderCode} is not configured.`, 'LENDER_API_UNCONFIGURED');
  }

  const user = await User.findById(params.customerId).select('fullName mobile email').lean();
  const kycSessionRef = generateRef('KYC');
  let kycStatus: ILenderApplication['kycStatus'] = 'in_progress';
  let kycRedirectUrl = '';
  let kycExpiresAt = new Date(Date.now() + 30 * 60000);
  const effectiveMethod = params.kycMethod || app.kycMethod || 'provider_api';

  if (conn.mode === 'connected_http') {
    const resCall = await executeLenderApiCall({
      lenderCode: app.lenderCode,
      environment: (conn.lender.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'health',
      pathOverride: conn.apiCfg?.supportedEndpoints?.customerVerification || '/customers/verify',
      method: 'POST',
      payload: {
        applicationNumber: app.applicationNumber,
        customerRef: String(params.customerId),
        fullName: user?.fullName || '',
        mobile: user?.mobile || '',
        email: user?.email || '',
        kycSessionRef,
        kycMethod: effectiveMethod,
        redirectReturnUrl: params.redirectReturnUrl || '',
      },
      actorId: params.customerId,
      actorName: user?.fullName || 'Customer',
    });
    if (!resCall.success) {
      throw new AppError(502, `Lender KYC provider error: ${resCall.errorDetails}`, 'KYC_PROVIDER_ERROR');
    }
    const d = (resCall.data || {}) as Record<string, unknown>;
    if (typeof d.kycStatus === 'string' && ['pending', 'in_progress', 'verified', 'failed', 'expired', 'additional_info_required'].includes(d.kycStatus)) {
      kycStatus = d.kycStatus as ILenderApplication['kycStatus'];
    }
    if (typeof d.redirectUrl === 'string') kycRedirectUrl = d.redirectUrl;
    if (typeof d.expiresAt === 'string') kycExpiresAt = new Date(d.expiresAt);
  } else {
    // Explicit mock sandbox KYC session (cannot self-verify without explicit sandbox callback)
    kycRedirectUrl = `/sandbox-kyc/${kycSessionRef}`;
  }

  app.kycMethod = effectiveMethod;
  app.kycSessionRef = kycSessionRef;
  app.kycStatus = kycStatus;
  app.kycRedirectUrl = kycRedirectUrl;
  app.kycExpiresAt = kycExpiresAt;
  app.kycFailureReason = undefined;
  app.status = kycStatus === 'verified' ? 'initiated' : 'kyc_in_progress';
  app.auditHistory = [
    ...(app.auditHistory || []),
    {
      status: app.status,
      actorRole: 'customer',
      note: `KYC session ${kycSessionRef} initiated via ${effectiveMethod} (status: ${kycStatus})`,
      timestamp: new Date(),
    },
  ];
  await app.save();

  await Promise.all([
    notificationAdapter.notify({
      userId: params.customerId,
      event: 'LENDER_KYC_PENDING',
      title: `KYC Verification Required (${app.applicationNumber})`,
      message: `Complete partner lender KYC session ${kycSessionRef} to continue your application.`,
      dedupeKey: `lnd_kyc_${kycSessionRef}`,
    }),
    publishDomainEvent({
      eventType: 'lender:kyc_status_updated',
      aggregateType: 'LenderApplication',
      aggregateId: String(app._id),
      targetUserIds: [String(params.customerId)],
      targetRoles: ['admin', 'super_admin'],
      payload: {
        applicationId: String(app._id),
        kycSessionRef,
        kycStatus: app.kycStatus,
        lenderCode: app.lenderCode,
      },
    }),
  ]);

  return {
    application: app.toObject(),
    kycSession: {
      kycSessionRef,
      kycMethod: effectiveMethod,
      kycStatus: app.kycStatus,
      kycRedirectUrl,
      kycExpiresAt,
      isTestData: app.isTestData,
    },
  };
}

export async function completeOrUpdateKycStatus(params: {
  customerId?: Types.ObjectId;
  applicationId: string;
  kycStatus: 'verified' | 'failed' | 'expired' | 'additional_info_required';
  reason?: string;
  verifiedByProvider?: boolean;
}) {
  const filter: Record<string, unknown> = { _id: params.applicationId };
  if (params.customerId) filter.applicantId = params.customerId;
  const app = await LenderApplication.findOne(filter);
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');

  const conn = await resolveProviderConnectivity(app.lenderCode);
  // Strict compliance: never mark KYC verified from client without either verified provider/webhook OR explicit mock sandbox
  if (!params.verifiedByProvider && conn.mode !== 'sandbox_mock') {
    throw new AppError(
      403,
      'KYC verification must come from the authorized lender KYC provider webhook or status API.',
      'KYC_PROVIDER_VERIFICATION_REQUIRED'
    );
  }

  app.kycStatus = params.kycStatus;
  if (params.kycStatus === 'verified') {
    app.kycVerifiedAt = new Date();
    app.kycFailureReason = undefined;
    app.status = 'initiated';
  } else if (params.kycStatus === 'failed' || params.kycStatus === 'expired') {
    app.kycFailureReason = params.reason || `KYC session ${params.kycStatus}`;
    app.status = 'kyc_failed';
  } else if (params.kycStatus === 'additional_info_required') {
    app.additionalInfoRequiredNote = params.reason || 'Additional KYC details requested by lender';
    app.status = 'additional_info_required';
  }
  app.auditHistory = [
    ...(app.auditHistory || []),
    { status: app.status, actorRole: 'provider', note: `KYC status updated to ${params.kycStatus}`, timestamp: new Date() },
  ];
  await app.save();

  await Promise.all([
    notificationAdapter.notify({
      userId: app.applicantId,
      event: `LENDER_KYC_${params.kycStatus.toUpperCase()}`,
      title: `KYC ${params.kycStatus.replace(/_/g, ' ').toUpperCase()} (${app.applicationNumber})`,
      message: params.reason || `Your lender KYC status is now ${params.kycStatus}.`,
      dedupeKey: `lnd_kyc_upd_${app._id}_${params.kycStatus}`,
    }),
    publishDomainEvent({
      eventType: 'lender:kyc_status_updated',
      aggregateType: 'LenderApplication',
      aggregateId: String(app._id),
      targetUserIds: [String(app.applicantId)],
      targetRoles: ['admin', 'super_admin'],
      payload: { applicationId: String(app._id), kycStatus: app.kycStatus, status: app.status },
    }),
  ]);

  return app.toObject();
}

export async function createOrSyncFacilityFromVerifiedDecision(params: {
  app: ILenderApplication;
  approvedLimitPaise: number;
  externalFacilityRef?: string;
  aprBps?: number;
  processingFeePaise?: number;
  otherChargesPaise?: number;
  taxOnChargesPaise?: number;
  tenureDays?: number;
  expiresAt?: Date;
  validityConditions?: string;
  repaymentSchedule?: Array<{
    installmentNo: number;
    dueDate: Date | string;
    amountPaise: number;
    principalComponentPaise?: number;
    interestComponentPaise?: number;
    chargesPaise?: number;
    status?: string;
  }>;
}) {
  const { app } = params;
  const conn = await resolveProviderConnectivity(app.lenderCode);
  const product = app.productId ? await LenderProduct.findById(app.productId).lean() : null;
  const existingFac = await LenderFacility.findOne({ applicationId: app._id });

  const approvedLimit = Math.max(0, Math.round(params.approvedLimitPaise));
  const usedCreditPaise = existingFac ? existingFac.usedCreditPaise : 0;
  const availableCreditPaise = Math.max(0, approvedLimit - usedCreditPaise);

  let facility: ILenderFacility;
  if (existingFac) {
    existingFac.approvedLimitPaise = approvedLimit;
    existingFac.availableCreditPaise = availableCreditPaise;
    if (params.externalFacilityRef) existingFac.externalFacilityRef = params.externalFacilityRef;
    if (typeof params.aprBps === 'number') existingFac.aprBps = params.aprBps;
    if (typeof params.processingFeePaise === 'number') existingFac.processingFeePaise = params.processingFeePaise;
    if (typeof params.otherChargesPaise === 'number') existingFac.otherChargesPaise = params.otherChargesPaise;
    if (typeof params.taxOnChargesPaise === 'number') existingFac.taxOnChargesPaise = params.taxOnChargesPaise;
    if (params.validityConditions) existingFac.validityConditions = params.validityConditions;
    if (params.expiresAt) existingFac.expiresAt = params.expiresAt;
    existingFac.facilityStatus = 'active';
    existingFac.lastVerifiedSyncAt = new Date();
    facility = await existingFac.save();
  } else {
    facility = await LenderFacility.create({
      facilityRef: generateRef('FAC'),
      customerId: app.applicantId,
      providerId: conn.lender?._id,
      lenderCode: app.lenderCode,
      lenderName: conn.lender?.name || app.lenderCode,
      lenderLogoUrl: product?.lenderLogoUrl || '',
      productId: app.productId,
      productCode: app.productCode,
      productName: product?.name || 'Third-Party Credit Facility',
      applicationId: app._id,
      applicationNumber: app.applicationNumber,
      externalFacilityRef: params.externalFacilityRef || app.externalApplicationRef || '',
      approvedLimitPaise: approvedLimit,
      usedCreditPaise: 0,
      availableCreditPaise: approvedLimit,
      outstandingPaise: 0,
      totalRepaidPaise: 0,
      aprBps: params.aprBps ?? app.aprBps ?? product?.aprBps ?? 1800,
      processingFeePaise: params.processingFeePaise ?? app.kfsDocument?.processingFeePaise ?? 0,
      otherChargesPaise: params.otherChargesPaise ?? product?.otherChargesPaise ?? 0,
      taxOnChargesPaise: params.taxOnChargesPaise ?? 0,
      tenureDays: params.tenureDays ?? app.tenureDays ?? 30,
      repaymentFrequency: product?.repaymentFrequency || 'monthly',
      nextInstalmentPaise: 0,
      facilityStatus: 'active',
      activatedAt: new Date(),
      expiresAt: params.expiresAt || new Date(Date.now() + 365 * 86400000),
      validityConditions: params.validityConditions || product?.conditions || 'Subject to verified lender credit terms & timely repayment.',
      grievanceContact: product?.grievanceContact || conn.lender?.rbiRegulatedEntityName || '',
      termsUrl: product?.termsUrl || '',
      lastVerifiedSyncAt: new Date(),
      isTestData: app.isTestData,
    });
  }

  // Create initial schedule obligations if provided by lender & facility has none yet
  const schInput = params.repaymentSchedule || app.repaymentSchedule || [];
  if (schInput.length > 0) {
    const existingRepays = await LenderRepayment.countDocuments({ facilityId: facility._id });
    if (existingRepays === 0) {
      let earliestDue: Date | undefined;
      let nextInstAmt = 0;
      for (const s of schInput) {
        const dueDt = new Date(s.dueDate);
        if (!earliestDue || dueDt < earliestDue) {
          earliestDue = dueDt;
          nextInstAmt = s.amountPaise;
        }
        await LenderRepayment.create({
          repaymentRef: generateRef('LREP'),
          customerId: app.applicantId,
          facilityId: facility._id,
          applicationId: app._id,
          lenderCode: app.lenderCode,
          installmentNo: s.installmentNo || 1,
          principalComponentPaise: ('principalComponentPaise' in s ? s.principalComponentPaise : 0) || 0,
          interestComponentPaise: ('interestComponentPaise' in s ? s.interestComponentPaise : 0) || 0,
          chargesPaise: ('chargesPaise' in s ? s.chargesPaise : 0) || 0,
          amountDuePaise: s.amountPaise,
          amountPaidPaise: 0,
          remainingPaise: s.amountPaise,
          paymentStatus: s.status === 'paid' ? 'paid' : dueDt < new Date() ? 'overdue' : 'upcoming',
          verificationStatus: s.status === 'paid' ? 'verified' : 'pending',
          dueDate: dueDt,
        });
      }
      if (earliestDue) {
        facility.nextDueDate = earliestDue;
        facility.nextInstalmentPaise = nextInstAmt;
        await facility.save();
      }
    }
  }

  await publishDomainEvent({
    eventType: 'lender:facility_activated',
    aggregateType: 'LenderFacility',
    aggregateId: String(facility._id),
    targetUserIds: [String(app.applicantId)],
    targetRoles: ['admin', 'super_admin'],
    payload: {
      facilityId: String(facility._id),
      facilityRef: facility.facilityRef,
      lenderCode: facility.lenderCode,
      approvedLimitPaise: facility.approvedLimitPaise,
    },
  });

  return facility;
}

export async function submitApplicationToLender(params: {
  customerId: Types.ObjectId;
  applicationId: string;
  simulateOutcome?: 'approved' | 'rejected' | 'pending';
}) {
  const app = await LenderApplication.findOne({ _id: params.applicationId, applicantId: params.customerId });
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');

  // Do not resubmit already terminal/submitted apps
  if (['submitted', 'under_review', 'approved', 'agreement_pending', 'disbursed', 'rejected'].includes(app.status)) {
    return { application: app.toObject(), idempotentReplay: true };
  }

  await assertConsentsComplete(app);
  if (app.kycStatus !== 'verified') {
    throw new AppError(400, `Lender KYC must be verified before submission (current KYC status: ${app.kycStatus})`, 'KYC_NOT_VERIFIED');
  }
  if (app.kycExpiresAt && new Date(app.kycExpiresAt) < new Date()) {
    app.kycStatus = 'expired';
    await app.save();
    throw new AppError(400, 'KYC session has expired. Please re-initiate KYC.', 'KYC_EXPIRED');
  }

  const conn = await resolveProviderConnectivity(app.lenderCode);
  if (!conn.lender) throw new AppError(404, 'Lending partner not found or disabled', 'LENDER_NOT_FOUND');
  if (conn.mode === 'api_unconfigured') {
    throw new AppError(
      503,
      `Cannot submit application: API integration credentials for ${conn.lender.name} are not configured.`,
      'LENDER_API_UNCONFIGURED'
    );
  }

  const user = await User.findById(params.customerId).select('fullName mobile email').lean();
  const submittedAt = new Date();
  app.submittedAt = submittedAt;

  if (conn.mode === 'connected_http') {
    // 1. If a previous attempt may have timed out (or external ref exists), reconcile status FIRST before submitting again!
    if (app.externalApplicationRef) {
      const statusCheck = await syncApplicationStatusFromProvider({
        customerId: params.customerId,
        applicationId: String(app._id),
      });
      return { application: statusCheck.application, reconciledBeforeRetry: true };
    }

    const callRes = await executeLenderApiCall({
      lenderCode: app.lenderCode,
      environment: (conn.lender.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'submit_application',
      method: 'POST',
      payload: {
        applicationNumber: app.applicationNumber,
        idempotencyKey: app.idempotencyKey || app.applicationNumber,
        productCode: app.productCode,
        requestedAmountPaise: app.requestedAmountPaise,
        tenureDays: app.tenureDays,
        kycSessionRef: app.kycSessionRef,
        customer: {
          customerRef: String(params.customerId),
          fullName: user?.fullName || '',
          mobile: user?.mobile || '',
          email: user?.email || '',
        },
      },
      actorId: params.customerId,
      actorName: user?.fullName || 'Customer',
    });

    if (!callRes.success) {
      // On timeout (504), immediately try querying lender status endpoint using internal applicationNumber before failing
      if (callRes.httpStatus === 504) {
        const probe = await executeLenderApiCall({
          lenderCode: app.lenderCode,
          environment: (conn.lender.environment || 'sandbox') as 'sandbox' | 'production',
          testType: 'application_status',
          pathOverride: `${(conn.apiCfg?.supportedEndpoints?.applicationStatus || '/applications/:id/status').replace(':id', app.applicationNumber)}`,
          method: 'GET',
        }).catch(() => null);
        if (probe?.success && probe.data && typeof (probe.data as any).status === 'string') {
          return applyVerifiedProviderApplicationPayload({
            app,
            payload: probe.data as Record<string, unknown>,
            source: 'timeout_reconcile',
          });
        }
      }
      throw new AppError(
        502,
        `Lender submission failed (${callRes.errorDetails || `HTTP ${callRes.httpStatus}`}). Please retry safely.`,
        'LENDER_SUBMISSION_FAILED'
      );
    }

    const payload = (callRes.data || {}) as Record<string, unknown>;
    return applyVerifiedProviderApplicationPayload({ app, payload, source: 'submit_response' });
  }

  // Explicit Mock Sandbox Mode only
  const evalResult = await lenderAdapter.evaluateEligibility({
    applicantId: String(params.customerId),
    lendingType: app.lendingType,
    requestedAmountPaise: app.requestedAmountPaise,
    tenureDays: app.tenureDays,
    simulateOutcome: params.simulateOutcome,
  });

  app.externalApplicationRef = `SBX-${app.applicationNumber}`;
  app.lastVerifiedAt = new Date();
  app.aprBps = evalResult.aprBps || app.aprBps;
  app.approvedLimitPaise = evalResult.approvedLimitPaise || 0;
  app.status = evalResult.decision === 'approved' ? 'agreement_pending' : evalResult.decision;
  app.kfsDocument = evalResult.kfsDocument;
  app.repaymentSchedule = evalResult.repaymentSchedule || [];
  app.rejectionReason = evalResult.reason;
  app.auditHistory = [
    ...(app.auditHistory || []),
    { status: app.status, actorRole: 'provider', note: `Sandbox evaluation: ${app.status}`, timestamp: new Date() },
  ];
  await app.save();

  await LenderTransaction.create({
    transactionRef: generateRef('LTX'),
    applicationId: app._id,
    eventType: 'APPLICATION_SUBMITTED',
    amountPaise: app.requestedAmountPaise,
    status: app.status,
    isTestData: true,
    notes: 'TEST DATA: Explicit mock lender sandbox submission',
  });

  await publishDomainEvent({
    eventType: 'lender:application_submitted',
    aggregateType: 'LenderApplication',
    aggregateId: String(app._id),
    targetUserIds: [String(params.customerId)],
    targetRoles: ['admin', 'super_admin'],
    payload: { applicationId: String(app._id), status: app.status, lenderCode: app.lenderCode },
  });

  return { application: app.toObject(), idempotentReplay: false };
}

export async function applyVerifiedProviderApplicationPayload(params: {
  app: ILenderApplication;
  payload: Record<string, unknown>;
  source: string;
}) {
  const { app, payload } = params;
  const now = new Date();
  const prevStatus = app.status;

  if (typeof payload.externalApplicationRef === 'string') app.externalApplicationRef = payload.externalApplicationRef;
  if (typeof payload.status === 'string') app.status = payload.status as ILenderApplication['status'];
  // Never assume requestedAmount === approvedLimit: use actual lender payload!
  if (typeof payload.approvedLimitPaise === 'number' && payload.approvedLimitPaise >= 0) {
    app.approvedLimitPaise = Math.round(payload.approvedLimitPaise);
  }
  if (typeof payload.aprBps === 'number' && payload.aprBps >= 0) {
    app.aprBps = Math.round(payload.aprBps);
  }
  if (typeof payload.rejectionReason === 'string') app.rejectionReason = payload.rejectionReason;
  if (typeof payload.additionalInfoRequiredNote === 'string') {
    app.additionalInfoRequiredNote = payload.additionalInfoRequiredNote;
  }
  if (payload.kfsDocument && typeof payload.kfsDocument === 'object') {
    app.kfsDocument = payload.kfsDocument as ILenderApplication['kfsDocument'];
  }
  if (Array.isArray(payload.repaymentSchedule)) {
    app.repaymentSchedule = payload.repaymentSchedule.map((r: any, idx: number) => ({
      installmentNo: Number(r.installmentNo || idx + 1),
      dueDate: new Date(r.dueDate || Date.now() + 30 * 86400000),
      amountPaise: Number(r.amountPaise || 0),
      status: r.status === 'paid' ? 'paid' : 'pending',
    }));
  }

  app.lastVerifiedAt = now;
  app.providerResponseSummary = {
    source: params.source,
    status: app.status,
    approvedLimitPaise: app.approvedLimitPaise,
    externalApplicationRef: app.externalApplicationRef,
    syncedAt: now.toISOString(),
  };
  app.auditHistory = [
    ...(app.auditHistory || []),
    { status: app.status, actorRole: 'provider', note: `Provider status ${app.status} (${params.source})`, timestamp: now },
  ];
  await app.save();

  await LenderTransaction.create({
    transactionRef: generateRef('LTX-SYNC'),
    applicationId: app._id,
    eventType: `PROVIDER_${app.status.toUpperCase()}`,
    amountPaise: app.approvedLimitPaise || app.requestedAmountPaise,
    status: app.status,
    isTestData: app.isTestData,
    notes: `Verified lender response (${params.source})`,
  });

  let facility: ILenderFacility | null = null;
  if (['approved', 'disbursed'].includes(app.status) && app.approvedLimitPaise > 0) {
    facility = await createOrSyncFacilityFromVerifiedDecision({
      app,
      approvedLimitPaise: app.approvedLimitPaise,
      externalFacilityRef: typeof payload.externalFacilityRef === 'string' ? payload.externalFacilityRef : app.externalApplicationRef,
      aprBps: app.aprBps,
      processingFeePaise: typeof payload.processingFeePaise === 'number' ? payload.processingFeePaise : app.kfsDocument?.processingFeePaise,
      validityConditions: typeof payload.validityConditions === 'string' ? payload.validityConditions : undefined,
      expiresAt: typeof payload.expiresAt === 'string' ? new Date(payload.expiresAt) : undefined,
      repaymentSchedule: Array.isArray(payload.repaymentSchedule) ? (payload.repaymentSchedule as any[]) : undefined,
    });
  } else if (app.status === 'rejected') {
    await publishDomainEvent({
      eventType: 'lender:application_rejected',
      aggregateType: 'LenderApplication',
      aggregateId: String(app._id),
      targetUserIds: [String(app.applicantId)],
      targetRoles: ['admin', 'super_admin'],
      payload: { applicationId: String(app._id), reason: app.rejectionReason },
    });
  }

  if (prevStatus !== app.status) {
    await Promise.all([
      notificationAdapter.notify({
        userId: app.applicantId,
        event: `LENDER_APP_${app.status.toUpperCase()}`,
        title: `Lender Application ${app.status.replace(/_/g, ' ').toUpperCase()} (${app.applicationNumber})`,
        message:
          app.status === 'approved'
            ? `Verified lender approved limit: ₹${(app.approvedLimitPaise / 100).toFixed(2)}.`
            : app.status === 'additional_info_required'
              ? app.additionalInfoRequiredNote || 'Additional information requested by lender.'
              : app.rejectionReason || `Current status: ${app.status}.`,
        dedupeKey: `lnd_stat_${app._id}_${app.status}`,
      }),
      publishDomainEvent({
        eventType: app.status === 'approved' ? 'lender:application_approved' : 'lender:application_status_updated',
        aggregateType: 'LenderApplication',
        aggregateId: String(app._id),
        targetUserIds: [String(app.applicantId)],
        targetRoles: ['admin', 'super_admin'],
        payload: {
          applicationId: String(app._id),
          status: app.status,
          approvedLimitPaise: app.approvedLimitPaise,
        },
      }),
    ]);
  }

  return { application: app.toObject(), facility: facility?.toObject() || null };
}

export async function syncApplicationStatusFromProvider(params: {
  customerId?: Types.ObjectId;
  applicationId: string;
}) {
  const filter: Record<string, unknown> = { _id: params.applicationId };
  if (params.customerId) filter.applicantId = params.customerId;
  const app = await LenderApplication.findOne(filter);
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');

  const conn = await resolveProviderConnectivity(app.lenderCode);
  if (conn.mode === 'connected_http') {
    const refId = app.externalApplicationRef || app.applicationNumber;
    const rawEp = conn.apiCfg?.supportedEndpoints?.applicationStatus || '/applications/:id/status';
    const pathOverride = rawEp.includes(':id') ? rawEp.replace(':id', refId) : `${rawEp}?applicationNumber=${encodeURIComponent(refId)}`;
    const resCall = await executeLenderApiCall({
      lenderCode: app.lenderCode,
      environment: (conn.lender?.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'application_status',
      pathOverride,
      method: 'GET',
      actorId: params.customerId,
    });
    if (resCall.success && resCall.data && typeof resCall.data === 'object') {
      return applyVerifiedProviderApplicationPayload({
        app,
        payload: resCall.data as Record<string, unknown>,
        source: 'status_poll',
      });
    }
  }
  return { application: app.toObject(), facility: await LenderFacility.findOne({ applicationId: app._id }).lean() };
}

export async function replyAdditionalInfoToLender(params: {
  customerId: Types.ObjectId;
  applicationId: string;
  customerInfoReply: string;
}) {
  const app = await LenderApplication.findOne({ _id: params.applicationId, applicantId: params.customerId });
  if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
  if (app.status !== 'additional_info_required') {
    throw new AppError(400, 'Application is not awaiting additional information', 'INVALID_STATE');
  }

  app.customerInfoReply = params.customerInfoReply;
  app.status = 'under_review';
  app.auditHistory = [
    ...(app.auditHistory || []),
    { status: 'under_review', actorRole: 'customer', note: `Customer replied: ${params.customerInfoReply}`, timestamp: new Date() },
  ];
  await app.save();

  const conn = await resolveProviderConnectivity(app.lenderCode);
  if (conn.mode === 'connected_http') {
    await executeLenderApiCall({
      lenderCode: app.lenderCode,
      environment: (conn.lender?.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'submit_application',
      pathOverride: `${conn.apiCfg?.supportedEndpoints?.submitApplication || '/applications'}/${encodeURIComponent(app.externalApplicationRef || app.applicationNumber)}/reply`,
      method: 'POST',
      payload: {
        applicationNumber: app.applicationNumber,
        externalApplicationRef: app.externalApplicationRef,
        customerInfoReply: params.customerInfoReply,
      },
      actorId: params.customerId,
    }).catch(() => undefined);
  }

  await publishDomainEvent({
    eventType: 'lender:application_status_updated',
    aggregateType: 'LenderApplication',
    aggregateId: String(app._id),
    targetUserIds: [String(params.customerId)],
    targetRoles: ['admin', 'super_admin'],
    payload: { applicationId: String(app._id), status: app.status },
  });

  return app.toObject();
}

export async function atomicReserveAndAuthorizeUtilization(params: {
  customerId: Types.ObjectId;
  facilityId: string;
  orderId?: Types.ObjectId;
  orderNumber: string;
  requestedAmountPaise: number;
  idempotencyKey: string;
}) {
  const existingUtil = await LenderUtilization.findOne({ idempotencyKey: params.idempotencyKey }).lean();
  if (existingUtil) {
    const fac = await LenderFacility.findById(existingUtil.facilityId).lean();
    return { utilization: existingUtil, facility: fac, idempotentReplay: true };
  }

  const facility = await LenderFacility.findOne({ _id: params.facilityId, customerId: params.customerId });
  if (!facility) {
    throw new AppError(404, 'Approved lender facility not found', 'FACILITY_NOT_FOUND');
  }
  if (facility.facilityStatus !== 'active') {
    throw new AppError(400, `Lender credit facility is ${facility.facilityStatus}`, 'FACILITY_INACTIVE');
  }
  if (facility.expiresAt && new Date(facility.expiresAt) < new Date()) {
    facility.facilityStatus = 'expired';
    await facility.save();
    throw new AppError(400, 'Lender credit facility has expired', 'FACILITY_EXPIRED');
  }
  if (facility.availableCreditPaise < params.requestedAmountPaise) {
    throw new AppError(
      400,
      `Insufficient available lender credit. Available: ₹${(facility.availableCreditPaise / 100).toFixed(2)}`,
      'CREDIT_LIMIT_EXCEEDED'
    );
  }

  const conn = await resolveProviderConnectivity(facility.lenderCode);
  if (conn.mode === 'api_unconfigured') {
    throw new AppError(503, `Lender utilization API for ${facility.lenderCode} is not configured.`, 'LENDER_API_UNCONFIGURED');
  }

  // Atomic reserve inside Facility to prevent concurrent over-utilization beyond approvedLimitPaise
  const reservedFac = await LenderFacility.findOneAndUpdate(
    {
      _id: facility._id,
      customerId: params.customerId,
      facilityStatus: 'active',
      $expr: { $lte: [{ $add: ['$usedCreditPaise', params.requestedAmountPaise] }, '$approvedLimitPaise'] },
    },
    {
      $inc: {
        usedCreditPaise: params.requestedAmountPaise,
        availableCreditPaise: -params.requestedAmountPaise,
        outstandingPaise: params.requestedAmountPaise,
      },
      $set: { lastVerifiedSyncAt: new Date() },
    },
    { new: true }
  );
  if (!reservedFac) {
    throw new AppError(400, 'Insufficient available lender credit for concurrent purchase', 'CREDIT_LIMIT_EXCEEDED');
  }

  let providerTxnRef = '';
  let utilStatus: 'authorized' | 'confirmed' | 'failed' = 'confirmed';
  let failureReason = '';

  if (conn.mode === 'connected_http') {
    const authCall = await executeLenderApiCall({
      lenderCode: facility.lenderCode,
      environment: (conn.lender?.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'utilization',
      method: 'POST',
      payload: {
        facilityRef: facility.externalFacilityRef || facility.facilityRef,
        applicationNumber: facility.applicationNumber,
        orderNumber: params.orderNumber,
        amountPaise: params.requestedAmountPaise,
        idempotencyKey: params.idempotencyKey,
      },
      actorId: params.customerId,
    }).catch((err: unknown) => ({ success: false, httpStatus: 502, errorDetails: (err as Error).message, data: null as any }));

    if (!authCall.success || (authCall.data && (authCall.data as any).authorized === false)) {
      utilStatus = 'failed';
      failureReason = (authCall.data as any)?.reason || authCall.errorDetails || 'Lender declined utilization authorization';
      // Compensate reserved balance immediately because lender authorization failed!
      await LenderFacility.updateOne(
        { _id: facility._id },
        {
          $inc: {
            usedCreditPaise: -params.requestedAmountPaise,
            availableCreditPaise: params.requestedAmountPaise,
            outstandingPaise: -params.requestedAmountPaise,
          },
        }
      );
      await LenderUtilization.create({
        utilizationRef: generateRef('LUTL'),
        idempotencyKey: params.idempotencyKey,
        customerId: params.customerId,
        facilityId: facility._id,
        applicationId: facility.applicationId,
        lenderCode: facility.lenderCode,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        requestedAmountPaise: params.requestedAmountPaise,
        authorizedAmountPaise: 0,
        utilizationStatus: 'failed',
        failureReason,
        isTestData: facility.isTestData,
      });
      throw new AppError(400, failureReason, 'LENDER_UTILIZATION_DECLINED');
    }
    providerTxnRef = String((authCall.data as any)?.providerTxnRef || (authCall.data as any)?.transactionRef || generateRef('LPRV'));
    utilStatus = (authCall.data as any)?.status === 'authorized' ? 'authorized' : 'confirmed';
  } else {
    providerTxnRef = generateRef('SBX-UTL');
  }

  const utilization = await LenderUtilization.create({
    utilizationRef: generateRef('LUTL'),
    idempotencyKey: params.idempotencyKey,
    customerId: params.customerId,
    facilityId: facility._id,
    applicationId: facility.applicationId,
    lenderCode: facility.lenderCode,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    requestedAmountPaise: params.requestedAmountPaise,
    authorizedAmountPaise: params.requestedAmountPaise,
    providerTxnRef,
    utilizationStatus: utilStatus,
    authorizedAt: new Date(),
    confirmedAt: utilStatus === 'confirmed' ? new Date() : undefined,
    isTestData: facility.isTestData,
  });

  // Sync outstanding on parent LenderApplication & create repayment obligation if none exists
  await LenderApplication.updateOne(
    { _id: facility.applicationId },
    { $set: { status: 'disbursed', outstandingPaise: reservedFac.outstandingPaise } }
  );

  const dueDate = new Date(Date.now() + (facility.tenureDays || 30) * 86400000);
  const existingDueRepay = await LenderRepayment.findOne({ facilityId: facility._id, paymentStatus: { $in: ['upcoming', 'due', 'partially_paid'] } });
  if (!existingDueRepay) {
    const nextInst = await LenderRepayment.countDocuments({ facilityId: facility._id }) + 1;
    await LenderRepayment.create({
      repaymentRef: generateRef('LREP'),
      customerId: params.customerId,
      facilityId: facility._id,
      applicationId: facility.applicationId,
      lenderCode: facility.lenderCode,
      installmentNo: nextInst,
      principalComponentPaise: params.requestedAmountPaise,
      interestComponentPaise: 0,
      chargesPaise: 0,
      amountDuePaise: params.requestedAmountPaise,
      amountPaidPaise: 0,
      remainingPaise: params.requestedAmountPaise,
      paymentStatus: 'upcoming',
      verificationStatus: 'pending',
      dueDate,
    });
    if (!reservedFac.nextDueDate) {
      await LenderFacility.updateOne(
        { _id: facility._id },
        { $set: { nextDueDate: dueDate, nextInstalmentPaise: params.requestedAmountPaise } }
      );
    }
  } else {
    existingDueRepay.principalComponentPaise += params.requestedAmountPaise;
    existingDueRepay.amountDuePaise += params.requestedAmountPaise;
    existingDueRepay.remainingPaise += params.requestedAmountPaise;
    await existingDueRepay.save();
  }

  await LenderTransaction.create({
    transactionRef: generateRef('LTX-UTL'),
    applicationId: facility.applicationId,
    eventType: 'CREDIT_UTILIZATION',
    amountPaise: params.requestedAmountPaise,
    status: utilStatus,
    isTestData: facility.isTestData,
    notes: `Order ${params.orderNumber} utilization (${utilization.utilizationRef})`,
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'lender',
    accountId: String(facility._id),
    debitPaise: params.requestedAmountPaise,
    creditPaise: 0,
    referenceType: 'Order',
    referenceId: params.orderNumber,
    description: `${facility.isTestData ? '[TEST DATA] ' : ''}Lender credit utilization ${utilization.utilizationRef}`,
    isTestData: facility.isTestData,
  });

  await Promise.all([
    notificationAdapter.notify({
      userId: params.customerId,
      event: 'LENDER_UTILIZATION_CONFIRMED',
      title: `Lender Credit Used (${params.orderNumber})`,
      message: `₹${(params.requestedAmountPaise / 100).toFixed(2)} authorized via ${facility.lenderName}. Available limit: ₹${(reservedFac.availableCreditPaise / 100).toFixed(2)}.`,
      dedupeKey: `lnd_utl_${utilization.utilizationRef}`,
    }),
    ...(reservedFac.approvedLimitPaise > 0 && reservedFac.availableCreditPaise <= Math.round(reservedFac.approvedLimitPaise * 0.15)
      ? [
          notificationAdapter.notify({
            userId: params.customerId,
            event: 'LENDER_CREDIT_NEAR_EXHAUSTION',
            title: `Lender Credit Limit Alert (${facility.lenderName})`,
            message: `Your Third-Party Lender Credit available limit is down to ₹${(reservedFac.availableCreditPaise / 100).toFixed(2)}.`,
            dedupeKey: `lnd_limit85_${facility._id}_${new Date().toISOString().slice(0, 10)}`,
          }),
        ]
      : []),
    publishDomainEvent({
      eventType: 'lender:utilization_updated',
      aggregateType: 'LenderUtilization',
      aggregateId: String(utilization._id),
      targetUserIds: [String(params.customerId)],
      targetRoles: ['admin', 'super_admin'],
      payload: {
        facilityId: String(facility._id),
        utilizationRef: utilization.utilizationRef,
        availableCreditPaise: reservedFac.availableCreditPaise,
        outstandingPaise: reservedFac.outstandingPaise,
      },
    }),
  ]);

  return { utilization: utilization.toObject(), facility: reservedFac.toObject(), idempotentReplay: false };
}

export async function compensateFailedLenderUtilization(utilizationRef: string, reason = 'Checkout rolled back') {
  const util = await LenderUtilization.findOne({ utilizationRef });
  if (!util || ['reversed', 'cancelled', 'failed', 'refunded'].includes(util.utilizationStatus)) return;

  util.utilizationStatus = 'reversed';
  util.failureReason = reason;
  await util.save();

  await LenderFacility.updateOne(
    { _id: util.facilityId },
    {
      $inc: {
        usedCreditPaise: -util.authorizedAmountPaise,
        availableCreditPaise: util.authorizedAmountPaise,
        outstandingPaise: -util.authorizedAmountPaise,
      },
    }
  );
  await LenderApplication.updateOne(
    { _id: util.applicationId },
    { $inc: { outstandingPaise: -util.authorizedAmountPaise } }
  );
}

export async function processLenderOrderRefund(params: {
  orderId: Types.ObjectId;
  orderNumber: string;
  refundAmountPaise: number;
  reason: string;
  customerId?: Types.ObjectId;
}) {
  const util = await LenderUtilization.findOne({
    orderId: params.orderId,
    utilizationStatus: { $in: ['authorized', 'confirmed'] },
  });
  if (!util) return null;

  const amt = Math.min(params.refundAmountPaise, util.authorizedAmountPaise - util.refundAmountPaise);
  if (amt <= 0) return util.toObject();

  const refundRef = generateRef('LRFD');
  const facility = await LenderFacility.findById(util.facilityId);
  if (!facility) return null;

  const conn = await resolveProviderConnectivity(facility.lenderCode);
  let refundConfirmed = conn.mode === 'sandbox_mock';

  if (conn.mode === 'connected_http') {
    const callRes = await executeLenderApiCall({
      lenderCode: facility.lenderCode,
      environment: (conn.lender?.environment || 'sandbox') as 'sandbox' | 'production',
      testType: 'utilization',
      pathOverride: `${conn.apiCfg?.supportedEndpoints?.utilization || '/utilization'}/refund`,
      method: 'POST',
      payload: {
        facilityRef: facility.externalFacilityRef || facility.facilityRef,
        providerTxnRef: util.providerTxnRef,
        orderNumber: params.orderNumber,
        refundRef,
        refundAmountPaise: amt,
        reason: params.reason,
      },
    }).catch(() => null);

    if (!callRes?.success) {
      util.refundStatus = 'pending';
      util.refundRef = refundRef;
      await util.save();
      await notificationAdapter.notify({
        userId: util.customerId,
        event: 'LENDER_REFUND_INITIATED',
        title: `Lender Refund Initiated (${params.orderNumber})`,
        message: `Refund request ${refundRef} of ₹${(amt / 100).toFixed(2)} sent to ${facility.lenderName}; awaiting lender confirmation.`,
        dedupeKey: `lnd_rfnd_init_${refundRef}`,
      });
      return util.toObject();
    }
    refundConfirmed = (callRes.data as any)?.refundStatus !== 'pending';
  }

  util.refundRef = refundRef;
  util.refundAmountPaise += amt;
  if (refundConfirmed) {
    util.refundStatus = 'completed';
    util.utilizationStatus = util.refundAmountPaise >= util.authorizedAmountPaise ? 'refunded' : util.utilizationStatus;
    util.refundedAt = new Date();
    await util.save();

    await LenderFacility.updateOne(
      { _id: facility._id },
      {
        $inc: {
          usedCreditPaise: -amt,
          availableCreditPaise: amt,
          outstandingPaise: -amt,
        },
        $set: { lastVerifiedSyncAt: new Date() },
      }
    );
    await LenderApplication.updateOne(
      { _id: facility.applicationId },
      { $inc: { outstandingPaise: -amt } }
    );
    await LenderTransaction.create({
      transactionRef: generateRef('LTX-RFD'),
      applicationId: facility.applicationId,
      eventType: 'REFUND_CREDITED',
      amountPaise: amt,
      status: 'refunded',
      isTestData: facility.isTestData,
      notes: `Lender order refund ${refundRef} (${params.orderNumber})`,
    });
    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'lender',
      accountId: String(facility._id),
      debitPaise: 0,
      creditPaise: amt,
      referenceType: 'Order',
      referenceId: params.orderNumber,
      description: `Lender refund reconciliation ${refundRef}`,
      isTestData: facility.isTestData,
    });
  } else {
    util.refundStatus = 'pending';
    await util.save();
  }

  await Promise.all([
    notificationAdapter.notify({
      userId: util.customerId,
      event: refundConfirmed ? 'LENDER_REFUND_COMPLETED' : 'LENDER_REFUND_INITIATED',
      title: `Lender Refund ${refundConfirmed ? 'Completed' : 'Initiated'} (${params.orderNumber})`,
      message: `₹${(amt / 100).toFixed(2)} ${refundConfirmed ? 'credited back to your lender facility' : 'awaiting lender confirmation'}.`,
      dedupeKey: `lnd_rfnd_${refundRef}_${refundConfirmed}`,
    }),
    publishDomainEvent({
      eventType: 'lender:refund_updated',
      aggregateType: 'LenderUtilization',
      aggregateId: String(util._id),
      targetUserIds: [String(util.customerId)],
      targetRoles: ['admin', 'super_admin'],
      payload: { utilizationRef: util.utilizationRef, refundRef, refundStatus: util.refundStatus, amountPaise: amt },
    }),
  ]);

  return util.toObject();
}

export async function initiateFacilityRepayment(params: {
  customerId: Types.ObjectId;
  facilityId: string;
  amountPaise: number;
  paymentMethod: 'upi' | 'card' | 'netbanking';
  idempotencyKey?: string;
}) {
  const facility = await LenderFacility.findOne({ _id: params.facilityId, customerId: params.customerId });
  if (!facility) throw new AppError(404, 'Lender facility not found', 'FACILITY_NOT_FOUND');
  if (params.amountPaise > facility.outstandingPaise) {
    throw new AppError(400, 'Repayment amount exceeds outstanding lender balance', 'OVERPAYMENT');
  }

  const paymentRef = generateRef('LRPY');
  const gw = await paymentGatewayAdapter.initiateGatewayOrder({
    paymentRef,
    amountPaise: params.amountPaise,
    orderNumber: facility.facilityRef,
  });

  const payDoc = await Payment.create({
    paymentRef,
    idempotencyKey: params.idempotencyKey || `lrpy_${paymentRef}`,
    orderId: facility._id,
    payerId: params.customerId,
    mode: params.paymentMethod,
    amountPaise: params.amountPaise,
    status: 'pending',
    gatewayOrderId: gw.gatewayOrderId,
    isSandbox: gw.isSandbox,
  });

  return { paymentRef: payDoc.paymentRef, facilityId: String(facility._id), gateway: gw };
}

export async function applyVerifiedLenderRepayment(params: {
  facilityId: Types.ObjectId | string;
  amountPaise: number;
  paymentMethod: string;
  providerPaymentRef: string;
  paymentId?: Types.ObjectId;
  idempotencyKey: string;
}) {
  const existing = await LenderRepayment.findOne({ idempotencyKey: params.idempotencyKey, verificationStatus: 'verified' }).lean();
  if (existing) {
    const fac = await LenderFacility.findById(params.facilityId);
    return { facility: fac!, repayment: existing, idempotentReplay: true };
  }

  const facility = await LenderFacility.findById(params.facilityId);
  if (!facility) throw new AppError(404, 'Lender facility not found', 'FACILITY_NOT_FOUND');

  const applied = Math.min(params.amountPaise, facility.outstandingPaise);
  if (applied <= 0) {
    throw new AppError(400, 'Facility has zero outstanding balance', 'ZERO_OUTSTANDING');
  }

  // Reconcile pending/due/overdue obligations FIFO
  const openObs = await LenderRepayment.find({
    facilityId: facility._id,
    paymentStatus: { $in: ['upcoming', 'due', 'partially_paid', 'overdue'] },
    remainingPaise: { $gt: 0 },
  }).sort({ dueDate: 1 });

  let remToAllocate = applied;
  for (const ob of openObs) {
    if (remToAllocate <= 0) break;
    const payThis = Math.min(remToAllocate, ob.remainingPaise);
    ob.amountPaidPaise += payThis;
    ob.remainingPaise = Math.max(0, ob.amountDuePaise - ob.amountPaidPaise);
    ob.paymentMethod = params.paymentMethod;
    ob.providerPaymentRef = params.providerPaymentRef;
    ob.paymentStatus = ob.remainingPaise === 0 ? 'paid' : 'partially_paid';
    ob.verificationStatus = 'verified';
    if (ob.remainingPaise === 0) ob.paidAt = new Date();
    await ob.save();
    remToAllocate -= payThis;
  }

  const paidRec = await LenderRepayment.create({
    repaymentRef: generateRef('LREC'),
    idempotencyKey: params.idempotencyKey,
    customerId: facility.customerId,
    facilityId: facility._id,
    applicationId: facility.applicationId,
    lenderCode: facility.lenderCode,
    installmentNo: openObs[0]?.installmentNo || 1,
    amountDuePaise: applied,
    amountPaidPaise: applied,
    remainingPaise: 0,
    paymentMethod: params.paymentMethod,
    providerPaymentRef: params.providerPaymentRef,
    paymentId: params.paymentId,
    paymentStatus: 'paid',
    verificationStatus: 'verified',
    dueDate: openObs[0]?.dueDate || new Date(),
    paidAt: new Date(),
  });

  facility.outstandingPaise = Math.max(0, facility.outstandingPaise - applied);
  facility.usedCreditPaise = Math.max(0, facility.usedCreditPaise - applied);
  facility.availableCreditPaise = Math.min(facility.approvedLimitPaise, Math.max(0, facility.approvedLimitPaise - facility.usedCreditPaise));
  facility.totalRepaidPaise += applied;
  facility.lastVerifiedSyncAt = new Date();

  const nextOpen = await LenderRepayment.findOne({
    facilityId: facility._id,
    paymentStatus: { $in: ['upcoming', 'due', 'partially_paid', 'overdue'] },
    remainingPaise: { $gt: 0 },
  }).sort({ dueDate: 1 }).lean();
  facility.nextDueDate = nextOpen?.dueDate;
  facility.nextInstalmentPaise = nextOpen?.remainingPaise || 0;
  await facility.save();

  await LenderApplication.updateOne(
    { _id: facility.applicationId },
    {
      $set: {
        outstandingPaise: facility.outstandingPaise,
        ...(facility.outstandingPaise === 0 ? { status: 'approved' } : {}),
      },
    }
  );

  await LenderTransaction.create({
    transactionRef: generateRef('LTX-RPY'),
    applicationId: facility.applicationId,
    eventType: 'REPAYMENT',
    amountPaise: applied,
    status: facility.outstandingPaise === 0 ? 'closed' : 'active',
    isTestData: facility.isTestData,
    notes: `Verified repayment (${params.paymentMethod.toUpperCase()} • ${params.providerPaymentRef})`,
  });

  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'lender',
    accountId: String(facility._id),
    debitPaise: 0,
    creditPaise: applied,
    referenceType: 'LenderFacility',
    referenceId: facility.facilityRef,
    description: `${facility.isTestData ? '[TEST DATA] ' : ''}Verified lender repayment ${paidRec.repaymentRef}`,
    isTestData: facility.isTestData,
  });

  await Promise.all([
    notificationAdapter.notify({
      userId: facility.customerId,
      event: 'LENDER_REPAYMENT_SUCCESS',
      title: `Lender Repayment Confirmed (${facility.lenderName})`,
      message: `₹${(applied / 100).toFixed(2)} received. Remaining balance: ₹${(facility.outstandingPaise / 100).toFixed(2)}.`,
      dedupeKey: `lnd_rpy_${paidRec.repaymentRef}`,
    }),
    publishDomainEvent({
      eventType: 'lender:repayment_updated',
      aggregateType: 'LenderFacility',
      aggregateId: String(facility._id),
      targetUserIds: [String(facility.customerId)],
      targetRoles: ['admin', 'super_admin'],
      payload: {
        facilityId: String(facility._id),
        repaymentRef: paidRec.repaymentRef,
        outstandingPaise: facility.outstandingPaise,
        availableCreditPaise: facility.availableCreditPaise,
      },
    }),
  ]);

  return { facility: facility.toObject(), repayment: paidRec.toObject(), idempotentReplay: false };
}

export async function verifyFacilityRepaymentCallback(params: {
  customerId: Types.ObjectId;
  paymentRef: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature?: string;
  sandboxSimulateSuccess?: boolean;
}) {
  const payment = await Payment.findOne({ paymentRef: params.paymentRef, payerId: params.customerId });
  if (!payment) throw new AppError(404, 'Repayment session not found', 'NOT_FOUND');

  if (payment.status === 'verified') {
    const facility = await LenderFacility.findById(payment.orderId).lean();
    return { payment: payment.toObject(), facility, idempotent: true };
  }

  const sigToCheck =
    payment.isSandbox && params.sandboxSimulateSuccess && !params.signature
      ? signHmac(`${params.gatewayOrderId}|${params.gatewayPaymentId}`)
      : params.signature || '';

  const isValid = paymentGatewayAdapter.verifyGatewayCallback(
    params.gatewayOrderId,
    params.gatewayPaymentId,
    sigToCheck
  );
  if (!isValid || params.gatewayOrderId !== payment.gatewayOrderId) {
    payment.status = 'failed';
    await payment.save();
    await notificationAdapter.notify({
      userId: params.customerId,
      event: 'LENDER_REPAYMENT_FAILED',
      title: `Lender Repayment Failed (${payment.paymentRef})`,
      message: 'Payment verification failed; lender outstanding balance has not been modified.',
      dedupeKey: `lnd_rpy_fail_${payment.paymentRef}`,
    });
    throw new AppError(400, 'Payment signature verification failed', 'PAYMENT_VERIFICATION_FAILED');
  }

  payment.status = 'verified';
  payment.gatewayPaymentId = params.gatewayPaymentId;
  payment.webhookVerified = true;
  await payment.save();

  const res = await applyVerifiedLenderRepayment({
    facilityId: payment.orderId,
    amountPaise: payment.amountPaise,
    paymentMethod: payment.mode,
    providerPaymentRef: params.gatewayPaymentId,
    paymentId: payment._id,
    idempotencyKey: `lnd_pay_${payment.paymentRef}`,
  });

  return { payment: payment.toObject(), facility: res.facility, repayment: res.repayment, idempotent: false };
}

export async function buildCustomerLenderDashboard(customerId: Types.ObjectId) {
  const now = new Date();
  const soon = new Date(now.getTime() + 7 * 86400000);

  // Sync overdue repayments accurately without altering principal
  await LenderRepayment.updateMany(
    { customerId, paymentStatus: { $in: ['upcoming', 'due', 'partially_paid'] }, remainingPaise: { $gt: 0 }, dueDate: { $lt: now } },
    { $set: { paymentStatus: 'overdue' } }
  );

  const [facilities, applications, repayments, utilizations, consents] = await Promise.all([
    LenderFacility.find({ customerId }).sort({ createdAt: -1 }).lean(),
    LenderApplication.find({ applicantId: customerId }).populate('productId', 'name productType repaymentFrequency termsUrl').sort({ createdAt: -1 }).lean(),
    LenderRepayment.find({ customerId }).sort({ dueDate: 1 }).limit(150).lean(),
    LenderUtilization.find({ customerId }).sort({ createdAt: -1 }).limit(100).lean(),
    LenderConsentRecord.find({ customerId }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);

  const txns = await LenderTransaction.find({ applicationId: { $in: applications.map((a) => a._id) } })
    .sort({ createdAt: -1 })
    .limit(150)
    .lean();

  let totalApprovedCreditLimitPaise = 0;
  let availableCreditPaise = 0;
  let usedCreditPaise = 0;
  let totalOutstandingPaise = 0;
  let totalAmountRepaidPaise = 0;
  let upcomingRepaymentPaise = 0;
  let overdueAmountPaise = 0;
  let nextDueDate: Date | null = null;

  for (const f of facilities) {
    if (f.facilityStatus === 'active') {
      totalApprovedCreditLimitPaise += f.approvedLimitPaise;
      availableCreditPaise += f.availableCreditPaise;
    }
    usedCreditPaise += f.usedCreditPaise;
    totalOutstandingPaise += f.outstandingPaise;
    totalAmountRepaidPaise += f.totalRepaidPaise;
  }

  for (const r of repayments) {
    if (r.paymentStatus === 'overdue' && r.remainingPaise > 0) {
      overdueAmountPaise += r.remainingPaise;
    } else if (['upcoming', 'due', 'partially_paid'].includes(r.paymentStatus) && r.remainingPaise > 0) {
      if (new Date(r.dueDate) <= soon) {
        upcomingRepaymentPaise += r.remainingPaise;
      }
      if (!nextDueDate || new Date(r.dueDate) < nextDueDate) {
        nextDueDate = new Date(r.dueDate);
      }
    }
  }

  return {
    summary: {
      totalApprovedCreditLimitPaise,
      availableCreditPaise,
      usedCreditPaise,
      totalOutstandingPaise,
      totalAmountRepaidPaise,
      upcomingRepaymentPaise,
      nextDueDate,
      overdueAmountPaise,
    },
    facilities,
    applications,
    repayments,
    utilizations,
    consents,
    transactions: txns,
  };
}
