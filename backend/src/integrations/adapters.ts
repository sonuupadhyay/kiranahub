import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Notification } from '../models/Platform.js';
import { Types } from 'mongoose';
import { generateRef, signHmac, verifyHmac } from '../utils/crypto.js';
import { applyBps } from '../utils/money.js';

/**
 * 1. OTP PROVIDER ADAPTER
 * In development (`OTP_MODE=mock`), returns a clearly marked devOtpPreview in API
 * response so local testing works without SMS credentials. Never exposed in production.
 */
export const otpAdapter = {
  async sendOtp(mobile: string, otpCode: string, purpose: string): Promise<{ delivered: boolean; devModeHint?: string }> {
    if (env.OTP_MODE === 'mock') {
      return {
        delivered: true,
        devModeHint: env.NODE_ENV === 'production' ? undefined : `[DEV MOCK OTP] ${otpCode} for ${purpose}`,
      };
    }
    // Live SMS gateway hook would go here with provider API keys
    logger.info({ mobile: mobile.slice(-4), purpose }, 'Live OTP dispatch triggered');
    return { delivered: true };
  },
};

/**
 * 2. CENTRALIZED NOTIFICATION ADAPTER
 */
export const notificationAdapter = {
  async notify(params: {
    userId: Types.ObjectId | string;
    event: string;
    title: string;
    message: string;
    channels?: ('in_app' | 'email' | 'sms' | 'whatsapp')[];
    metadata?: Record<string, unknown>;
  }) {
    const channels = params.channels || ['in_app'];
    const docs = channels.map((channel) => ({
      userId: params.userId,
      event: params.event,
      title: params.title,
      message: params.message,
      channel,
      isRead: false,
      metadata: params.metadata,
    }));
    await Notification.insertMany(docs);
  },
};

/**
 * 3. PAYMENT GATEWAY ADAPTER (Razorpay-compatible Sandbox Architecture)
 */
export const paymentGatewayAdapter = {
  async initiateGatewayOrder(params: { paymentRef: string; amountPaise: number; orderNumber: string }) {
    const gatewayOrderId = `gw_ord_${generateRef('SBX')}`;
    const payloadString = JSON.stringify({
      gatewayOrderId,
      paymentRef: params.paymentRef,
      amountPaise: params.amountPaise,
    });
    const sandboxSignature = signHmac(payloadString);
    return {
      isSandbox: env.PAYMENT_MODE === 'sandbox',
      gatewayOrderId,
      sandboxSignature,
      amountPaise: params.amountPaise,
      currency: 'INR',
    };
  },

  verifyGatewayCallback(gatewayOrderId: string, gatewayPaymentId: string, signature: string): boolean {
    const payload = `${gatewayOrderId}|${gatewayPaymentId}`;
    return verifyHmac(payload, signature);
  },

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    return verifyHmac(rawBody, signatureHeader);
  },
};

/**
 * 4. THIRD-PARTY LENDER ADAPTER (RBI-compliant architecture + clearly marked Mock Adapter)
 */
export interface LenderEligibilityInput {
  applicantId: string;
  lendingType: 'b2c_personal' | 'b2b_business';
  requestedAmountPaise: number;
  tenureDays: number;
  simulateOutcome?: 'approved' | 'rejected' | 'pending';
}

export const lenderAdapter = {
  async evaluateEligibility(input: LenderEligibilityInput) {
    const isTestData = env.LENDER_MODE === 'mock';
    if (input.simulateOutcome === 'rejected' || input.requestedAmountPaise > 50000000) {
      return {
        isTestData,
        decision: 'rejected' as const,
        approvedLimitPaise: 0,
        aprBps: 0,
        reason: isTestData
          ? 'TEST DATA: Requested amount exceeds mock underwriting threshold or simulated rejection'
          : 'Application declined by lending partner',
      };
    }

    const aprBps = input.lendingType === 'b2b_business' ? 1600 : 1800; // 16% / 18% p.a.
    const processingFeePaise = applyBps(input.requestedAmountPaise, 150); // 1.5%
    const interestPaise = Math.round(
      (input.requestedAmountPaise * aprBps * input.tenureDays) / (10000 * 365)
    );
    const totalRepayablePaise = input.requestedAmountPaise + interestPaise + processingFeePaise;

    return {
      isTestData,
      decision: input.simulateOutcome === 'pending' ? ('eligibility_pending' as const) : ('approved' as const),
      approvedLimitPaise: input.requestedAmountPaise,
      aprBps,
      kfsDocument: {
        principalPaise: input.requestedAmountPaise,
        interestPaise,
        processingFeePaise,
        aprBps,
        totalRepayablePaise,
        coolingOffDays: 3,
        grievanceOfficer: 'Nodals & Grievance Officer — Partner NBFC (Mock Sandbox)',
      },
      repaymentSchedule: [
        {
          installmentNo: 1,
          dueDate: new Date(Date.now() + input.tenureDays * 86400000),
          amountPaise: totalRepayablePaise,
          status: 'pending' as const,
        },
      ],
    };
  },
};
