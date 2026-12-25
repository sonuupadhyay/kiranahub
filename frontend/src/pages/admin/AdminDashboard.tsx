import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AdminLayout, ADMIN_37_MODULES, hasAdminPermission } from '../../layouts/AdminLayout';
import { useAppStore } from '../../store/useAppStore';
import { useLanguage } from '../../hooks/useLanguage';
import { Card } from '../../components/ui/Primitives';
import { AdminOverview } from './AdminOverview';
import { AdminEntitiesAndOrders } from './AdminEntitiesAndOrders';
import { AdminBusinessBuyersModule, AdminB2BCategoriesPanel } from './AdminBusinessBuyersModule';
import { AdminRecordDetailPage, ENTITY_BACK_TAB } from './AdminRecordDetailPage';
import { AdminKpiDrilldownPage } from './AdminKpiDrilldownPage';
import { AdminLocationManagement, LOCATION_TABS } from './AdminLocationManagement';
import {
  AdminCatalogueManagement,
  CATALOGUE_SIDEBAR_TABS,
  mapSidebarTabToCatalogueSubTab,
} from './AdminCatalogueManagement';
import { AdminCustomerManagement, CUSTOMER_SIDEBAR_TABS } from './AdminCustomerManagement';
import { AdminCustomerDetailPage } from './AdminCustomerDetailPage';
import { AdminRetailerManagement, RETAILER_SIDEBAR_TABS } from './AdminRetailerManagement';
import { AdminRetailerDetailPage } from './AdminRetailerDetailPage';
import { AdminWholesalerManagement, WHOLESALER_SIDEBAR_TABS } from './AdminWholesalerManagement';
import { AdminWholesalerDetailPage } from './AdminWholesalerDetailPage';
import { AdminB2cOrderManagement, B2C_ORDER_SIDEBAR_TABS } from './AdminB2cOrderManagement';
import { AdminB2cOrderDetailPage } from './AdminB2cOrderDetailPage';
import { AdminB2bOrderManagement, B2B_ORDER_SIDEBAR_TABS } from './AdminB2bOrderManagement';
import { AdminB2bOrderDetailPage } from './AdminB2bOrderDetailPage';
import { AdminCustomerPromotions, CUSTOMER_PROMO_SIDEBAR_TABS } from './AdminCustomerPromotions';
import { AdminB2bPromotions, B2B_PROMO_SIDEBAR_TABS } from './AdminB2bPromotions';
import { AdminCommissionManagement, COMMISSION_SIDEBAR_TABS } from './AdminCommissionManagement';
import { AdminFinanceManagement, FINANCE_SIDEBAR_TABS } from './AdminFinanceManagement';
import { AdminCreditManagement, CREDIT_SIDEBAR_TABS } from './AdminCreditManagement';
import { AdminLenderManagement, LENDER_SIDEBAR_TABS } from './AdminLenderManagement';
import { AdminReportsManagement, REPORTS_SIDEBAR_TABS } from './AdminReportsManagement';
import { AdminRbacManagement, RBAC_SIDEBAR_TABS } from './AdminRbacManagement';
import { AdminCmsManagement, CMS_SIDEBAR_TABS } from './AdminCmsManagement';
import { AdminHomepageManagement, HOMEPAGE_SIDEBAR_TABS } from './AdminHomepageManagement';
import { AdminLegalManagement, LEGAL_SIDEBAR_TABS } from './AdminLegalManagement';
import { AdminSupportManagement, SUPPORT_SIDEBAR_TABS } from './AdminSupportManagement';
import { AdminSystemSettings, SYSTEM_SETTINGS_TABS } from './AdminSystemSettings';
import { useSyncPermissionsOnMount } from '../../utils/rbac';
import { AdminFinanceCredit } from './AdminFinanceCredit';
import { AdminRevenueGovernance } from './AdminRevenueGovernance';

