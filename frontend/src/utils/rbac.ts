import { useCallback, useEffect } from 'react';
import { api } from '../services/api';
import { AuthUser, useAppStore } from '../store/useAppStore';

export function hasPermission(user: AuthUser | null | undefined, permission?: string): boolean {
  if (!user) return false;
  if (!permission) return true;
  if (user.activeRole === 'super_admin' || user.roles?.includes('super_admin')) return true;

  const denied = user.adminDeniedPermissions || [];
  if (denied.includes(permission)) return false;

  const perms = user.adminPermissions || [];
  if (perms.includes(permission)) return true;

  if (
    permission.startsWith('customers.') &&
    permission !== 'customers.view_sensitive' &&
    permission !== 'customers.manage_wallet' &&
    perms.includes('customers.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('retailers.') &&
    permission !== 'retailers.view_sensitive' &&
    perms.includes('shops.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('wholesalers.') &&
    permission !== 'wholesalers.view_sensitive' &&
    perms.includes('wholesalers.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('orders.') &&
    permission !== 'orders.view_sensitive' &&
    permission !== 'orders.manage_refunds' &&
    perms.includes('orders.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('b2b_orders.') &&
    permission !== 'b2b_orders.view_sensitive' &&
    perms.includes('b2b_orders.manage')
  ) {
    return true;
  }
  if (permission.startsWith('promotions.') && perms.includes('promotions.manage')) return true;
  if (permission.startsWith('b2b_promotions.') && perms.includes('b2b_promotions.manage')) return true;
  if (
    permission.startsWith('commissions.') &&
    permission !== 'commissions.approve' &&
    permission !== 'commissions.settings' &&
    perms.includes('commissions.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('finance.') &&
    permission !== 'finance.approve_journal' &&
    permission !== 'finance.settings' &&
    perms.includes('finance.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('credit.') &&
    permission !== 'credit.approve_adjustment' &&
    permission !== 'credit.settings' &&
    perms.includes('credit.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('lenders.') &&
    permission !== 'lenders.approve_production' &&
    permission !== 'lenders.manage_credentials' &&
    permission !== 'lenders.settings' &&
    perms.includes('lenders.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('reports.') &&
    permission !== 'reports.schedule' &&
    permission !== 'reports.custom_builder' &&
    permission !== 'reports.settings' &&
    perms.includes('reports.view')
  ) {
    return true;
  }
  if (permission.startsWith('locations.') && perms.includes('pincodes.manage')) return true;
  if (permission.startsWith('catalogue.') && perms.includes('categories.manage')) return true;
  if (permission.startsWith('governance.') && perms.includes('cms.manage')) return true;
  if (
    permission.startsWith('cms.') &&
    permission !== 'cms.approve' &&
    permission !== 'cms.delete' &&
    permission !== 'cms.manage_settings' &&
    perms.includes('cms.manage')
  ) {
    return true;
  }
  if (
    permission.startsWith('rbac.') &&
    permission !== 'rbac.delete' &&
    permission !== 'rbac.manage_security' &&
    perms.includes('staff.manage')
  ) {
    return true;
  }
  return false;
}

export function hasAnyPermission(user: AuthUser | null | undefined, permissions: string[]): boolean {
  return permissions.some((p) => hasPermission(user, p));
}

export function hasAllPermissions(user: AuthUser | null | undefined, permissions: string[]): boolean {
  return permissions.every((p) => hasPermission(user, p));
}

export function usePermissions() {
  const user = useAppStore((s) => s.user);
  const accessToken = useAppStore((s) => s.accessToken);
  const setAuth = useAppStore((s) => s.setAuth);
  const logout = useAppStore((s) => s.logout);

  const can = useCallback((permission?: string) => hasPermission(user, permission), [user]);
  const canAny = useCallback((permissions: string[]) => hasAnyPermission(user, permissions), [user]);
  const canAll = useCallback((permissions: string[]) => hasAllPermissions(user, permissions), [user]);

  const refreshPermissions = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await api.get('/auth/me');
      const freshUser = res.data?.data?.user;
      if (freshUser) {
        setAuth({ accessToken, user: freshUser });
      }
    } catch {
      // If token invalidated by deactivation or role update, handled by axios / auth guard
    }
  }, [accessToken, setAuth]);

  return {
    user,
    roleCode: user?.adminStaffRole || user?.activeRole || null,
    permissions: user?.adminPermissions || [],
    deniedPermissions: user?.adminDeniedPermissions || [],
    isSuperAdmin: Boolean(user?.activeRole === 'super_admin' || user?.roles?.includes('super_admin')),
    can,
    canAny,
    canAll,
    refreshPermissions,
    logout,
  };
}

export function useSyncPermissionsOnMount() {
  const { refreshPermissions } = usePermissions();
  const accessToken = useAppStore((s) => s.accessToken);
  useEffect(() => {
    if (accessToken) {
      refreshPermissions();
    }
  }, [accessToken, refreshPermissions]);
}
