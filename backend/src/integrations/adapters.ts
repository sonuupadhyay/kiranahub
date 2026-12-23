import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Types } from 'mongoose';
import { generateRef, signHmac, verifyHmac } from '../utils/crypto.js';
import { applyBps } from '../utils/money.js';
import { notificationService } from '../services/notifications.js';

/**
 * 1. OTP PROVIDER ADAPTER
 * In development (`OTP_MODE=mock`), returns a clearly marked devOtpPreview in API
 * response so local testing works without SMS credentials. Never exposed in production.
 */
export interface OtpDeliveryResult {
  delivered: boolean;
  provider?: string;
  unconfigured?: boolean;
  reason?: string;
  latencyMs?: number;
  devModeHint?: string;
  devOtp?: string;
}

/**
 * 1. OTP PROVIDER ADAPTER
 * In development/mock (`OTP_MODE=mock`), returns a clearly marked devOtpPreview in API
 * response so testing works without SMS credentials. Never exposed when OTP_MODE=live
 * or NODE_ENV=production.
 */
export const otpAdapter = {
  async sendOtp(mobile: string, otpCode: string, purpose: string): Promise<OtpDeliveryResult> {
    const startMs = Date.now();
    const isDevMock = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';
    if (isDevMock) {
      return {
        delivered: true,
        provider: 'dev_mock',
        latencyMs: Date.now() - startMs,
        devModeHint: `[DEV MOCK OTP] ${otpCode} for ${purpose}`,
        devOtp: otpCode,
      };
    }

    if (!env.SMS_PROVIDER_URL) {
      logger.warn(
        { mobileLast4: mobile.slice(-4), purpose, otpMode: env.OTP_MODE },
        'Live OTP delivery skipped: SMS provider URL is not configured'
      );
      return {
        delivered: false,
        provider: 'unconfigured',
        unconfigured: true,
        latencyMs: Date.now() - startMs,
        reason: 'SMS OTP provider is not configured on the server. Use Mobile + Password login or configure SMS credentials.',
      };
    }

    try {
      const resp = await fetch(env.SMS_PROVIDER_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.SMS_PROVIDER_API_KEY ? { Authorization: `Bearer ${env.SMS_PROVIDER_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          mobile,
          otp: otpCode,
          purpose,
          ...(env.SMS_PROVIDER_SENDER_ID ? { senderId: env.SMS_PROVIDER_SENDER_ID } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - startMs;
      if (!resp.ok) {
        logger.error(
          { mobileLast4: mobile.slice(-4), purpose, status: resp.status, latencyMs },
          'SMS OTP provider returned non-2xx response'
        );
        return {
          delivered: false,
          provider: 'sms_webhook',
          latencyMs,
          reason: `SMS provider rejected OTP dispatch (HTTP ${resp.status}). Please retry or sign in with password.`,
        };
      }
      logger.info({ mobileLast4: mobile.slice(-4), purpose, status: resp.status, latencyMs }, 'Live SMS OTP dispatched');
      return { delivered: true, provider: 'sms_webhook', latencyMs };
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      logger.error(
        { mobileLast4: mobile.slice(-4), purpose, isTimeout, latencyMs, errName: err instanceof Error ? err.name : 'UnknownError' },
        'SMS OTP provider request failed'
      );
      return {
        delivered: false,
        provider: 'sms_webhook',
        latencyMs,
        reason: isTimeout
          ? 'SMS provider timed out while sending OTP. Please retry or use password login.'
          : 'Unable to reach SMS OTP provider. Please retry or use password login.',
      };
    }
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
    dedupeKey?: string;
  }) {
    return notificationService.dispatch(params);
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

  async processRefund(params: {
    refundRef: string;
    paymentRef: string;
    gatewayPaymentId?: string;
    amountPaise: number;
    idempotencyKey: string;
    simulateOutcome?: 'successful' | 'failed';
  }): Promise<{
    confirmed: boolean;
    status: 'successful' | 'failed';
    gatewayRefundId: string;
    confirmationSignature?: string;
    failureReason?: string;
  }> {
    const gatewayRefundId = `gw_rfnd_${generateRef('SBX')}`;
    if (params.simulateOutcome === 'failed') {
      return {
        confirmed: false,
        status: 'failed',
        gatewayRefundId,
        failureReason: 'Payment gateway declined refund transaction',
      };
    }
    const payload = `${gatewayRefundId}|${params.refundRef}|${params.amountPaise}|${params.idempotencyKey}`;
    return {
      confirmed: true,
      status: 'successful',
      gatewayRefundId,
      confirmationSignature: signHmac(payload),
    };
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