const ADMIN_PATH_ALIASES: Record<string, string> = {
  overview: 'overview',
  customers: 'cust-all',
  'customers/all': 'cust-all',
  'customers/active': 'cust-active',
  'customers/inactive': 'cust-inactive',
  'customers/blocked': 'cust-blocked',
  'customers/pending-verification': 'cust-pending-verification',
  'customers/addresses': 'cust-addresses',
  'customers/orders': 'cust-orders',
  'customers/payments': 'cust-payments',
  'customers/wallet': 'cust-wallet',
  'customers/credit': 'cust-credit',
  'customers/complaints': 'cust-complaints',
  'business-buyers': 'business-buyers',
  shops: 'ret-all',
  retailers: 'ret-all',
  'retailers/onboarding': 'ret-onboarding',
  'retailers/all': 'ret-all',
  'retailers/pending': 'ret-pending',
  'retailers/approved': 'ret-approved',
  'retailers/rejected': 'ret-rejected',
  'retailers/active': 'ret-active',
  'retailers/inactive': 'ret-inactive',
  'retailers/blocked': 'ret-blocked',
  'retailers/documents': 'ret-documents',
  'retailers/products': 'ret-products',
  'retailers/inventory': 'ret-inventory',
  'retailers/orders': 'ret-orders',
  'retailers/payouts': 'ret-payouts',
  'retailers/commission': 'ret-commission',
  'retailers/credit': 'ret-credit',
  'retailers/reports': 'ret-reports',
  wholesalers: 'ws-all',
  'wholesalers/onboarding': 'ws-onboarding',
  'wholesalers/all': 'ws-all',
  'wholesalers/pending': 'ws-pending',
  'wholesalers/approved': 'ws-approved',
  'wholesalers/rejected': 'ws-rejected',
  'wholesalers/active': 'ws-active',
  'wholesalers/inactive': 'ws-inactive',
  'wholesalers/blocked': 'ws-blocked',
  'wholesalers/documents': 'ws-documents',
  'wholesalers/products': 'ws-products',
  'wholesalers/inventory': 'ws-inventory',
  'wholesalers/orders': 'ws-orders',
  'wholesalers/commission': 'ws-commission',
  'wholesalers/payouts': 'ws-payouts',
  'wholesalers/credit': 'ws-credit',
  'wholesalers/reports': 'ws-reports',
  delivery: 'delivery-partners',
  'delivery-partners': 'delivery-partners',
  verifications: 'seller-verification',
  'seller-verification': 'seller-verification',
  orders: 'b2c-orders-all',
  'b2c-orders': 'b2c-orders-all',
  'b2c-orders/all': 'b2c-orders-all',
  'b2c-orders/new': 'b2c-orders-new',
  'b2c-orders/confirmed': 'b2c-orders-confirmed',
  'b2c-orders/accepted': 'b2c-orders-accepted',
  'b2c-orders/processing': 'b2c-orders-processing',
  'b2c-orders/packed': 'b2c-orders-packed',
  'b2c-orders/ready-pickup': 'b2c-orders-ready-pickup',
  'b2c-orders/out-for-delivery': 'b2c-orders-out-for-delivery',
  'b2c-orders/delivered': 'b2c-orders-delivered',
  'b2c-orders/cancelled': 'b2c-orders-cancelled',
  'b2c-orders/returns': 'b2c-orders-returns',
  'b2c-orders/refunds': 'b2c-orders-refunds',
  'b2c-orders/disputes': 'b2c-orders-disputes',
  'b2b-orders': 'b2b-orders-all',
  'b2b-orders/all': 'b2b-orders-all',
  'b2b-orders/new': 'b2b-orders-new',
  'b2b-orders/pending-acceptance': 'b2b-orders-pending-acceptance',
  'b2b-orders/accepted': 'b2b-orders-accepted',
  'b2b-orders/processing': 'b2b-orders-processing',
  'b2b-orders/packed': 'b2b-orders-packed',
  'b2b-orders/dispatched': 'b2b-orders-dispatched',
  'b2b-orders/delivered': 'b2b-orders-delivered',
  'b2b-orders/partially-delivered': 'b2b-orders-partially-delivered',
  'b2b-orders/cancelled': 'b2b-orders-cancelled',
  'b2b-orders/returns': 'b2b-orders-returns',
  'b2b-orders/disputes': 'b2b-orders-disputes',
  'customer-promotions': 'cust-promo-dashboard',
  'customer-promotions/dashboard': 'cust-promo-dashboard',
  'customer-promotions/coupons': 'cust-promo-coupons',
  'customer-promotions/discount-rules': 'cust-promo-discount-rules',
  'customer-promotions/flash-sales': 'cust-promo-flash-sales',
  'customer-promotions/banners': 'cust-promo-banners',
  'customer-promotions/referrals': 'cust-promo-referrals',
  'customer-promotions/loyalty': 'cust-promo-loyalty',
  'customer-promotions/notifications': 'cust-promo-notifications',
  'customer-promotions/active': 'cust-promo-active',
  'customer-promotions/scheduled': 'cust-promo-scheduled',
  'customer-promotions/expired': 'cust-promo-expired',
  'customer-promotions/draft': 'cust-promo-draft',
  'customer-promotions/analytics': 'cust-promo-analytics',
  'customer-promotions/settings': 'cust-promo-settings',
  'b2b-promotions': 'b2b-promo-dashboard',
  'b2b-promotions/dashboard': 'b2b-promo-dashboard',
  'b2b-promotions/coupons': 'b2b-promo-coupons',
  'b2b-promotions/bulk-discounts': 'b2b-promo-bulk-discounts',
  'b2b-promotions/retailer-offers': 'b2b-promo-retailer-offers',
  'b2b-promotions/product-promotions': 'b2b-promo-product-offers',
  'b2b-promotions/category-offers': 'b2b-promo-category-offers',
  'b2b-promotions/flash-sales': 'b2b-promo-flash-sales',
  'b2b-promotions/banners': 'b2b-promo-banners',
  'b2b-promotions/active': 'b2b-promo-active',
  'b2b-promotions/scheduled': 'b2b-promo-scheduled',
  'b2b-promotions/expired': 'b2b-promo-expired',
  'b2b-promotions/draft': 'b2b-promo-draft',
  'b2b-promotions/analytics': 'b2b-promo-analytics',
  'b2b-promotions/settings': 'b2b-promo-settings',
  'commission-management': 'comm-dashboard',
  'commission-management/dashboard': 'comm-dashboard',
  'commission-management/rules': 'comm-rules',
  'commission-management/retailer': 'comm-retailer',
  'commission-management/wholesaler': 'comm-wholesaler',
  'commission-management/category': 'comm-category',
  'commission-management/product': 'comm-product',
  'commission-management/city': 'comm-city',
  'commission-management/contracts': 'comm-contracts',
  'commission-management/transactions': 'comm-transactions',
  'commission-management/pending': 'comm-pending',
  'commission-management/eligible': 'comm-eligible',
  'commission-management/earned': 'comm-earned',
  'commission-management/settled': 'comm-settled',
  'commission-management/reversals': 'comm-reversals',
  'commission-management/adjustments': 'comm-adjustments',
  'commission-management/settlement-reports': 'comm-settlement-reports',
  'commission-management/history': 'comm-history',
  'commission-management/settings': 'comm-settings',
  'finance-management': 'fin-dashboard',
  'finance-management/dashboard': 'fin-dashboard',
  'finance-management/transactions': 'fin-pay-all',
  'finance-management/cod': 'fin-pay-cod',
  'finance-management/refunds': 'fin-pay-refunds',
  'finance-management/payouts': 'fin-payout-pending',
  'finance-management/tax': 'fin-tax-records',
  'finance-management/receivables': 'fin-receivables',
  'finance-management/payables': 'fin-payables',
  'finance-management/ledger': 'fin-ledger',
  'finance-management/journal-entries': 'fin-journal',
  'finance-management/reconciliation': 'fin-reconciliation',
  'finance-management/settlement-reports': 'fin-settlement-reports',
  'finance-management/analytics': 'fin-analytics',
  'finance-management/settings': 'fin-settings',
  'credit-management': 'cred-dashboard',
  'credit-management/dashboard': 'cred-dashboard',
  'credit-management/customer-retailer': 'cred-cr-all',
  'credit-management/retailer-wholesaler': 'cred-rw-all',
  'credit-management/requests': 'cred-rw-requests',
  'credit-management/lenders': 'cred-lnd-partners',
  'credit-management/lender-applications': 'cred-lnd-apps',
  'credit-management/lender-products': 'cred-lnd-products',
  'credit-management/api-status': 'cred-lnd-api-status',
  'credit-management/webhooks': 'cred-lnd-webhooks',
  'credit-management/reconciliation': 'cred-lnd-reconciliation',
  'credit-management/transactions': 'cred-transactions',
  'credit-management/adjustments': 'cred-adjustments',
  'credit-management/reports': 'cred-reports',
  'credit-management/settings': 'cred-settings',
  'lender-management': 'lnd-dashboard',
  'lender-management/dashboard': 'lnd-dashboard',
  'lender-management/onboarding': 'lnd-onboarding',
  'lender-management/directory': 'lnd-directory',
  'lender-management/profiles': 'lnd-profiles',
  'lender-management/api-config': 'lnd-api-config',
  'lender-management/credentials': 'lnd-credentials',
  'lender-management/sandbox': 'lnd-sandbox',
  'lender-management/production': 'lnd-production',
  'lender-management/webhooks': 'lnd-webhooks',
  'lender-management/api-logs': 'lnd-api-logs',
  'lender-management/health': 'lnd-health',
  'lender-management/products': 'lnd-products',
  'lender-management/agreements': 'lnd-agreements',
  'lender-management/applications': 'lnd-apps',
  'lender-management/kyc': 'lnd-kyc',
  'lender-management/facilities': 'lnd-facilities',
  'lender-management/rejected': 'lnd-rejected',
  'lender-management/utilization': 'lnd-utilization',
  'lender-management/repayments': 'lnd-repayments',
  'lender-management/refunds': 'lnd-refunds',
  'lender-management/events': 'lnd-events',
  'lender-management/reports': 'lnd-reports',
  'lender-management/settings': 'lnd-settings',
  'reports-management': 'rep-dashboard',
  'reports-management/dashboard': 'rep-dashboard',
  'reports-management/customers': 'rep-customers',
  'reports-management/retailers': 'rep-retailers',
  'reports-management/wholesalers': 'rep-wholesalers',
  'reports-management/financial': 'rep-financial',
  'reports-management/sales': 'rep-sales',
  'reports-management/orders': 'rep-orders',
  'reports-management/payments': 'rep-payments',
  'reports-management/commissions': 'rep-commissions',
  'reports-management/payouts': 'rep-payouts',
  'reports-management/inventory': 'rep-inventory',
  'reports-management/credit': 'rep-credit',
  'reports-management/geographic': 'rep-geographic',
  'reports-management/custom-builder': 'rep-custom-builder',
  'reports-management/scheduled': 'rep-scheduled',
  'reports-management/export-history': 'rep-export-history',
  'reports-management/settings': 'rep-settings',
  'rbac-management': 'rbac-dashboard',
  'rbac-management/dashboard': 'rbac-dashboard',
  'rbac-management/staff': 'rbac-staff',
  'rbac-management/add-staff': 'rbac-add-staff',
  'rbac-management/roles': 'rbac-roles',
  'rbac-management/create-role': 'rbac-create-role',
  'rbac-management/matrix': 'rbac-matrix',
  'rbac-management/activity': 'rbac-activity',
  'rbac-management/login-history': 'rbac-login-history',
  'rbac-management/access-requests': 'rbac-access-requests',
  'rbac-management/security-settings': 'rbac-security-settings',
  'rbac-management/role-history': 'rbac-role-history',
  'rbac-management/audit-logs': 'rbac-audit-logs',
  'purchase-orders': 'purchase-orders',
  rfqs: 'rfqs',
  payments: 'payments',
  refunds: 'refunds',
  settlements: 'settlements',
  analytics: 'reports-analytics',
  reports: 'reports-analytics',
  'reports-analytics': 'reports-analytics',
  settings: 'settings',
  'locations/countries': 'loc-countries',
  'locations/states': 'loc-states',
  'locations/cities': 'loc-cities',
  'locations/areas': 'loc-areas',
  'locations/pincodes': 'loc-pincodes',
  'locations/zones': 'loc-zones',
  'locations/serviceability': 'loc-serviceability',
  'locations/analytics': 'loc-analytics',
  'master-catalogue': 'cat-master-products',
  'catalogue-approvals': 'cat-approvals',
  catalogue: 'cat-master-products',
  'catalogue/categories': 'cat-categories',
  'catalogue/subcategories': 'cat-subcategories',
  'catalogue/brands': 'cat-brands',
  'catalogue/attributes': 'cat-attributes',
  'catalogue/units': 'cat-units',
  'catalogue/packaging': 'cat-packaging',
  'catalogue/products': 'cat-master-products',
  'catalogue/approvals': 'cat-approvals',
  'catalogue/status': 'cat-status',
  'catalogue/analytics': 'cat-analytics',
  'catalogue/settings': 'cat-settings',
  'cms-management': 'cms-dashboard',
  'cms-management/dashboard': 'cms-dashboard',
  'cms-management/about-us': 'cms-about-us',
  'cms-management/contact-us': 'cms-contact-us',
  'cms-management/faqs': 'cms-faqs',
  'cms-management/terms': 'cms-terms',
  'cms-management/privacy': 'cms-privacy',
  'cms-management/refund-policy': 'cms-refund-policy',
  'cms-management/cancellation-policy': 'cms-cancellation-policy',
  'cms-management/customer-credit-info': 'cms-customer-credit-info',
  'cms-management/retailer-terms': 'cms-retailer-terms',
  'cms-management/wholesaler-terms': 'cms-wholesaler-terms',
  'cms-management/lender-disclosures': 'cms-lender-disclosures',
  'cms-management/drafts': 'cms-drafts',
  'cms-management/published': 'cms-published',
  'cms-management/scheduled': 'cms-scheduled',
  'cms-management/versions': 'cms-versions',
  'cms-management/media': 'cms-media',
  'cms-management/settings': 'cms-settings',
  'homepage-management': 'hm-dashboard',
  'homepage-management/dashboard': 'hm-dashboard',
  'homepage-management/banners': 'hm-banners',
  'homepage-management/categories': 'hm-categories',
  'homepage-management/brands': 'hm-brands',
  'homepage-management/featured': 'hm-featured',
  'homepage-management/nearby-shops': 'hm-nearby-shops',
  'homepage-management/best-sellers': 'hm-best-sellers',
  'homepage-management/special-offers': 'hm-special-offers',
  'homepage-management/flash-sales': 'hm-flash-sales',
  'homepage-management/recommendations': 'hm-recommendations',
  'homepage-management/visibility': 'hm-visibility',
  'homepage-management/layout': 'hm-layout',
  'homepage-management/scheduling': 'hm-scheduling',
  'homepage-management/preview': 'hm-preview',
  'homepage-management/settings': 'hm-settings',
  'homepage-management/history': 'hm-history',
  'legal-management': 'legal-dashboard',
  'legal-management/dashboard': 'legal-dashboard',
  'legal-management/retailer': 'legal-retailer',
  'legal-management/wholesaler': 'legal-wholesaler',
  'legal-management/lender': 'legal-lender',
  'legal-management/platform': 'legal-platform',
  'legal-management/commission': 'legal-commission',
  'legal-management/templates': 'legal-templates',
  'legal-management/signed': 'legal-signed',
  'legal-management/pending': 'legal-pending',
  'legal-management/expiry': 'legal-expiry',
  'legal-management/versions': 'legal-versions',
  'legal-management/acceptances': 'legal-acceptances',
  'legal-management/audit-logs': 'legal-audit-logs',
  'legal-management/settings': 'legal-settings',
  'support-management': 'sup-dashboard',
  'support-management/dashboard': 'sup-dashboard',
  'support-management/customer': 'sup-customer',
  'support-management/retailer': 'sup-retailer',
  'support-management/wholesaler': 'sup-wholesaler',
  'support-management/disputes/payment': 'sup-dispute-payment',
  'support-management/disputes/credit': 'sup-dispute-credit',
  'support-management/disputes/order': 'sup-dispute-order',
  'support-management/disputes/refund': 'sup-dispute-refund',
  'support-management/all': 'sup-all',
  'support-management/mine': 'sup-mine',
  'support-management/unassigned': 'sup-unassigned',
  'support-management/pending': 'sup-pending',
  'support-management/in-progress': 'sup-in-progress',
  'support-management/escalated': 'sup-escalated',
  'support-management/resolved': 'sup-resolved',
  'support-management/closed': 'sup-closed',
  'support-management/categories': 'sup-categories',
  'support-management/assignment': 'sup-assignment',
  'support-management/sla': 'sup-sla',
  'support-management/reports': 'sup-reports',
  'support-management/audit-logs': 'sup-audit-logs',
  'support-management/settings': 'sup-settings',
  'system-settings/profile': 'sys-profile',
  'system-settings/general': 'sys-general',
  'system-settings/branding': 'sys-branding',
  'system-settings/currency': 'sys-currency',
  'system-settings/tax': 'sys-tax',
  'system-settings/payment-gateways': 'sys-payment-gateways',
  'system-settings/api-integrations': 'sys-api-integrations',
  'system-settings/pincodes': 'sys-pincodes',
  'system-settings/cities': 'sys-cities',
  'system-settings/security': 'sys-security',
  'system-settings/audit-logs': 'sys-audit-logs',
  'system-settings/backup': 'sys-backup',
  'system-settings/notifications': 'sys-notifications',
};

