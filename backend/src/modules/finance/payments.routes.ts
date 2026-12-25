import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { FinancialLedgerEntry, Payment, Refund } from '../../models/Finance.js';
import { Order } from '../../models/Orders.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef, signHmac } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import { recordVerifiedPaymentJournal } from '../../services/financeAccounting.js';

const router = Router();

router.get(
  '/payments/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payments = await Payment.find({ payerId: req.user!._id })
      .populate('orderId', 'orderNumber orderType totalPaise status')
      .sort({ createdAt: -1 })
      .limit(50);
    return ok(res, payments);
  })
);

/**
 * Server-side payment verification. Never trusts frontend status alone.
 */
router.post(
  '/payments/verify',
  authenticate,
  validate(
    z.object({
      paymentRef: z.string(),
      gatewayOrderId: z.string(),
      gatewayPaymentId: z.string(),
      signature: z.string().optional(),
      sandboxSimulateSuccess: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.body.paymentRef, payerId: req.user!._id });
    if (!payment) throw new AppError(404, 'Payment record not found', 'NOT_FOUND');
    if (payment.status === 'verified') {
      return ok(res, { payment, idempotent: true }, 'Payment already verified');
    }

    // In sandbox mode when client invokes explicit sandbox confirmation, sign server-side test signature
    const sigToCheck =
      payment.isSandbox && req.body.sandboxSimulateSuccess && !req.body.signature
        ? signHmac(`${req.body.gatewayOrderId}|${req.body.gatewayPaymentId}`)
        : req.body.signature || '';

    const isValid = paymentGatewayAdapter.verifyGatewayCallback(
      req.body.gatewayOrderId,
      req.body.gatewayPaymentId,
      sigToCheck
    );
    if (!isValid || req.body.gatewayOrderId !== payment.gatewayOrderId) {
      payment.status = 'failed';
      await payment.save();
      await notificationService.dispatch({
        userId: payment.payerId,
        event: 'PAYMENT_FAILED',
        category: 'payments',
        entityType: 'Order',
        entityId: String(payment.orderId),
        actionUrl: `/orders/${payment.orderId}`,
        title: `Payment Failed (${payment.paymentRef})`,
        titleHi: `भुगतान विफल (${payment.paymentRef})`,
        message: `Online payment verification failed for ₹${(payment.amountPaise / 100).toFixed(2)}. No money was captured.`,
        dedupeKey: `pay_fail_${payment._id}`,
        metadata: { orderId: String(payment.orderId), paymentRef: payment.paymentRef },
      });
      throw new AppError(400, 'Payment signature verification failed', 'PAYMENT_VERIFICATION_FAILED');
    }

    payment.status = 'verified';
    payment.gatewayPaymentId = req.body.gatewayPaymentId;
    payment.webhookVerified = true;
    await payment.save();

    const order = await Order.findByIdAndUpdate(
      payment.orderId,
      { paymentStatus: 'paid', ...( { $push: { statusHistory: { status: 'confirmed', timestamp: new Date(), updatedBy: req.user!._id, note: 'Payment verified' } } } ) },
      { new: true }
    );
    if (order && order.status === 'pending') {
      order.status = 'confirmed';
      await order.save();
    }
    if (order) {
      await evaluateAndRecognizeOrderCommission({
        orderId: order._id,
        eventType: 'payment_captured',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        idempotencyKey: `${String(order._id)}:payment_captured:${payment.paymentRef}`,
      });
    }

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'payment',
      accountId: String(payment.payerId),
      debitPaise: 0,
      creditPaise: payment.amountPaise,
      referenceType: 'Payment',
      referenceId: payment.paymentRef,
      description: `Verified payment ${payment.paymentRef} (${payment.isSandbox ? 'SANDBOX' : 'LIVE'})`,
      isTestData: payment.isSandbox,
    });
    await recordVerifiedPaymentJournal({
      paymentId: payment._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });

    await notificationService.dispatch({
      userId: payment.payerId,
      event: 'PAYMENT_SUCCESS',
      category: 'payments',
      entityType: 'Order',
      entityId: String(payment.orderId),
      actionUrl: `/orders/${payment.orderId}`,
      title: `Payment Verified (${payment.paymentRef})`,
      titleHi: `भुगतान सत्यापित (${payment.paymentRef})`,
      message: `Payment of ₹${(payment.amountPaise / 100).toFixed(2)} confirmed.`,
      dedupeKey: `pay_ok_${payment.paymentRef}`,
      metadata: { orderId: String(payment.orderId), paymentRef: payment.paymentRef, amount: `₹${(payment.amountPaise / 100).toFixed(2)}` },
    });

    await publishDomainEvent({
      eventType: 'PAYMENT_VERIFIED',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      payload: { paymentRef: payment.paymentRef, amountPaise: payment.amountPaise },
      targetRoles: ['super_admin', 'finance_manager'],
      targetUserIds: [String(payment.payerId)],
    });
    await publishDomainEvent({
      eventType: 'checkout:payment_status_changed',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      payload: { paymentRef: payment.paymentRef, orderId: String(payment.orderId), status: 'verified' },
      targetUserIds: [String(payment.payerId)],
    });

    return ok(res, { payment, order }, 'Payment verified server-side');
  })
);

