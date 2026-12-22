import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { useLanguage } from '../hooks/useLanguage';
import { usePermissions } from '../utils/rbac';
import { Card } from './ui/Primitives';

export function AccessDeniedCard({ missingPermission }: { missingPermission?: string }) {
  const { isHindi } = useLanguage();
  const { roleCode } = usePermissions();
  return (
    <Card className="p-8 text-center space-y-2.5 border-rose-200/70 bg-rose-50/40">
      <div className="mx-auto w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center">
        <ShieldAlert className="w-5 h-5" />
      </div>
      <h2 className="text-base font-extrabold text-rose-800">
        {isHindi ? '403 — पहुँच अस्वीकृत' : '403 — Access Denied'}
      </h2>
      <p className="text-xs text-slate-600 max-w-md mx-auto">
        {isHindi
          ? `आपकी भूमिका (${roleCode || 'staff'}) के पास इस अनुभाग के लिए आवश्यक अनुमति (${missingPermission || 'authorized'}) नहीं है।`
          : `Your assigned role (${roleCode || 'staff'}) does not grant permission (${missingPermission || 'authorized'}) to access this resource.`}
      </p>
    </Card>
  );
}

export function PermissionGuard({
  permission,
  anyOf,
  allOf,
  fallback = null,
  showDeniedCard = false,
  children,
}: {
  permission?: string;
  anyOf?: string[];
  allOf?: string[];
  fallback?: React.ReactNode;
  showDeniedCard?: boolean;
  children: React.ReactNode;
}) {
  const { can, canAny, canAll } = usePermissions();
  let allowed = true;
  if (permission) allowed = allowed && can(permission);
  if (anyOf && anyOf.length > 0) allowed = allowed && canAny(anyOf);
  if (allOf && allOf.length > 0) allowed = allowed && canAll(allOf);

  if (!allowed) {
    if (showDeniedCard) return <AccessDeniedCard missingPermission={permission || anyOf?.[0] || allOf?.[0]} />;
    return <>{fallback}</>;
  }
  return <>{children}</>;
}

export const CanAccess = PermissionGuard;
