import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  ReceiptIndianRupee,
  RefreshCcw,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Tag,
  TrendingUp,
  Truck,
  UserCircle2,
  Users,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { useRealtimeEvents } from '../hooks/useRealtimeEvents';
import { formatDateIST } from '../utils/format';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { useLanguage } from '../hooks/useLanguage';

export interface WholesalerNavSubItem {
  id: string;
}

export interface WholesalerNavItem {
  id: string;
  sectionKey: 'core' | 'catalog' | 'trade' | 'finance' | 'growth' | 'ops';
  icon: React.ReactNode;
  children?: WholesalerNavSubItem[];
}

export const WHOLESALER_PRODUCT_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'products_all' },
  { id: 'products_add' },
  { id: 'products_pending' },
  { id: 'products_approved' },
  { id: 'products_rejected' },
  { id: 'products_draft' },
  { id: 'products_active' },
  { id: 'products_inactive' },
  { id: 'products_out_of_stock' },
  { id: 'products_variants' },
  { id: 'products_history' },
  { id: 'products_settings' },
];

export const WHOLESALER_PRICING_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'pricing_dashboard' },
  { id: 'pricing_all' },
  { id: 'pricing_slabs' },
  { id: 'pricing_retailers' },
  { id: 'pricing_contracts' },
  { id: 'pricing_promotions' },
  { id: 'pricing_bulk' },
  { id: 'pricing_scheduled' },
  { id: 'pricing_history' },
  { id: 'pricing_rules' },
  { id: 'pricing_analytics' },
  { id: 'pricing_settings' },
];

export const WHOLESALER_INVENTORY_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'inventory_dashboard' },
  { id: 'inventory_current' },
  { id: 'inventory_add' },
  { id: 'inventory_adjustments' },
  { id: 'inventory_stock_in' },
  { id: 'inventory_stock_out' },
  { id: 'inventory_batches' },
  { id: 'inventory_expiry' },
  { id: 'inventory_low_stock' },
  { id: 'inventory_out_of_stock' },
  { id: 'inventory_warehouse' },
  { id: 'inventory_transfer' },
  { id: 'inventory_ledger' },
  { id: 'inventory_movements' },
  { id: 'inventory_settings' },
];

export const WHOLESALER_RETAILER_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'retailers_dashboard' },
  { id: 'retailers_all' },
  { id: 'retailers_requests' },
  { id: 'retailers_pending' },
  { id: 'retailers_approved' },
  { id: 'retailers_active' },
  { id: 'retailers_inactive' },
  { id: 'retailers_blocked' },
  { id: 'retailers_profiles' },
  { id: 'retailers_price_lists' },
  { id: 'retailers_credit' },
  { id: 'retailers_purchases' },
  { id: 'retailers_payments' },
  { id: 'retailers_orders' },
  { id: 'retailers_activity' },
  { id: 'retailers_settings' },
];

export const WHOLESALER_B2B_ORDER_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'orders_all' },
  { id: 'orders_new' },
  { id: 'orders_pending_acceptance' },
  { id: 'orders_accepted' },
  { id: 'orders_processing' },
  { id: 'orders_packed' },
  { id: 'orders_ready_for_dispatch' },
  { id: 'orders_dispatched' },
  { id: 'orders_delivered' },
  { id: 'orders_partially_delivered' },
  { id: 'orders_cancelled' },
  { id: 'orders_returns' },
];

export const WHOLESALER_CREDIT_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'credit_dashboard' },
  { id: 'credit_settings' },
  { id: 'credit_requests' },
  { id: 'credit_approved' },
  { id: 'credit_pending' },
  { id: 'credit_rejected' },
  { id: 'credit_limits' },
  { id: 'credit_ledger' },
  { id: 'credit_sales' },
  { id: 'credit_repayments' },
  { id: 'credit_partial_repayments' },
  { id: 'credit_outstanding' },
  { id: 'credit_overdue' },
  { id: 'credit_upcoming' },
  { id: 'credit_adjustments' },
  { id: 'credit_statements' },
  { id: 'credit_reports' },
  { id: 'credit_notifications' },
];

