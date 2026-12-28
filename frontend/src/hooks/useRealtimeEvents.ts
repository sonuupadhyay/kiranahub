import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '../store/useAppStore';

export interface RealtimeDomainEvent {
  eventId?: string;
  eventType: string;
  aggregateType?: string;
  aggregateId?: string;
  payload?: Record<string, unknown>;
  createdAt?: string;
}

const EVENT_QUERY_PREFIXES: Record<string, string[]> = {
  ORDER_CREATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'ws-', 'customer-', 'business-', 'buyer-', 'delivery-', 'analytics-', 'my-orders', 'my-orders-track'],
  ORDER_CONFIRMED: ['admin-', 'customer-', 'shopkeeper-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_ACCEPTED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_REJECTED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_PROCESSING: ['admin-', 'customer-', 'shopkeeper-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_PACKED: ['admin-', 'customer-', 'shopkeeper-', 'delivery-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_DISPATCHED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_DELIVERED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_CANCELLED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  DELIVERY_ASSIGNED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  DELIVERY_STATUS_UPDATED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_RETURN_UPDATED: ['admin-', 'customer-', 'shopkeeper-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_DISPUTE_UPDATED: ['admin-', 'customer-', 'shopkeeper-', 'analytics-', 'order-track-detail', 'my-orders'],
  B2B_ORDER_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'delivery-', 'analytics-'],
  B2B_RETURN_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  B2B_DISPUTE_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  PROMOTION_UPDATED: ['admin-promo-', 'customer-eligible-promos', 'homepage-feed', 'public-coupons', 'cart'],
  COUPON_REDEEMED: ['admin-promo-', 'customer-eligible-promos', 'public-coupons', 'cart'],
  FLASH_SALE_UPDATED: ['admin-promo-', 'customer-eligible-promos', 'homepage-feed', 'cart'],
  BANNER_UPDATED: ['admin-promo-', 'customer-eligible-promos', 'homepage-feed'],
  HOMEPAGE_UPDATED: ['homepage-feed', 'admin-homepage-'],
  HOMEPAGE_PREVIEW_UPDATED: ['admin-homepage-'],
  REFERRAL_REWARDED: ['admin-promo-', 'my-rewards', 'my-wallet'],
  LOYALTY_UPDATED: ['admin-promo-', 'my-rewards', 'cart'],
  PROMO_NOTIFICATION_SENT: ['admin-promo-', 'notifications'],
  B2B_PROMOTION_UPDATED: ['admin-b2b-promo', 'b2b-eligible-promos', 'b2b-cart', 'b2b-', 'ws-'],
  B2B_COUPON_REDEEMED: ['admin-b2b-promo', 'b2b-eligible-promos', 'b2b-cart'],
  B2B_FLASH_SALE_UPDATED: ['admin-b2b-promo', 'b2b-eligible-promos', 'b2b-cart', 'b2b-'],
  B2B_BANNER_UPDATED: ['admin-b2b-promo', 'b2b-eligible-promos', 'b2b-', 'ws-'],
  PAYMENT_VERIFIED: ['admin-', 'admin-rep', 'customer-', 'business-', 'buyer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'analytics-'],
  REFUND_COMPLETED: ['admin-', 'admin-rep', 'customer-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'analytics-'],
  SELLER_APPROVED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'b2b-', 'verifications', 'ws-'],
  SELLER_REJECTED: ['admin-', 'verifications', 'ws-'],
  SELLER_SUSPENDED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'b2b-', 'cart', 'ws-'],
  RETAILER_STATUS_UPDATED: ['admin-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'shopkeeper-shop', 'marketplace-products', 'homepage-feed', 'cart'],
  RETAILER_STORE_UPDATED: ['admin-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'shopkeeper-shop', 'marketplace-products', 'homepage-feed', 'cart'],
  CREDIT_GRANTED: ['admin-', 'customer-', 'shopkeeper-', 'khata', 'supplier-credit', 'buyer-', 'ws-'],
  CREDIT_REPAID: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'khata', 'supplier-credit', 'buyer-'],
  RFQ_CREATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'rfqs'],
  QUOTATION_SUBMITTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  QUOTATION_ACCEPTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  SETTLEMENT_COMPLETED: ['admin-', 'admin-comm', 'admin-rep', 'shopkeeper-', 'wholesaler-', 'ws-', 'analytics-'],
  COMMISSION_UPDATED: ['admin-', 'admin-comm', 'admin-rep', 'commissions', 'ws-', 'analytics-'],
  COMMISSION_ELIGIBILITY_UPDATED: ['admin-comm', 'admin-rep', 'admin-', 'ws-'],
  COMMISSION_RECOGNIZED: ['admin-comm', 'admin-rep', 'admin-', 'ws-'],
  COMMISSION_REVERSED: ['admin-comm', 'admin-rep', 'admin-', 'ws-'],
  COMMISSION_ADJUSTED: ['admin-comm', 'admin-', 'ws-'],
  COMMISSION_RULE_UPDATED: ['admin-comm'],
  FINANCE_JOURNAL_POSTED: ['admin-fin', 'admin-'],
  FINANCE_RECONCILED: ['admin-fin', 'admin-', 'ws-'],
  FINANCE_TAX_UPDATED: ['admin-fin', 'admin-'],
  FINANCE_RECEIVABLE_UPDATED: ['admin-fin', 'admin-'],
  FINANCE_PAYABLE_UPDATED: ['admin-fin', 'admin-'],
  COD_COLLECTION_UPDATED: ['admin-fin', 'admin-'],
  PAYOUT_UPDATED: ['admin-fin', 'admin-', 'ws-'],
  CREDIT_REQUEST_UPDATED: ['admin-cred', 'admin-', 'ws-'],
  CREDIT_LIMIT_UPDATED: ['admin-cred', 'admin-', 'ws-'],
  CREDIT_RESERVATION_UPDATED: ['admin-cred', 'admin-', 'ws-'],
  CREDIT_OVERDUE_ALERT: ['admin-cred', 'admin-', 'ws-'],
  CREDIT_ADJUSTMENT_UPDATED: ['admin-cred', 'admin-'],
  CREDIT_RECONCILED: ['admin-cred', 'admin-'],
  LENDER_APPLICATION_UPDATED: ['admin-cred', 'admin-'],
  LENDER_WEBHOOK_RECEIVED: ['admin-cred', 'admin-lnd', 'admin-'],
  LENDER_ONBOARDING_UPDATED: ['admin-lnd', 'admin-'],
  LENDER_API_CONFIG_UPDATED: ['admin-lnd', 'admin-'],
  LENDER_CREDENTIAL_ROTATED: ['admin-lnd', 'admin-'],
  LENDER_HEALTH_UPDATED: ['admin-lnd', 'admin-', 'lender-credit'],
  LENDER_PRODUCTION_UPDATED: ['admin-lnd', 'admin-', 'lender-credit'],
  LENDER_AGREEMENT_UPDATED: ['admin-lnd', 'admin-'],
  'lender:products_updated': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd'],
  'lender:application_created': ['lender-credit', 'my-lender', 'admin-lnd', 'admin-cred'],
  'lender:application_submitted': ['lender-credit', 'my-lender', 'admin-lnd', 'admin-cred'],
  'lender:kyc_status_updated': ['lender-credit', 'my-lender', 'admin-lnd'],
  'lender:application_status_updated': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd', 'admin-cred'],
  'lender:application_approved': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd', 'admin-cred'],
  'lender:application_rejected': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd', 'admin-cred'],
  'lender:facility_activated': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd', 'admin-cred'],
  'lender:credit_limit_updated': ['lender-credit', 'my-lender', 'checkout-session', 'admin-lnd', 'admin-cred'],
  'lender:utilization_updated': ['lender-credit', 'my-lender', 'checkout-session', 'customer-orders', 'admin-lnd', 'admin-cred'],
  'lender:repayment_updated': ['lender-credit', 'my-lender', 'admin-lnd', 'admin-cred', 'customer-overview'],
  'lender:refund_updated': ['lender-credit', 'my-lender', 'customer-orders', 'my-orders', 'admin-lnd', 'admin-cred', 'customer-overview'],
  'customer:profile_updated': ['customer-overview', 'auth-sessions'],
  'customer:address_updated': ['addresses', 'checkout-session', 'customer-overview'],
  'order:status_updated': ['my-orders', 'my-orders-track', 'order-track-detail', 'customer-overview', 'customer-orders', 'shopkeeper-'],
  'order:tracking_updated': ['my-orders', 'my-orders-track', 'order-track-detail', 'customer-overview', 'delivery-'],
  'order:cancelled': ['my-orders', 'my-orders-track', 'order-track-detail', 'customer-overview', 'my-wallet'],
  'order:delivered': ['my-orders', 'my-orders-track', 'order-track-detail', 'customer-overview', 'my-rewards'],
  'order:refund_updated': ['my-orders', 'my-orders-track', 'order-track-detail', 'my-wallet', 'customer-overview'],
  'credit:repayment_updated': ['my-khata', 'customer-overview'],
  'lender:facility_updated': ['lender-credit', 'my-lender', 'customer-overview', 'checkout-session'],
  'wallet:balance_updated': ['my-wallet', 'customer-overview'],
  'wallet:transaction_created': ['my-wallet', 'customer-overview'],
  'wishlist:updated': ['wishlist', 'customer-overview'],
  'offer:updated': ['public-coupons', 'my-rewards', 'customer-overview'],
  'loyalty:points_updated': ['my-rewards', 'customer-overview'],
  'support:ticket_updated': ['support-tickets', 'support-ticket-detail', 'support-ticket-history', 'portal-my-disputes', 'customer-overview'],
  'notification:created': ['notifications', 'notifications-unread', 'notif-center', 'customer-overview'],
  REPORT_EXPORT_COMPLETED: ['admin-rep', 'admin-rep-sidebar-counts'],
  REPORT_EXPORT_FAILED: ['admin-rep', 'admin-rep-sidebar-counts'],
  SCHEDULED_REPORT_EXECUTED: ['admin-rep', 'admin-rep-sidebar-counts'],
  RBAC_PERMISSIONS_UPDATED: ['admin-rbac', 'admin-rbac-sidebar-counts', 'admin-'],
  STAFF_STATUS_CHANGED: ['admin-rbac', 'admin-rbac-sidebar-counts'],
  ACCESS_REQUEST_UPDATED: ['admin-rbac', 'admin-rbac-sidebar-counts'],
  RBAC_ROLE_UPDATED: ['admin-rbac', 'admin-rbac-sidebar-counts'],
  CMS_PAGE_PUBLISHED: ['admin-cms', 'admin-cms-sidebar-counts', 'cms-page'],
  CMS_PAGE_UNPUBLISHED: ['admin-cms', 'admin-cms-sidebar-counts', 'cms-page'],
  CMS_DRAFT_SAVED: ['admin-cms', 'admin-cms-sidebar-counts'],
  CMS_FAQ_PUBLISHED: ['admin-cms', 'admin-cms-sidebar-counts', 'faqs'],
  AGREEMENT_CREATED: ['admin-legal', 'admin-legal-sidebar-counts'],
  AGREEMENT_ISSUED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  AGREEMENT_ACCEPTED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  AGREEMENT_DECLINED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  AGREEMENT_EXPIRED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  AGREEMENT_RENEWED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  AGREEMENT_TERMINATED: ['admin-legal', 'admin-legal-sidebar-counts', 'my-assigned-agreements'],
  SUPPORT_TICKET_CREATED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'support-tickets', 'ws-support'],
  SUPPORT_TICKET_ASSIGNED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'support-tickets'],
  SUPPORT_TICKET_REPLIED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'support-tickets', 'ws-support'],
  SUPPORT_TICKET_ESCALATED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'support-tickets'],
  SUPPORT_TICKET_RESOLVED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'support-tickets', 'ws-support'],
  SUPPORT_DISPUTE_UPDATED: ['admin-support-mgmt', 'admin-sup-sidebar-counts', 'portal-my-disputes'],
  SYSTEM_SETTING_UPDATED: ['admin-sys-settings', 'admin-settings'],
  NOTIFICATION_DISPATCHED: ['notifications', 'notifications-unread', 'notif-center', 'admin-notif', 'ws-notifications'],
  USER_REGISTERED: ['admin-', 'analytics-'],
  PRODUCT_MODERATED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'products', 'ws-', 'ws-live-dashboard', 'ws-products'],
  PRODUCT_APPROVED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'products', 'ws-', 'ws-live-dashboard', 'ws-products', 'ws-notifications'],
  PRODUCT_REJECTED: ['admin-', 'ws-', 'ws-live-dashboard', 'ws-products', 'ws-notifications'],
  WHOLESALER_PRODUCT_CREATED: ['ws-', 'ws-live-dashboard', 'ws-products', 'admin-'],
  WHOLESALER_PRODUCT_UPDATED: ['ws-', 'ws-live-dashboard', 'ws-products', 'b2b-', 'admin-'],
  WHOLESALER_PRODUCT_SUBMITTED: ['ws-', 'ws-products', 'admin-', 'ws-notifications'],
  LOW_STOCK_DETECTED: ['ws-', 'ws-live-dashboard', 'ws-products', 'ws-notifications'],
  PRODUCT_OUT_OF_STOCK: ['ws-', 'ws-live-dashboard', 'ws-products', 'b2b-', 'ws-notifications'],
  PRODUCT_EXPIRY_ALERT: ['ws-', 'ws-products', 'ws-notifications'],
  WHOLESALE_PRICE_CREATED: ['ws-pricing', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'ws-'],
  WHOLESALE_PRICE_UPDATED: ['ws-pricing', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'ws-'],
  QUANTITY_SLAB_UPDATED: ['ws-pricing', 'ws-products', 'b2b-', 'cart', 'ws-'],
  RETAILER_PRICE_UPDATED: ['ws-pricing', 'b2b-', 'cart', 'ws-notifications', 'ws-'],
  CONTRACT_PRICE_ACTIVATED: ['ws-pricing', 'b2b-', 'cart', 'ws-notifications', 'ws-'],
  CONTRACT_PRICE_EXPIRED: ['ws-pricing', 'b2b-', 'cart', 'ws-notifications', 'ws-'],
  PROMOTION_PRICE_ACTIVATED: ['ws-pricing', 'b2b-', 'cart', 'ws-notifications', 'ws-'],
  PROMOTION_PRICE_EXPIRED: ['ws-pricing', 'b2b-', 'cart', 'ws-'],
  BULK_DISCOUNT_UPDATED: ['ws-pricing', 'b2b-', 'cart', 'ws-'],
  SCHEDULED_PRICE_ACTIVATED: ['ws-pricing', 'b2b-', 'cart', 'ws-'],
  SCHEDULED_PRICE_EXPIRED: ['ws-pricing', 'b2b-', 'cart', 'ws-'],
  STOCK_UPDATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'ws-', 'ws-inventory', 'ws-products', 'ws-live-dashboard', 'marketplace', 'home-', 'homepage-feed', 'products', 'b2b-', 'cart'],
  inventory_stock_added: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'admin-', 'ws-'],
  inventory_stock_adjusted: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'admin-', 'ws-'],
  inventory_stock_in: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'admin-', 'ws-'],
  inventory_stock_out: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'admin-', 'ws-'],
  inventory_batch_created: ['ws-inventory', 'ws-products', 'ws-'],
  inventory_batch_updated: ['ws-inventory', 'ws-products', 'ws-'],
  inventory_expiry_alert: ['ws-inventory', 'ws-products', 'ws-notifications', 'ws-'],
  inventory_low_stock: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'ws-notifications', 'ws-'],
  inventory_out_of_stock: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'ws-notifications', 'ws-'],
  inventory_transfer_requested: ['ws-inventory', 'ws-'],
  inventory_transfer_approved: ['ws-inventory', 'ws-'],
  inventory_transfer_dispatched: ['ws-inventory', 'ws-'],
  inventory_transfer_received: ['ws-inventory', 'ws-'],
  inventory_transfer_completed: ['ws-inventory', 'ws-live-dashboard', 'ws-'],
  inventory_ledger_created: ['ws-inventory', 'admin-', 'ws-'],
  retailer_connection_requested: ['ws-retailers', 'ws-erp-retailers', 'ws-live-dashboard', 'ws-notifications', 'ws-'],
  retailer_request_approved: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'ws-notifications', 'ws-'],
  retailer_request_rejected: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'ws-notifications', 'ws-'],
  retailer_activated: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'ws-'],
  retailer_deactivated: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'ws-'],
  retailer_blocked: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'cart', 'ws-'],
  retailer_unblocked: ['ws-retailers', 'ws-erp-retailers', 'b2b-', 'ws-'],
  retailer_price_list_assigned: ['ws-retailers', 'ws-pricing', 'b2b-', 'cart', 'ws-notifications', 'ws-'],
  retailer_credit_limit_updated: ['ws-retailers', 'supplier-credit', 'ws-notifications', 'ws-'],
  retailer_credit_enabled: ['ws-retailers', 'supplier-credit', 'ws-notifications', 'ws-'],
  retailer_credit_disabled: ['ws-retailers', 'supplier-credit', 'ws-notifications', 'ws-'],
  retailer_order_created: ['ws-retailers', 'ws-live-dashboard', 'ws-b2b-orders', 'ws-orders', 'ws-'],
  retailer_payment_received: ['ws-retailers', 'ws-b2b-orders', 'ws-live-dashboard', 'ws-'],
  retailer_credit_repaid: ['ws-retailers', 'supplier-credit', 'ws-b2b-orders', 'ws-live-dashboard', 'ws-'],
  'b2b_order.created': ['ws-b2b-orders', 'ws-orders', 'ws-erp-orders', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-notifications', 'ws-'],
  'b2b_order.accepted': ['ws-b2b-orders', 'ws-orders', 'ws-erp-orders', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'b2b_order.rejected': ['ws-b2b-orders', 'ws-orders', 'ws-erp-orders', 'ws-inventory', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'b2b_order.change_proposed': ['ws-b2b-orders', 'ws-orders', 'b2b-', 'ws-notifications', 'ws-'],
  'b2b_order.change_confirmed': ['ws-b2b-orders', 'ws-orders', 'ws-inventory', 'b2b-', 'admin-', 'ws-'],
  'b2b_order.processing_started': ['ws-b2b-orders', 'ws-orders', 'ws-inventory', 'b2b-', 'ws-'],
  'b2b_order.packed': ['ws-b2b-orders', 'ws-orders', 'b2b-', 'delivery-', 'ws-'],
  'b2b_order.ready_for_dispatch': ['ws-b2b-orders', 'ws-orders', 'b2b-', 'delivery-', 'ws-'],
  'b2b_order.dispatched': ['ws-b2b-orders', 'ws-orders', 'ws-live-dashboard', 'b2b-', 'delivery-', 'admin-', 'ws-'],
  'b2b_order.tracking_updated': ['ws-b2b-orders', 'ws-orders', 'b2b-', 'delivery-', 'ws-'],
  'b2b_order.delivered': ['ws-b2b-orders', 'ws-orders', 'ws-inventory', 'ws-live-dashboard', 'supplier-credit', 'b2b-', 'delivery-', 'admin-', 'ws-'],
  'b2b_order.partially_delivered': ['ws-b2b-orders', 'ws-orders', 'ws-inventory', 'ws-live-dashboard', 'b2b-', 'delivery-', 'admin-', 'ws-'],
  'b2b_order.discrepancy_reported': ['ws-b2b-orders', 'ws-orders', 'b2b-', 'admin-', 'ws-notifications', 'ws-'],
  'b2b_order.return_requested': ['ws-b2b-orders', 'ws-orders', 'ws-returns', 'b2b-', 'admin-', 'ws-notifications', 'ws-'],
  'b2b_order.return_updated': ['ws-b2b-orders', 'ws-orders', 'ws-returns', 'ws-inventory', 'supplier-credit', 'b2b-', 'admin-', 'ws-'],
  'b2b_order.payment_updated': ['ws-b2b-orders', 'ws-orders', 'ws-live-dashboard', 'supplier-credit', 'b2b-', 'admin-', 'ws-'],
  'b2b_order.closed': ['ws-b2b-orders', 'ws-orders', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.request.created': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-notifications', 'ws-'],
  'credit.request.updated': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'b2b-', 'admin-', 'ws-'],
  'credit.request.approved': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.request.rejected': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'b2b-', 'admin-', 'ws-'],
  'credit.account.created': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-'],
  'credit.account.updated': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-'],
  'credit.limit.updated': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-live-dashboard', 'b2b-', 'ws-'],
  'credit.sale.created': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.repayment.submitted': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-notifications', 'ws-'],
  'credit.repayment.verified': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.repayment.rejected': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'b2b-', 'ws-notifications', 'ws-'],
  'credit.outstanding.updated': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.overdue.detected': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-notifications', 'admin-', 'ws-'],
  'credit.adjustment.created': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'admin-', 'ws-'],
  'credit.adjustment.approved': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'credit.statement.generated': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'b2b-', 'ws-'],
  'credit.facility.disabled': ['ws-credit', 'ws-erp-credit', 'supplier-credit', 'ws-retailers', 'b2b-', 'admin-', 'ws-'],
  'invoice.created': ['ws-invoices', 'ws-erp-invoices', 'ws-b2b-orders', 'b2b-', 'admin-', 'ws-'],
  'invoice.issued': ['ws-invoices', 'ws-erp-invoices', 'ws-b2b-orders', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'invoice.updated': ['ws-invoices', 'ws-erp-invoices', 'b2b-', 'ws-'],
  'invoice.sent': ['ws-invoices', 'ws-erp-invoices', 'b2b-', 'ws-notifications', 'ws-'],
  'invoice.payment_updated': ['ws-invoices', 'ws-erp-invoices', 'ws-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'invoice.overdue': ['ws-invoices', 'ws-erp-invoices', 'ws-credit', 'ws-notifications', 'ws-'],
  'invoice.cancelled': ['ws-invoices', 'ws-erp-invoices', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'proforma.created': ['ws-invoices', 'ws-erp-invoices', 'b2b-', 'ws-'],
  'challan.generated': ['ws-invoices', 'ws-logistics', 'ws-b2b-orders', 'b2b-', 'delivery-', 'ws-'],
  'credit_note.created': ['ws-invoices', 'ws-credit', 'b2b-', 'admin-', 'ws-'],
  'credit_note.approved': ['ws-invoices', 'ws-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'debit_note.created': ['ws-invoices', 'ws-credit', 'ws-live-dashboard', 'b2b-', 'admin-', 'ws-'],
  'delivery.created': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'ws-'],
  'delivery.assigned': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'ws-notifications', 'ws-'],
  'delivery.assignment_updated': ['ws-logistics', 'ws-deliveries', 'delivery-', 'ws-'],
  'delivery.ready_for_dispatch': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'ws-'],
  'delivery.dispatched': ['ws-logistics', 'ws-deliveries', 'ws-invoices', 'ws-b2b-orders', 'delivery-', 'b2b-', 'admin-', 'ws-'],
  'delivery.tracking_updated': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'ws-'],
  'delivery.in_transit': ['ws-logistics', 'ws-deliveries', 'delivery-', 'b2b-', 'ws-'],
  'delivery.out_for_delivery': ['ws-logistics', 'ws-deliveries', 'delivery-', 'b2b-', 'ws-notifications', 'ws-'],
  'delivery.delivered': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'ws-inventory', 'ws-live-dashboard', 'delivery-', 'b2b-', 'admin-', 'ws-'],
  'delivery.partially_delivered': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'ws-inventory', 'ws-live-dashboard', 'delivery-', 'b2b-', 'admin-', 'ws-'],
  'delivery.failed': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'admin-', 'ws-notifications', 'ws-'],
  'delivery.rescheduled': ['ws-logistics', 'ws-deliveries', 'delivery-', 'b2b-', 'ws-'],
  'delivery.proof_uploaded': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'ws-'],
  'delivery.confirmation_received': ['ws-logistics', 'ws-deliveries', 'ws-b2b-orders', 'delivery-', 'b2b-', 'ws-'],
  'finance.transaction.created': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.transaction.updated': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.payment.received': ['ws-finance', 'ws-live-dashboard', 'ws-b2b-orders', 'admin-fin', 'b2b-', 'ws-'],
  'finance.payment.failed': ['ws-finance', 'ws-live-dashboard', 'ws-b2b-orders', 'admin-fin', 'ws-notifications', 'ws-'],
  'finance.commission.calculated': ['ws-finance', 'ws-live-dashboard', 'admin-comm', 'ws-'],
  'finance.tax.calculated': ['ws-finance', 'ws-invoices', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.settlement.calculated': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.settlement.approved': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.settlement.processing': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.settlement.completed': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-notifications', 'ws-'],
  'finance.settlement.failed': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-notifications', 'ws-'],
  'finance.refund.requested': ['ws-finance', 'ws-b2b-orders', 'ws-live-dashboard', 'admin-fin', 'b2b-', 'ws-notifications', 'ws-'],
  'finance.refund.completed': ['ws-finance', 'ws-invoices', 'ws-b2b-orders', 'ws-live-dashboard', 'admin-fin', 'b2b-', 'ws-notifications', 'ws-'],
  'finance.payout.initiated': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-'],
  'finance.payout.completed': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-notifications', 'ws-'],
  'finance.payout.failed': ['ws-finance', 'ws-live-dashboard', 'admin-fin', 'ws-notifications', 'ws-'],
  'finance.bank_account.updated': ['ws-finance', 'ws-profile', 'admin-fin', 'ws-'],
  'finance.bank_account.verified': ['ws-finance', 'ws-profile', 'admin-fin', 'ws-notifications', 'ws-'],
  'promotion.created': ['ws-promos', 'b2b-eligible-promos', 'admin-b2b-promo', 'ws-'],
  'promotion.updated': ['ws-promos', 'b2b-eligible-promos', 'b2b-cart', 'admin-b2b-promo', 'ws-'],
  'promotion.activated': ['ws-promos', 'b2b-eligible-promos', 'b2b-cart', 'admin-b2b-promo', 'ws-'],
  'promotion.paused': ['ws-promos', 'b2b-eligible-promos', 'b2b-cart', 'admin-b2b-promo', 'ws-'],
  'promotion.expired': ['ws-promos', 'b2b-eligible-promos', 'b2b-cart', 'admin-b2b-promo', 'ws-'],
  'promotion.scheduled': ['ws-promos', 'admin-b2b-promo', 'ws-'],
  'promotion.retailer_assigned': ['ws-promos', 'b2b-eligible-promos', 'ws-notifications', 'ws-'],
  'promotion.coupon_redeemed': ['ws-promos', 'b2b-cart', 'ws-live-dashboard', 'admin-b2b-promo', 'ws-'],
  'promotion.redemption_reversed': ['ws-promos', 'ws-live-dashboard', 'admin-b2b-promo', 'ws-'],
  'promotion.usage_limit_reached': ['ws-promos', 'b2b-eligible-promos', 'ws-notifications', 'ws-'],
  'promotion.stock_limit_reached': ['ws-promos', 'b2b-eligible-promos', 'ws-notifications', 'ws-'],
  'reports.sales.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.order.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.inventory.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.credit.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.outstanding.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.collection.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.commission.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.settlement.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.gst.updated': ['ws-reports', 'ws-live-dashboard', 'ws-'],
  'reports.export.completed': ['ws-reports', 'ws-notifications', 'ws-'],
  'reports.export.failed': ['ws-reports', 'ws-notifications', 'ws-'],
  PAYMENT_REVERSED: ['admin-', 'admin-fin', 'ws-', 'ws-live-dashboard', 'ws-notifications'],
  WHOLESALER_STATUS_UPDATED: ['admin-', 'ws-', 'ws-live-dashboard', 'ws-security', 'ws-notifications'],
  WHOLESALER_SECURITY_UPDATED: ['ws-security', 'ws-staff-warehouse', 'ws-notifications', 'ws-'],
  SESSION_REVOKED: ['ws-security', 'ws-staff-warehouse', 'ws-notifications', 'ws-'],
  WHOLESALER_WAREHOUSE_UPDATED: ['ws-staff-warehouse', 'ws-inventory', 'ws-warehouses', 'ws-notifications', 'ws-'],
  SECURITY_ALERT: ['ws-security', 'ws-notifications', 'ws-', 'admin-'],
  TICKET_CREATED: ['admin-support', 'support-tickets'],
  TICKET_UPDATED: ['admin-support', 'support-tickets'],
  'settings.company_profile.updated': ['ws-settings-', 'ws-profile', 'ws-live-dashboard', 'admin-', 'ws-'],
  'settings.document.uploaded': ['ws-settings-', 'ws-profile', 'admin-', 'ws-'],
  'settings.document.verified': ['ws-settings-', 'ws-profile', 'ws-notifications', 'admin-', 'ws-'],
  'settings.bank_account.updated': ['ws-settings-', 'ws-finance', 'ws-profile', 'admin-fin', 'ws-'],
  'settings.bank_account.verified': ['ws-settings-', 'ws-finance', 'ws-profile', 'ws-notifications', 'admin-fin', 'ws-'],
  'settings.warehouse.updated': ['ws-settings-', 'ws-staff-warehouse', 'ws-inventory', 'ws-logistics', 'ws-'],
  'settings.serviceability.updated': ['ws-settings-', 'ws-logistics', 'b2b-', 'ws-'],
  'settings.delivery.updated': ['ws-settings-', 'ws-logistics', 'b2b-', 'ws-'],
  'settings.notification.updated': ['ws-settings-', 'ws-notifications', 'ws-'],
  'settings.legal_agreement.updated': ['ws-settings-', 'my-assigned-agreements', 'admin-legal', 'ws-'],
  'settings.legal_agreement.accepted': ['ws-settings-', 'my-assigned-agreements', 'admin-legal', 'ws-'],
  'settings.support_ticket.created': ['ws-settings-', 'support-tickets', 'portal-my-tickets', 'admin-support-mgmt', 'ws-'],
  'settings.support_ticket.updated': ['ws-settings-', 'support-tickets', 'portal-my-tickets', 'admin-support-mgmt', 'ws-'],
  'settings.security.updated': ['ws-settings-', 'ws-security', 'ws-'],
  'settings.session.revoked': ['ws-settings-', 'ws-security', 'ws-'],
  CART_UPDATED: ['cart', 'customer-eligible-promos', 'selected-store', 'checkout-session'],
  PRODUCT_PRICE_UPDATED: ['cart', 'checkout-session', 'customer-eligible-promos', 'marketplace-products', 'product-detail', 'shop-detail', 'homepage-feed'],
  'checkout:address_changed': ['checkout-session', 'checkout-slots', 'cart'],
  'checkout:retailer_validated': ['checkout-session', 'checkout-slots', 'cart'],
  'checkout:slot_updated': ['checkout-session', 'checkout-slots'],
  'checkout:slot_unavailable': ['checkout-session', 'checkout-slots'],
  'checkout:coupon_updated': ['checkout-session', 'cart', 'customer-eligible-promos'],
  'checkout:payment_status_changed': ['checkout-session', 'my-orders'],
  'checkout:price_changed': ['checkout-session', 'cart'],
  'checkout:stock_changed': ['checkout-session', 'cart'],
  'checkout:validation_required': ['checkout-session', 'cart'],
  'checkout:order_confirmed': ['checkout-session', 'cart', 'my-orders'],
  'credit:request_created': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'admin-cred'],
  'credit:request_approved': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'checkout-session', 'admin-cred'],
  'credit:request_rejected': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'admin-cred'],
  'credit:request_updated': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'admin-cred'],
  'credit:facility_activated': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'checkout-session', 'admin-cred'],
  'credit:facility_suspended': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'checkout-session', 'admin-cred'],
  'credit:limit_updated': ['my-khata', 'shopkeeper-khata', 'shop-detail', 'checkout-session', 'admin-cred'],
  'credit:purchase_created': ['my-khata', 'shopkeeper-khata', 'shopkeeper-ledger', 'admin-cred'],
  'credit:balance_updated': ['my-khata', 'shopkeeper-khata', 'shopkeeper-ledger', 'checkout-session', 'admin-cred'],
  'credit:repayment_received': ['my-khata', 'shopkeeper-khata', 'shopkeeper-ledger', 'checkout-session', 'admin-cred'],
  'credit:repayment_failed': ['my-khata', 'shopkeeper-khata'],
  'credit:due_date_updated': ['my-khata', 'shopkeeper-khata', 'admin-cred'],
  'credit:overdue_updated': ['my-khata', 'shopkeeper-khata', 'admin-cred'],
};

