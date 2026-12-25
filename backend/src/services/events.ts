import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { EventEmitter } from 'events';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { DomainEventOutbox } from '../models/Enterprise.js';
import { DeliveryPartner, Shop } from '../models/Business.js';
import { Delivery, Order } from '../models/Orders.js';
import { SupportTicket } from '../models/Platform.js';
import { generateRef } from '../utils/crypto.js';
import { RoleName, User } from '../models/User.js';

export type DomainEventType =
  | 'ORDER_CREATED'
  | 'ORDER_CONFIRMED'
  | 'ORDER_ACCEPTED'
  | 'ORDER_REJECTED'
  | 'ORDER_PROCESSING'
  | 'ORDER_PACKED'
  | 'ORDER_DISPATCHED'
  | 'ORDER_DELIVERED'
  | 'ORDER_CANCELLED'
  | 'DELIVERY_ASSIGNED'
  | 'DELIVERY_STATUS_UPDATED'
  | 'PAYMENT_VERIFIED'
  | 'PAYMENT_FAILED'
  | 'REFUND_REQUESTED'
  | 'REFUND_COMPLETED'
  | 'SELLER_APPROVED'
  | 'SELLER_REJECTED'
  | 'SELLER_SUSPENDED'
  | 'CREDIT_GRANTED'
  | 'CREDIT_REPAID'
  | 'RFQ_CREATED'
  | 'QUOTATION_SUBMITTED'
  | 'QUOTATION_ACCEPTED'
  | 'STOCK_UPDATED'
  | 'SETTLEMENT_COMPLETED'
  | 'COMMISSION_UPDATED'
  | 'NOTIFICATION_DISPATCHED'
  | 'CUSTOMER_STATUS_UPDATED'
  | 'CUSTOMER_VERIFIED'
  | 'CUSTOMER_WALLET_UPDATED'
  | 'COMPLAINT_UPDATED'
  | 'RETAILER_STATUS_UPDATED'
  | 'RETAILER_STORE_UPDATED'
  | 'RETAILER_DOC_VERIFIED'
  | 'PAYOUT_UPDATED'
  | 'AGREEMENT_ASSIGNED'
  | 'WHOLESALER_STATUS_UPDATED'
  | 'WHOLESALER_DOC_VERIFIED'
  | 'WHOLESALER_WAREHOUSE_UPDATED'
  | 'ORDER_RETURN_UPDATED'
  | 'ORDER_DISPUTE_UPDATED'
  | 'B2B_ORDER_UPDATED'
  | 'B2B_RETURN_UPDATED'
  | 'B2B_DISPUTE_UPDATED'
  | 'PROMOTION_UPDATED'
  | 'COUPON_REDEEMED'
  | 'FLASH_SALE_UPDATED'
  | 'BANNER_UPDATED'
  | 'REFERRAL_REWARDED'
  | 'LOYALTY_UPDATED'
  | 'PROMO_NOTIFICATION_SENT'
  | 'B2B_PROMOTION_UPDATED'
  | 'B2B_COUPON_REDEEMED'
  | 'B2B_FLASH_SALE_UPDATED'
  | 'B2B_BANNER_UPDATED'
  | 'COMMISSION_ELIGIBILITY_UPDATED'
  | 'COMMISSION_RECOGNIZED'
  | 'COMMISSION_REVERSED'
  | 'COMMISSION_ADJUSTED'
  | 'COMMISSION_RULE_UPDATED'
  | 'FINANCE_JOURNAL_POSTED'
  | 'FINANCE_RECONCILED'
  | 'FINANCE_TAX_UPDATED'
  | 'FINANCE_RECEIVABLE_UPDATED'
  | 'FINANCE_PAYABLE_UPDATED'
  | 'COD_COLLECTION_UPDATED'
  | 'CREDIT_REQUEST_UPDATED'
  | 'CREDIT_LIMIT_UPDATED'
  | 'CREDIT_RESERVATION_UPDATED'
  | 'CREDIT_OVERDUE_ALERT'
  | 'CREDIT_ADJUSTMENT_UPDATED'
  | 'CREDIT_RECONCILED'
  | 'LENDER_APPLICATION_UPDATED'
  | 'LENDER_WEBHOOK_RECEIVED'
  | 'LENDER_ONBOARDING_UPDATED'
  | 'LENDER_API_CONFIG_UPDATED'
  | 'LENDER_CREDENTIAL_ROTATED'
  | 'LENDER_HEALTH_UPDATED'
  | 'LENDER_PRODUCTION_UPDATED'
  | 'LENDER_AGREEMENT_UPDATED'
  | 'REPORT_EXPORT_COMPLETED'
  | 'REPORT_EXPORT_FAILED'
  | 'SCHEDULED_REPORT_EXECUTED'
  | 'RBAC_PERMISSIONS_UPDATED'
  | 'STAFF_STATUS_CHANGED'
  | 'ACCESS_REQUEST_UPDATED'
  | 'RBAC_ROLE_UPDATED'
  | 'CMS_PAGE_PUBLISHED'
  | 'CMS_PAGE_UNPUBLISHED'
  | 'CMS_DRAFT_SAVED'
  | 'CMS_FAQ_PUBLISHED'
  | 'AGREEMENT_CREATED'
  | 'AGREEMENT_ISSUED'
  | 'AGREEMENT_ACCEPTED'
  | 'AGREEMENT_DECLINED'
  | 'AGREEMENT_EXPIRED'
  | 'AGREEMENT_RENEWED'
  | 'AGREEMENT_TERMINATED'
  | 'SUPPORT_TICKET_CREATED'
  | 'SUPPORT_TICKET_ASSIGNED'
  | 'SUPPORT_TICKET_REPLIED'
  | 'SUPPORT_TICKET_ESCALATED'
  | 'SUPPORT_TICKET_RESOLVED'
  | 'SUPPORT_DISPUTE_UPDATED'
  | 'SYSTEM_SETTING_UPDATED'
  | 'PRODUCT_APPROVED'
  | 'PRODUCT_REJECTED'
  | 'WHOLESALER_PRODUCT_CREATED'
  | 'WHOLESALER_PRODUCT_UPDATED'
  | 'WHOLESALER_PRODUCT_SUBMITTED'
  | 'LOW_STOCK_DETECTED'
  | 'PRODUCT_OUT_OF_STOCK'
  | 'PRODUCT_EXPIRY_ALERT'
  | 'WHOLESALE_PRICE_CREATED'
  | 'WHOLESALE_PRICE_UPDATED'
  | 'QUANTITY_SLAB_UPDATED'
  | 'RETAILER_PRICE_UPDATED'
  | 'CONTRACT_PRICE_ACTIVATED'
  | 'CONTRACT_PRICE_EXPIRED'
  | 'PROMOTION_PRICE_ACTIVATED'
  | 'PROMOTION_PRICE_EXPIRED'
  | 'BULK_DISCOUNT_UPDATED'
  | 'SCHEDULED_PRICE_ACTIVATED'
  | 'SCHEDULED_PRICE_EXPIRED'
  | 'PAYMENT_REVERSED'
  | 'WHOLESALER_SECURITY_UPDATED'
  | 'SESSION_REVOKED'
  | 'SECURITY_ALERT'
  | 'inventory_stock_added'
  | 'inventory_stock_adjusted'
  | 'inventory_stock_in'
  | 'inventory_stock_out'
  | 'inventory_batch_created'
  | 'inventory_batch_updated'
  | 'inventory_expiry_alert'
  | 'inventory_low_stock'
  | 'inventory_out_of_stock'
  | 'inventory_transfer_requested'
  | 'inventory_transfer_approved'
  | 'inventory_transfer_dispatched'
  | 'inventory_transfer_received'
  | 'inventory_transfer_completed'
  | 'inventory_ledger_created'
  | 'retailer_connection_requested'
  | 'retailer_request_approved'
  | 'retailer_request_rejected'
  | 'retailer_activated'
  | 'retailer_deactivated'
  | 'retailer_blocked'
  | 'retailer_unblocked'
  | 'retailer_price_list_assigned'
  | 'retailer_credit_limit_updated'
  | 'retailer_credit_enabled'
  | 'retailer_credit_disabled'
  | 'retailer_order_created'
  | 'retailer_payment_received'
  | 'retailer_credit_repaid'
  | 'b2b_order.created'
  | 'b2b_order.accepted'
  | 'b2b_order.rejected'
  | 'b2b_order.change_proposed'
  | 'b2b_order.change_confirmed'
  | 'b2b_order.processing_started'
  | 'b2b_order.packed'
  | 'b2b_order.ready_for_dispatch'
  | 'b2b_order.dispatched'
  | 'b2b_order.tracking_updated'
  | 'b2b_order.delivered'
  | 'b2b_order.partially_delivered'
  | 'b2b_order.discrepancy_reported'
  | 'b2b_order.return_requested'
  | 'b2b_order.return_updated'
  | 'b2b_order.payment_updated'
  | 'b2b_order.closed'
  | 'credit.request.created'
  | 'credit.request.updated'
  | 'credit.request.approved'
  | 'credit.request.rejected'
  | 'credit.account.created'
  | 'credit.account.updated'
  | 'credit.limit.updated'
  | 'credit.sale.created'
  | 'credit.repayment.submitted'
  | 'credit.repayment.verified'
  | 'credit.repayment.rejected'
  | 'credit.outstanding.updated'
  | 'credit.overdue.detected'
  | 'credit.adjustment.created'
  | 'credit.adjustment.approved'
  | 'credit.statement.generated'
  | 'credit.facility.disabled'
  | 'invoice.created'
  | 'invoice.issued'
  | 'invoice.updated'
  | 'invoice.sent'
  | 'invoice.payment_updated'
  | 'invoice.overdue'
  | 'invoice.cancelled'
  | 'proforma.created'
  | 'challan.generated'
  | 'credit_note.created'
  | 'credit_note.approved'
  | 'debit_note.created'
  | 'delivery.created'
  | 'delivery.assigned'
  | 'delivery.assignment_updated'
  | 'delivery.ready_for_dispatch'
  | 'delivery.dispatched'
  | 'delivery.tracking_updated'
  | 'delivery.in_transit'
  | 'delivery.out_for_delivery'
  | 'delivery.delivered'
  | 'delivery.partially_delivered'
  | 'delivery.failed'
  | 'delivery.rescheduled'
  | 'delivery.proof_uploaded'
  | 'delivery.confirmation_received'
  | 'finance.transaction.created'
  | 'finance.transaction.updated'
  | 'finance.payment.received'
  | 'finance.payment.failed'
  | 'finance.commission.calculated'
  | 'finance.tax.calculated'
  | 'finance.settlement.calculated'
  | 'finance.settlement.approved'
  | 'finance.settlement.processing'
  | 'finance.settlement.completed'
  | 'finance.settlement.failed'
  | 'finance.refund.requested'
  | 'finance.refund.completed'
  | 'finance.payout.initiated'
  | 'finance.payout.completed'
  | 'finance.payout.failed'
  | 'finance.bank_account.updated'
  | 'finance.bank_account.verified'
  | 'promotion.created'
  | 'promotion.updated'
  | 'promotion.activated'
  | 'promotion.paused'
  | 'promotion.expired'
  | 'promotion.scheduled'
  | 'promotion.retailer_assigned'
  | 'promotion.coupon_redeemed'
  | 'promotion.redemption_reversed'
  | 'promotion.usage_limit_reached'
  | 'promotion.stock_limit_reached'
  | 'reports.sales.updated'
  | 'reports.order.updated'
  | 'reports.inventory.updated'
  | 'reports.credit.updated'
  | 'reports.outstanding.updated'
  | 'reports.collection.updated'
  | 'reports.commission.updated'
  | 'reports.settlement.updated'
  | 'reports.gst.updated'
  | 'reports.export.completed'
  | 'reports.export.failed'
  | 'settings.company_profile.updated'
  | 'settings.document.uploaded'
  | 'settings.document.verified'
  | 'settings.bank_account.updated'
  | 'settings.bank_account.verified'
  | 'settings.warehouse.updated'
  | 'settings.serviceability.updated'
  | 'settings.delivery.updated'
  | 'settings.notification.updated'
  | 'settings.legal_agreement.updated'
  | 'settings.legal_agreement.accepted'
  | 'settings.support_ticket.created'
  | 'settings.support_ticket.updated'
  | 'settings.security.updated'
  | 'settings.session.revoked'
  | 'HOMEPAGE_UPDATED'
  | 'HOMEPAGE_PREVIEW_UPDATED'
  | 'CART_UPDATED'
  | 'PRODUCT_PRICE_UPDATED'
  | 'checkout:address_changed'
  | 'checkout:retailer_validated'
  | 'checkout:slot_updated'
  | 'checkout:slot_unavailable'
  | 'checkout:coupon_updated'
  | 'checkout:payment_status_changed'
  | 'checkout:price_changed'
  | 'checkout:stock_changed'
  | 'checkout:validation_required'
  | 'checkout:order_confirmed'
  | 'credit:request_created'
  | 'credit:request_approved'
  | 'credit:request_rejected'
  | 'credit:request_updated'
  | 'credit:facility_activated'
  | 'credit:facility_suspended'
  | 'credit:limit_updated'
  | 'credit:purchase_created'
  | 'credit:balance_updated'
  | 'credit:repayment_received'
  | 'credit:repayment_failed'
  | 'credit:due_date_updated'
  | 'credit:overdue_updated'
  | 'lender:products_updated'
  | 'lender:application_created'
  | 'lender:application_submitted'
  | 'lender:kyc_status_updated'
  | 'lender:application_status_updated'
  | 'lender:application_approved'
  | 'lender:application_rejected'
  | 'lender:facility_activated'
  | 'lender:credit_limit_updated'
  | 'lender:utilization_updated'
  | 'lender:repayment_updated'
  | 'lender:refund_updated'
  | 'customer:profile_updated'
  | 'customer:address_updated'
  | 'order:status_updated'
  | 'order:tracking_updated'
  | 'order:cancelled'
  | 'order:delivered'
  | 'order:refund_updated'
  | 'credit:repayment_updated'
  | 'lender:facility_updated'
  | 'wallet:balance_updated'
  | 'wallet:transaction_created'
  | 'wishlist:updated'
  | 'offer:updated'
  | 'loyalty:points_updated'
  | 'support:ticket_updated'
  | 'notification:created';

