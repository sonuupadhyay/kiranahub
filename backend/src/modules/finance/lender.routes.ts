import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { FinancialLedgerEntry, LenderApplication, LenderConfig, LenderTransaction } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef, verifyHmac } from '../../utils/crypto.js';
import { lenderAdapter, notificationAdapter } from '../../integrations/adapters.js';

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

export default router;
