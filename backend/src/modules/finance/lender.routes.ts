import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { FinancialLedgerEntry, LENDER_CONSENT_TYPES, LenderApplication, LenderConfig, LenderFacility, LenderRepayment, LenderTransaction, LenderUtilization } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef, verifyHmac } from '../../utils/crypto.js';
import { lenderAdapter, notificationAdapter } from '../../integrations/adapters.js';
import { verifyAndIngestLenderWebhook } from '../../services/lenderIntegration.js';
import {
  buildCustomerLenderDashboard,
  completeOrUpdateKycStatus,
  createOrSyncFacilityFromVerifiedDecision,
  getLenderProductTerms,
  initiateFacilityRepayment,
  initiateLenderApplication,
  initiateLenderKyc,
  listAvailableLenderProducts,
  processLenderOrderRefund,
  recordLenderConsents,
  replyAdditionalInfoToLender,
  submitApplicationToLender,
  syncApplicationStatusFromProvider,
  verifyFacilityRepaymentCallback,
  withdrawLenderConsent,
} from '../../services/thirdPartyLenderService.js';

const router = Router();

router.get(
  '/lenders',
  asyncHandler(async (_req, res) => {
    const lenders = await LenderConfig.find({ isActive: true });
    return ok(res, lenders);
  })
);

router.get(
  '/lender-applications/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const apps = await LenderApplication.find({ applicantId: req.user!._id }).sort({ createdAt: -1 }).lean();
    const txns = await LenderTransaction.find({ applicationId: { $in: apps.map((a) => a._id) } })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, { applications: apps, transactions: txns });
  })
);

router.post(
  '/lender-applications',
  authenticate,
  validate(
    z.object({
      lenderCode: z.string().default('MOCK_NBFC_01'),
      lendingType: z.enum(['b2c_personal', 'b2b_business']),
      requestedAmountPaise: z.number().int().positive(),
      tenureDays: z.number().int().min(7).max(365).default(30),
      consentAccepted: z.literal(true, { errorMap: () => ({ message: 'Explicit RBI borrower consent is required' }) }),
      kycConfirmed: z.literal(true, { errorMap: () => ({ message: 'KYC initiation confirmation required' }) }),
      orderId: z.string().optional(),
      simulateOutcome: z.enum(['approved', 'rejected', 'pending']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const lender = await LenderConfig.findOne({ code: req.body.lenderCode, isActive: true });
    if (!lender) throw new AppError(404, 'Selected lending partner unavailable', 'LENDER_NOT_FOUND');

    const evalResult = await lenderAdapter.evaluateEligibility({
      applicantId: String(req.user!._id),
      lendingType: req.body.lendingType,
      requestedAmountPaise: req.body.requestedAmountPaise,
      tenureDays: req.body.tenureDays,
      simulateOutcome: req.body.simulateOutcome,
    });

    const applicationNumber = generateRef('LND');
    const app = await LenderApplication.create({
      applicationNumber,
      applicantId: req.user!._id,
      lendingType: req.body.lendingType,
      orderId: req.body.orderId,
      lenderCode: lender.code,
      requestedAmountPaise: req.body.requestedAmountPaise,
      approvedLimitPaise: evalResult.approvedLimitPaise,
      outstandingPaise: 0,
      tenureDays: req.body.tenureDays,
      aprBps: evalResult.aprBps,
      status: evalResult.decision === 'approved' ? 'agreement_pending' : evalResult.decision,
      isTestData: evalResult.isTestData,
      consentCapturedAt: new Date(),
      consentIp: req.ip,
      kycStatus: 'verified',
      kfsDocument: evalResult.kfsDocument,
      repaymentSchedule: evalResult.repaymentSchedule || [],
      rejectionReason: evalResult.reason,
    });

    await LenderTransaction.create({
      transactionRef: generateRef('LTX'),
      applicationId: app._id,
      eventType: 'ELIGIBILITY_EVALUATED',
      amountPaise: req.body.requestedAmountPaise,
      status: app.status,
      isTestData: app.isTestData,
      notes: app.isTestData ? 'TEST DATA: Simulated mock lender underwriting' : 'Partner underwriting response',
    });

    return ok(res, app, 'Lender application evaluated', 201);
  })
);

router.post(
  '/lender-applications/:id/accept-agreement',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const app = await LenderApplication.findOne({ _id: req.params.id, applicantId: req.user!._id });
    if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
    if (!['agreement_pending', 'approved'].includes(app.status)) {
      throw new AppError(400, `Cannot accept agreement in status ${app.status}`, 'INVALID_STATE');
    }

    app.agreementAcceptedAt = new Date();
    app.status = 'disbursed';
    app.outstandingPaise = app.kfsDocument?.totalRepayablePaise ?? app.approvedLimitPaise;
    await app.save();

    if (app.orderId) {
      await Order.updateOne({ _id: app.orderId }, { paymentStatus: 'paid' });
    }

    const txnRef = generateRef('LTX-DSB');
    await LenderTransaction.create({
      transactionRef: txnRef,
      applicationId: app._id,
      eventType: 'DIRECT_DISBURSEMENT',
      amountPaise: app.approvedLimitPaise,
      status: 'disbursed',
      isTestData: app.isTestData,
      notes: app.isTestData
        ? 'TEST DATA: Simulated direct lender disbursement (non-pool flow)'
        : 'Direct disbursement to seller/beneficiary',
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'lender',
      accountId: String(app._id),
      debitPaise: app.approvedLimitPaise,
      creditPaise: 0,
      referenceType: 'LenderApplication',
      referenceId: app.applicationNumber,
      description: `${app.isTestData ? '[TEST DATA] ' : ''}Lender disbursement ${app.applicationNumber}`,
      isTestData: app.isTestData,
    });

    await notificationAdapter.notify({
      userId: app.applicantId,
      event: 'LOAN_DISBURSED',
      title: `Loan ${app.applicationNumber} Disbursed`,
      message: `${app.isTestData ? '[TEST DATA] ' : ''}Amount ₹${(app.approvedLimitPaise / 100).toFixed(2)} processed.`,
    });

    return ok(res, app, 'Loan agreement accepted and disbursement recorded');
  })
);

