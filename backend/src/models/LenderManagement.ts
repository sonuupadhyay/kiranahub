import { Schema, model } from 'mongoose';

export const ONBOARDING_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'additional_info_required',
  'approved',
  'rejected',
  'active',
  'suspended',
] as const;

export const PRODUCTION_STATUSES = [
  'not_configured',
  'configured',
  'pending_approval',
  'active',
  'suspended',
  'deactivated',
  'emergency_disabled',
] as const;

export const HEALTH_STATUSES = [
  'healthy',
  'degraded',
  'unavailable',
  'auth_error',
  'config_error',
  'suspended',
  'unknown',
] as const;

export const AGREEMENT_STATUSES = [
  'draft',
  'uploaded',
  'under_review',
  'approved',
  'rejected',
  'active',
  'expiring',
  'expired',
  'terminated',
] as const;

// 1. Lender Profile & Onboarding Lifecycle (1:1 with LenderConfig via lenderCode)
const LenderProfileSchema = new Schema(
  {
    lenderId: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    lenderConfigId: { type: Schema.Types.ObjectId, ref: 'LenderConfig', required: false, index: true },
    lenderName: { type: String, required: true, trim: true },
    registeredBusinessName: { type: String, required: true, trim: true },
    institutionType: {
      type: String,
      enum: ['nbfc', 'bank', 'fintech', 'supply_chain_financier', 'other'],
      default: 'nbfc',
      index: true,
    },
    registrationNumber: { type: String, required: true, trim: true, index: true },
    regulatoryRegistrationDetails: { type: String, default: '' },
    taxRegistrationNumber: { type: String, default: '' },
    website: { type: String, default: '' },
    officialEmail: { type: String, required: true, lowercase: true, trim: true },
    officialPhone: { type: String, required: true, trim: true },
    address: {
      line1: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      pincode: { type: String, default: '' },
      country: { type: String, default: 'India' },
    },
    contacts: {
      type: [
        {
          role: { type: String, enum: ['primary', 'technical', 'finance', 'compliance'], default: 'primary' },
          fullName: { type: String, required: true },
          designation: { type: String, default: '' },
          email: { type: String, default: '' },
          mobile: { type: String, default: '' },
        },
      ],
      default: [],
    },
    documents: {
      type: [
        {
          docType: { type: String, enum: ['business_verification', 'authorization', 'compliance', 'other'], default: 'business_verification' },
          title: { type: String, required: true },
          fileUrl: { type: String, required: true },
          fileKey: { type: String, default: '' },
          mimeType: { type: String, default: '' },
          reviewStatus: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
          reviewNote: { type: String, default: '' },
          reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
          reviewedAt: Date,
          uploadedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    integrationMeta: {
      integrationType: { type: String, enum: ['rest_api', 'oauth_webhook', 'sdk', 'hybrid'], default: 'rest_api' },
      apiDocumentationUrl: { type: String, default: '' },
      protocol: { type: String, enum: ['https_rest', 'graphql'], default: 'https_rest' },
      authMethod: { type: String, enum: ['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token'], default: 'api_key' },
      sandboxAvailable: { type: Boolean, default: true },
      productionAvailable: { type: Boolean, default: false },
      webhookSupport: { type: Boolean, default: true },
      supportedApiVersion: { type: String, default: 'v1' },
    },
    onboardingStatus: { type: String, enum: ONBOARDING_STATUSES, default: 'draft', index: true },
    rejectionReason: { type: String, default: '' },
    onboardingHistory: {
      type: [
        {
          previousStatus: String,
          status: String,
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: String,
          note: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    sandboxTestedPassed: { type: Boolean, default: false },
    lastSandboxTestAt: { type: Date, required: false },
    productionStatus: { type: String, enum: PRODUCTION_STATUSES, default: 'not_configured', index: true },
    productionApprovedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    productionApprovedByName: { type: String, default: '' },
    productionApprovedAt: { type: Date, required: false },
    productionSuspensionReason: { type: String, default: '' },
    version: { type: Number, default: 1 },
    profileHistory: {
      type: [
        {
          version: Number,
          snapshot: Schema.Types.Mixed,
          changedByName: String,
          changeReason: String,
          changedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  { timestamps: true }
);

// 2. Environment-Isolated API Configuration (Sandbox vs Production)
const LenderApiConfigurationSchema = new Schema(
  {
    configRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    environment: { type: String, enum: ['sandbox', 'production'], required: true, index: true },
    integrationName: { type: String, required: true, trim: true },
    baseUrl: { type: String, required: true, trim: true },
    apiVersion: { type: String, default: 'v1' },
    authType: { type: String, enum: ['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token'], default: 'api_key' },
    requestFormat: { type: String, enum: ['json', 'form'], default: 'json' },
    responseFormat: { type: String, enum: ['json'], default: 'json' },
    timeoutMs: { type: Number, default: 8000, min: 500, max: 60000 },
    retryMaxAttempts: { type: Number, default: 2, min: 0, max: 5 },
    retryBackoffMs: { type: Number, default: 300, min: 50, max: 10000 },
    rateLimitPerMinute: { type: Number, default: 120, min: 1 },
    supportedEndpoints: {
      auth: { type: String, default: '/auth/token' },
      products: { type: String, default: '/products' },
      submitApplication: { type: String, default: '/applications' },
      applicationStatus: { type: String, default: '/applications/:id/status' },
      creditLimit: { type: String, default: '/limits/:id' },
      utilization: { type: String, default: '/utilization/:id' },
      outstandingBalance: { type: String, default: '/balances/:id' },
      repaymentInfo: { type: String, default: '/repayments/:id' },
      customerVerification: { type: String, default: '/customers/verify' },
      health: { type: String, default: '/health' },
    },
    status: { type: String, enum: ['draft', 'active', 'suspended'], default: 'active', index: true },
    version: { type: Number, default: 1 },
    configHistory: {
      type: [{ version: Number, baseUrl: String, apiVersion: String, changedByName: String, changedAt: { type: Date, default: Date.now } }],
      default: [],
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  { timestamps: true }
);
LenderApiConfigurationSchema.index({ lenderCode: 1, environment: 1 }, { unique: true });

// 3. Encrypted Credential Vault (Sandbox and Production strictly separated; secrets select: false)
const LenderCredentialVaultSchema = new Schema(
  {
    vaultRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    environment: { type: String, enum: ['sandbox', 'production'], required: true, index: true },
    authType: { type: String, enum: ['oauth2', 'api_key', 'client_credentials', 'signed_request', 'bearer_token'], default: 'api_key' },
    maskedPreview: {
      clientIdMasked: { type: String, default: '' },
      apiKeyMasked: { type: String, default: '' },
      hasClientSecret: { type: Boolean, default: false },
      hasApiSecret: { type: Boolean, default: false },
      hasAccessToken: { type: Boolean, default: false },
      hasRefreshToken: { type: Boolean, default: false },
      hasCertificate: { type: Boolean, default: false },
      hasPrivateKey: { type: Boolean, default: false },
      hasWebhookSecret: { type: Boolean, default: false },
    },
    clientIdEnc: { type: String, select: false },
    clientSecretEnc: { type: String, select: false },
    apiKeyEnc: { type: String, select: false },
    apiSecretEnc: { type: String, select: false },
    accessTokenEnc: { type: String, select: false },
    refreshTokenEnc: { type: String, select: false },
    certificateEnc: { type: String, select: false },
    privateKeyEnc: { type: String, select: false },
    webhookSecretEnc: { type: String, select: false },
    version: { type: Number, default: 1 },
    status: { type: String, enum: ['active', 'rotated', 'revoked'], default: 'active', index: true },
    lastRotatedAt: { type: Date, default: Date.now },
    rotationHistory: {
      type: [
        {
          version: Number,
          action: { type: String, enum: ['created', 'rotated', 'revoked'] },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: String,
          reason: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);
LenderCredentialVaultSchema.index({ lenderCode: 1, environment: 1 }, { unique: true });

// 4. Sandbox Test Execution Records (Never fabricated; redacted payloads)
const LenderSandboxTestSchema = new Schema(
  {
    testRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    endpoint: { type: String, required: true },
    testType: {
      type: String,
      enum: ['auth', 'health', 'products', 'submit_application', 'application_status', 'credit_limit', 'utilization', 'repayment_info', 'webhook'],
      required: true,
    },
    requestTimestamp: { type: Date, required: true },
    responseTimestamp: { type: Date, required: true },
    httpStatus: { type: Number, default: 0 },
    responseTimeMs: { type: Number, default: 0 },
    result: { type: String, enum: ['passed', 'failed', 'connection_error'], required: true, index: true },
    errorDetails: { type: String, default: '' },
    correlationId: { type: String, required: true, index: true },
    redactedSummary: { type: String, default: '' },
    executedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    executedByName: { type: String, default: 'Admin' },
  },
  { timestamps: true }
);

// 5. Webhook Configuration
const LenderWebhookConfigSchema = new Schema(
  {
    configRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox' },
    webhookUrl: { type: String, required: true, trim: true },
    subscribedEvents: {
      type: [String],
      default: [
        'APPLICATION_SUBMITTED',
        'APPLICATION_APPROVED',
        'APPLICATION_REJECTED',
        'CREDIT_LIMIT_UPDATED',
        'REPAYMENT_RECEIVED',
      ],
    },
    authMethod: { type: String, enum: ['hmac_signature', 'bearer_token', 'mutual_tls'], default: 'hmac_signature' },
    signatureMethod: { type: String, enum: ['hmac_sha256', 'hmac_sha512'], default: 'hmac_sha256' },
    timestampHeader: { type: String, default: 'x-lender-timestamp' },
    replayWindowSeconds: { type: Number, default: 300, min: 30, max: 3600 },
    retryMaxAttempts: { type: Number, default: 3, min: 0, max: 10 },
    timeoutMs: { type: Number, default: 5000, min: 500, max: 30000 },
    isActive: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  { timestamps: true }
);
LenderWebhookConfigSchema.index({ lenderCode: 1, environment: 1 }, { unique: true });

// 6. Lender Agreements
const LenderAgreementSchema = new Schema(
  {
    agreementRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    title: { type: String, required: true, trim: true },
    agreementType: { type: String, enum: ['master_lending', 'dsa', 'co_lending', 'api_terms', 'sla', 'nda'], default: 'master_lending' },
    agreementNumber: { type: String, required: true, trim: true },
    effectiveStartDate: { type: Date, required: true },
    effectiveEndDate: { type: Date, required: true, index: true },
    renewalDate: { type: Date, required: false },
    documentUrl: { type: String, default: '' },
    documentKey: { type: String, default: '' },
    version: { type: Number, default: 1 },
    status: { type: String, enum: AGREEMENT_STATUSES, default: 'uploaded', index: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    approvedByName: { type: String, default: '' },
    approvedAt: { type: Date, required: false },
    rejectionReason: { type: String, default: '' },
    history: {
      type: [{ status: String, actorName: String, note: String, timestamp: { type: Date, default: Date.now } }],
      default: [],
    },
  },
  { timestamps: true }
);

// 7. Integration Health State
const LenderIntegrationHealthSchema = new Schema(
  {
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    environment: { type: String, enum: ['sandbox', 'production'], required: true, index: true },
    status: { type: String, enum: HEALTH_STATUSES, default: 'unknown', index: true },
    avgResponseTimeMs: { type: Number, default: 0 },
    totalRequests: { type: Number, default: 0 },
    successfulRequests: { type: Number, default: 0 },
    failedRequests: { type: Number, default: 0 },
    rateLimitEvents: { type: Number, default: 0 },
    timeoutEvents: { type: Number, default: 0 },
    webhookFailures: { type: Number, default: 0 },
    lastSuccessAt: { type: Date, required: false },
    lastFailureAt: { type: Date, required: false },
    lastFailureReason: { type: String, default: '' },
    lastSyncAt: { type: Date, required: false },
  },
  { timestamps: true }
);
LenderIntegrationHealthSchema.index({ lenderCode: 1, environment: 1 }, { unique: true });

// 8. Integration Events & Redacted Audit Trail
const LenderIntegrationEventSchema = new Schema(
  {
    eventRef: { type: String, required: true, unique: true, trim: true, index: true },
    lenderCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    eventType: { type: String, required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    actorName: { type: String, default: 'System' },
    previousState: { type: String, default: '' },
    newState: { type: String, default: '' },
    result: { type: String, enum: ['success', 'failure'], default: 'success' },
    correlationId: { type: String, default: '' },
    summary: { type: String, default: '' },
  },
  { timestamps: true }
);

const LenderGlobalSettingsSchema = new Schema(
  {
    key: { type: String, default: 'default', unique: true },
    requireDualApprovalForProduction: { type: Boolean, default: true },
    requireSandboxTestsBeforeProduction: { type: Boolean, default: true },
    webhookReplayToleranceSeconds: { type: Number, default: 300, min: 30, max: 3600 },
    defaultApiTimeoutMs: { type: Number, default: 8000, min: 500, max: 60000 },
    defaultRetryAttempts: { type: Number, default: 2, min: 0, max: 5 },
    logRetentionDays: { type: Number, default: 90, min: 7, max: 365 },
    agreementExpiryAlertDays: { type: Number, default: 30, min: 1, max: 180 },
    enforceTlsForLenders: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

export const LenderProfile = model('LenderProfile', LenderProfileSchema);
export const LenderApiConfiguration = model('LenderApiConfiguration', LenderApiConfigurationSchema);
export const LenderCredentialVault = model('LenderCredentialVault', LenderCredentialVaultSchema);
export const LenderSandboxTest = model('LenderSandboxTest', LenderSandboxTestSchema);
export const LenderWebhookConfig = model('LenderWebhookConfig', LenderWebhookConfigSchema);
export const LenderAgreement = model('LenderAgreement', LenderAgreementSchema);
export const LenderIntegrationHealth = model('LenderIntegrationHealth', LenderIntegrationHealthSchema);
export const LenderIntegrationEvent = model('LenderIntegrationEvent', LenderIntegrationEventSchema);
export const LenderGlobalSettings = model('LenderGlobalSettings', LenderGlobalSettingsSchema);
