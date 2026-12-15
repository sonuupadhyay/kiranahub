import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AdminLayout, ADMIN_37_MODULES, hasAdminPermission } from '../../layouts/AdminLayout';
import { useAppStore } from '../../store/useAppStore';
import { Card } from '../../components/ui/Primitives';
import { AdminOverview } from './AdminOverview';
import { AdminEntitiesAndOrders } from './AdminEntitiesAndOrders';
import { AdminFinanceCredit } from './AdminFinanceCredit';
import { AdminRevenueGovernance } from './AdminRevenueGovernance';

const ENTITIES_TABS = new Set([
  'customers',
  'business-buyers',
  'shops',
  'wholesalers',
  'delivery-partners',
  'seller-verification',
  'pincodes',
  'service-areas',
  'categories',
  'product-moderation',
  'b2c-orders',
  'b2b-orders',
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
  const user = useAppStore((s) => s.user);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const firstPermitted = ADMIN_37_MODULES.find((m) => hasAdminPermission(user, m.permission))?.id || 'overview';
  const initialTab =
    requestedTab && ADMIN_37_MODULES.some((m) => m.id === requestedTab) ? requestedTab : firstPermitted;
  const [activeTab, setActiveTabState] = useState(initialTab);
  const [toast, setToast] = useState('');

  const setActiveTab = (tabId: string) => {
    setActiveTabState(tabId);
    setSearchParams({ tab: tabId }, { replace: true });
  };

  const notify = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 4000);
  };

  const activeSpec = ADMIN_37_MODULES.find((m) => m.id === activeTab);
  const isPermitted = hasAdminPermission(user, activeSpec?.permission);

  return (
    <AdminLayout activeTab={activeTab} onTabChange={setActiveTab}>
      {toast && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast('')} className="underline ml-3">Dismiss</button>
        </div>
      )}

      {!isPermitted ? (
        <Card className="p-8 text-center space-y-2">
          <h2 className="text-base font-extrabold text-rose-700">Restricted Module</h2>
          <p className="text-xs text-slate-600">
            Your assigned staff role ({user?.adminStaffRole || user?.activeRole}) does not grant permission{' '}
            <code>{activeSpec?.permission}</code>.
          </p>
        </Card>
      ) : activeTab === 'overview' || activeTab === 'reports-analytics' ? (
        <AdminOverview
          mode={activeTab === 'reports-analytics' ? 'reports' : 'overview'}
          onNavigateTab={setActiveTab}
        />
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
