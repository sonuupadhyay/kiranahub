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

const RETAILER_DASH_PREFIX = 'retailer-dash-';

const EVENT_QUERY_PREFIXES: Record<string, string[]> = {
  ORDER_CREATED: ['admin-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'customer-', 'business-', 'buyer-', 'delivery-', 'analytics-', 'my-orders', 'my-orders-track'],
  ORDER_CONFIRMED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_ACCEPTED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_REJECTED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_PROCESSING: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_PACKED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'delivery-', 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_DISPATCHED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_DELIVERED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_CANCELLED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  DELIVERY_ASSIGNED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  DELIVERY_STATUS_UPDATED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'order-track-detail', 'my-orders-track', 'my-orders', 'customer-overview'],
  ORDER_RETURN_UPDATED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'analytics-', 'order-track-detail', 'my-orders-track', 'my-orders'],
  ORDER_DISPUTE_UPDATED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'analytics-', 'order-track-detail', 'my-orders'],
  B2B_ORDER_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'business-', 'buyer-', 'delivery-', 'analytics-'],
  B2B_RETURN_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  B2B_DISPUTE_UPDATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  PROMOTION_UPDATED: ['admin-promo-', 'customer-eligible-promos', 'homepage-feed', 'public-coupons', 'shop-detail', 'cart'],
  COUPON_REDEEMED: ['admin-promo-', 'customer-eligible-promos', 'public-coupons', 'shop-detail', 'cart'],
  FLASH_SALE_UPDATED: ['admin-promo-', 'customer-eligible-promos', 'homepage-feed', 'shop-detail', 'cart'],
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
  PAYMENT_VERIFIED: ['admin-', 'admin-rep', 'customer-', 'business-', 'buyer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'analytics-'],
  PAYMENT_FAILED: ['admin-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'analytics-'],
  REFUND_COMPLETED: ['admin-', 'admin-rep', 'customer-', 'business-', 'buyer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'analytics-'],
  SELLER_APPROVED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'categories', 'brands', 'pincodes', 'b2b-', 'verifications', 'ws-'],
  SELLER_REJECTED: ['admin-', 'verifications', 'ws-'],
  SELLER_SUSPENDED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'categories', 'brands', 'pincodes', 'b2b-', 'cart', 'ws-'],
  RETAILER_STATUS_UPDATED: ['admin-', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'shopkeeper-shop', 'marketplace-products', 'homepage-feed', 'categories', 'brands', 'pincodes', 'cart'],
  RETAILER_STORE_UPDATED: ['admin-', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'shopkeeper-shop', 'marketplace-products', 'homepage-feed', 'categories', 'brands', 'pincodes', 'cart'],
  CREDIT_GRANTED: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'retailer-cred-', 'khata', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'supplier-credit', 'buyer-', 'ws-', 'notifications', 'notifications-unread'],
  CREDIT_REPAID: ['admin-', 'customer-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'retailer-cred-', 'wholesaler-', 'ws-', 'khata', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'shopkeeper-ledger', 'supplier-credit', 'buyer-', 'notifications', 'notifications-unread'],
  RFQ_CREATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'rfqs'],
  QUOTATION_SUBMITTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  QUOTATION_ACCEPTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  SETTLEMENT_COMPLETED: ['admin-', 'admin-comm', 'admin-rep', 'shopkeeper-', RETAILER_DASH_PREFIX, 'wholesaler-', 'ws-', 'analytics-'],
  COMMISSION_UPDATED: ['admin-', 'admin-comm', 'admin-rep', 'commissions', 'shopkeeper-', RETAILER_DASH_PREFIX, 'ws-', 'analytics-'],
  COMMISSION_ELIGIBILITY_UPDATED: ['admin-comm', 'admin-rep', 'admin-', RETAILER_DASH_PREFIX, 'ws-'],
  COMMISSION_RECOGNIZED: ['admin-comm', 'admin-rep', 'admin-', RETAILER_DASH_PREFIX, 'ws-'],
  COMMISSION_REVERSED: ['admin-comm', 'admin-rep', 'admin-', RETAILER_DASH_PREFIX, 'ws-'],
  COMMISSION_ADJUSTED: ['admin-comm', 'admin-', RETAILER_DASH_PREFIX, 'ws-'],
  COMMISSION_RULE_UPDATED: ['admin-comm'],
  FINANCE_JOURNAL_POSTED: ['admin-fin', 'admin-', RETAILER_DASH_PREFIX],
  FINANCE_RECONCILED: ['admin-fin', 'admin-', RETAILER_DASH_PREFIX, 'ws-'],
  FINANCE_TAX_UPDATED: ['admin-fin', 'admin-'],
  FINANCE_RECEIVABLE_UPDATED: ['admin-fin', 'admin-', RETAILER_DASH_PREFIX],
  FINANCE_PAYABLE_UPDATED: ['admin-fin', 'admin-', RETAILER_DASH_PREFIX],
  COD_COLLECTION_UPDATED: ['admin-fin', 'admin-', RETAILER_DASH_PREFIX],
  PAYOUT_UPDATED: ['admin-fin', 'admin-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'ws-'],
  CREDIT_REQUEST_UPDATED: ['admin-cred', 'admin-', 'ws-'],
  CREDIT_LIMIT_UPDATED: ['admin-cred', 'admin-', 'ws-', 'retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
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
  PRODUCT_MODERATED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'product-detail', 'categories', 'brands', 'products', 'ws-', 'ws-live-dashboard', 'ws-products', 'retailer-catalogue-', 'retailer-store-', 'shopkeeper-products'],
  PRODUCT_APPROVED: ['admin-', 'marketplace', 'home-', 'homepage-feed', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'product-detail', 'categories', 'brands', 'products', 'ws-', 'ws-live-dashboard', 'ws-products', 'ws-notifications', 'retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'shopkeeper-product-requests'],
  PRODUCT_REJECTED: ['admin-', 'ws-', 'ws-live-dashboard', 'ws-products', 'ws-notifications', 'retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'shopkeeper-product-requests'],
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
  STOCK_UPDATED: ['admin-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'retailer-catalogue-', 'retailer-inv-', 'wholesaler-', 'ws-', 'ws-inventory', 'ws-products', 'ws-live-dashboard', 'marketplace', 'home-', 'homepage-feed', 'products', 'b2b-', 'cart'],
  inventory_stock_added: ['ws-inventory', 'ws-live-dashboard', 'ws-products', 'b2b-', 'cart', 'admin-', 'ws-', 'shopkeeper-', RETAILER_DASH_PREFIX],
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
  SESSION_REVOKED: ['ws-security', 'ws-staff-warehouse', 'ws-notifications', 'ws-', 'retailer-stg-', 'retailer-stf-', 'auth-sessions'],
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
  'credit:request_created': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'retailer-dash-', 'shop-detail', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:request_approved': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'retailer-dash-', 'shop-detail', 'checkout-session', 'admin-cred', 'notifications', 'notifications-unread', 'shops', 'all-retailer-shops'],
  'credit:request_rejected': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'shop-detail', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:request_updated': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'shop-detail', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:facility_activated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'retailer-dash-', 'shop-detail', 'checkout-session', 'admin-cred', 'notifications', 'notifications-unread', 'shops', 'all-retailer-shops'],
  'credit:facility_suspended': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'retailer-dash-', 'shop-detail', 'checkout-session', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:limit_updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'shop-detail', 'checkout-session', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:purchase_created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'shopkeeper-ledger', 'retailer-crm-', RETAILER_DASH_PREFIX, 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:balance_updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'shopkeeper-ledger', 'retailer-crm-', RETAILER_DASH_PREFIX, 'checkout-session', 'admin-cred'],
  'credit:repayment_received': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'shopkeeper-khata', 'shopkeeper-ledger', 'retailer-crm-', RETAILER_DASH_PREFIX, 'checkout-session', 'admin-cred', 'notifications', 'notifications-unread'],
  'credit:repayment_failed': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', RETAILER_DASH_PREFIX, 'notifications', 'notifications-unread'],
  'credit:due_date_updated': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', RETAILER_DASH_PREFIX, 'admin-cred'],
  'credit:overdue_updated': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', RETAILER_DASH_PREFIX, 'admin-cred'],
  'retailer:store-profile-updated': ['retailer-store-', 'retailer-dash-', 'shopkeeper-', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'selected-store', 'homepage-feed', 'cart', 'checkout-session', 'admin-'],
  'retailer:store-logo-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'homepage-feed', 'admin-'],
  'retailer:store-photos-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store'],
  'retailer:store-address-updated': ['retailer-store-', 'retailer-dash-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'cart', 'checkout-session', 'admin-'],
  'retailer:operating-hours-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots'],
  'retailer:holiday-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart'],
  'retailer:delivery-settings-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart'],
  'retailer:serviceable-pincodes-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart', 'homepage-feed', 'admin-'],
  'retailer:minimum-order-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'cart', 'checkout-session'],
  'retailer:delivery-charges-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'cart', 'checkout-session'],
  'retailer:pickup-settings-updated': ['retailer-store-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart'],
  'retailer:online-ordering-updated': ['retailer-store-', 'retailer-dash-', 'shopkeeper-', 'stores-directory', 'shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart', 'homepage-feed', 'admin-'],
  'retailer:store-status-updated': ['retailer-store-', 'retailer-dash-', 'shopkeeper-', 'stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'selected-store', 'checkout-session', 'checkout-slots', 'cart', 'homepage-feed', 'admin-'],
  'master-product:created': ['retailer-catalogue-', 'shopkeeper-master-catalogue', 'admin-catalogue', 'admin-'],
  'master-product:updated': ['retailer-catalogue-', 'shopkeeper-products', 'shopkeeper-master-catalogue', 'marketplace-products', 'product-detail', 'homepage-feed', 'admin-catalogue'],
  'master-product:approved': ['retailer-catalogue-', 'shopkeeper-master-catalogue', 'shopkeeper-products', 'marketplace-products', 'homepage-feed', 'admin-catalogue'],
  'master-product:deactivated': ['retailer-catalogue-', 'shopkeeper-products', 'shopkeeper-master-catalogue', 'marketplace-products', 'product-detail', 'shop-detail', 'cart', 'checkout-session', 'homepage-feed', 'admin-catalogue'],
  'retailer-product:added': ['retailer-catalogue-', 'retailer-store-', 'retailer-dash-', 'shopkeeper-products', 'shopkeeper-master-catalogue', 'marketplace-products', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed', 'admin-catalogue'],
  'retailer-product:updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'homepage-feed', 'categories', 'brands', 'cart', 'checkout-session'],
  'retailer-product:activated': ['retailer-catalogue-', 'retailer-store-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed'],
  'retailer-product:deactivated': ['retailer-catalogue-', 'retailer-store-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed', 'cart', 'checkout-session'],
  'retailer-product:availability-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'shop-categories', 'cart', 'checkout-session'],
  'retailer-product:price-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'cart', 'checkout-session'],
  'retailer-product:variant-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'cart'],
  'retailer-product:discount-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'cart', 'checkout-session'],
  'retailer-product:image-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'homepage-feed'],
  'retailer-product:approval-updated': ['retailer-catalogue-', 'retailer-store-', 'shopkeeper-products', 'shopkeeper-product-requests', 'admin-catalogue', 'shop-detail', 'shop-products', 'shop-categories'],
  'inventory:stock-updated': ['retailer-inv-', 'retailer-catalogue-', 'retailer-store-', 'retailer-dash-', 'shopkeeper-products', 'shopkeeper-alerts', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'shop-categories', 'cart', 'checkout-session', 'admin-'],
  'store:updated': ['stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'homepage-feed', 'cart', 'checkout-session'],
  'store:statusChanged': ['stores-directory', 'shops', 'all-retailer-shops', 'shop-detail', 'shop-products', 'shop-categories', 'selected-store', 'homepage-feed', 'cart', 'checkout-session'],
  'product:created': ['retailer-store-', 'marketplace-products', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed'],
  'product:published': ['retailer-store-', 'marketplace-products', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed'],
  'product:approved': ['retailer-store-', 'marketplace-products', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'categories', 'brands', 'homepage-feed'],
  'product:updated': ['retailer-store-', 'marketplace-products', 'product-detail', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'homepage-feed', 'cart', 'checkout-session'],
  'product:deleted': ['retailer-store-', 'marketplace-products', 'product-detail', 'stores-directory', 'shop-detail', 'shop-products', 'shop-categories', 'homepage-feed', 'cart', 'checkout-session'],
  'product:availabilityChanged': ['retailer-store-', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'shop-categories', 'cart', 'checkout-session'],
  'inventory:updated': ['marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'shop-categories', 'cart', 'checkout-session'],
  'price:updated': ['marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'cart', 'checkout-session'],
  'inventory:stock-in': ['retailer-inv-', 'retailer-catalogue-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'shop-detail', 'shop-products', 'cart', 'admin-'],
  'inventory:stock-out': ['retailer-inv-', 'retailer-catalogue-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'shop-detail', 'shop-products', 'cart', 'admin-'],
  'inventory:stock-adjusted': ['retailer-inv-', 'retailer-catalogue-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'shop-detail', 'shop-products', 'cart', 'admin-'],
  'inventory:low-stock': ['retailer-inv-', 'retailer-dash-', 'shopkeeper-alerts', 'notifications', 'admin-'],
  'inventory:out-of-stock': ['retailer-inv-', 'retailer-catalogue-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'product-detail', 'shop-detail', 'shop-products', 'shop-categories', 'cart', 'notifications', 'admin-'],
  'inventory:batch-created': ['retailer-inv-', 'admin-'],
  'inventory:batch-updated': ['retailer-inv-', 'admin-'],
  'inventory:expiry-warning': ['retailer-inv-', 'notifications', 'admin-'],
  'inventory:expired': ['retailer-inv-', 'retailer-catalogue-', 'retailer-dash-', 'marketplace-products', 'cart', 'notifications', 'admin-'],
  'inventory:transfer-created': ['retailer-inv-', 'admin-'],
  'inventory:transfer-dispatched': ['retailer-inv-', 'admin-'],
  'inventory:transfer-received': ['retailer-inv-', 'retailer-dash-', 'admin-'],
  'inventory:receipt-accepted': ['retailer-inv-', 'retailer-dash-', 'shopkeeper-products', 'marketplace-products', 'admin-'],
  'inventory:receipt-rejected': ['retailer-inv-', 'admin-'],
  'inventory:history-updated': ['retailer-inv-', 'retailer-dash-', 'admin-'],
  'b2c-order:created': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'b2c-order:new': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'notifications'],
  'b2c-order:accepted': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:rejected': ['retailer-b2c-', 'retailer-inv-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:processing': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-'],
  'b2c-order:packed': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-'],
  'b2c-order:ready-for-pickup': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'b2c-order:delivery-assigned': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:out-for-delivery': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:delivered': ['retailer-b2c-', 'retailer-inv-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:cancelled': ['retailer-b2c-', 'retailer-inv-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-', 'notifications'],
  'b2c-order:updated': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'delivery-', 'admin-'],
  'b2c-order:return-requested': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'b2c-order:return-approved': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'b2c-order:return-received': ['retailer-b2c-', 'retailer-inv-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-'],
  'b2c-order:refund-initiated': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'b2c-order:refund-updated': ['retailer-b2c-', 'shopkeeper-', RETAILER_DASH_PREFIX, 'customer-', 'order-', 'orders', 'admin-', 'notifications'],
  'customer:created': ['retailer-crm-', 'retailer-dash-', 'shopkeeper-erp-customers', 'admin-'],
  'customer:updated': ['retailer-crm-', 'shopkeeper-erp-customers', 'admin-'],
  'customer:first-purchase': ['retailer-crm-', 'retailer-dash-', 'shopkeeper-erp-customers', 'admin-', 'notifications'],
  'customer:order-created': ['retailer-crm-', 'retailer-b2c-', 'retailer-dash-', 'shopkeeper-erp-customers'],
  'customer:order-updated': ['retailer-crm-', 'retailer-b2c-', 'retailer-dash-', 'shopkeeper-erp-customers'],
  'customer:order-delivered': ['retailer-crm-', 'retailer-b2c-', 'retailer-dash-', 'shopkeeper-erp-customers'],
  'customer:payment-updated': ['retailer-crm-', 'retailer-dash-', 'shopkeeper-khata'],
  'customer:credit-approved': ['retailer-crm-', 'retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-dash-', 'notifications', 'notifications-unread'],
  'customer:credit-utilized': ['retailer-crm-', 'retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-dash-'],
  'customer:credit-repaid': ['retailer-crm-', 'retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-dash-', 'notifications', 'notifications-unread'],
  'customer:credit-overdue': ['retailer-crm-', 'retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-dash-', 'notifications', 'notifications-unread'],
  'customer:return-requested': ['retailer-crm-', 'retailer-b2c-', 'notifications'],
  'customer:refund-updated': ['retailer-crm-', 'retailer-b2c-', 'retailer-dash-'],
  'customer:activity-updated': ['retailer-crm-'],
  'credit:account-created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
  'credit:account-approved': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'notifications', 'notifications-unread', 'shops', 'all-retailer-shops'],
  'credit:account-updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'notifications', 'notifications-unread', 'shops', 'all-retailer-shops'],
  'credit:request-submitted': ['retailer-cred-', 'my-khata', 'customer-overview', 'shopkeeper-khata', 'retailer-crm-', 'retailer-dash-', 'notifications', 'notifications-unread'],
  'credit:enabled': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'shopkeeper-khata', 'shops', 'all-retailer-shops'],
  'credit:disabled': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'shopkeeper-khata', 'notifications', 'notifications-unread', 'shops', 'all-retailer-shops'],
  'credit:limit-updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
  'credit:limit-reduced': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
  'credit:terms-accepted': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
  'credit:order-created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'notifications', 'notifications-unread'],
  'credit:transaction-created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:balance-updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:repayment-created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger', 'notifications', 'notifications-unread'],
  'credit:repayment-recorded': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger', 'notifications', 'notifications-unread'],
  'credit:repayment-verified': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger', 'notifications', 'notifications-unread'],
  'credit:repayment-reversed': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:transaction-reversed': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:adjustment-created': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:outstanding-updated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'retailer-crm-', 'retailer-dash-', 'shopkeeper-khata', 'shopkeeper-ledger'],
  'credit:due-approaching': ['retailer-cred-', 'my-khata', 'customer-overview', 'notifications', 'notifications-unread'],
  'credit:overdue': ['retailer-cred-', 'my-khata', 'customer-overview', 'retailer-crm-', 'notifications', 'notifications-unread'],
  'credit:account-suspended': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'shopkeeper-khata', 'retailer-crm-', 'notifications', 'notifications-unread'],
  'credit:account-reactivated': ['retailer-cred-', 'my-khata', 'khata-detail-', 'customer-overview', 'checkout-session', 'shopkeeper-khata', 'retailer-crm-', 'notifications', 'notifications-unread'],
  'credit:statement-generated': ['retailer-cred-'],
  'marketplace:wholesalers_updated': ['retailer-b2b-mkt-', 'retailer-erp-'],
  'marketplace:product_updated': ['retailer-b2b-mkt-', 'retailer-erp-'],
  'marketplace:price_updated': ['retailer-b2b-mkt-', 'retailer-erp-'],
  'marketplace:slab_updated': ['retailer-b2b-mkt-', 'retailer-erp-'],
  'marketplace:cart_updated': ['retailer-b2b-mkt-'],
  'b2b:order_created': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_status_updated': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_accepted': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_rejected': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_packed': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_dispatched': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-', 'wholesaler-'],
  'b2b:order_partially_received': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'shopkeeper-products'],
  'b2b:order_received': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'shopkeeper-products'],
  'b2b:grn_created': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'shopkeeper-products'],
  'b2b:grn_updated': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'shopkeeper-products'],
  'b2b:return_requested': ['retailer-b2b-mkt-', 'retailer-erp-', 'ws-', 'wholesaler-'],
  'b2b:return_updated': ['retailer-b2b-mkt-', 'retailer-erp-', 'ws-', 'wholesaler-'],
  'b2b:invoice_generated': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-'],
  'b2b:payment_updated': ['retailer-b2b-mkt-', 'retailer-erp-', 'retailer-dash-', 'ws-'],
  'b2b:credit_updated': ['retailer-b2b-mkt-', 'retailer-wc-', 'retailer-erp-', 'retailer-dash-', 'ws-'],
  'wholesaler-credit:request-created': ['retailer-wc-', 'ws-cred', 'ws-credit', 'ws-'],
  'wholesaler-credit:request-updated': ['retailer-wc-', 'ws-cred', 'ws-credit', 'ws-'],
  'wholesaler-credit:additional-info-requested': ['retailer-wc-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:approved': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:partially-approved': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:rejected': ['retailer-wc-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:account-activated': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit'],
  'wholesaler-credit:limit-updated': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:account-suspended': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:account-reactivated': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:reservation-created': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'retailer-dash-'],
  'wholesaler-credit:reservation-released': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'retailer-dash-'],
  'wholesaler-credit:purchase-created': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit'],
  'wholesaler-credit:purchase-posted': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'retailer-dash-'],
  'wholesaler-credit:repayment-created': ['retailer-wc-', 'ws-cred', 'ws-credit', 'notifications'],
  'wholesaler-credit:repayment-verified': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'retailer-dash-', 'notifications'],
  'wholesaler-credit:repayment-reversed': ['retailer-wc-', 'ws-cred', 'ws-credit', 'retailer-dash-'],
  'wholesaler-credit:outstanding-updated': ['retailer-wc-', 'retailer-b2b-mkt-', 'ws-cred', 'ws-credit', 'retailer-dash-'],
  'wholesaler-credit:due-approaching': ['retailer-wc-', 'ws-cred', 'notifications'],
  'wholesaler-credit:overdue': ['retailer-wc-', 'ws-cred', 'notifications'],
  'wholesaler-credit:statement-generated': ['retailer-wc-', 'ws-cred'],
  'finance:sales-updated': ['retailer-fin-', 'retailer-dash-', 'shopkeeper-'],
  'finance:commission-updated': ['retailer-fin-', 'retailer-dash-', 'admin-comm'],
  'finance:tax-updated': ['retailer-fin-', 'retailer-dash-', 'admin-fin'],
  'finance:earnings-updated': ['retailer-fin-', 'retailer-dash-', 'shopkeeper-'],
  'finance:payout-created': ['retailer-fin-', 'retailer-dash-', 'admin-fin', 'notifications'],
  'finance:payout-updated': ['retailer-fin-', 'retailer-dash-', 'admin-fin', 'notifications'],
  'finance:payment-updated': ['retailer-fin-', 'retailer-dash-', 'shopkeeper-'],
  'finance:refund-updated': ['retailer-fin-', 'retailer-b2c-', 'retailer-dash-', 'admin-fin', 'notifications'],
  'finance:bank-details-updated': ['retailer-fin-', 'retailer-store-', 'admin-fin', 'notifications'],
  'finance:statement-generated': ['retailer-fin-'],
  'finance:reconciliation-updated': ['retailer-fin-', 'admin-fin'],
  'delivery:staff-created': ['retailer-dlv-', 'admin-'],
  'delivery:staff-updated': ['retailer-dlv-', 'admin-'],
  'delivery:staff-availability-updated': ['retailer-dlv-', 'retailer-dash-', 'delivery-profile'],
  'delivery:assignment-created': ['retailer-dlv-', 'retailer-b2c-', 'delivery-my-jobs', 'my-orders', 'notifications'],
  'delivery:assignment-accepted': ['retailer-dlv-', 'retailer-b2c-', 'delivery-my-jobs', 'my-orders'],
  'delivery:assignment-rejected': ['retailer-dlv-', 'retailer-b2c-', 'delivery-my-jobs', 'notifications'],
  'delivery:assignment-reassigned': ['retailer-dlv-', 'retailer-b2c-', 'delivery-my-jobs', 'my-orders'],
  'delivery:status-updated': ['retailer-dlv-', 'retailer-b2c-', 'my-orders', 'order-track-detail', 'delivery-my-jobs'],
  'delivery:location-updated': ['retailer-dlv-', 'my-orders-track', 'order-track-detail'],
  'delivery:slot-updated': ['retailer-dlv-', 'checkout-slots'],
  'delivery:pickup-created': ['retailer-dlv-', 'retailer-b2c-'],
  'delivery:pickup-ready': ['retailer-dlv-', 'retailer-b2c-', 'my-orders', 'notifications'],
  'delivery:pickup-collected': ['retailer-dlv-', 'retailer-b2c-', 'retailer-fin-', 'my-orders'],
  'delivery:proof-submitted': ['retailer-dlv-', 'my-orders', 'notifications'],
  'delivery:proof-verified': ['retailer-dlv-', 'retailer-b2c-', 'retailer-fin-', 'my-orders'],
  'delivery:failed': ['retailer-dlv-', 'retailer-b2c-', 'notifications'],
  'delivery:returned': ['retailer-dlv-', 'retailer-b2c-', 'retailer-inv-'],
  'delivery:completed': ['retailer-dlv-', 'retailer-b2c-', 'retailer-fin-', 'retailer-dash-', 'my-orders'],
  'reports:sales-updated': ['retailer-rpt-', 'retailer-dash-'],
  'reports:product-sales-updated': ['retailer-rpt-'],
  'reports:customer-sales-updated': ['retailer-rpt-'],
  'reports:inventory-updated': ['retailer-rpt-', 'retailer-inv-'],
  'reports:b2b-purchase-updated': ['retailer-rpt-', 'retailer-b2b-'],
  'reports:b2c-order-updated': ['retailer-rpt-', 'retailer-b2c-'],
  'reports:credit-outstanding-updated': ['retailer-rpt-', 'retailer-cred-'],
  'reports:credit-collection-updated': ['retailer-rpt-', 'retailer-cred-'],
  'reports:commission-updated': ['retailer-rpt-', 'retailer-fin-'],
  'reports:payout-updated': ['retailer-rpt-', 'retailer-fin-'],
  'reports:profit-loss-updated': ['retailer-rpt-', 'retailer-fin-'],
  'staff:added': ['retailer-stf-', 'retailer-dash-'],
  'staff:invitation-sent': ['retailer-stf-'],
  'staff:invitation-accepted': ['retailer-stf-', 'retailer-dash-'],
  'staff:profile-updated': ['retailer-stf-'],
  'staff:role-changed': ['retailer-stf-', 'shopkeeper-shop'],
  'staff:permissions-updated': ['retailer-stf-', 'shopkeeper-shop'],
  'staff:status-changed': ['retailer-stf-', 'retailer-dash-'],
  'staff:session-revoked': ['retailer-stf-'],
  'staff:activity-created': ['retailer-stf-'],
  'staff:login-event': ['retailer-stf-'],
  'retailer:settings-updated': ['retailer-stg-', 'retailer-store-', 'shopkeeper-shop', 'retailer-dash-'],
  'retailer:document-updated': ['retailer-stg-', 'admin-'],
  'retailer:notification-settings-updated': ['retailer-stg-'],
};