export const WHOLESALER_INVOICE_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'invoices_dashboard' },
  { id: 'invoices_all' },
  { id: 'invoices_tax' },
  { id: 'invoices_proforma' },
  { id: 'invoices_challans' },
  { id: 'invoices_credit_notes' },
  { id: 'invoices_debit_notes' },
  { id: 'invoices_gst' },
  { id: 'invoices_series' },
  { id: 'invoices_pending' },
  { id: 'invoices_paid' },
  { id: 'invoices_unpaid' },
  { id: 'invoices_partial' },
  { id: 'invoices_overdue' },
  { id: 'invoices_cancelled' },
  { id: 'invoices_templates' },
  { id: 'invoices_reports' },
  { id: 'invoices_settings' },
];

export const WHOLESALER_LOGISTICS_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'logistics_dashboard' },
  { id: 'logistics_all' },
  { id: 'logistics_pending' },
  { id: 'logistics_warehouse' },
  { id: 'logistics_assign' },
  { id: 'logistics_transport' },
  { id: 'logistics_charges' },
  { id: 'logistics_ready' },
  { id: 'logistics_dispatch' },
  { id: 'logistics_dispatched' },
  { id: 'logistics_tracking' },
  { id: 'logistics_in_transit' },
  { id: 'logistics_delivered' },
  { id: 'logistics_partial' },
  { id: 'logistics_failed' },
  { id: 'logistics_confirm' },
  { id: 'logistics_pod' },
  { id: 'logistics_history' },
  { id: 'logistics_settings' },
];

export const WHOLESALER_FINANCE_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'finance_dashboard' },
  { id: 'finance_revenue' },
  { id: 'finance_commission' },
  { id: 'finance_taxes' },
  { id: 'finance_net_payable' },
  { id: 'finance_pending_settlement' },
  { id: 'finance_completed_settlement' },
  { id: 'finance_refunds' },
  { id: 'finance_transactions' },
  { id: 'finance_bank_accounts' },
  { id: 'finance_payouts' },
  { id: 'finance_payout_history' },
  { id: 'finance_ledger' },
  { id: 'finance_reports' },
  { id: 'finance_settings' },
];

export const WHOLESALER_PROMOTIONS_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'promos_dashboard' },
  { id: 'promos_all' },
  { id: 'promos_create' },
  { id: 'promos_discounts' },
  { id: 'promos_bulk' },
  { id: 'promos_coupons' },
  { id: 'promos_flash_sales' },
  { id: 'promos_categories' },
  { id: 'promos_products' },
  { id: 'promos_conditions' },
  { id: 'promos_schedule' },
  { id: 'promos_active' },
  { id: 'promos_scheduled' },
  { id: 'promos_expired' },
  { id: 'promos_paused' },
  { id: 'promos_history' },
  { id: 'promos_analytics' },
  { id: 'promos_settings' },
];

export const WHOLESALER_REPORTS_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'reports_dashboard' },
  { id: 'reports_sales' },
  { id: 'reports_retailers' },
  { id: 'reports_products' },
  { id: 'reports_orders' },
  { id: 'reports_inventory' },
  { id: 'reports_credit' },
  { id: 'reports_outstanding' },
  { id: 'reports_collections' },
  { id: 'reports_commission' },
  { id: 'reports_settlements' },
  { id: 'reports_gst' },
  { id: 'reports_custom' },
  { id: 'reports_scheduled' },
  { id: 'reports_exports' },
  { id: 'reports_settings' },
];

export const WHOLESALER_STAFF_WAREHOUSE_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'staff_add' },
  { id: 'staff_roles' },
  { id: 'staff_permissions' },
  { id: 'staff_warehouses' },
  { id: 'staff_warehouse_inventory' },
  { id: 'staff_warehouse_transfers' },
  { id: 'staff_activity' },
  { id: 'staff_access_control' },
];