router.post(
  '/lender-applications/:id/repay',
  authenticate,
  validate(z.object({ amountPaise: z.number().int().positive() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const app = await LenderApplication.findOne({ _id: req.params.id, applicantId: req.user!._id });
    if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
    if (req.body.amountPaise > app.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding loan balance', 'OVERPAYMENT');
    }

    app.outstandingPaise -= req.body.amountPaise;
    if (app.outstandingPaise === 0) {
      app.status = 'closed';
      app.repaymentSchedule.forEach((s) => {
        s.status = 'paid';
        s.paidAt = new Date();
      });
    }
    await app.save();

    await LenderTransaction.create({
      transactionRef: generateRef('LTX-RPY'),
      applicationId: app._id,
      eventType: 'REPAYMENT',
      amountPaise: req.body.amountPaise,
      status: app.status,
      isTestData: app.isTestData,
      notes: 'Borrower loan repayment',
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'lender',
      accountId: String(app._id),
      debitPaise: 0,
      creditPaise: req.body.amountPaise,
      referenceType: 'LenderApplication',
      referenceId: app.applicationNumber,
      description: `${app.isTestData ? '[TEST DATA] ' : ''}Loan repayment ${app.applicationNumber}`,
      isTestData: app.isTestData,
    });

    return ok(res, app, 'Loan repayment recorded');
  })
);

router.post(
  '/lenders/webhook',
  asyncHandler(async (req, res) => {
    const sig = String(req.headers['x-lender-signature'] || '');
    const raw = JSON.stringify(req.body || {});
    if (!verifyHmac(raw, sig)) {
      throw new AppError(401, 'Invalid lender webhook signature', 'INVALID_WEBHOOK_SIG');
    }
    const { webhookId, applicationNumber, status, eventType } = req.body;
    const dup = await LenderTransaction.findOne({ webhookId });
    if (dup) return ok(res, { duplicate: true }, 'Webhook already processed');

    const app = await LenderApplication.findOne({ applicationNumber });
    if (!app) throw new AppError(404, 'Application not found', 'NOT_FOUND');
    app.status = status;
    await app.save();

    await LenderTransaction.create({
      transactionRef: generateRef('LTX-WHK'),
      applicationId: app._id,
      eventType: eventType || 'WEBHOOK_UPDATE',
      amountPaise: 0,
      status,
      isTestData: app.isTestData,
      webhookId,
      notes: 'Verified lender webhook event',
    });

    await recordAudit({
      action: 'LENDER_WEBHOOK_PROCESSED',
      resourceType: 'LenderApplication',
      resourceId: applicationNumber,
      details: { status, webhookId },
    });

    return ok(res, { processed: true });
  })
);

// ============================================================================
// MODULE 9: THIRD-PARTY LENDER CREDIT CUSTOMER & WEBHOOK ENDPOINTS
// ============================================================================
router.get(
  '/lender-credit/products',
  asyncHandler(async (req, res) => {
    const data = await listAvailableLenderProducts({
      applicantType: (req.query.applicantType as any) || 'customer',
      pincode: req.query.pincode ? String(req.query.pincode) : undefined,
      refreshFromProvider: req.query.refresh === 'true',
    });
    return ok(res, data);
  })
);

router.get(
  '/lender-credit/products/:productId',
  asyncHandler(async (req, res) => {
    const data = await getLenderProductTerms(String(req.params.productId));
    return ok(res, data);
  })
);

router.get(
  '/lender-credit/dashboard',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await buildCustomerLenderDashboard(req.user!._id);
    return ok(res, data);
  })
);