export function useRealtimeEvents() {
  const accessToken = useAppStore((s) => s.accessToken);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>('disconnected');
  const [recentEvents, setRecentEvents] = useState<RealtimeDomainEvent[]>([]);

  useEffect(() => {
    const wsAuthToken = accessToken || 'public';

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
      const url = `${wsBase}/ws?token=${encodeURIComponent(wsAuthToken)}`;
      const socket = new WebSocket(url);
      ws = socket;

      socket.onopen = () => {
        if (closedByUser) {
          socket.close();
          return;
        }
        const wasReconnect = attempt > 0;
        attempt = 0;
        setStatus((prev) => (prev === 'connected' ? prev : 'connected'));
        if (accessToken) {
          try {
            socket.send(JSON.stringify({ action: 'subscribe_retailer_dashboard' }));
          } catch {
            // ignore
          }
        }
        if (wasReconnect) {
          // Reconcile active storefront, retailer dashboard, B2C order & CRM queries on WS reconnection
          queryClient.invalidateQueries({
            predicate: (q) => {
              const k = String(q.queryKey[0] ?? '');
              return (
                k.startsWith(RETAILER_DASH_PREFIX) ||
                k.startsWith('retailer-b2c-') ||
                k.startsWith('retailer-crm-') ||
                k.startsWith('retailer-cred-') ||
                k.startsWith('my-khata') ||
                k.startsWith('khata-detail-') ||
                k.startsWith('customer-overview') ||
                k.startsWith('shopkeeper-khata') ||
                k.startsWith('shopkeeper-ledger') ||
                k.startsWith('notifications') ||
                k.startsWith('checkout-session') ||
                k.startsWith('homepage-feed') ||
                k.startsWith('stores-directory') ||
                k.startsWith('marketplace-products') ||
                k.startsWith('shop-detail') ||
                k.startsWith('shop-products') ||
                k.startsWith('shop-categories') ||
                k.startsWith('product-detail')
              );
            },
            refetchType: 'active',
          });
        }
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
          if (evt.eventType.startsWith('b2c-order:')) {
            window.dispatchEvent(new CustomEvent('rh:b2c-order-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('customer:')) {
            window.dispatchEvent(new CustomEvent('rh:customer-crm-event', { detail: evt }));
          }
          if (
            evt.eventType.startsWith('credit:') ||
            evt.eventType.startsWith('credit.') ||
            evt.eventType.startsWith('customer:credit-') ||
            evt.eventType.startsWith('CREDIT_') ||
            evt.eventType.startsWith('KHATA_')
          ) {
            window.dispatchEvent(new CustomEvent('rh:retailer-credit-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('marketplace:') || evt.eventType.startsWith('b2b:')) {
            window.dispatchEvent(new CustomEvent('rh:b2b-marketplace-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('wholesaler-credit:') || evt.eventType.startsWith('credit.')) {
            window.dispatchEvent(new CustomEvent('rh:wholesaler-credit-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('finance:')) {
            window.dispatchEvent(new CustomEvent('rh:retailer-finance-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('delivery:')) {
            window.dispatchEvent(new CustomEvent('rh:retailer-delivery-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('reports:')) {
            window.dispatchEvent(new CustomEvent('rh:retailer-reports-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('staff:')) {
            window.dispatchEvent(new CustomEvent('rh:retailer-staff-event', { detail: evt }));
          }
          if (evt.eventType.startsWith('retailer:settings') || evt.eventType.startsWith('retailer:document') || evt.eventType.startsWith('retailer:notification')) {
            window.dispatchEvent(new CustomEvent('rh:retailer-settings-event', { detail: evt }));
          }
          const mapped = EVENT_QUERY_PREFIXES[evt.eventType];
          const isRetailerDomain =
            evt.eventType.startsWith('order:') ||
            evt.eventType.startsWith('b2b_order.') ||
            evt.eventType.startsWith('credit.') ||
            evt.eventType.startsWith('finance.') ||
            evt.eventType.startsWith('inventory_') ||
            evt.eventType.startsWith('retailer_');
          const prefixes = mapped || (isRetailerDomain ? ['shopkeeper-', RETAILER_DASH_PREFIX] : ['admin-', 'analytics-']);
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
