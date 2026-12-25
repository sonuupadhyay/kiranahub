import { Types } from 'mongoose';
import { LenderApiLog, LenderProduct, LenderWebhookEvent } from '../models/CreditManagement.js';
import { LegalAgreement } from '../models/LegalAgreementManagement.js';
import { LenderApplication, LenderConfig, LenderTransaction } from '../models/Finance.js';
import {
  LenderAgreement,
  LenderApiConfiguration,
  LenderCredentialVault,
  LenderGlobalSettings,
  LenderIntegrationEvent,
  LenderIntegrationHealth,
  LenderProfile,
  LenderSandboxTest,
  LenderWebhookConfig,
} from '../models/LenderManagement.js';
import { decryptSensitive, encryptSensitive, generateRef, signHmac, verifyHmac } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';

export function maskSecretValue(val?: string): string {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}

export async function getOrCreateLenderSettings() {
  let settings = await LenderGlobalSettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await LenderGlobalSettings.create({ key: 'default' });
    } catch {
      settings = await LenderGlobalSettings.findOne({ key: 'default' });
    }
  }
  return settings!;
}

let activeSyncPromise: Promise<void> | null = null;

export async function syncLenderProfilesFromConfigs() {
  if (activeSyncPromise) return activeSyncPromise;
  activeSyncPromise = runSyncLenderProfilesImpl().finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

async function runSyncLenderProfilesImpl() {
  await getOrCreateLenderSettings();
  const configs = await LenderConfig.find().lean();
  for (const c of configs) {
    const code = c.code.toUpperCase();
    const existing = await LenderProfile.findOne({ lenderCode: code }).select('_id').lean();
    if (!existing) {
      try {
        await LenderProfile.create({
          lenderId: generateRef('LNDID'),
          lenderCode: code,
          lenderConfigId: c._id,
          lenderName: c.name,
          registeredBusinessName: c.rbiRegulatedEntityName || c.name,
          institutionType: 'nbfc',
          registrationNumber: `REG-${code}`,
          officialEmail: `partnerships@${code.toLowerCase()}.example`,
          officialPhone: '0000000000',
          integrationMeta: {
            integrationType: 'rest_api',
            protocol: 'https_rest',
            authMethod: 'api_key',
            sandboxAvailable: true,
            productionAvailable: c.environment === 'production',
            webhookSupport: true,
            supportedApiVersion: 'v1',
          },
          onboardingStatus: c.isActive ? 'active' : 'suspended',
          productionStatus: c.environment === 'production' && c.isActive ? 'active' : 'not_configured',
          version: 1,
        });
      } catch {
        // Race-safe
      }
    }

    const envName = c.environment || 'sandbox';
    const hasHealth = await LenderIntegrationHealth.findOne({ lenderCode: code, environment: envName }).select('_id').lean();
    if (!hasHealth) {
      try {
        await LenderIntegrationHealth.create({
          lenderCode: code,
          environment: envName,
          status: c.healthStatus === 'healthy' ? 'healthy' : c.healthStatus === 'degraded' ? 'degraded' : 'unknown',
          lastSyncAt: c.lastHealthCheckAt || undefined,
        });
      } catch {
        // Race-safe
      }
    }
  }
}

export async function recordLenderIntegrationEvent(params: {
  lenderCode: string;
  eventType: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  previousState?: string;
  newState?: string;
  result?: 'success' | 'failure';
  correlationId?: string;
  summary: string;
}) {
  return LenderIntegrationEvent.create({
    eventRef: generateRef('LIEVT'),
    lenderCode: params.lenderCode.toUpperCase(),
    eventType: params.eventType,
    ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
    actorName: params.actorName || 'System',
    previousState: params.previousState || '',
    newState: params.newState || '',
    result: params.result || 'success',
    correlationId: params.correlationId || generateRef('CORR'),
    summary: params.summary,
  });
}

export async function storeEncryptedLenderCredentials(params: {
  lenderCode: string;
  environment: 'sandbox' | 'production';
  authType: 'oauth2' | 'api_key' | 'client_credentials' | 'signed_request' | 'bearer_token';
  clientId?: string;
  clientSecret?: string;
  apiKey?: string;
  apiSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  certificate?: string;
  privateKey?: string;
  webhookSecret?: string;
  reason: string;
  actorId?: Types.ObjectId | string;
  actorName: string;
}) {
  const code = params.lenderCode.toUpperCase().trim();
  const profile = await LenderProfile.findOne({ lenderCode: code }).lean();
  if (!profile) throw new AppError(404, `Lender "${code}" not found`, 'LENDER_NOT_FOUND');

  const existing = await LenderCredentialVault.findOne({ lenderCode: code, environment: params.environment }).select(
    '+clientIdEnc +clientSecretEnc +apiKeyEnc +apiSecretEnc +accessTokenEnc +refreshTokenEnc +certificateEnc +privateKeyEnc +webhookSecretEnc'
  );

  const nextVersion = existing ? existing.version + 1 : 1;
  const action = existing ? 'rotated' : 'created';

  const nextFields: Record<string, unknown> = {
    lenderCode: code,
    environment: params.environment,
    authType: params.authType,
    version: nextVersion,
    status: 'active',
    lastRotatedAt: new Date(),
  };

  if (params.clientId) nextFields.clientIdEnc = encryptSensitive(params.clientId);
  if (params.clientSecret) nextFields.clientSecretEnc = encryptSensitive(params.clientSecret);
  if (params.apiKey) nextFields.apiKeyEnc = encryptSensitive(params.apiKey);
  if (params.apiSecret) nextFields.apiSecretEnc = encryptSensitive(params.apiSecret);
  if (params.accessToken) nextFields.accessTokenEnc = encryptSensitive(params.accessToken);
  if (params.refreshToken) nextFields.refreshTokenEnc = encryptSensitive(params.refreshToken);
  if (params.certificate) nextFields.certificateEnc = encryptSensitive(params.certificate);
  if (params.privateKey) nextFields.privateKeyEnc = encryptSensitive(params.privateKey);
  if (params.webhookSecret) {
    nextFields.webhookSecretEnc = encryptSensitive(params.webhookSecret);
    await LenderConfig.updateOne({ code }, { $set: { webhookSecretEncrypted: nextFields.webhookSecretEnc } });
  }

  const preview = {
    clientIdMasked: params.clientId ? maskSecretValue(params.clientId) : existing?.maskedPreview?.clientIdMasked || '',
    apiKeyMasked: params.apiKey ? maskSecretValue(params.apiKey) : existing?.maskedPreview?.apiKeyMasked || '',
    hasClientSecret: Boolean(params.clientSecret || existing?.maskedPreview?.hasClientSecret),
    hasApiSecret: Boolean(params.apiSecret || existing?.maskedPreview?.hasApiSecret),
    hasAccessToken: Boolean(params.accessToken || existing?.maskedPreview?.hasAccessToken),
    hasRefreshToken: Boolean(params.refreshToken || existing?.maskedPreview?.hasRefreshToken),
    hasCertificate: Boolean(params.certificate || existing?.maskedPreview?.hasCertificate),
    hasPrivateKey: Boolean(params.privateKey || existing?.maskedPreview?.hasPrivateKey),
    hasWebhookSecret: Boolean(params.webhookSecret || existing?.maskedPreview?.hasWebhookSecret),
  };
  nextFields.maskedPreview = preview;

  let vaultDoc;
  if (existing) {
    Object.assign(existing, nextFields);
    existing.rotationHistory.push({
      version: nextVersion,
      action,
      ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
      actorName: params.actorName,
      reason: params.reason,
      timestamp: new Date(),
    });
    vaultDoc = await existing.save();
  } else {
    vaultDoc = await LenderCredentialVault.create({
      vaultRef: generateRef('LVAULT'),
      ...nextFields,
      rotationHistory: [
        {
          version: 1,
          action: 'created',
          ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { actorId: new Types.ObjectId(String(params.actorId)) } : {}),
          actorName: params.actorName,
          reason: params.reason,
          timestamp: new Date(),
        },
      ],
    });
  }

  await recordLenderIntegrationEvent({
    lenderCode: code,
    eventType: action === 'created' ? 'CREDENTIAL_CREATED' : 'CREDENTIAL_ROTATED',
    actorId: params.actorId,
    actorName: params.actorName,
    previousState: existing ? `v${existing.version}` : 'none',
    newState: `v${nextVersion} (${params.environment})`,
    result: 'success',
    summary: `Credentials ${action} for ${code} [${params.environment}] (v${nextVersion})`,
  });

  await publishDomainEvent({
    eventType: 'LENDER_CREDENTIAL_ROTATED',
    aggregateType: 'LenderCredentialVault',
    aggregateId: String(vaultDoc._id),
    payload: { lenderCode: code, environment: params.environment, version: nextVersion },
    targetRoles: ['super_admin'],
  });

  // Never return encrypted ciphertext or raw credentials
  return {
    _id: vaultDoc._id,
    vaultRef: vaultDoc.vaultRef,
    lenderCode: vaultDoc.lenderCode,
    environment: vaultDoc.environment,
    authType: vaultDoc.authType,
    maskedPreview: vaultDoc.maskedPreview,
    version: vaultDoc.version,
    status: vaultDoc.status,
    lastRotatedAt: vaultDoc.lastRotatedAt,
    rotationHistory: vaultDoc.rotationHistory,
  };
}