const KPI_PARENT_TAB_MAP: Record<string, string> = {
  'total-customers': 'cust-all',
  'active-customers': 'cust-active',
  'total-retailers': 'ret-all',
  'active-retailers': 'ret-active',
  'total-wholesalers': 'ws-all',
  'active-wholesalers': 'ws-active',
  'total-products': 'product-moderation',
  'total-b2c-orders': 'b2c-orders-all',
  'total-b2b-orders': 'b2b-orders-all',
  'total-revenue': 'commissions',
  gmv: 'payments',
  'platform-commission': 'commissions',
  'total-payout': 'settlements',
  'pending-settlements': 'settlements',
  refunds: 'refunds',
  'total-credit-issued': 'credit-analytics',
  'total-credit-outstanding': 'shopkeeper-credit',
  'active-credit-accounts': 'shopkeeper-credit',
};

function resolveTabFromRoute(pathname: string, requestedTab: string | null, fallbackTab: string): string {
  if (requestedTab && ADMIN_37_MODULES.some((m) => m.id === requestedTab)) {
    return requestedTab;
  }
  const subPath = pathname.replace(/^\/+admin\/?/i, '').replace(/\/+$/, '').toLowerCase();
  if (subPath) {
    const mapped = ADMIN_PATH_ALIASES[subPath] || subPath;
    if (ADMIN_37_MODULES.some((m) => m.id === mapped)) {
      return mapped;
    }
  }
  return fallbackTab;
}

