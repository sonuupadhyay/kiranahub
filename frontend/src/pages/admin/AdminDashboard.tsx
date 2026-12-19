import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AdminLayout, ADMIN_37_MODULES, hasAdminPermission } from '../../layouts/AdminLayout';
import { useAppStore } from '../../store/useAppStore';
import { useLanguage } from '../../hooks/useLanguage';
import { Card } from '../../components/ui/Primitives';
import { AdminOverview } from './AdminOverview';

export function AdminDashboard() {
  const user = useAppStore((s) => s.user);
  const { isHindi } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTabState] = useState('overview');

  useEffect(() => {
    if (location.pathname !== '/admin') {
      navigate('/admin?tab=overview', { replace: true });
    }
    setActiveTabState('overview');
  }, [location.pathname, navigate]);

  const setActiveTab = (tabId: string) => {
    const resolved = ADMIN_37_MODULES.some((m) => m.id === tabId) ? tabId : 'overview';
    setActiveTabState(resolved);
    if (location.pathname !== '/admin') {
      navigate(`/admin?tab=${encodeURIComponent(resolved)}`, { replace: true });
    } else {
      setSearchParams({ tab: resolved }, { replace: true });
    }
  };

  const activeSpec = ADMIN_37_MODULES[0];
  const isPermitted = hasAdminPermission(user, activeSpec?.permission);

  return (
    <AdminLayout activeTab={activeTab} onTabChange={setActiveTab}>
      {!isPermitted ? (
        <Card className="p-8 text-center space-y-2">
          <h2 className="text-base font-extrabold text-rose-700">
            {isHindi ? 'प्रतिबंधित मॉड्यूल' : 'Restricted Module'}
          </h2>
          <p className="text-xs text-slate-600">
            {isHindi
              ? `आपकी सौंपी गई स्टाफ भूमिका (${user?.adminStaffRole || user?.activeRole}) के पास अनुमति ${activeSpec?.permission} नहीं है।`
              : (
                <>
                  Your assigned staff role ({user?.adminStaffRole || user?.activeRole}) does not grant permission{' '}
                  <code>{activeSpec?.permission}</code>.
                </>
              )}
          </p>
        </Card>
      ) : (
        <AdminOverview mode="overview" onNavigateTab={setActiveTab} />
      )}
    </AdminLayout>
  );
}
