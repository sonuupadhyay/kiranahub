import type { AuthUser, RoleName } from '../store/useAppStore';

export type PortalMode = 'customer' | 'admin' | 'shopkeeper' | 'wholesaler' | 'business' | 'delivery';

export interface PortalMeta {
  mode: PortalMode;
  label: string;
  port: number;
  homePath: string;
  loginPath: string;
  requiredRole?: RoleName;
  defaultMobile: string;
}

export const PORTAL_CONFIG: Record<PortalMode, PortalMeta> = {
  customer: {
    mode: 'customer',
    label: 'Customer Storefront',
    port: 5173,
    homePath: '/',
    loginPath: '/login',
    defaultMobile: '9826000001',
  },
  admin: {
    mode: 'admin',
    label: 'Enterprise Admin',
    port: 5175,
    homePath: '/admin',
    loginPath: '/admin/login',
    requiredRole: 'admin',
    defaultMobile: '8319955741',
  },
  shopkeeper: {
    mode: 'shopkeeper',
    label: 'Retail Shopkeeper',
    port: 5177,
    homePath: '/dashboard/shopkeeper',
    loginPath: '/login',
    requiredRole: 'retail_shopkeeper',
    defaultMobile: '9827000001',
  },
  wholesaler: {
    mode: 'wholesaler',
    label: 'Wholesaler & Distributor',
    port: 5176,
    homePath: '/dashboard/wholesaler',
    loginPath: '/login',
    requiredRole: 'wholesaler',
    defaultMobile: '9829000001',
  },
  business: {
    mode: 'business',
    label: 'Business Buyer (B2B)',
    port: 5178,
    homePath: '/dashboard/business',
    loginPath: '/login',
    requiredRole: 'business_buyer',
    defaultMobile: '9828000001',
  },
  delivery: {
    mode: 'delivery',
    label: 'Delivery Partner',
    port: 5179,
    homePath: '/dashboard/delivery',
    loginPath: '/login',
    requiredRole: 'delivery_partner',
    defaultMobile: '9825000001',
  },
};

const VALID_PORTALS = new Set<PortalMode>(['customer', 'admin', 'shopkeeper', 'wholesaler', 'business', 'delivery']);

export function resolveCurrentPortal(): PortalMode {
  const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
  if (
    host === 'kiranahub-admin-seven.vercel.app' ||
    host.startsWith('kiranahub-admin') ||
    host === 'rashanhub-admin.onrender.com'
  ) {
    return 'admin';
  }
  if (
    host === 'kiranahub-wholesaler.vercel.app' ||
    host.startsWith('kiranahub-wholesaler') ||
    host === 'rashanhub-wholesaler.onrender.com'
  ) {
    return 'wholesaler';
  }
  if (
    host === 'retailerkiranahub.vercel.app' ||
    host.startsWith('retailerkiranahub') ||
    host.startsWith('kiranahub-retailer') ||
    host.startsWith('kiranahub-shopkeeper') ||
    host === 'rashanhub-retailer.onrender.com'
  ) {
    return 'shopkeeper';
  }
  const rawEnvMode = String(import.meta.env.VITE_PORTAL_MODE || '').trim().toLowerCase();
  const rawViteMode = String(import.meta.env.MODE || '').trim().toLowerCase();
  const candidate = (rawEnvMode === 'business-buyer' ? 'business' : rawEnvMode) || (rawViteMode === 'business-buyer' ? 'business' : rawViteMode);
  const envMode = candidate as PortalMode;
  if (VALID_PORTALS.has(envMode)) {
    return envMode;
  }
  return 'customer';
}

export const CURRENT_PORTAL: PortalMode = resolveCurrentPortal();

export function isAuthorizedAdminUser(user: AuthUser | null): boolean {
  if (!user) return false;
  const roles = Array.isArray(user.roles) ? user.roles : [];
  const perms = Array.isArray(user.adminPermissions) ? user.adminPermissions : [];
  return Boolean(
    roles.includes('super_admin') ||
      roles.includes('admin') ||
      user.activeRole === 'super_admin' ||
      user.activeRole === 'admin' ||
      user.adminStaffRole ||
      perms.length > 0
  );
}

export function isAuthorizedForPortalRole(user: AuthUser | null, requiredRole?: RoleName): boolean {
  if (!user) return false;
  if (!requiredRole) return true;
  if (requiredRole === 'admin' || requiredRole === 'super_admin') {
    return isAuthorizedAdminUser(user);
  }
  const roles = Array.isArray(user.roles) ? user.roles : [];
  return Boolean(roles.includes(requiredRole) || user.activeRole === requiredRole);
}