export function useRealtimeEvents() {
  const accessToken = useAppStore((s) => s.accessToken);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>('disconnected');
  const [recentEvents, setRecentEvents] = useState<RealtimeDomainEvent[]>([]);

  useEffect(() => {
    if (!accessToken) {
      setStatus((prev) => (prev === 'disconnected' ? prev : 'disconnected'));
      return;
    }

    let ws: WebSocket | null = null;
    let closedByUser = false;
    let attempt = 0;
    let retryTimer: number | undefined;
    let connectTimer: number | undefined;
    let flushTimer: number | undefined;
    const pendingPrefixes = new Set<string>();

    const flushInvalidations = () => {
      flushTimer = undefined;
      if (closedByUser || pendingPrefixes.size === 0) return;
      const prefixes = Array.from(pendingPrefixes);
      pendingPrefixes.clear();
      queryClient.invalidateQueries({
        predicate: (q) => {
          const first = String(q.queryKey[0] ?? '');
          return prefixes.some((p) => first.startsWith(p));
        },
        refetchType: 'active',
      });
    };

    const connect = () => {
      if (closedByUser) return;
      const apiBase =
        import.meta.env.VITE_API_BASE_URL?.trim() ||
        (import.meta.env.DEV ? '' : 'https://kiranahub.onrender.com/api');
      let wsBase: string;
      if (apiBase && /^https?:\/\//i.test(apiBase)) {
        wsBase = apiBase.replace(/\/api\/?$/i, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
      } else {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsBase = `${proto}//${window.location.host}`;
      }
      const url = `${wsBase}/ws?token=${encodeURIComponent(accessToken)}`;
      const socket = new WebSocket(url);
      ws = socket;

      socket.onopen = () => {
        if (closedByUser) {
          socket.close();
          return;
        }
        attempt = 0;
        setStatus((prev) => (prev === 'connected' ? prev : 'connected'));
      };

      socket.onmessage = (msg) => {
        if (closedByUser) return;
        try {
          const evt = JSON.parse(msg.data) as RealtimeDomainEvent;
          if (!evt?.eventType || evt.eventType === 'CONNECTED') return;
          setRecentEvents((prev) => {
            if (evt.eventId && prev.some((x) => x.eventId === evt.eventId)) return prev;
            return [evt, ...prev].slice(0, 20);
          });
          const prefixes = EVENT_QUERY_PREFIXES[evt.eventType] || ['admin-', 'analytics-'];
          prefixes.forEach((p) => pendingPrefixes.add(p));
          if (!flushTimer) {
            flushTimer = window.setTimeout(flushInvalidations, 900);
          }
        } catch {
          // ignore non-JSON frames
        }
      };

      socket.onclose = (evt) => {
        if (closedByUser) return;
        if (evt.code === 4001 || evt.code === 4003) {
          setStatus((prev) => (prev === 'disconnected' ? prev : 'disconnected'));
          return;
        }
        setStatus((prev) => (prev === 'reconnecting' ? prev : 'reconnecting'));
        const delay = Math.min(30000, 3000 * Math.pow(1.6, attempt++));
        retryTimer = window.setTimeout(connect, delay);
      };

      socket.onerror = () => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        }
      };
    };

    const closeGracefully = () => {
      closedByUser = true;
      if (connectTimer) window.clearTimeout(connectTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (flushTimer) window.clearTimeout(flushTimer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close(1000, 'Page closing');
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('pagehide', closeGracefully);
    window.addEventListener('beforeunload', closeGracefully);

    connectTimer = window.setTimeout(connect, 220);

    return () => {
      window.removeEventListener('pagehide', closeGracefully);
      window.removeEventListener('beforeunload', closeGracefully);
      closeGracefully();
    };
  }, [accessToken, queryClient]);

  return { status, recentEvents };
}