const ENTITIES_TABS = new Set([
  'shops',
  'delivery-partners',
  'seller-verification',
  'pincodes',
  'service-areas',
  'categories',
  'product-moderation',
  'purchase-orders',
  'rfqs',
]);

const FINANCE_TABS = new Set([
  'payments',
  'refunds',
  'settlements',
  'shopkeeper-credit',
  'supplier-credit',
  'lender-management',
  'lender-transactions',
  'credit-analytics',
]);

export function AdminDashboard() {
  useSyncPermissionsOnMount();
  const user = useAppStore((s) => s.user);
  const { t, isHindi } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const kpiMatch = location.pathname.match(/^\/admin\/kpi\/([^/]+)/);
  const matchedKpiKey = kpiMatch?.[1];
  const recordMatch = location.pathname.match(/^\/admin\/records\/([^/]+)\/([^/]+)/);
  const matchedDetailType = recordMatch?.[1];
  const matchedDetailId = recordMatch?.[2];
  const customerPathMatch = location.pathname.match(/^\/admin\/customers\/([^/]+)$/);
  const reservedCustomerPaths = new Set([
    'all',
    'active',
    'inactive',
    'blocked',
    'pending-verification',
    'addresses',
    'orders',
    'payments',
    'wallet',
    'credit',
    'complaints',
  ]);
  const matchedCustomerId =
    customerPathMatch && !reservedCustomerPaths.has(customerPathMatch[1].toLowerCase())
      ? customerPathMatch[1]
      : undefined;
  const retailerPathMatch = location.pathname.match(/^\/admin\/retailers\/([^/]+)$/);
  const reservedRetailerPaths = new Set([
    'onboarding',
    'all',
    'pending',
    'approved',
    'rejected',
    'active',
    'inactive',
    'blocked',
    'documents',
    'products',
    'inventory',
    'orders',
    'payouts',
    'commission',
    'credit',
    'reports',
  ]);
  const matchedRetailerId =
    retailerPathMatch && !reservedRetailerPaths.has(retailerPathMatch[1].toLowerCase())
      ? retailerPathMatch[1]
      : undefined;
  const wholesalerPathMatch = location.pathname.match(/^\/admin\/wholesalers\/([^/]+)$/);
  const reservedWholesalerPaths = new Set([
    'onboarding',
    'all',
    'pending',
    'approved',
    'rejected',
    'active',
    'inactive',
    'blocked',
    'documents',
    'products',
    'inventory',
    'orders',
    'commission',
    'payouts',
    'credit',
    'reports',
  ]);
  const matchedWholesalerId =
    wholesalerPathMatch && !reservedWholesalerPaths.has(wholesalerPathMatch[1].toLowerCase())
      ? wholesalerPathMatch[1]
      : undefined;
  const b2cOrderPathMatch = location.pathname.match(/^\/admin\/b2c-orders\/([^/]+)$/);
  const reservedB2cOrderPaths = new Set([
    'all',
    'new',
    'confirmed',
    'accepted',
    'processing',
    'packed',
    'ready-pickup',
    'out-for-delivery',
    'delivered',
    'cancelled',
    'returns',
    'refunds',
    'disputes',
  ]);
  const matchedB2cOrderId =
    b2cOrderPathMatch && !reservedB2cOrderPaths.has(b2cOrderPathMatch[1].toLowerCase())
      ? b2cOrderPathMatch[1]
      : undefined;
  const b2bOrderPathMatch = location.pathname.match(/^\/admin\/b2b-orders\/([^/]+)$/);
  const reservedB2bOrderPaths = new Set([
    'all',
    'new',
    'pending-acceptance',
    'accepted',
    'processing',
    'packed',
    'dispatched',
    'delivered',
    'partially-delivered',
    'cancelled',
    'returns',
    'disputes',
  ]);
  const matchedB2bOrderId =
    b2bOrderPathMatch && !reservedB2bOrderPaths.has(b2bOrderPathMatch[1].toLowerCase())
      ? b2bOrderPathMatch[1]
      : undefined;
  const fromParam = searchParams.get('from');
  const firstPermitted = ADMIN_37_MODULES.find((m) => hasAdminPermission(user, m.permission))?.id || 'overview';
  const initialTab = matchedKpiKey
    ? KPI_PARENT_TAB_MAP[matchedKpiKey] || 'overview'
    : matchedCustomerId
    ? fromParam || 'cust-all'
    : matchedRetailerId
    ? fromParam || 'ret-all'
    : matchedWholesalerId
    ? fromParam || 'ws-all'
    : matchedB2cOrderId
    ? fromParam || 'b2c-orders-all'
    : matchedB2bOrderId
    ? fromParam || 'b2b-orders-all'
    : matchedDetailType
    ? requestedTab || ENTITY_BACK_TAB[matchedDetailType]?.tab || 'overview'
    : resolveTabFromRoute(location.pathname, requestedTab, firstPermitted);
  const [activeTab, setActiveTabState] = useState(initialTab);
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (matchedKpiKey) {
      const kpiTab = KPI_PARENT_TAB_MAP[matchedKpiKey] || 'overview';
      setActiveTabState((prev) => (prev === kpiTab ? prev : kpiTab));
      return;
    }
    if (matchedCustomerId) {
      const custTab = fromParam || 'cust-all';
      setActiveTabState((prev) => (prev === custTab ? prev : custTab));
      return;
    }
    if (matchedRetailerId) {
      const retTab = fromParam || 'ret-all';
      setActiveTabState((prev) => (prev === retTab ? prev : retTab));
      return;
    }
    if (matchedWholesalerId) {
      const wsTab = fromParam || 'ws-all';
      setActiveTabState((prev) => (prev === wsTab ? prev : wsTab));
      return;
    }
    if (matchedB2cOrderId) {
      const ordTab = fromParam || 'b2c-orders-all';
      setActiveTabState((prev) => (prev === ordTab ? prev : ordTab));
      return;
    }
    if (matchedB2bOrderId) {
      const b2bTab = fromParam || 'b2b-orders-all';
      setActiveTabState((prev) => (prev === b2bTab ? prev : b2bTab));
      return;
    }
    if (matchedDetailType) {
      const parentTab = fromParam || ENTITY_BACK_TAB[matchedDetailType]?.tab || 'overview';
      setActiveTabState((prev) => (prev === parentTab ? prev : parentTab));
      return;
    }
    const resolved = resolveTabFromRoute(location.pathname, requestedTab, firstPermitted);
    setActiveTabState((prev) => (prev === resolved ? prev : resolved));
  }, [location.pathname, requestedTab, firstPermitted, matchedDetailType, matchedKpiKey, fromParam]);

  const setActiveTab = useCallback(
    (tabId: string, queryExtras?: Record<string, string>) => {
      setActiveTabState(tabId);
      const nextParams: Record<string, string> = { tab: tabId, ...(queryExtras || {}) };
      if (location.pathname !== '/admin') {
        const qs = new URLSearchParams(nextParams).toString();
        navigate(`/admin?${qs}`, { replace: true });
      } else {
        setSearchParams(nextParams, { replace: true });
      }
    },
    [location.pathname, navigate, setSearchParams]
  );

  const notify = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 4000);
  }, []);

  const activeSpec = ADMIN_37_MODULES.find((m) => m.id === activeTab);
  const isPermitted = hasAdminPermission(user, activeSpec?.permission);

  return (
    <AdminLayout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      detailBreadcrumb={
        matchedCustomerId
          ? `customer #${matchedCustomerId.slice(-6)}`
          : matchedRetailerId
          ? `retailer #${matchedRetailerId.slice(-6)}`
          : matchedWholesalerId
          ? `wholesaler #${matchedWholesalerId.slice(-6)}`
          : matchedB2cOrderId
          ? `order #${matchedB2cOrderId.slice(-6)}`
          : matchedB2bOrderId
          ? `PO #${matchedB2bOrderId.slice(-6)}`
          : matchedDetailType
          ? `${matchedDetailType} #${matchedDetailId?.slice(-6)}`
          : matchedKpiKey
          ? `KPI: ${matchedKpiKey}`
          : undefined
      }
    >
      {toast && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast('')} className="underline ml-3">
            {t('common:actions.dismiss')}
          </button>
        </div>
      )}

      {matchedKpiKey ? (
        <AdminKpiDrilldownPage kpiKey={matchedKpiKey} />
      ) : matchedCustomerId ? (
        <AdminCustomerDetailPage customerId={matchedCustomerId} backTab={fromParam || 'cust-all'} onNotify={notify} />
      ) : matchedRetailerId ? (
        <AdminRetailerDetailPage retailerId={matchedRetailerId} backTab={fromParam || 'ret-all'} onNotify={notify} />
      ) : matchedWholesalerId ? (
        <AdminWholesalerDetailPage wholesalerId={matchedWholesalerId} backTab={fromParam || 'ws-all'} onNotify={notify} />
      ) : matchedB2cOrderId ? (
        <AdminB2cOrderDetailPage orderId={matchedB2cOrderId} backTab={fromParam || 'b2c-orders-all'} onNotify={notify} />
      ) : matchedB2bOrderId ? (
        <AdminB2bOrderDetailPage orderId={matchedB2bOrderId} backTab={fromParam || 'b2b-orders-all'} onNotify={notify} />
      ) : matchedDetailType === 'customer' && matchedDetailId ? (
        <AdminCustomerDetailPage customerId={matchedDetailId} backTab={fromParam || 'cust-all'} onNotify={notify} />
      ) : matchedDetailType === 'shop' && matchedDetailId ? (
        <AdminRetailerDetailPage retailerId={matchedDetailId} backTab={fromParam || 'ret-all'} onNotify={notify} />
      ) : matchedDetailType === 'wholesaler' && matchedDetailId ? (
        <AdminWholesalerDetailPage wholesalerId={matchedDetailId} backTab={fromParam || 'ws-all'} onNotify={notify} />
      ) : matchedDetailType && matchedDetailId ? (
        <AdminRecordDetailPage entityType={matchedDetailType} recordId={matchedDetailId} onNotify={notify} />
      ) : !isPermitted ? (
        <Card className="p-8 text-center space-y-2">
          <h2 className="text-base font-extrabold text-rose-700">{isHindi ? 'प्रतिबंधित मॉड्यूल' : 'Restricted Module'}</h2>
          <p className="text-xs text-slate-600">
            {isHindi ? (
              `आपकी सौंपी गई स्टाफ भूमिका (${user?.adminStaffRole || user?.activeRole}) के पास अनुमति ${activeSpec?.permission} नहीं है।`
            ) : (
              <>
                Your assigned staff role ({user?.adminStaffRole || user?.activeRole}) does not grant permission{' '}
                <code>{activeSpec?.permission}</code>.
              </>
            )}
          </p>
        </Card>
      ) : LOCATION_TABS.has(activeTab) ? (
        <AdminLocationManagement tab={activeTab} onNotify={notify} />
      ) : CATALOGUE_SIDEBAR_TABS.has(activeTab) || activeTab === 'master-catalogue' || activeTab === 'catalogue-approvals' ? (
        <AdminCatalogueManagement initialTab={mapSidebarTabToCatalogueSubTab(activeTab)} onNotify={notify} />
      ) : CUSTOMER_SIDEBAR_TABS.has(activeTab) || activeTab === 'customers' ? (
        <AdminCustomerManagement tab={activeTab} onNotify={notify} />
      ) : RETAILER_SIDEBAR_TABS.has(activeTab) || activeTab === 'shops' ? (
        <AdminRetailerManagement tab={activeTab} onNotify={notify} />
      ) : WHOLESALER_SIDEBAR_TABS.has(activeTab) || activeTab === 'wholesalers' ? (
        <AdminWholesalerManagement tab={activeTab} onNotify={notify} />
      ) : B2C_ORDER_SIDEBAR_TABS.has(activeTab) || activeTab === 'b2c-orders' ? (
        <AdminB2cOrderManagement tab={activeTab} onNotify={notify} />
      ) : B2B_ORDER_SIDEBAR_TABS.has(activeTab) || activeTab === 'b2b-orders' ? (
        <AdminB2bOrderManagement tab={activeTab} onNotify={notify} />
      ) : CUSTOMER_PROMO_SIDEBAR_TABS.has(activeTab) || activeTab === 'customer-promotions' ? (
        <AdminCustomerPromotions tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : B2B_PROMO_SIDEBAR_TABS.has(activeTab) || activeTab === 'b2b-promotions' ? (
        <AdminB2bPromotions tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : COMMISSION_SIDEBAR_TABS.has(activeTab) || activeTab === 'commission-management' ? (
        <AdminCommissionManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : FINANCE_SIDEBAR_TABS.has(activeTab) || activeTab === 'finance-management' ? (
        <AdminFinanceManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : CREDIT_SIDEBAR_TABS.has(activeTab) || activeTab === 'credit-management' ? (
        <AdminCreditManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : LENDER_SIDEBAR_TABS.has(activeTab) ? (
        <AdminLenderManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : REPORTS_SIDEBAR_TABS.has(activeTab) ? (
        <AdminReportsManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : RBAC_SIDEBAR_TABS.has(activeTab) ? (
        <AdminRbacManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : CMS_SIDEBAR_TABS.has(activeTab) ? (
        <AdminCmsManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : HOMEPAGE_SIDEBAR_TABS.has(activeTab) ? (
        <AdminHomepageManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : LEGAL_SIDEBAR_TABS.has(activeTab) ? (
        <AdminLegalManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : SUPPORT_SIDEBAR_TABS.has(activeTab) ? (
        <AdminSupportManagement tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : SYSTEM_SETTINGS_TABS.has(activeTab) ? (
        <AdminSystemSettings tab={activeTab} onNotify={notify} onNavigateTab={setActiveTab} />
      ) : activeTab === 'overview' || activeTab === 'reports-analytics' ? (
        <AdminOverview
          mode={activeTab === 'reports-analytics' ? 'reports' : 'overview'}
          onNavigateTab={setActiveTab}
        />
      ) : activeTab === 'business-buyers' ? (
        <AdminBusinessBuyersModule onNotify={notify} />
      ) : activeTab === 'categories' ? (
        <div className="space-y-5">
          <AdminCatalogueManagement initialTab="categories" onNotify={notify} />
          <AdminB2BCategoriesPanel onNotify={notify} />
        </div>
      ) : ENTITIES_TABS.has(activeTab) ? (
        <AdminEntitiesAndOrders tab={activeTab} onNotify={notify} />
      ) : FINANCE_TABS.has(activeTab) ? (
        <AdminFinanceCredit tab={activeTab} onNotify={notify} />
      ) : (
        <AdminRevenueGovernance tab={activeTab} onNotify={notify} />
      )}
    </AdminLayout>
  );
}