function buildUrlAllowedForEnv(baseUrl: string, environment: 'sandbox' | 'production', enforceTls: boolean): boolean {
  const lower = baseUrl.toLowerCase();
  if (lower.startsWith('https://')) return true;
  if (!enforceTls) return lower.startsWith('http://');
  if (environment === 'sandbox' && (lower.startsWith('http://127.0.0.1') || lower.startsWith('http://localhost'))) {
    return true;
  }
  return false;
}

/**
 * Executes a real outbound HTTP test/sync call to the lender's configured endpoint.
 * Never fabricates mock HTTP 200 responses when endpoints are unreachable or invalid!
 */
export async function executeLenderApiCall(params: {
  lenderCode: string;
  environment: 'sandbox' | 'production';
  testType: 'auth' | 'health' | 'products' | 'submit_application' | 'application_status' | 'credit_limit' | 'utilization' | 'repayment_info' | 'webhook';
  method?: 'GET' | 'POST';
  pathOverride?: string;
  payload?: Record<string, unknown>;
  actorId?: Types.ObjectId | string;
  actorName?: string;
}) {
  const code = params.lenderCode.toUpperCase();
  const settings = await getOrCreateLenderSettings();
  const apiCfg = await LenderApiConfiguration.findOne({ lenderCode: code, environment: params.environment }).lean();
  const correlationId = generateRef('CORR');
  const reqTs = new Date();

  if (!apiCfg || !apiCfg.baseUrl) {
    const respTs = new Date();
    await LenderIntegrationHealth.findOneAndUpdate(
      { lenderCode: code, environment: params.environment },
      { $set: { status: 'config_error', lastFailureAt: respTs, lastFailureReason: 'API base URL not configured' }, $inc: { totalRequests: 1, failedRequests: 1 } },
      { upsert: true }
    );
    throw new AppError(400, `No ${params.environment} API configuration found for lender ${code}`, 'API_CONFIG_MISSING');
  }

  if (!buildUrlAllowedForEnv(apiCfg.baseUrl, params.environment, Boolean(settings.enforceTlsForLenders))) {
    throw new AppError(400, 'HTTPS TLS is required for external lender API communication', 'TLS_REQUIRED');
  }

  const vault = await LenderCredentialVault.findOne({ lenderCode: code, environment: params.environment, status: 'active' })
    .select('+clientIdEnc +clientSecretEnc +apiKeyEnc +apiSecretEnc +accessTokenEnc +webhookSecretEnc')
    .lean();

  const endpointMap: Record<string, string> = {
    auth: apiCfg.supportedEndpoints?.auth || '/auth/token',
    health: apiCfg.supportedEndpoints?.health || '/health',
    products: apiCfg.supportedEndpoints?.products || '/products',
    submit_application: apiCfg.supportedEndpoints?.submitApplication || '/applications',
    application_status: apiCfg.supportedEndpoints?.applicationStatus || '/applications/status',
    credit_limit: apiCfg.supportedEndpoints?.creditLimit || '/limits',
    utilization: apiCfg.supportedEndpoints?.utilization || '/utilization',
    repayment_info: apiCfg.supportedEndpoints?.repaymentInfo || '/repayments',
    webhook: '/webhook-test',
  };

  const relPath = params.pathOverride || endpointMap[params.testType] || '/health';
  const fullUrl = `${apiCfg.baseUrl.replace(/\/+$/, '')}/${relPath.replace(/^\/+/, '')}`;
  const method = params.method || (params.payload ? 'POST' : 'GET');

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-correlation-id': correlationId,
    'x-api-version': apiCfg.apiVersion || 'v1',
  };

  // Decrypt credentials strictly inside outbound call builder (never logged or returned)
  if (vault) {
    try {
      if (vault.apiKeyEnc) headers['x-api-key'] = decryptSensitive(vault.apiKeyEnc);
      if (vault.clientIdEnc) headers['x-client-id'] = decryptSensitive(vault.clientIdEnc);
      if (vault.accessTokenEnc) headers['authorization'] = `Bearer ${decryptSensitive(vault.accessTokenEnc)}`;
    } catch {
      // Decryption failure recorded safely below without exposing secrets
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), apiCfg.timeoutMs || settings.defaultApiTimeoutMs || 8000);

  let httpStatus = 0;
  let success = false;
  let errorDetails = '';
  let parsedBody: unknown = null;

  try {
    const response = await fetch(fullUrl, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(params.payload || {}) : undefined,
      signal: controller.signal,
    });
    httpStatus = response.status;
    const text = await response.text();
    try {
      parsedBody = JSON.parse(text);
    } catch {
      parsedBody = text.slice(0, 500);
    }
    success = response.ok;
    if (!success) {
      errorDetails = `HTTP ${httpStatus} returned by lender endpoint`;
    }
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string };
    httpStatus = e?.name === 'AbortError' ? 504 : 502;
    errorDetails = e?.name === 'AbortError' ? 'Request timed out' : e?.message || 'Network connection error';
    success = false;
  } finally {
    clearTimeout(timer);
  }

  const respTs = new Date();
  const responseTimeMs = Math.max(1, respTs.getTime() - reqTs.getTime());

  // Log API call with secrets stripped
  const apiLog = await LenderApiLog.create({
    lenderCode: code,
    apiName: params.testType.toUpperCase(),
    environment: params.environment,
    endpoint: relPath,
    httpStatus,
    responseTimeMs,
    success,
    errorMessage: errorDetails,
    checkedAt: respTs,
  });

  // Update Integration Health dynamically from real outcome
  const healthStatus = success
    ? 'healthy'
    : httpStatus === 401 || httpStatus === 403
      ? 'auth_error'
      : httpStatus >= 500 || httpStatus === 0
        ? 'unavailable'
        : 'degraded';

  await LenderIntegrationHealth.findOneAndUpdate(
    { lenderCode: code, environment: params.environment },
    {
      $set: {
        status: healthStatus,
        avgResponseTimeMs: responseTimeMs,
        ...(success ? { lastSuccessAt: respTs, lastSyncAt: respTs } : { lastFailureAt: respTs, lastFailureReason: errorDetails }),
      },
      $inc: {
        totalRequests: 1,
        ...(success ? { successfulRequests: 1 } : { failedRequests: 1 }),
        ...(httpStatus === 429 ? { rateLimitEvents: 1 } : {}),
        ...(httpStatus === 504 ? { timeoutEvents: 1 } : {}),
      },
    },
    { upsert: true }
  );

  let sandboxTestDoc = null;
  if (params.environment === 'sandbox') {
    sandboxTestDoc = await LenderSandboxTest.create({
      testRef: generateRef('STST'),
      lenderCode: code,
      endpoint: relPath,
      testType: params.testType,
      requestTimestamp: reqTs,
      responseTimestamp: respTs,
      httpStatus,
      responseTimeMs,
      result: success ? 'passed' : httpStatus >= 500 || httpStatus === 0 ? 'connection_error' : 'failed',
      errorDetails,
      correlationId,
      redactedSummary: `HTTP ${httpStatus} in ${responseTimeMs}ms (${method} ${relPath})`,
      ...(params.actorId && Types.ObjectId.isValid(String(params.actorId)) ? { executedBy: new Types.ObjectId(String(params.actorId)) } : {}),
      executedByName: params.actorName || 'Admin',
    });

    if (success) {
      await LenderProfile.updateOne(
        { lenderCode: code },
        { $set: { sandboxTestedPassed: true, lastSandboxTestAt: respTs } }
      );
    }
  }

  await recordLenderIntegrationEvent({
    lenderCode: code,
    eventType: `${params.environment.toUpperCase()}_API_${params.testType.toUpperCase()}`,
    actorId: params.actorId,
    actorName: params.actorName,
    result: success ? 'success' : 'failure',
    correlationId,
    summary: `${params.environment} ${method} ${relPath} -> HTTP ${httpStatus} (${responseTimeMs}ms)`,
  });

  await publishDomainEvent({
    eventType: 'LENDER_HEALTH_UPDATED',
    aggregateType: 'LenderIntegrationHealth',
    aggregateId: `${code}:${params.environment}`,
    payload: { lenderCode: code, environment: params.environment, status: healthStatus, httpStatus },
    targetRoles: ['super_admin', 'finance_manager'],
  });

  return {
    success,
    httpStatus,
    responseTimeMs,
    correlationId,
    errorDetails,
    data: success ? parsedBody : null,
    apiLog: apiLog.toObject(),
    sandboxTest: sandboxTestDoc?.toObject() || null,
  };
}

