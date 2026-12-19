import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AdminLayout, hasAdminPermission } from '../../layouts/AdminLayout';
import { useAppStore } from '../../store/useAppStore';
import { useLanguage } from '../../hooks/useLanguage';
import { Card } from '../../components/ui/Primitives';

export function AdminDashboard() {
  const user = useAppStore((s) => s.user);
  const { isHindi } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname !== '/admin') {
      navigate('/admin', { replace: true });
    }
  }, [location.pathname, navigate]);

  const isPermitted = hasAdminPermission(user, 'dashboard.view');

  return (
    <AdminLayout activeTab="overview" onTabChange={() => undefined}>
      {!isPermitted ? (
        <Card className="p-8 text-center space-y-2">
          <h2 className="text-base font-extrabold text-rose-700">
            {isHindi ? 'प्रतिबंधित मॉड्यूल' : 'Restricted Module'}
          </h2>
          <p className="text-xs text-slate-600">
            {isHindi
              ? `आपकी सौंपी गई स्टाफ भूमिका (${user?.adminStaffRole || user?.activeRole}) के पास अनुमति dashboard.view नहीं है।`
              : (
                <>
                  Your assigned staff role ({user?.adminStaffRole || user?.activeRole}) does not grant permission{' '}
                  <code>dashboard.view</code>.
                </>
              )}
          </p>
        </Card>
      ) : null}
    </AdminLayout>
  );
}