router.post(
  '/lender-credit/applications/initiate',
  authenticate,
  validate(
    z.object({
      lenderCode: z.string().min(2).max(40),
      productId: z.string().optional(),
      requestedAmountPaise: z.number().int().positive(),
      tenureDays: z.number().int().min(7).max(730).default(30),
      lendingType: z.enum(['b2c_personal', 'b2b_business']).default('b2c_personal'),
      orderId: z.string().optional(),
      idempotencyKey: z.string().min(6).max(120).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await initiateLenderApplication({
      customerId: req.user!._id,
      ...req.body,
    });
    return ok(res, out, out.idempotentReplay ? 'Existing application restored' : 'Lender application initiated', out.idempotentReplay ? 200 : 201);
  })
);

router.post(
  '/lender-credit/applications/:id/consent',
  authenticate,
  validate(
    z.object({
      consents: z
        .array(
          z.object({
            consentType: z.enum(LENDER_CONSENT_TYPES),
            consentVersion: z.string().max(40).optional(),
            mandatory: z.boolean().optional(),
            accepted: z.boolean(),
            termsSnapshotUrl: z.string().max(500).optional(),
            evidenceText: z.string().max(500).optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await recordLenderConsents({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
      ipAddress: req.ip,
      consents: req.body.consents,
    });
    return ok(res, out, 'Explicit customer consents recorded');
  })
);

router.post(
  '/lender-credit/consents/:consentId/withdraw',
  authenticate,
  validate(z.object({ reason: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await withdrawLenderConsent({
      customerId: req.user!._id,
      consentId: String(req.params.consentId),
      reason: req.body.reason,
    });
    return ok(res, out, 'Consent withdrawn');
  })
);

router.post(
  '/lender-credit/applications/:id/kyc/initiate',
  authenticate,
  validate(
    z.object({
      kycMethod: z.enum(['redirect', 'embedded', 'provider_api', 'document_upload', 'video_kyc']).optional(),
      redirectReturnUrl: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await initiateLenderKyc({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
      ...req.body,
    });
    return ok(res, out, 'Lender KYC session initiated');
  })
);

router.post(
  '/lender-credit/applications/:id/kyc/callback',
  authenticate,
  validate(
    z.object({
      kycStatus: z.enum(['verified', 'failed', 'expired', 'additional_info_required']),
      reason: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updated = await completeOrUpdateKycStatus({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
      kycStatus: req.body.kycStatus,
      reason: req.body.reason,
      verifiedByProvider: false,
    });
    return ok(res, updated, `KYC status recorded: ${req.body.kycStatus}`);
  })
);

router.get(
  '/lender-credit/applications/:id/kyc/status',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const app = await LenderApplication.findOne({ _id: req.params.id, applicantId: req.user!._id })
      .select('applicationNumber lenderCode kycStatus kycMethod kycSessionRef kycRedirectUrl kycExpiresAt kycFailureReason additionalInfoRequiredNote status isTestData')
      .lean();
    if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
    return ok(res, app);
  })
);

router.post(
  '/lender-credit/applications/:id/submit',
  authenticate,
  validate(z.object({ simulateOutcome: z.enum(['approved', 'rejected', 'pending']).optional() }).optional()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await submitApplicationToLender({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
      simulateOutcome: req.body?.simulateOutcome,
    });
    return ok(res, out, 'Application submitted to lender');
  })
);

router.post(
  '/lender-credit/applications/:id/reply',
  authenticate,
  validate(z.object({ customerInfoReply: z.string().min(2).max(600) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const app = await replyAdditionalInfoToLender({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
      customerInfoReply: req.body.customerInfoReply,
    });
    return ok(res, app, 'Additional information forwarded to lender');
  })
);

router.post(
  '/lender-credit/applications/:id/accept-agreement',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const app = await LenderApplication.findOne({ _id: req.params.id, applicantId: req.user!._id });
    if (!app) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
    if (!['agreement_pending', 'approved'].includes(app.status) || app.approvedLimitPaise <= 0) {
      throw new AppError(400, `Cannot activate facility in status ${app.status}`, 'INVALID_STATE');
    }

    app.agreementAcceptedAt = new Date();
    app.status = 'approved';
    await app.save();

    const facility = await createOrSyncFacilityFromVerifiedDecision({
      app,
      approvedLimitPaise: app.approvedLimitPaise,
      aprBps: app.aprBps,
      processingFeePaise: app.kfsDocument?.processingFeePaise,
      repaymentSchedule: app.repaymentSchedule,
    });

    await notificationAdapter.notify({
      userId: app.applicantId,
      event: 'LENDER_FACILITY_ACTIVATED',
      title: `Credit Facility Activated (${facility.facilityRef})`,
      message: `Approved limit ₹${(facility.approvedLimitPaise / 100).toFixed(2)} is now available at checkout.`,
      dedupeKey: `lnd_fac_act_${facility.facilityRef}`,
    });

    return ok(res, { application: app.toObject(), facility: facility.toObject() }, 'Agreement accepted & facility activated');
  })
);

router.get(
  '/lender-credit/applications/:id/status',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await syncApplicationStatusFromProvider({
      customerId: req.user!._id,
      applicationId: String(req.params.id),
    });
    return ok(res, out);
  })
);

router.get(
  '/lender-credit/facilities',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const facilities = await LenderFacility.find({ customerId: req.user!._id }).sort({ createdAt: -1 }).lean();
    return ok(res, facilities);
  })
);

