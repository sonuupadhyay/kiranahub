import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import {
  WholesalerErpLayout,
  WholesalerGlobalSearchResult,
} from '../../layouts/WholesalerErpLayout';
import { WholesalerOverviewModule, WholesalerDashboardNavFilter } from './modules/WholesalerOverviewModule';
import { WholesalerOnboardingProfileModule } from './modules/WholesalerOnboardingProfileModule';
import { WholesalerProductsPricingModule } from './modules/WholesalerProductsPricingModule';
import { WholesalerInventoryWarehouseModule } from './modules/WholesalerInventoryWarehouseModule';
import { WholesalerRetailersModule } from './modules/WholesalerRetailersModule';
import { WholesalerOrdersRfqsModule } from './modules/WholesalerOrdersRfqsModule';
import { WholesalerCreditFinanceInvoicesModule } from './modules/WholesalerCreditFinanceInvoicesModule';
import { WholesalerLogisticsPromosReportsModule } from './modules/WholesalerLogisticsPromosReportsModule';
import { WholesalerSecurityModule } from './modules/WholesalerSecurityModule';

const TAB_ALIASES: Record<string, string> = {
  service_areas: 'profile',
  payments: 'finance',
  documents: 'onboarding',
  settlements: 'finance',
  supplier_credit: 'credit',
  contracts: 'retailers',
  deliveries: 'logistics',
};

export function WholesalerDashboard({ defaultTab = 'overview' }: { defaultTab?: string }) {
  const resolveTab = (t: string) => TAB_ALIASES[t] || t || 'overview';
  const [activeTab, setActiveTab] = useState(resolveTab(defaultTab));
  const [navFilter, setNavFilter] = useState<WholesalerDashboardNavFilter>({});
  const [bannerMsg, setBannerMsg] = useState('');

  useEffect(() => {
    setActiveTab(resolveTab(defaultTab));
  }, [defaultTab]);

  const handleDashboardNavigate = (tab: string, filter?: WholesalerDashboardNavFilter) => {
    setNavFilter(filter || {});
    setActiveTab(resolveTab(tab));
  };

  const notify = (text: string) => {
    setBannerMsg(text);
    window.setTimeout(() => setBannerMsg(''), 4500);
  };

  const { data: profile } = useQuery({
    queryKey: ['ws-profile'],
    queryFn: async () => (await api.get('/wholesalers/profile')).data.data,
  });

  const { data: dashData } = useQuery({
    queryKey: ['ws-live-dashboard', 'this_month', '', '', 10, 'monthly'],
    queryFn: async () => (await api.get('/wholesaler/dashboard?range=this_month')).data.data,
  });

  const { data: products = [] } = useQuery({
    queryKey: ['ws-erp-products', '', ''],
    queryFn: async () => (await api.get('/wholesalers/erp/products')).data.data,
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['ws-erp-orders', 'all', ''],
    queryFn: async () => (await api.get('/wholesalers/erp/orders')).data.data,
  });

  const { data: retailers = [] } = useQuery({
    queryKey: ['ws-erp-retailers', 'all', ''],
    queryFn: async () => (await api.get('/wholesalers/erp/retailers')).data.data,
  });

  const globalSearchItems = useMemo<WholesalerGlobalSearchResult[]>(() => {
    const prodHits = (products as Array<{ name: string; sku: string; brand: string }>).map((p) => ({
      type: 'product' as const,
      title: p.name,
      subtitle: `${p.brand} · SKU ${p.sku}`,
      tab: 'products',
    }));
    const orderHits = (orders as Array<{ orderNumber: string; status: string; buyerId?: { fullName?: string } }>).map((o) => ({
      type: 'order' as const,
      title: o.orderNumber,
      subtitle: `${o.buyerId?.fullName || 'Retailer'} · ${o.status}`,
      tab: 'orders',
    }));
    const retHits = (retailers as Array<{ businessName: string; mobile: string; pincode?: string }>).map((r) => ({
      type: 'retailer' as const,
      title: r.businessName,
      subtitle: `+91 ${r.mobile} · ${r.pincode || ''}`,
      tab: 'retailers',
    }));
    return [...prodHits, ...orderHits, ...retHits];
  }, [products, orders, retailers]);

  const badges = useMemo(() => {
    const ordStats = dashData?.stats?.orders || {};
    const prodStats = dashData?.stats?.products || {};
    return {
      orders: ordStats.pendingOrders || undefined,
      inventory: prodStats.lowStock || undefined,
      products: prodStats.totalProducts || undefined,
    };
  }, [dashData]);

  return (
    <WholesalerErpLayout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      wholesalerProfile={profile}
      badges={badges}
      globalSearchItems={globalSearchItems}
    >
      {bannerMsg && (
        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900 shadow-xs">
          {bannerMsg}
        </div>
      )}

      {activeTab === 'overview' && <WholesalerOverviewModule onNavigate={handleDashboardNavigate} />}
      {(activeTab === 'onboarding' || activeTab === 'profile') && (
        <WholesalerOnboardingProfileModule mode={activeTab} notify={notify} />
      )}
      {(activeTab === 'products' || activeTab === 'bulk_import') && (
        <WholesalerProductsPricingModule
          mode={activeTab}
          initialSearch={navFilter.productsSearch}
          notify={notify}
        />
      )}
      {(activeTab === 'inventory' || activeTab === 'warehouses') && (
        <WholesalerInventoryWarehouseModule
          mode={activeTab}
          initialStockFilter={navFilter.inventoryStock}
          notify={notify}
        />
      )}
      {activeTab === 'retailers' && (
        <WholesalerRetailersModule
          initialStatus={navFilter.retailersStatus}
          initialSearch={navFilter.retailersSearch}
          initialSelectedId={navFilter.retailerRelId}
          notify={notify}
        />
      )}
      {(activeTab === 'orders' || activeTab === 'rfqs' || activeTab === 'returns') && (
        <WholesalerOrdersRfqsModule
          mode={activeTab}
          initialStatusFilter={navFilter.ordersStatus}
          notify={notify}
        />
      )}
      {(activeTab === 'credit' ||
        activeTab === 'invoices' ||
        activeTab === 'finance' ||
        activeTab === 'commissions') && (
        <WholesalerCreditFinanceInvoicesModule
          mode={activeTab}
          initialCreditFilter={navFilter.creditFilter}
          notify={notify}
        />
      )}
      {activeTab === 'security' && <WholesalerSecurityModule notify={notify} />}
      {(activeTab === 'logistics' ||
        activeTab === 'promotions' ||
        activeTab === 'reports' ||
        activeTab === 'growth' ||
        activeTab === 'staff' ||
        activeTab === 'notifications' ||
        activeTab === 'support' ||
        activeTab === 'agreements' ||
        activeTab === 'settings') && (
        <WholesalerLogisticsPromosReportsModule mode={activeTab} notify={notify} />
      )}
    </WholesalerErpLayout>
  );
}