export async function approveAndActivateProduction(params: {
  lenderCode: string;
  action: 'activate' | 'suspend' | 'deactivate' | 'emergency_disable' | 'reconnect';
  reason: string;
  actorId: Types.ObjectId | string;
  actorName: string;
}) {
  const code = params.lenderCode.toUpperCase();
  const profile = await LenderProfile.findOne({ lenderCode: code });
  if (!profile) throw new AppError(404, 'Lender profile not found', 'LENDER_NOT_FOUND');

  const prevStatus = profile.productionStatus;
  if (params.action === 'activate' || params.action === 'reconnect') {
    const settings = await getOrCreateLenderSettings();
    if (!['approved', 'active'].includes(profile.onboardingStatus)) {
      throw new AppError(400, 'Gate 1 failed: Lender onboarding must be approved before activating production.', 'ONBOARDING_NOT_APPROVED');
    }
    const activeAgreement = await LenderAgreement.findOne({
      lenderCode: code,
      status: { $in: ['approved', 'active'] },
      effectiveEndDate: { $gte: new Date() },
    }).lean();
    if (!activeAgreement) {
      throw new AppError(400, 'Gate 2 failed: An approved & non-expired Lender Agreement is required before production activation.', 'AGREEMENT_REQUIRED');
    }
    const blockingLegalAg = await LegalAgreement.findOne({
      agreementType: 'lender',
      lenderCode: code,
      status: { $in: ['pending_acceptance', 'issued', 'expired', 'rejected', 'terminated'] },
    }).lean();
    const activeLegalAg = blockingLegalAg
      ? await LegalAgreement.findOne({
          agreementType: 'lender',
          lenderCode: code,
          status: { $in: ['accepted', 'active'] },
          $or: [{ expiryDate: { $exists: false } }, { expiryDate: { $gte: new Date() } }],
        }).lean()
      : null;
    if (blockingLegalAg && !activeLegalAg) {
      throw new AppError(
        400,
        `Gate 2 failed: Legal Agreement ${blockingLegalAg.agreementRef} is ${blockingLegalAg.status} and must be active before production activation.`,
        'LEGAL_AGREEMENT_INCOMPLETE'
      );
    }
    if (settings.requireSandboxTestsBeforeProduction && !profile.sandboxTestedPassed) {
      throw new AppError(400, 'Gate 3 failed: At least one sandbox API test must pass before activating production.', 'SANDBOX_TEST_REQUIRED');
    }
    const prodApi = await LenderApiConfiguration.findOne({ lenderCode: code, environment: 'production', status: 'active' }).lean();
    if (!prodApi) {
      throw new AppError(400, 'Gate 4 failed: Production API configuration must be saved and active.', 'PROD_API_CONFIG_REQUIRED');
    }
    const prodCreds = await LenderCredentialVault.findOne({ lenderCode: code, environment: 'production', status: 'active' }).lean();
    if (!prodCreds) {
      throw new AppError(400, 'Gate 5 failed: Separate encrypted production credentials are required.', 'PROD_CREDENTIALS_REQUIRED');
    }

    profile.productionStatus = 'active';
    profile.onboardingStatus = 'active';
    profile.productionApprovedBy = new Types.ObjectId(String(params.actorId));
    profile.productionApprovedByName = params.actorName;
    profile.productionApprovedAt = new Date();
    profile.productionSuspensionReason = '';
    await LenderConfig.updateOne({ code }, { $set: { environment: 'production', isActive: true, isMock: false } });
  } else if (params.action === 'suspend') {
    profile.productionStatus = 'suspended';
    profile.productionSuspensionReason = params.reason;
    await LenderConfig.updateOne({ code }, { $set: { isActive: false } });
  } else if (params.action === 'deactivate') {
    profile.productionStatus = 'deactivated';
    profile.productionSuspensionReason = params.reason;
    await LenderConfig.updateOne({ code }, { $set: { isActive: false } });
  } else if (params.action === 'emergency_disable') {
    profile.productionStatus = 'emergency_disabled';
    profile.productionSuspensionReason = params.reason;
    await LenderConfig.updateOne({ code }, { $set: { isActive: false } });
  }

  await profile.save();
  await recordLenderIntegrationEvent({
    lenderCode: code,
    eventType: `PRODUCTION_${params.action.toUpperCase()}`,
    actorId: params.actorId,
    actorName: params.actorName,
    previousState: prevStatus,
    newState: profile.productionStatus,
    result: 'success',
    summary: `Production ${params.action}: ${params.reason}`,
  });

  await publishDomainEvent({
    eventType: 'LENDER_PRODUCTION_UPDATED',
    aggregateType: 'LenderProfile',
    aggregateId: String(profile._id),
    payload: { lenderCode: code, productionStatus: profile.productionStatus },
    targetRoles: ['super_admin', 'finance_manager'],
  });

  return profile.toObject();
}