router.get(
  '/payments/:paymentRef/status',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.params.paymentRef, payerId: req.user!._id }).lean();
    if (!payment) throw new AppError(404, 'Payment record not found', 'NOT_FOUND');
    const order = await Order.findById(payment.orderId)
      .select('orderNumber status paymentStatus paymentMode totalPaise')
      .lean();
    return ok(res, { payment, order });
  })
);

router.post(
  '/payments/:paymentRef/retry',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.params.paymentRef, payerId: req.user!._id });
    if (!payment) throw new AppError(404, 'Payment record not found', 'NOT_FOUND');
    if (payment.status === 'verified') {
      return ok(res, { alreadyVerified: true, payment }, 'Payment already verified');
    }
    const order = await Order.findById(payment.orderId).select('orderNumber totalPaise status paymentStatus').lean();
    if (!order || ['cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, 'Order cannot be retried for payment', 'ORDER_NOT_RETRYABLE');
    }
    const gw = await paymentGatewayAdapter.initiateGatewayOrder({
      paymentRef: payment.paymentRef,
      amountPaise: payment.amountPaise,
      orderNumber: order.orderNumber,
    });
    payment.status = 'pending';
    payment.gatewayOrderId = gw.gatewayOrderId;
    await payment.save();
    await publishDomainEvent({
      eventType: 'checkout:payment_status_changed',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      payload: { paymentRef: payment.paymentRef, orderId: String(payment.orderId), status: 'pending' },
      targetUserIds: [String(payment.payerId)],
    });
    return ok(res, {
      orderId: order._id,
      orderNumber: order.orderNumber,
      paymentRef: payment.paymentRef,
      gateway: gw,
    }, 'Payment gateway session re-initiated');
  })
);

router.post(
  '/payments/:paymentRef/fail',
  authenticate,
  validate(z.object({ reason: z.string().max(240).optional(), releaseReservation: z.boolean().optional() }).optional()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const payment = await Payment.findOne({ paymentRef: req.params.paymentRef, payerId: req.user!._id });
    if (!payment) throw new AppError(404, 'Payment record not found', 'NOT_FOUND');
    if (payment.status === 'verified') {
      throw new AppError(409, 'Verified payment cannot be marked failed', 'ALREADY_VERIFIED');
    }
    payment.status = 'failed';
    await payment.save();
    await Order.updateOne({ _id: payment.orderId, paymentStatus: { $ne: 'paid' } }, { $set: { paymentStatus: 'failed' } });
    await notificationAdapter.notify({
      userId: payment.payerId,
      event: 'PAYMENT_FAILED',
      title: `Payment Failed (${payment.paymentRef})`,
      message: req.body?.reason || 'Online payment could not be completed. You can retry safely from Checkout or My Orders.',
    });
    await publishDomainEvent({
      eventType: 'checkout:payment_status_changed',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      payload: { paymentRef: payment.paymentRef, orderId: String(payment.orderId), status: 'failed' },
      targetUserIds: [String(payment.payerId)],
    });
    return ok(res, { payment }, 'Payment marked failed; retry available');
  })
);