interface AuthedSocket {
  ws: WebSocket;
  userId: string;
  roles: RoleName[];
  subscribedOrderIds: Set<string>;
  subscribedTicketIds: Set<string>;
}

const clients = new Set<AuthedSocket>();
export const internalEventBus = new EventEmitter();

export function attachWebSocketServer(server: http.Server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('error', (err: NodeJS.ErrnoException) => {
    // EADDRINUSE / HTTP listen errors are handled directly by the HTTP server in server.ts
    if (err?.code === 'EADDRINUSE') return;
    logger.warn({ err }, 'WebSocket server transient socket error');
  });

  wss.on('connection', async (ws, req) => {
    ws.on('error', () => {
      // Prevent uncaught socket errors when clients abort during HMR or navigation
    });
    try {
      const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const token = url.searchParams.get('token') || '';
      if (!token) {
        ws.close(4001, 'Authentication token required');
        return;
      }
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as { sub: string; roles: RoleName[] };
      const user = await User.findById(decoded.sub).select('roles status').lean();
      if (!user || user.status !== 'active') {
        ws.close(4003, 'Account inactive');
        return;
      }

      const client: AuthedSocket = {
        ws,
        userId: String(user._id),
        roles: user.roles,
        subscribedOrderIds: new Set<string>(),
        subscribedTicketIds: new Set<string>(),
      };
      clients.add(client);
      ws.send(JSON.stringify({ eventType: 'CONNECTED', type: 'CONNECTED', userId: client.userId, timestamp: new Date().toISOString() }));

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(String(raw || '{}')) as { action?: string; orderId?: string; ticketId?: string };
          if (msg.action === 'subscribe_order' && msg.orderId) {
            const ord = await Order.findById(msg.orderId).select('buyerId sellerId').lean();
            let authorized = Boolean(
              ord &&
                (String(ord.buyerId) === client.userId ||
                  client.roles.some((r) => ['super_admin', 'admin', 'operations_manager'].includes(r)))
            );
            if (!authorized && ord) {
              const ownedShop = await Shop.findOne({ _id: ord.sellerId, ownerId: client.userId }).select('_id').lean();
              if (ownedShop) authorized = true;
            }
            if (!authorized && ord) {
              const dp = await DeliveryPartner.findOne({ userId: client.userId }).select('_id').lean();
              if (dp && (await Delivery.exists({ orderId: ord._id, deliveryPartnerId: dp._id }))) {
                authorized = true;
              }
            }
            if (!authorized) {
              ws.send(JSON.stringify({ type: 'SUBSCRIPTION_DENIED', scope: 'order', id: msg.orderId }));
              return;
            }
            client.subscribedOrderIds.add(String(msg.orderId));
            ws.send(JSON.stringify({ type: 'SUBSCRIBED', scope: 'order', id: String(msg.orderId) }));
          } else if (msg.action === 'subscribe_ticket' && msg.ticketId) {
            const tkt = await SupportTicket.findById(msg.ticketId).select('userId').lean();
            const authorized = Boolean(
              tkt &&
                (String(tkt.userId) === client.userId ||
                  client.roles.some((r) => ['super_admin', 'admin', 'customer_support'].includes(r)))
            );
            if (!authorized) {
              ws.send(JSON.stringify({ type: 'SUBSCRIPTION_DENIED', scope: 'ticket', id: msg.ticketId }));
              return;
            }
            client.subscribedTicketIds.add(String(msg.ticketId));
            ws.send(JSON.stringify({ type: 'SUBSCRIBED', scope: 'ticket', id: String(msg.ticketId) }));
          } else if (msg.action === 'subscribe_notifications') {
            ws.send(JSON.stringify({ type: 'SUBSCRIBED', scope: 'notifications', id: client.userId }));
          }
        } catch {
          // ignore malformed client messages
        }
      });

      ws.on('close', () => {
        clients.delete(client);
      });
    } catch {
      ws.close(4001, 'Invalid token');
    }
  });

  logger.info('WebSocket real-time event server attached at /ws');
  return wss;
}