export const WHOLESALER_SETTINGS_SUBMENUS: WholesalerNavSubItem[] = [
  { id: 'settings_dashboard' },
  { id: 'settings_company' },
  { id: 'settings_documents' },
  { id: 'settings_bank' },
  { id: 'settings_warehouses' },
  { id: 'settings_pincodes' },
  { id: 'settings_delivery' },
  { id: 'settings_notifications' },
  { id: 'settings_legal' },
  { id: 'settings_support' },
  { id: 'settings_security' },
  { id: 'settings_preferences' },
];

export const WHOLESALER_19_MODULES: WholesalerNavItem[] = [
  { id: 'overview', sectionKey: 'core', icon: <LayoutDashboard className="w-4 h-4" /> },
  {
    id: 'products',
    sectionKey: 'core',
    icon: <Tag className="w-4 h-4" />,
    children: WHOLESALER_PRODUCT_SUBMENUS,
  },
  {
    id: 'pricing',
    sectionKey: 'core',
    icon: <IndianRupee className="w-4 h-4" />,
    children: WHOLESALER_PRICING_SUBMENUS,
  },
  {
    id: 'inventory',
    sectionKey: 'core',
    icon: <Boxes className="w-4 h-4" />,
    children: WHOLESALER_INVENTORY_SUBMENUS,
  },
  {
    id: 'retailers',
    sectionKey: 'core',
    icon: <Users className="w-4 h-4" />,
    children: WHOLESALER_RETAILER_SUBMENUS,
  },
  {
    id: 'orders',
    sectionKey: 'core',
    icon: <Package className="w-4 h-4" />,
    children: WHOLESALER_B2B_ORDER_SUBMENUS,
  },
  {
    id: 'credit',
    sectionKey: 'core',
    icon: <BookOpen className="w-4 h-4" />,
    children: WHOLESALER_CREDIT_SUBMENUS,
  },
  {
    id: 'invoices',
    sectionKey: 'core',
    icon: <FileText className="w-4 h-4" />,
    children: WHOLESALER_INVOICE_SUBMENUS,
  },
  {
    id: 'logistics',
    sectionKey: 'core',
    icon: <Truck className="w-4 h-4" />,
    children: WHOLESALER_LOGISTICS_SUBMENUS,
  },
  {
    id: 'finance',
    sectionKey: 'core',
    icon: <Wallet className="w-4 h-4" />,
    children: WHOLESALER_FINANCE_SUBMENUS,
  },
  {
    id: 'promotions',
    sectionKey: 'core',
    icon: <ReceiptIndianRupee className="w-4 h-4" />,
    children: WHOLESALER_PROMOTIONS_SUBMENUS,
  },
  {
    id: 'reports',
    sectionKey: 'core',
    icon: <BarChart3 className="w-4 h-4" />,
    children: WHOLESALER_REPORTS_SUBMENUS,
  },
  {
    id: 'staff_warehouse',
    sectionKey: 'core',
    icon: <Warehouse className="w-4 h-4" />,
    children: WHOLESALER_STAFF_WAREHOUSE_SUBMENUS,
  },
  {
    id: 'settings',
    sectionKey: 'core',
    icon: <Settings className="w-4 h-4" />,
    children: WHOLESALER_SETTINGS_SUBMENUS,
  },
  { id: 'onboarding', sectionKey: 'core', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'profile', sectionKey: 'core', icon: <Building2 className="w-4 h-4" /> },
  { id: 'bulk_import', sectionKey: 'catalog', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'rfqs', sectionKey: 'trade', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'returns', sectionKey: 'trade', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'commissions', sectionKey: 'finance', icon: <Percent className="w-4 h-4" /> },
  { id: 'growth', sectionKey: 'growth', icon: <TrendingUp className="w-4 h-4" /> },
  { id: 'notifications', sectionKey: 'ops', icon: <Bell className="w-4 h-4" /> },
  { id: 'support', sectionKey: 'ops', icon: <HelpCircle className="w-4 h-4" /> },
  { id: 'agreements', sectionKey: 'ops', icon: <ScrollText className="w-4 h-4" /> },
  { id: 'security', sectionKey: 'ops', icon: <Lock className="w-4 h-4" /> },
];