/**
 * Signed payment gateway webhook with duplicate event protection
 */
router.post(
  '/payments/webhook',
  asyncHandler(async (req, res) => {
    const signature = String(req.headers['x-gateway-signature'] || '');
    const raw = JSON.stringify(req.body || {});
    if (!paymentGatewayAdapter.verifyWebhookSignature(raw, signature)) {
      throw new AppError(401, 'Invalid webhook signature', 'INVALID_WEBHOOK_SIG');
    }

    const { eventId, gatewayOrderId, gatewayPaymentId, eventType } = req.body;
    const payment = await Payment.findOne({ gatewayOrderId });
    if (!payment) throw new AppError(404, 'Payment not found for gatewayOrderId', 'NOT_FOUND');

    if (payment.processedWebhookEvents.includes(eventId)) {
      return ok(res, { duplicate: true }, 'Duplicate webhook ignored');
    }

    payment.processedWebhookEvents.push(eventId);
    if (eventType === 'payment.captured') {
      payment.status = 'verified';
      payment.gatewayPaymentId = gatewayPaymentId;
      payment.webhookVerified = true;
      await Order.updateOne({ _id: payment.orderId }, { paymentStatus: 'paid' });
      await FinancialLedgerEntry.create({
        entryRef: generateRef('LDG'),
        domain: 'payment',
        accountId: String(payment.payerId),
        debitPaise: 0,
        creditPaise: payment.amountPaise,
        referenceType: 'PaymentWebhook',
        referenceId: eventId,
        description: `Webhook captured payment ${payment.paymentRef}`,
        isTestData: payment.isSandbox,
      });
      await evaluateAndRecognizeOrderCommission({
        orderId: payment.orderId,
        eventType: 'payment_captured',
        idempotencyKey: `${String(payment.orderId)}:payment_captured:${eventId}`,
      });
      await recordVerifiedPaymentJournal({
        paymentId: payment._id,
        actorName: 'Payment Gateway Webhook',
      });
    } else if (eventType === 'payment.failed') {
      payment.status = 'failed';
      await Order.updateOne({ _id: payment.orderId }, { paymentStatus: 'failed' });
      await reverseOrderCommissionForEvent({
        orderId: payment.orderId,
        triggerEvent: 'failed_payment',
        reason: `Gateway webhook payment.failed (${eventId})`,
        idempotencyKey: `rev_failpay_${String(payment._id)}`,
      });
    }
    await payment.save();

    await recordAudit({
      action: 'PAYMENT_WEBHOOK_PROCESSED',
      resourceType: 'Payment',
      resourceId: payment.paymentRef,
      details: { eventId, eventType },
    });
    await publishDomainEvent({
      eventType: 'checkout:payment_status_changed',
      aggregateType: 'Payment',
      aggregateId: String(payment._id),
      payload: { paymentRef: payment.paymentRef, orderId: String(payment.orderId), status: payment.status, eventType },
      targetUserIds: [String(payment.payerId)],
    });

    return ok(res, { processed: true });
  })
);

router.post(
  '/refunds/request',
  authenticate,
  validate(z.object({ orderId: z.string(), reason: z.string().min(5).max(500) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.body.orderId, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const payment = await Payment.findOne({ orderId: order._id, status: 'verified' });
    if (!payment) throw new AppError(400, 'No verified payment found for refund', 'NO_VERIFIED_PAYMENT');

    const existing = await Refund.findOne({ orderId: order._id });
    if (existing) return ok(res, existing, 'Refund request already exists');

    const refund = await Refund.create({
      refundRef: generateRef('RFD'),
      paymentId: payment._id,
      orderId: order._id,
      amountPaise: payment.amountPaise,
      reason: req.body.reason,
      status: 'requested',
    });

    order.status = 'refund_requested';
    order.paymentStatus = 'refund_pending';
    order.statusHistory.push({
      status: 'refund_requested',
      timestamp: new Date(),
      updatedBy: req.user!._id,
      note: req.body.reason,
    });
    await order.save();

    return ok(res, refund, 'Refund requested', 201);
  })
);

export default router;