router.get(
  '/lender-credit/facilities/:facilityId',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const facility = await LenderFacility.findOne({ _id: req.params.facilityId, customerId: req.user!._id }).lean();
    if (!facility) throw new AppError(404, 'Lender facility not found', 'FACILITY_NOT_FOUND');
    const [repayments, utilizations, application] = await Promise.all([
      LenderRepayment.find({ facilityId: facility._id, customerId: req.user!._id }).sort({ dueDate: 1 }).lean(),
      LenderUtilization.find({ facilityId: facility._id, customerId: req.user!._id }).sort({ createdAt: -1 }).lean(),
      LenderApplication.findById(facility.applicationId).select('applicationNumber status kfsDocument externalApplicationRef submittedAt lastVerifiedAt').lean(),
    ]);
    return ok(res, { facility, repayments, utilizations, application });
  })
);

router.post(
  '/lender-credit/facilities/:facilityId/repay/initiate',
  authenticate,
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['upi', 'card', 'netbanking']).default('upi'),
      idempotencyKey: z.string().min(6).max(100).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await initiateFacilityRepayment({
      customerId: req.user!._id,
      facilityId: String(req.params.facilityId),
      ...req.body,
    });
    return ok(res, out, 'Lender repayment payment session initiated', 201);
  })
);

router.post(
  '/lender-credit/repayments/:paymentRef/verify',
  authenticate,
  validate(
    z.object({
      gatewayOrderId: z.string(),
      gatewayPaymentId: z.string(),
      signature: z.string().optional(),
      sandboxSimulateSuccess: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const out = await verifyFacilityRepaymentCallback({
      customerId: req.user!._id,
      paymentRef: String(req.params.paymentRef),
      ...req.body,
    });
    return ok(res, out, 'Repayment verified & lender balance updated');
  })
);

router.post(
  '/lender-credit/orders/:orderId/refund',
  authenticate,
  validate(
    z.object({
      refundAmountPaise: z.number().int().positive().optional(),
      reason: z.string().min(3).max(400),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.orderId, buyerId: req.user!._id }).lean();
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (order.paymentMode !== 'lender_financing') {
      throw new AppError(400, 'Order was not financed via third-party lender credit', 'INVALID_PAYMENT_MODE');
    }
    const util = await processLenderOrderRefund({
      orderId: order._id,
      orderNumber: order.orderNumber,
      refundAmountPaise: req.body.refundAmountPaise || order.totalPaise,
      reason: req.body.reason,
      customerId: req.user!._id,
    });
    return ok(res, util, 'Lender refund processed');
  })
);

router.post(
  '/lender-credit/webhooks/:lenderCode',
  asyncHandler(async (req, res) => {
    const sig = String(req.headers['x-lender-signature'] || '');
    const tsHeader = req.headers['x-lender-timestamp'] ? String(req.headers['x-lender-timestamp']) : undefined;
    const rawBody = JSON.stringify(req.body || {});
    const webhookEventId = String(req.body?.webhookEventId || req.body?.webhookId || req.headers['x-webhook-id'] || generateRef('LWHK'));

    const result = await verifyAndIngestLenderWebhook({
      webhookEventId,
      lenderCode: String(req.params.lenderCode).toUpperCase(),
      eventType: String(req.body?.eventType || 'APPLICATION_STATUS_UPDATED'),
      applicationNumber: String(req.body?.applicationNumber || ''),
      externalReference: typeof req.body?.externalReference === 'string' ? req.body.externalReference : undefined,
      status: typeof req.body?.status === 'string' ? req.body.status : undefined,
      approvedLimitPaise: typeof req.body?.approvedLimitPaise === 'number' ? req.body.approvedLimitPaise : undefined,
      outstandingPaise: typeof req.body?.outstandingPaise === 'number' ? req.body.outstandingPaise : undefined,
      rawBody,
      signature: sig,
      timestampHeader: tsHeader,
      payload: req.body || {},
    });

    return ok(res, result, result.duplicate ? 'Duplicate webhook safely ignored' : 'Signed lender webhook verified & processed');
  })
);

export default router;