export interface WholesalerGlobalSearchResult {
  type: 'product' | 'order' | 'retailer';
  title: string;
  subtitle: string;
  tab: string;
}

export function WholesalerErpLayout({
  activeTab,
  onTabChange,
  wholesalerProfile,
  badges = {},
  globalSearchItems = [],
  children,
}: {
  activeTab: string;
  onTabChange: (id: string) => void;
  wholesalerProfile?: {
    companyName?: string;
    wholesalerCode?: string;
    city?: string;
    pincode?: string;
    approvalStatus?: string;
  };
  badges?: Record<string, number | undefined>;
  globalSearchItems?: WholesalerGlobalSearchResult[];
  children: React.ReactNode;
}) {
  const { user, logout } = useAppStore();
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { status: wsStatus } = useRealtimeEvents();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [openAccordions, setOpenAccordions] = useState<Record<string, boolean>>(() => ({
    products: activeTab.startsWith('products'),
    pricing: activeTab.startsWith('pricing'),
    inventory: activeTab.startsWith('inventory'),
    retailers: activeTab.startsWith('retailers'),
    orders: activeTab.startsWith('orders'),
    credit: activeTab.startsWith('credit'),
    invoices: activeTab.startsWith('invoices'),
    logistics: activeTab.startsWith('logistics'),
    finance: activeTab.startsWith('finance'),
    promotions: activeTab.startsWith('promos'),
    reports: activeTab.startsWith('reports'),
    staff_warehouse: activeTab.startsWith('staff_'),
    settings: activeTab.startsWith('settings_'),
  }));
  const prevTabRef = useRef(activeTab);
  useEffect(() => {
    if (!prevTabRef.current.startsWith('products') && activeTab.startsWith('products')) {
      setOpenAccordions((prev) => ({ ...prev, products: true }));
    }
    if (!prevTabRef.current.startsWith('pricing') && activeTab.startsWith('pricing')) {
      setOpenAccordions((prev) => ({ ...prev, pricing: true }));
    }
    if (!prevTabRef.current.startsWith('inventory') && activeTab.startsWith('inventory')) {
      setOpenAccordions((prev) => ({ ...prev, inventory: true }));
    }
    if (!prevTabRef.current.startsWith('retailers') && activeTab.startsWith('retailers')) {
      setOpenAccordions((prev) => ({ ...prev, retailers: true }));
    }
    if (!prevTabRef.current.startsWith('orders') && activeTab.startsWith('orders')) {
      setOpenAccordions((prev) => ({ ...prev, orders: true }));
    }
    if (!prevTabRef.current.startsWith('credit') && activeTab.startsWith('credit')) {
      setOpenAccordions((prev) => ({ ...prev, credit: true }));
    }
    if (!prevTabRef.current.startsWith('invoices') && activeTab.startsWith('invoices')) {
      setOpenAccordions((prev) => ({ ...prev, invoices: true }));
    }
    if (!prevTabRef.current.startsWith('logistics') && activeTab.startsWith('logistics')) {
      setOpenAccordions((prev) => ({ ...prev, logistics: true }));
    }
    if (!prevTabRef.current.startsWith('finance') && activeTab.startsWith('finance')) {
      setOpenAccordions((prev) => ({ ...prev, finance: true }));
    }
    if (!prevTabRef.current.startsWith('promos') && activeTab.startsWith('promos')) {
      setOpenAccordions((prev) => ({ ...prev, promotions: true }));
    }
    if (!prevTabRef.current.startsWith('reports') && activeTab.startsWith('reports')) {
      setOpenAccordions((prev) => ({ ...prev, reports: true }));
    }
    if (!prevTabRef.current.startsWith('staff_') && activeTab.startsWith('staff_')) {
      setOpenAccordions((prev) => ({ ...prev, staff_warehouse: true }));
    }
    if (!prevTabRef.current.startsWith('settings_') && activeTab.startsWith('settings_')) {
      setOpenAccordions((prev) => ({ ...prev, settings: true }));
    }
    prevTabRef.current = activeTab;
  }, [activeTab]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const { data: notifications = [] } = useQuery({
    queryKey: ['ws-notifications'],
    queryFn: async () => (await api.get('/wholesalers/notifications')).data.data,
    refetchInterval: 25_000,
  });

  const unreadCount = notifications.filter((n: { isRead?: boolean }) => !n.isRead).length;

  const groupedSections = useMemo(() => {
    const groups: Record<string, Array<WholesalerNavItem & { label: string }>> = {};
    for (const item of WHOLESALER_19_MODULES) {
      const sLabel = t(`wholesaler:erp.sections.${item.sectionKey}`);
      if (!groups[sLabel]) groups[sLabel] = [];
      groups[sLabel].push({
        ...item,
        label: t(`wholesaler:erp.modules.${item.id}`),
      });
    }
    return Object.entries(groups);
  }, [t]);

  const activeModule = useMemo(() => {
    for (const m of WHOLESALER_19_MODULES) {
      if (m.id === activeTab) return m;
      if (m.children?.some((c) => c.id === activeTab)) {
        return { id: activeTab, sectionKey: m.sectionKey, icon: m.icon };
      }
    }
    return (
      WHOLESALER_19_MODULES[0] || {
        id: activeTab || 'overview',
        sectionKey: 'core' as const,
        icon: null,
      }
    );
  }, [activeTab]);

  const searchMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    return globalSearchItems
      .filter((item) => item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q))
      .slice(0, 8);
  }, [globalQuery, globalSearchItems]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Collapsible Sticky Blue-Fading Enterprise Sidebar */}
      <aside
        className={`fixed lg:sticky lg:top-0 lg:h-screen lg:max-h-screen lg:self-start inset-y-0 left-0 z-50 flex flex-col overflow-hidden rh-sidebar-blue-fade text-white border-r border-blue-950/40 shadow-2xl transition-all duration-200 ${
          sidebarCollapsed ? 'w-20' : 'w-72'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="px-4 py-3.5 border-b border-blue-400/20 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onTabChange('overview')}
            className="flex items-center gap-2.5 text-left min-w-0"
          >
            <img
              src="/images/rashanhub-logo.png?v=3d"
              alt="RashanHub"
              className="h-9 w-auto object-contain shrink-0 drop-shadow-[0_4px_8px_rgba(0,0,0,0.3)]"
            />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="font-black text-sm tracking-tight text-white truncate">
                  {wholesalerProfile?.companyName || 'RasahanHub'}
                </div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-amber-300 truncate">
                  {wholesalerProfile?.wholesalerCode || t('wholesaler:erp.portalLabel')}
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-lg bg-white/10 text-blue-100 hover:text-white hover:bg-white/20"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-blue-100 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-3 space-y-4">
          {groupedSections.map(([sectionTitle, items]) => (
            <div key={sectionTitle} className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-3 text-[10px] font-black uppercase tracking-wider text-blue-200/80">
                  {sectionTitle}
                </div>
              )}
              {items.map((item) => {
                const hasChildren = Boolean(item.children && item.children.length > 0);
                const childActive = Boolean(item.children?.some((c) => c.id === activeTab));
                const isActive = item.id === activeTab || (!hasChildren && childActive);
                const badgeVal = badges[item.id] ?? (item.id === 'notifications' && unreadCount > 0 ? unreadCount : undefined);
                if (hasChildren && item.children) {
                  const isOpen = Boolean(openAccordions[item.id]);
                  return (
                    <div key={item.id} className="space-y-1">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          if (sidebarCollapsed) {
                            setSidebarCollapsed(false);
                            setOpenAccordions((prev) => ({ ...prev, [item.id]: true }));
                            if (!childActive) onTabChange(item.children![0].id);
                            setMobileOpen(false);
                          } else {
                            const nextOpen = !openAccordions[item.id];
                            setOpenAccordions((prev) => ({ ...prev, [item.id]: nextOpen }));
                            if (nextOpen && !childActive) {
                              onTabChange(item.children![0].id);
                            }
                          }
                        }}
                        title={sidebarCollapsed ? item.label : undefined}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-all duration-150 ${
                          childActive || activeTab === item.id
                            ? 'bg-gradient-to-r from-white via-amber-50/95 to-yellow-100/90 text-blue-950 font-extrabold shadow-md shadow-blue-950/20'
                            : 'text-blue-100/90 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className={childActive || activeTab === item.id ? 'text-blue-700 shrink-0' : 'text-blue-200 shrink-0'}>
                            {item.icon}
                          </span>
                          {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                        </span>
                        {!sidebarCollapsed && (
                          <span className="flex items-center gap-1.5 shrink-0">
                            {badgeVal !== undefined && badgeVal > 0 && (
                              <span
                                className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${
                                  childActive ? 'bg-blue-600 text-white' : 'bg-amber-400 text-slate-950'
                                }`}
                              >
                                {badgeVal}
                              </span>
                            )}
                            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </span>
                        )}
                      </button>
                      {!sidebarCollapsed && (
                        <div
                          className={`ml-4 pl-2.5 border-l border-blue-300/25 space-y-0.5 overflow-hidden transition-all duration-200 ${
                            isOpen ? 'max-h-[540px] opacity-100 py-0.5' : 'max-h-0 opacity-0 pointer-events-none'
                          }`}
                        >
                          {item.children.map((sub) => {
                            const subActive = activeTab === sub.id;
                            const subBadge = badges[sub.id];
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => {
                                  onTabChange(sub.id);
                                  setMobileOpen(false);
                                }}
                                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] transition-all ${
                                  subActive
                                    ? 'bg-white/20 text-amber-200 font-extrabold shadow-xs'
                                    : 'text-blue-100/80 hover:text-white hover:bg-white/10 font-medium'
                                }`}
                              >
                                <span className="truncate">{t(`wholesaler:erp.modules.${sub.id}`)}</span>
                                {subBadge !== undefined && subBadge > 0 && (
                                  <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-white/15 text-amber-200">
                                    {subBadge}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTabChange(item.id);
                      setMobileOpen(false);
                    }}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-all duration-150 ${
                      isActive
                        ? 'bg-gradient-to-r from-white via-amber-50/95 to-yellow-100/90 text-blue-950 font-extrabold shadow-md shadow-blue-950/20'
                        : 'text-blue-100/90 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={isActive ? 'text-blue-700 shrink-0' : 'text-blue-200 shrink-0'}>
                        {item.icon}
                      </span>
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!sidebarCollapsed && badgeVal !== undefined && badgeVal > 0 && (
                      <span
                        className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${
                          isActive ? 'bg-blue-600 text-white' : 'bg-amber-400 text-slate-950'
                        }`}
                      >
                        {badgeVal}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-blue-400/20 space-y-2 bg-blue-950/25">
          {!sidebarCollapsed && (
            <div className="px-2.5 py-2 rounded-xl bg-white/10 border border-white/10">
              <div className="text-[11px] font-extrabold text-white truncate">
                {user?.fullName || wholesalerProfile?.companyName}
              </div>
              <div className="text-[10px] font-bold text-amber-300">
                {wholesalerProfile?.city || 'Bhopal'} • {wholesalerProfile?.pincode || ''}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="w-full py-2 px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 text-rose-100 text-xs font-bold flex items-center justify-center gap-1.5 border border-rose-300/20"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!sidebarCollapsed && <span>{t('common:nav.logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-blue-100/80 shadow-xs px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 bg-white text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base lg:text-lg font-black text-slate-900 truncate">
                  {t(`wholesaler:erp.modules.${activeModule.id}`)}
                </h1>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-100">
                  {t(`wholesaler:erp.sections.${activeModule.sectionKey}`)}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {wholesalerProfile?.companyName || 'RasahanHub Supplier'} • {wholesalerProfile?.wholesalerCode || ''}
              </p>
            </div>
          </div>

          {/* Global Product / Order / Retailer Search */}
          <div className="relative flex-1 min-w-[200px] max-w-md order-3 xl:order-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder={t('wholesaler:erp.searchPlaceholder')}
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
            />
            {searchFocused && searchMatches.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-xl z-50 overflow-hidden">
                {searchMatches.map((m, idx) => (
                  <button
                    key={`${m.type}-${idx}`}
                    type="button"
                    onMouseDown={() => {
                      onTabChange(m.tab);
                      setGlobalQuery('');
                      setSearchFocused(false);
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-blue-50/70 border-b border-slate-100 last:border-0 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{m.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">{m.subtitle}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold uppercase shrink-0">
                      {m.type}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 order-2 xl:order-3">
            <LanguageSwitcher variant="compact" />

            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                wsStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              {wsStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {wsStatus === 'connected' ? (isHindi ? 'लाइव' : 'Live') : (isHindi ? 'पोलिंग' : 'Sync')}
            </span>

            <button
              type="button"
              onClick={() => onTabChange('support')}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 text-xs font-semibold"
              title={t('wholesaler:erp.common.helpSupport')}
            >
              <HelpCircle className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden md:inline">{t('wholesaler:erp.common.helpSupport')}</span>
            </button>

            <button
              type="button"
              onClick={() => qc.invalidateQueries()}
              className="p-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-600"
              title={t('wholesaler:erp.common.refresh')}
            >
              <RefreshCcw className="w-3.5 h-3.5" />
            </button>

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative p-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-black text-slate-900">
                      {t('wholesaler:erp.modules.notifications')} ({unreadCount})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onTabChange('notifications');
                      }}
                      className="text-[11px] font-bold text-blue-600"
                    >
                      {t('common:actions.viewAll')}
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1.5">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3 text-center">
                        {isHindi ? 'कोई सूचना नहीं' : 'No notifications'}
                      </p>
                    ) : (
                      notifications.slice(0, 5).map((n: { _id: string; title: string; message: string; createdAt: string; isRead: boolean }) => (
                        <div key={n._id} className={`p-2 rounded-xl text-[11px] ${n.isRead ? 'bg-slate-50' : 'bg-blue-50 border border-blue-100'}`}>
                          <div className="font-bold text-slate-900">{n.title}</div>
                          <div className="text-slate-600 truncate">{n.message}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{formatDateIST(n.createdAt)}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 text-xs font-bold text-slate-800"
              >
                <UserCircle2 className="w-4 h-4 text-blue-700" />
                <span className="hidden md:inline max-w-[110px] truncate">{user?.fullName || 'Account'}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              </button>
              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl border border-slate-200 shadow-2xl p-2 space-y-1 z-50 text-xs">
                  <div className="px-3 py-2 border-b border-slate-100">
                    <div className="font-extrabold text-slate-900 truncate">{user?.fullName}</div>
                    <div className="text-[11px] text-slate-500">+91 {user?.mobile}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onTabChange('profile');
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 font-semibold"
                  >
                    {t('wholesaler:erp.modules.profile')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTabChange('onboarding');
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 font-semibold"
                  >
                    {t('wholesaler:erp.modules.onboarding')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTabChange('security');
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 font-semibold"
                  >
                    {t('wholesaler:erp.modules.security')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTabChange('settings');
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 font-semibold"
                  >
                    {t('wholesaler:erp.modules.settings')}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-rose-50 text-rose-600 font-bold"
                  >
                    {t('common:nav.logout')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 space-y-5">{children}</main>
      </div>
    </div>
  );
}