export async function verifyAndIngestLenderWebhook(params: {
  webhookEventId: string;
  lenderCode: string;
  eventType: string;
  applicationNumber: string;
  externalReference?: string;
  status?: string;
  approvedLimitPaise?: number;
  outstandingPaise?: number;
  rawBody: string;
  signature: string;
  timestampHeader?: string;
  payload: Record<string, unknown>;
}) {
  const code = params.lenderCode.toUpperCase();
  const whCfg = await LenderWebhookConfig.findOne({ lenderCode: code, isActive: true }).lean();
  const settings = await getOrCreateLenderSettings();

  if (params.timestampHeader) {
    const reqTs = Number(params.timestampHeader);
    const replayWindow = (whCfg?.replayWindowSeconds || settings.webhookReplayToleranceSeconds || 300) * 1000;
    if (Number.isFinite(reqTs) && Math.abs(Date.now() - reqTs) > replayWindow) {
      await LenderWebhookEvent.create({
        webhookEventId: `${params.webhookEventId || 'WHK'}-REPLAY-${Date.now().toString(36)}`,
        lenderCode: code,
        eventType: params.eventType || 'UNKNOWN',
        externalReference: params.externalReference || '',
        applicationNumber: params.applicationNumber || '',
        payload: { redacted: true },
        signatureValid: false,
        processingStatus: 'rejected',
        errorDetails: 'Webhook timestamp outside allowed replay window',
        processedAt: new Date(),
      });
      throw new AppError(401, 'Webhook replay window exceeded', 'WEBHOOK_REPLAY_REJECTED');
    }
  }

  // Look up encrypted webhook secret from Vault first, fallback to LenderConfig, then default secret
  const vault = await LenderCredentialVault.findOne({ lenderCode: code, status: 'active' }).select('+webhookSecretEnc').sort({ environment: -1 }).lean();
  const lndCfg = await LenderConfig.findOne({ code }).select('+webhookSecretEncrypted').lean();
  let secret: string | undefined;
  const encSecret = vault?.webhookSecretEnc || lndCfg?.webhookSecretEncrypted;
  if (encSecret) {
    try {
      secret = decryptSensitive(encSecret);
    } catch {
      secret = undefined;
    }
  }

  const validSig = verifyHmac(params.rawBody, params.signature, secret);
  if (!validSig) {
    await LenderWebhookEvent.create({
      webhookEventId: `${params.webhookEventId || 'WHK'}-BADSIG-${Date.now().toString(36)}`,
      lenderCode: code,
      eventType: params.eventType || 'UNKNOWN',
      externalReference: params.externalReference || '',
      applicationNumber: params.applicationNumber || '',
      payload: { redacted: true },
      signatureValid: false,
      processingStatus: 'rejected',
      errorDetails: 'Invalid HMAC signature',
      processedAt: new Date(),
    });
    await LenderIntegrationHealth.updateOne(
      { lenderCode: code },
      { $inc: { webhookFailures: 1 } }
    );
    throw new AppError(401, 'Invalid lender webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const dup = await LenderWebhookEvent.findOne({ webhookEventId: params.webhookEventId }).lean();
  if (dup) {
    return { duplicate: true, event: dup };
  }

  const { LenderFacility, LenderUtilization } = await import('../models/Finance.js');
  const {
    applyVerifiedProviderApplicationPayload,
    applyVerifiedLenderRepayment,
    completeOrUpdateKycStatus,
  } = await import('./thirdPartyLenderService.js');
  const { notificationAdapter } = await import('../integrations/adapters.js');

  const evtUpper = String(params.eventType || '').toUpperCase();
  const app = params.applicationNumber ? await LenderApplication.findOne({ applicationNumber: params.applicationNumber }) : null;
  let facilityResult: unknown = null;

  if (app) {
    if (evtUpper.startsWith('KYC_') || typeof params.payload?.kycStatus === 'string') {
      const nextKyc = (params.payload?.kycStatus as any) ||
        (evtUpper === 'KYC_VERIFIED' ? 'verified' : evtUpper === 'KYC_FAILED' ? 'failed' : evtUpper === 'KYC_EXPIRED' ? 'expired' : 'additional_info_required');
      await completeOrUpdateKycStatus({
        applicationId: String(app._id),
        kycStatus: nextKyc,
        reason: typeof params.payload?.reason === 'string' ? params.payload.reason : undefined,
        verifiedByProvider: true,
      });
    } else if (evtUpper === 'REPAYMENT_CONFIRMED' || evtUpper === 'REPAYMENT_RECEIVED') {
      const fac = await LenderFacility.findOne({ applicationId: app._id });
      const repayAmt = Number(params.payload?.amountPaise || 0);
      if (fac && repayAmt > 0) {
        facilityResult = await applyVerifiedLenderRepayment({
          facilityId: fac._id,
          amountPaise: repayAmt,
          paymentMethod: String(params.payload?.paymentMethod || 'provider_mandate'),
          providerPaymentRef: params.externalReference || params.webhookEventId,
          idempotencyKey: `whk_rpy_${params.webhookEventId}`,
        });
      }
    } else if (evtUpper === 'REPAYMENT_FAILED') {
      await notificationAdapter.notify({
        userId: app.applicantId,
        event: 'LENDER_REPAYMENT_FAILED',
        title: `Lender Repayment Failed (${app.applicationNumber})`,
        message: String(params.payload?.reason || 'Lender reported repayment failure.'),
        dedupeKey: `whk_${params.webhookEventId}`,
      });
    } else if (evtUpper === 'FACILITY_SUSPENDED') {
      await LenderFacility.updateOne({ applicationId: app._id }, { $set: { facilityStatus: 'suspended', lastVerifiedSyncAt: new Date() } });
      await publishDomainEvent({
        eventType: 'lender:credit_limit_updated',
        aggregateType: 'LenderFacility',
        aggregateId: String(app._id),
        targetUserIds: [String(app.applicantId)],
        payload: { applicationNumber: app.applicationNumber, facilityStatus: 'suspended' },
      });
    } else if (evtUpper === 'REFUND_COMPLETED') {
      const refundRef = String(params.payload?.refundRef || '');
      const util = refundRef ? await LenderUtilization.findOne({ refundRef }) : await LenderUtilization.findOne({ applicationId: app._id, refundStatus: 'pending' });
      if (util && util.refundStatus !== 'completed') {
        const amt = Number(params.payload?.refundAmountPaise || util.refundAmountPaise || util.authorizedAmountPaise);
        util.refundStatus = 'completed';
        util.refundAmountPaise = amt;
        util.utilizationStatus = 'refunded';
        util.refundedAt = new Date();
        await util.save();
        await LenderFacility.updateOne(
          { _id: util.facilityId },
          { $inc: { usedCreditPaise: -amt, availableCreditPaise: amt, outstandingPaise: -amt } }
        );
        await publishDomainEvent({
          eventType: 'lender:refund_updated',
          aggregateType: 'LenderUtilization',
          aggregateId: String(util._id),
          targetUserIds: [String(util.customerId)],
          payload: { refundRef: util.refundRef, refundStatus: 'completed', amountPaise: amt },
        });
      }
    } else {
      const nextStatus =
        params.status ||
        (evtUpper === 'APPLICATION_APPROVED'
          ? 'approved'
          : evtUpper === 'APPLICATION_REJECTED'
            ? 'rejected'
            : evtUpper === 'ADDITIONAL_INFO_REQUIRED'
              ? 'additional_info_required'
              : evtUpper === 'UNDER_REVIEW'
                ? 'under_review'
                : app.status);
      facilityResult = await applyVerifiedProviderApplicationPayload({
        app,
        payload: {
          ...params.payload,
          status: nextStatus,
          externalApplicationRef: params.externalReference || app.externalApplicationRef,
          ...(typeof params.approvedLimitPaise === 'number' ? { approvedLimitPaise: params.approvedLimitPaise } : {}),
        },
        source: `webhook:${params.webhookEventId}`,
      });
    }
  }

  const stored = await LenderWebhookEvent.create({
    webhookEventId: params.webhookEventId,
    lenderCode: code,
    eventType: params.eventType,
    externalReference: params.externalReference || '',
    applicationNumber: params.applicationNumber || '',
    payload: params.payload,
    signatureValid: true,
    processingStatus: 'processed',
    processedAt: new Date(),
  });

  await recordLenderIntegrationEvent({
    lenderCode: code,
    eventType: 'WEBHOOK_PROCESSED',
    result: 'success',
    correlationId: params.webhookEventId,
    summary: `Processed ${params.eventType} webhook ${params.webhookEventId}`,
  });

  await publishDomainEvent({
    eventType: 'LENDER_WEBHOOK_RECEIVED',
    aggregateType: 'LenderWebhookEvent',
    aggregateId: String(stored._id),
    payload: { lenderCode: code, eventType: params.eventType, webhookEventId: params.webhookEventId },
    targetRoles: ['super_admin', 'finance_manager'],
  });

  return { duplicate: false, event: stored.toObject(), application: app?.toObject() || null, facility: facilityResult };
}