function isAuthorizedRecipient(client: AuthedSocket, targetUserIds: string[], targetRoles: string[]): boolean {
  if (client.roles.includes('super_admin')) return true;
  if (targetUserIds.includes(client.userId)) return true;
  if (targetRoles.some((r) => client.roles.includes(r as RoleName))) return true;
  return false;
}

export async function publishDomainEvent(params: {
  eventType: DomainEventType;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  targetRoles?: string[];
  targetUserIds?: string[];
}) {
  const eventId = generateRef('EVT');
  const targetRoles = params.targetRoles || ['super_admin'];
  const targetUserIds = (params.targetUserIds || []).map(String);

  let outbox;
  try {
    outbox = await DomainEventOutbox.create({
      eventId,
      eventType: params.eventType,
      aggregateType: params.aggregateType,
      aggregateId: String(params.aggregateId),
      payload: params.payload || {},
      targetRoles,
      targetUserIds,
      status: 'pending',
      attempts: 0,
    });
  } catch (err) {
    logger.warn({ err, eventType: params.eventType }, 'Outbox write skipped');
    return;
  }

  const envelope = JSON.stringify({
    eventId,
    eventType: params.eventType,
    aggregateType: params.aggregateType,
    aggregateId: String(params.aggregateId),
    payload: params.payload || {},
    timestamp: new Date().toISOString(),
  });

  try {
    let delivered = 0;
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && isAuthorizedRecipient(c, targetUserIds, targetRoles)) {
        c.ws.send(envelope);
        delivered++;
      }
    }
    internalEventBus.emit(params.eventType, { eventId, ...params });
    outbox.status = 'dispatched';
    outbox.attempts += 1;
    outbox.dispatchedAt = new Date();
    await outbox.save();
    logger.debug({ eventId, eventType: params.eventType, delivered }, 'Domain event dispatched');
  } catch (err) {
    outbox.attempts += 1;
    outbox.lastError = (err as Error)?.message;
    outbox.status = outbox.attempts >= 3 ? 'dead_letter' : 'pending';
    await outbox.save();
  }
}

export function getConnectedSocketCount(): number {
  return clients.size;
}
