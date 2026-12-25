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
import {
  ProductSubmenuMode,
  WholesalerProductManagementModule,
} from './modules/WholesalerProductManagementModule';
import {
  PricingSubmenuMode,
  WholesalerPricingModule,
} from './modules/WholesalerPricingModule';
import { WholesalerInventoryWarehouseModule } from './modules/WholesalerInventoryWarehouseModule';
import {
  InventorySubmenuMode,
  WholesalerInventoryModule,
} from './modules/WholesalerInventoryModule';
import {
  RetailerSubmenuMode,
  WholesalerRetailersModule,
} from './modules/WholesalerRetailersModule';
import {
  B2bOrderSubmenuMode,
  WholesalerB2bOrdersModule,
} from './modules/WholesalerB2bOrdersModule';
import {
  CreditSubmenuMode,
  WholesalerCreditModule,
} from './modules/WholesalerCreditModule';
import {
  InvoiceSubmenuMode,
  WholesalerInvoicesModule,
} from './modules/WholesalerInvoicesModule';
import {
  LogisticsSubmenuMode,
  WholesalerLogisticsModule,
} from './modules/WholesalerLogisticsModule';
import {
  FinanceSubmenuMode,
  WholesalerFinanceModule,
} from './modules/WholesalerFinanceModule';
import {
  PromoSubmenuMode,
  WholesalerPromotionsModule,
} from './modules/WholesalerPromotionsModule';
import {
  ReportSubmenuMode,
  WholesalerReportsModule,
} from './modules/WholesalerReportsModule';
import {
  StaffWarehouseSubmenuMode,
  WholesalerStaffWarehouseModule,
} from './modules/WholesalerStaffWarehouseModule';
import {
  SettingsSubmenuMode,
  WholesalerSettingsModule,
} from './modules/WholesalerSettingsModule';
import { WholesalerOrdersRfqsModule } from './modules/WholesalerOrdersRfqsModule';
import { WholesalerCreditFinanceInvoicesModule } from './modules/WholesalerCreditFinanceInvoicesModule';
import { WholesalerLogisticsPromosReportsModule } from './modules/WholesalerLogisticsPromosReportsModule';
import { WholesalerSecurityModule } from './modules/WholesalerSecurityModule';

const TAB_ALIASES: Record<string, string> = {
  products: 'products_all',
  pricing: 'pricing_dashboard',
  inventory: 'inventory_dashboard',
  retailers: 'retailers_dashboard',
  orders: 'orders_all',
  credit: 'credit_dashboard',
  invoices: 'invoices_dashboard',
  logistics: 'logistics_dashboard',
  finance: 'finance_dashboard',
  promotions: 'promos_dashboard',
  reports: 'reports_dashboard',
  staff: 'staff_add',
  warehouses: 'staff_warehouses',
  staff_warehouse: 'staff_add',
  settings: 'settings_dashboard',
  service_areas: 'profile',
  payments: 'finance_transactions',
  documents: 'onboarding',
  settlements: 'finance_pending_settlement',
  supplier_credit: 'credit_dashboard',
  contracts: 'retailers',
  deliveries: 'logistics_all',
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

  const { data: productsMeta } = useQuery({
    queryKey: ['ws-products', 'counts'],
    queryFn: async () => (await api.get('/wholesaler/products?limit=1')).data.data,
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
      tab: 'products_all',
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
    const pc = productsMeta?.counts || {};
    return {
      orders: ordStats.pendingOrders || undefined,
      inventory: prodStats.lowStock || undefined,
      products: pc.all ?? (prodStats.totalProducts || undefined),
      products_all: pc.all || undefined,
      products_pending: pc.pending_approval || undefined,
      products_approved: pc.approved || undefined,
      products_rejected: pc.rejected || undefined,
      products_draft: pc.draft || undefined,
      products_active: pc.active || undefined,
      products_inactive: pc.inactive || undefined,
      products_out_of_stock: pc.out_of_stock || undefined,
      products_variants: pc.variants || undefined,
    };
  }, [dashData, productsMeta]);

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
      {activeTab.startsWith('products_') && (
        <WholesalerProductManagementModule
          mode={activeTab as ProductSubmenuMode}
          initialSearch={navFilter.productsSearch}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('pricing_') && (
        <WholesalerPricingModule
          mode={activeTab as PricingSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('inventory_') && (
        <WholesalerInventoryModule
          mode={activeTab as InventorySubmenuMode}
          initialStockFilter={navFilter.inventoryStock === 'low' ? 'low_stock' : navFilter.inventoryStock === 'out' ? 'out_of_stock' : undefined}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {(activeTab === 'onboarding' || activeTab === 'profile') && (
        <WholesalerOnboardingProfileModule mode={activeTab} notify={notify} />
      )}
      {activeTab === 'bulk_import' && (
        <WholesalerProductsPricingModule
          mode="bulk_import"
          initialSearch={navFilter.productsSearch}
          notify={notify}
        />
      )}
      {activeTab === 'warehouses' && (
        <WholesalerInventoryWarehouseModule
          mode="warehouses"
          initialStockFilter={navFilter.inventoryStock}
          notify={notify}
        />
      )}
      {activeTab.startsWith('retailers_') && (
        <WholesalerRetailersModule
          mode={activeTab as RetailerSubmenuMode}
          initialStatus={navFilter.retailersStatus}
          initialSearch={navFilter.retailersSearch}
          initialSelectedId={navFilter.retailerRelId}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('orders_') && (
        <WholesalerB2bOrdersModule
          mode={activeTab as B2bOrderSubmenuMode}
          initialStatusFilter={navFilter.ordersStatus}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {(activeTab === 'rfqs' || activeTab === 'returns') && (
        <WholesalerOrdersRfqsModule
          mode={activeTab}
          initialStatusFilter={navFilter.ordersStatus}
          notify={notify}
        />
      )}
      {activeTab.startsWith('credit_') && (
        <WholesalerCreditModule
          mode={activeTab as CreditSubmenuMode}
          initialFilter={navFilter.creditFilter}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('invoices_') && (
        <WholesalerInvoicesModule
          mode={activeTab as InvoiceSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('logistics_') && (
        <WholesalerLogisticsModule
          mode={activeTab as LogisticsSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('finance_') && (
        <WholesalerFinanceModule
          mode={activeTab as FinanceSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('promos_') && (
        <WholesalerPromotionsModule
          mode={activeTab as PromoSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('reports_') && (
        <WholesalerReportsModule
          mode={activeTab as ReportSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('staff_') && (
        <WholesalerStaffWarehouseModule
          mode={activeTab as StaffWarehouseSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab.startsWith('settings_') && (
        <WholesalerSettingsModule
          mode={activeTab as SettingsSubmenuMode}
          onNavigateTab={(next) => setActiveTab(resolveTab(next))}
          notify={notify}
        />
      )}
      {activeTab === 'commissions' && (
        <WholesalerCreditFinanceInvoicesModule
          mode="commissions"
          initialCreditFilter={navFilter.creditFilter}
          notify={notify}
        />
      )}
      {activeTab === 'security' && <WholesalerSecurityModule notify={notify} />}
      {(activeTab === 'growth' ||
        activeTab === 'notifications' ||
        activeTab === 'support' ||
        activeTab === 'agreements') && (
        <WholesalerLogisticsPromosReportsModule mode={activeTab} notify={notify} />
      )}
    </WholesalerErpLayout>
  );
}
