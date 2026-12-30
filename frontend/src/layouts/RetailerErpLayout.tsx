import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BadgeIndianRupee,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CreditCard,
  Eye,
  FileText,
  HelpCircle,
  History,
  Image as ImageIcon,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  MapPin,
  MapPinned,
  Menu,
  Package,
  PackageCheck,
  PackagePlus,
  PackageX,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Power,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Tag,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import { useLanguage } from '../hooks/useLanguage';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { useRealtimeEvents } from '../hooks/useRealtimeEvents';
import {
  B2B_WHOLESALER_MARKETPLACE_TAB_IDS,
  B2C_ORDER_MANAGEMENT_TAB_IDS,
  CUSTOMER_CREDIT_TAB_IDS,
  CUSTOMER_MANAGEMENT_TAB_IDS,
  DELIVERY_MANAGEMENT_TAB_IDS,
  FINANCE_SETTLEMENT_TAB_IDS,
  INVENTORY_MANAGEMENT_TAB_IDS,
  PRODUCT_CATALOGUE_TAB_IDS,
  REPORTS_MODULE_TAB_IDS,
  RETAILER_SIDEBAR_ITEMS,
  SETTINGS_MODULE_TAB_IDS,
  STAFF_MANAGEMENT_TAB_IDS,
  STORE_MANAGEMENT_TAB_IDS,
  WHOLESALER_CREDIT_TAB_IDS,
} from './retailerNavConfig';

export interface RetailerGlobalSearchItem {
  type: 'module' | 'product' | 'order';
  title: string;
  subtitle: string;
  tab: string;
}

const GROUP_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  store_management: Store,
  product_catalogue: Boxes,
  inventory_management: Warehouse,
  b2c_order_management: ShoppingBag,
  customer_management: Users,
  customer_credit_management: Wallet,
  b2b_wholesaler_marketplace: Building2,
  wholesaler_credit_mgmt: CreditCard,
  finance_settlement: BadgeIndianRupee,
  delivery_management: Truck,
  reports_analytics: BarChart3,
  staff_management: Users,
  settings_module: Settings,
};

const SUB_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  store_overview: Store,
  store_profile: UserCheck,
  store_branding: ImageIcon,
  store_address: MapPin,
  operating_hours: Clock,
  store_holidays: CalendarOff,
  delivery_settings: Truck,
  service_pincodes: MapPinned,
  min_order_charges: IndianRupee,
  pickup_settings: ShoppingBag,
  online_ordering: Power,
  store_preview: Eye,
  catalogue_overview: Package,
  browse_master_products: Search,
  my_store_products: Boxes,
  add_new_product: PackagePlus,
  product_variants: Layers,
  selling_price_mgmt: Tag,
  product_discounts: Percent,
  product_availability: CheckCircle2,
  product_images: ImageIcon,
  pending_product_approvals: Clock,
  inactive_products: PackageX,
  product_activity_history: History,
  inventory_overview: PackageCheck,
  current_stock: Boxes,
  add_stock: PackagePlus,
  stock_in: ArrowDownToLine,
  stock_out: ArrowUpFromLine,
  stock_adjustment: SlidersHorizontal,
  low_stock: AlertTriangle,
  out_of_stock: PackageX,
  stock_transfer: ArrowLeftRight,
  batch_management: Layers,
  expiry_tracking: CalendarClock,
  inventory_history: History,
  stock_valuation: BadgeIndianRupee,
  stock_reports: BarChart3,
  inventory_settings: Settings,
  b2c_order_dashboard: LayoutDashboard,
  b2c_new_orders: Bell,
  b2c_pending_acceptance: Clock,
  b2c_accepted_orders: CheckCircle2,
  b2c_rejected_orders: PackageX,
  b2c_processing_orders: Package,
  b2c_packed_orders: PackageCheck,
  b2c_ready_for_pickup: ShoppingBag,
  b2c_out_for_delivery: Truck,
  b2c_delivered_orders: CheckCircle2,
  b2c_cancelled_orders: X,
  b2c_return_requests: RefreshCw,
  b2c_refund_management: IndianRupee,
  b2c_order_history: History,
  b2c_order_reports: BarChart3,
  b2c_order_settings: Settings,
  crm_customer_dashboard: LayoutDashboard,
  crm_all_customers: Users,
  crm_new_customers: UserPlus,
  crm_regular_customers: UserCheck,
  crm_customer_profiles: Eye,
  crm_purchase_history: ShoppingBag,
  crm_sales_analytics: BarChart3,
  crm_credit_eligibility: ShieldCheck,
  crm_credit_outstanding: IndianRupee,
  crm_payment_history: CreditCard,
  crm_customer_segments: Tag,
  crm_customer_activity: Activity,
  crm_customer_reports: FileText,
  crm_customer_settings: Settings,
  credit_dashboard: LayoutDashboard,
  credit_settings: Settings,
  credit_customers: Users,
  active_credit_accounts: UserCheck,
  credit_limit_management: SlidersHorizontal,
  credit_transactions: ArrowLeftRight,
  record_repayment: IndianRupee,
  repayment_history: History,
  outstanding_balances: Wallet,
  upcoming_due_payments: CalendarClock,
  overdue_accounts: AlertTriangle,
  credit_ledger: FileText,
  customer_statements: FileText,
  credit_reports_analytics: BarChart3,
  credit_notifications: Bell,
  credit_permissions: ShieldCheck,
  b2b_mkt_dashboard: LayoutDashboard,
  b2b_mkt_discover: Building2,
  b2b_mkt_nearby: MapPinned,
  b2b_mkt_profiles: Store,
  b2b_mkt_catalogue: Boxes,
  b2b_mkt_price_comparison: ArrowLeftRight,
  b2b_mkt_bulk_slabs: Percent,
  b2b_mkt_cart: ShoppingCart,
  b2b_mkt_checkout: CreditCard,
  b2b_mkt_purchase_orders: FileText,
  b2b_mkt_order_tracking: Truck,
  b2b_mkt_grn: ClipboardCheck,
  b2b_mkt_partial_grn: PackageCheck,
  b2b_mkt_purchase_returns: RefreshCw,
  b2b_mkt_purchase_invoices: FileText,
  b2b_mkt_payments: IndianRupee,
  b2b_mkt_wholesaler_credit: Wallet,
  b2b_mkt_purchase_history: History,
  b2b_mkt_reports: BarChart3,
  b2b_mkt_settings: Settings,
  wc_dashboard: LayoutDashboard,
  wc_discover: Search,
  wc_requests: FileText,
  wc_pending_approvals: Clock,
  wc_approved_accounts: CheckCircle2,
  wc_rejected_requests: X,
  wc_limit_mgmt: SlidersHorizontal,
  wc_utilization: Activity,
  wc_purchase_orders: ShoppingBag,
  wc_outstanding: Wallet,
  wc_upcoming_due: CalendarClock,
  wc_overdue: AlertTriangle,
  wc_record_repayment: IndianRupee,
  wc_payment_history: History,
  wc_ledger: FileText,
  wc_statements: FileText,
  wc_reports: BarChart3,
  wc_notifications: Bell,
  wc_settings: Settings,
  fin_dashboard: LayoutDashboard,
  fin_gross_sales: IndianRupee,
  fin_commission: Percent,
  fin_tax_gst: Layers,
  fin_net_earnings: BadgeIndianRupee,
  fin_pending_payout: Clock,
  fin_completed_payout: CheckCircle2,
  fin_payout_management: Wallet,
  fin_payment_history: History,
  fin_refunds: RefreshCw,
  fin_bank_details: CreditCard,
  fin_statements: FileText,
  fin_reports: BarChart3,
  fin_settings: Settings,
  dlv_dashboard: LayoutDashboard,
  dlv_staff_mgmt: Users,
  dlv_add_staff: UserPlus,
  dlv_all_staff: Users,
  dlv_active_staff: UserCheck,
  dlv_inactive_staff: Clock,
  dlv_assignment: ClipboardCheck,
  dlv_assignment_history: History,
  dlv_charges: IndianRupee,
  dlv_slots: CalendarClock,
  dlv_radius_areas: MapPinned,
  dlv_pickup_orders: PackageCheck,
  dlv_tracking: Truck,
  dlv_pod: ShieldCheck,
  dlv_failed_returns: AlertTriangle,
  dlv_performance: BarChart3,
  dlv_notifications: Bell,
  dlv_settings: Settings,
  rpt_dashboard: LayoutDashboard,
  rpt_daily_sales: Activity,
  rpt_monthly_sales: CalendarClock,
  rpt_product_sales: Boxes,
  rpt_customer_sales: Users,
  rpt_inventory: Warehouse,
  rpt_b2b_purchases: Building2,
  rpt_b2c_orders: ShoppingBag,
  rpt_credit_outstanding: AlertTriangle,
  rpt_credit_collection: IndianRupee,
  rpt_commission: Percent,
  rpt_payout: Wallet,
  rpt_profit_loss: BadgeIndianRupee,
  rpt_custom: SlidersHorizontal,
  rpt_scheduled: Clock,
  rpt_export_history: History,
  rpt_settings: Settings,
  stf_dashboard: LayoutDashboard,
  stf_add: UserPlus,
  stf_all: Users,
  stf_active: UserCheck,
  stf_inactive: Clock,
  stf_pending_invites: Bell,
  stf_roles: ShieldCheck,
  stf_create_role: SlidersHorizontal,
  stf_role_permissions: ClipboardCheck,
  stf_permissions: ShieldCheck,
  stf_order_access: ShoppingBag,
  stf_inventory_access: Warehouse,
  stf_finance_access: BadgeIndianRupee,
  stf_activity_logs: FileText,
  stf_sessions: History,
  stf_performance: BarChart3,
  stf_suspended: AlertTriangle,
  stf_notifications: Bell,
  stf_settings: Settings,
  stg_dashboard: LayoutDashboard,
  stg_store_profile: Store,
  stg_bank_details: BadgeIndianRupee,
  stg_business_documents: FileText,
  stg_pincode_coverage: MapPinned,
  stg_notifications: Bell,
  stg_delivery: Truck,
  stg_legal_agreements: ShieldCheck,
  stg_support: HelpCircle,
  stg_security: Settings,
};

export function RetailerErpLayout({
  activeTab,
  onTabChange,
  shopProfile,
  permissions = [],
  isOwner = true,
  roleCode = 'shop_owner',
  badges = {},
  globalSearchItems = [],
  children,
}: {
  activeTab: string;
  onTabChange: (id: string) => void;
  shopProfile?: {
    name?: string;
    retailerCode?: string;
    city?: string;
    pincode?: string;
    isOpen?: boolean;
  };
  permissions?: string[];
  isOwner?: boolean;
  roleCode?: string;
  badges?: Record<string, number | undefined>;
  globalSearchItems?: RetailerGlobalSearchItem[];
  children: React.ReactNode;
}) {
  const { user, logout } = useAppStore();
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { status: wsStatus } = useRealtimeEvents();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    store_management: STORE_MANAGEMENT_TAB_IDS.has(activeTab),
    product_catalogue: PRODUCT_CATALOGUE_TAB_IDS.has(activeTab),
    inventory_management: INVENTORY_MANAGEMENT_TAB_IDS.has(activeTab),
    b2c_order_management: B2C_ORDER_MANAGEMENT_TAB_IDS.has(activeTab),
    customer_management: CUSTOMER_MANAGEMENT_TAB_IDS.has(activeTab),
    customer_credit_management: CUSTOMER_CREDIT_TAB_IDS.has(activeTab),
    b2b_wholesaler_marketplace: B2B_WHOLESALER_MARKETPLACE_TAB_IDS.has(activeTab),
    wholesaler_credit_mgmt: WHOLESALER_CREDIT_TAB_IDS.has(activeTab),
    finance_settlement: FINANCE_SETTLEMENT_TAB_IDS.has(activeTab),
    delivery_management: DELIVERY_MANAGEMENT_TAB_IDS.has(activeTab),
    reports_analytics: REPORTS_MODULE_TAB_IDS.has(activeTab),
    staff_management: STAFF_MANAGEMENT_TAB_IDS.has(activeTab),
    settings_module: SETTINGS_MODULE_TAB_IDS.has(activeTab),
  }));
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    if (STORE_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.store_management ? prev : { ...prev, store_management: true }));
    }
    if (PRODUCT_CATALOGUE_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.product_catalogue ? prev : { ...prev, product_catalogue: true }));
    }
    if (INVENTORY_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.inventory_management ? prev : { ...prev, inventory_management: true }));
    }
    if (B2C_ORDER_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.b2c_order_management ? prev : { ...prev, b2c_order_management: true }));
    }
    if (CUSTOMER_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.customer_management ? prev : { ...prev, customer_management: true }));
    }
    if (CUSTOMER_CREDIT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.customer_credit_management ? prev : { ...prev, customer_credit_management: true }));
    }
    if (B2B_WHOLESALER_MARKETPLACE_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.b2b_wholesaler_marketplace ? prev : { ...prev, b2b_wholesaler_marketplace: true }));
    }
    if (WHOLESALER_CREDIT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.wholesaler_credit_mgmt ? prev : { ...prev, wholesaler_credit_mgmt: true }));
    }
    if (FINANCE_SETTLEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.finance_settlement ? prev : { ...prev, finance_settlement: true }));
    }
    if (DELIVERY_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.delivery_management ? prev : { ...prev, delivery_management: true }));
    }
    if (REPORTS_MODULE_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.reports_analytics ? prev : { ...prev, reports_analytics: true }));
    }
    if (STAFF_MANAGEMENT_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.staff_management ? prev : { ...prev, staff_management: true }));
    }
    if (SETTINGS_MODULE_TAB_IDS.has(activeTab)) {
      setExpandedGroups((prev) => (prev.settings_module ? prev : { ...prev, settings_module: true }));
    }
  }, [activeTab]);

  const hasAccess = (perm?: string) => {
    if (!perm || isOwner || roleCode === 'shop_owner') return true;
    if (permissions.includes(perm) || permissions.includes('*')) return true;
    if (perm.startsWith('staff.') && permissions.includes('staff.manage')) return true;
    if (perm.startsWith('orders.b2c.') && permissions.includes('orders.b2c.manage')) return true;
    if (perm.startsWith('inventory.') && permissions.includes('inventory.manage')) return true;
    if (perm.startsWith('finance.') && permissions.includes('finance.manage')) return true;
    if (perm.startsWith('reports.') && permissions.includes('reports.view')) return true;
    return false;
  };

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get('/notifications')).data.data,
    refetchInterval: 30_000,
  });

  const unreadCount = Array.isArray(notifications)
    ? notifications.filter((n: { isRead?: boolean }) => !n.isRead).length
    : 0;

  const moduleSearchItems = useMemo<RetailerGlobalSearchItem[]>(() => {
    const navItems: RetailerGlobalSearchItem[] = [];
    for (const entry of RETAILER_SIDEBAR_ITEMS) {
      if (entry.type === 'link') {
        navItems.push({
          type: 'module',
          title: t(entry.i18nKey),
          subtitle: t('shopkeeper:erp.groups.command_business'),
          tab: entry.id,
        });
      } else {
        for (const sub of entry.items || []) {
          navItems.push({
            type: 'module',
            title: t(sub.i18nKey),
            subtitle: t(entry.i18nKey),
            tab: sub.id,
          });
        }
      }
    }
    const seen = new Set(navItems.map((i) => i.tab));
    return [...navItems, ...globalSearchItems.filter((g) => g.type !== 'module' || !seen.has(g.tab))];
  }, [globalSearchItems, t]);

  const searchMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    return moduleSearchItems
      .filter((m) => m.title.toLowerCase().includes(q) || m.subtitle.toLowerCase().includes(q))
      .slice(0, 8);
  }, [globalQuery, moduleSearchItems]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const resolvedTitleKey =
    activeTab === 'store_visibility'
      ? 'shopkeeper:erp.items.online_ordering'
      : activeTab === 'products'
      ? 'shopkeeper:erp.items.my_store_products'
      : activeTab === 'product_requests'
      ? 'shopkeeper:erp.items.pending_product_approvals'
      : `shopkeeper:erp.items.${activeTab}`;
  const activeTitle = t(resolvedTitleKey);

  return (
    <div className="min-h-screen flex rh-admin-canvas-bg text-slate-900">
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`fixed lg:sticky lg:top-0 lg:h-screen lg:max-h-screen lg:self-start inset-y-0 left-0 z-50 flex flex-col overflow-hidden rh-sidebar-blue-fade text-white border-r border-blue-950/40 shadow-[8px_0_32px_-12px_rgba(15,23,42,0.45)] transition-all duration-200 ${
          sidebarCollapsed ? 'w-20' : 'w-64'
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
                  {shopProfile?.name || 'RasahanHub'}
                </div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-amber-300 truncate">
                  {shopProfile?.retailerCode || t('shopkeeper:erp.portalLabel')}
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-lg bg-white/10 text-blue-100 hover:text-white hover:bg-white/20"
            title={sidebarCollapsed ? t('shopkeeper:erp.expandSidebar') : t('shopkeeper:erp.collapseSidebar')}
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

        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-3 relative space-y-1.5">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.28) 1px, transparent 1px)',
              backgroundSize: '18px 18px',
            }}
          />
          <div className="relative z-10 space-y-1">
            {RETAILER_SIDEBAR_ITEMS.filter((entry) => hasAccess(entry.permission)).map((entry) => {
              if (entry.type === 'link') {
                const isActive = activeTab === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      onTabChange(entry.id);
                      setMobileOpen(false);
                    }}
                    title={sidebarCollapsed ? t(entry.i18nKey) : undefined}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                    } py-2.5 rounded-xl text-xs font-bold transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-amber-300 via-yellow-200 to-white text-blue-950 shadow-md'
                        : 'text-blue-50/90 hover:bg-white/12 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <LayoutDashboard className="w-4 h-4 shrink-0" />
                      {!sidebarCollapsed && <span className="truncate">{t(entry.i18nKey)}</span>}
                    </span>
                  </button>
                );
              }

              const visibleSubs = (entry.items || []).filter((s) => hasAccess(s.permission));
              if (!visibleSubs.length) return null;
              const isGroupOpen = Boolean(expandedGroups[entry.id]);
              const isGroupActive = visibleSubs.some(
                (s) =>
                  s.id === activeTab ||
                  (activeTab === 'store_visibility' && s.id === 'online_ordering') ||
                  (activeTab === 'products' && s.id === 'my_store_products') ||
                  (activeTab === 'product_requests' && s.id === 'pending_product_approvals')
              );
              const GroupIcon = GROUP_ICON_MAP[entry.id] || Store;

              return (
                <div key={entry.id} className="space-y-1">
                  <button
                    type="button"
                    aria-expanded={isGroupOpen}
                    onClick={() => {
                      if (sidebarCollapsed) {
                        setSidebarCollapsed(false);
                        setExpandedGroups((prev) => ({ ...prev, [entry.id]: true }));
                      } else {
                        setExpandedGroups((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }));
                      }
                    }}
                    title={sidebarCollapsed ? t(entry.i18nKey) : undefined}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                    } py-2.5 rounded-xl text-xs font-bold transition-all ${
                      isGroupActive
                        ? 'bg-white/18 text-white border border-white/25 shadow-sm'
                        : 'text-blue-50/90 hover:bg-white/12 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <GroupIcon className="w-4 h-4 shrink-0 text-amber-300" />
                      {!sidebarCollapsed && <span className="truncate">{t(entry.i18nKey)}</span>}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="text-blue-200 shrink-0">
                        {isGroupOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </span>
                    )}
                  </button>

                  {!sidebarCollapsed && isGroupOpen && (
                    <div className="pl-3 pr-0.5 space-y-0.5 border-l border-blue-300/25 ml-4">
                      {visibleSubs.map((sub) => {
                        const SubIcon = SUB_ICON_MAP[sub.id] || Package;
                        const subActive =
                          activeTab === sub.id ||
                          (activeTab === 'store_visibility' && sub.id === 'online_ordering') ||
                          (activeTab === 'products' && sub.id === 'my_store_products') ||
                          (activeTab === 'product_requests' && sub.id === 'pending_product_approvals');
                        const badgeVal = badges[sub.id];
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              onTabChange(sub.id);
                              setMobileOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[11px] font-semibold transition-all text-left ${
                              subActive
                                ? 'bg-gradient-to-r from-amber-300 via-yellow-200 to-white text-blue-950 font-extrabold shadow-sm'
                                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <SubIcon className={`w-3.5 h-3.5 shrink-0 ${subActive ? 'text-blue-900' : 'text-blue-200/80'}`} />
                              <span className="truncate">{t(sub.i18nKey)}</span>
                            </span>
                            {badgeVal !== undefined && badgeVal > 0 && (
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[9px] font-black shrink-0 ${
                                  subActive ? 'bg-blue-900 text-white' : 'bg-white/20 text-white'
                                }`}
                              >
                                {badgeVal}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </nav>

        <div className="p-3 border-t border-blue-400/20 space-y-2 bg-blue-950/30">
          {!sidebarCollapsed && shopProfile && (
            <div className="px-2.5 py-2 rounded-xl bg-white/10 border border-blue-300/20 text-[11px] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-white truncate">
                  {shopProfile.city || 'Bhopal'} • {shopProfile.pincode || '462001'}
                </div>
                <div className="text-blue-200/80 truncate text-[10px] uppercase">{roleCode.replace(/_/g, ' ')}</div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                  shopProfile.isOpen !== false ? 'bg-emerald-400 text-slate-950' : 'bg-rose-400 text-white'
                }`}
              >
                {shopProfile.isOpen !== false ? (isHindi ? 'खुला' : 'Open') : isHindi ? 'बंद' : 'Closed'}
              </span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Link
              to="/page/retailer-terms"
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/10 text-blue-100 hover:text-white hover:bg-white/20 text-[11px] font-bold truncate"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>{isHindi ? 'नीतियाँ' : 'Terms'}</span>}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-rose-500/20 text-rose-100 hover:bg-rose-500/35 border border-rose-400/25 text-[11px] font-bold"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>{t('shopkeeper:erp.logout')}</span>}
            </button>
          </div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 backdrop-blur-xl bg-white/88 border-b border-sky-100/90 shadow-xs px-4 lg:px-6 h-15 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 bg-white text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black text-slate-900 truncate">{activeTitle}</h1>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block truncate">
                {shopProfile?.name || user?.fullName} • {shopProfile?.retailerCode || 'RasahanHub B2C+B2B'}
              </p>
            </div>
          </div>

          <div className="relative flex-1 max-w-md hidden md:block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder={t('shopkeeper:erp.searchPlaceholder')}
              className="w-full h-10 pl-10 pr-4 rounded-xl border border-slate-200 bg-slate-50/80 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
            {searchFocused && searchMatches.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden z-50">
                {searchMatches.map((m, idx) => (
                  <button
                    key={`${m.tab}-${idx}`}
                    type="button"
                    onMouseDown={() => {
                      onTabChange(m.tab);
                      setGlobalQuery('');
                      setSearchFocused(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-sky-50 flex items-center justify-between gap-2 border-b border-slate-100 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{m.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">{m.subtitle}</div>
                    </div>
                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">
                      {m.type}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <LanguageSwitcher />

            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border ${
                wsStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              {wsStatus === 'connected' ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden xl:inline">{wsStatus === 'connected' ? (isHindi ? 'लाइव' : 'Live') : isHindi ? 'सिंक' : 'Sync'}</span>
            </span>

            <button
              type="button"
              onClick={() => onTabChange('support')}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold"
            >
              <HelpCircle className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden xl:inline">{t('shopkeeper:erp.helpSupport')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void qc.invalidateQueries();
              }}
              className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-blue-700 hover:bg-sky-50"
              title={isHindi ? 'डेटा ताज़ा करें' : 'Refresh Live Data'}
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative p-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-2xl shadow-2xl p-3 z-50 space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold text-slate-900">{t('shopkeeper:erp.notifications')}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onTabChange('notifications');
                      }}
                      className="text-[11px] font-bold text-blue-600 hover:underline"
                    >
                      {isHindi ? 'सभी देखें' : 'View all'}
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1.5">
                    {Array.isArray(notifications) && notifications.length > 0 ? (
                      notifications.slice(0, 6).map((n: { _id: string; title: string; titleHi?: string; message: string; messageHi?: string; isRead?: boolean }) => (
                        <div
                          key={n._id}
                          className={`p-2.5 rounded-xl border text-xs ${
                            n.isRead ? 'bg-white border-slate-100' : 'bg-sky-50/70 border-sky-200'
                          }`}
                        >
                          <div className="font-bold text-slate-900">{isHindi && n.titleHi ? n.titleHi : n.title}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">{isHindi && n.messageHi ? n.messageHi : n.message}</div>
                        </div>
                      ))
                    ) : (
                      <div className="text-xs text-slate-500 py-4 text-center">{t('shopkeeper:erp.noNotifications')}</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-left"
              >
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-600 to-sky-500 text-white text-xs font-black flex items-center justify-center shrink-0">
                  {(user?.fullName || 'R')[0]?.toUpperCase()}
                </div>
                <div className="hidden sm:block max-w-[110px]">
                  <div className="text-xs font-bold text-slate-900 truncate">{user?.fullName || 'Retailer'}</div>
                  <div className="text-[10px] text-slate-500 truncate">{roleCode.replace(/_/g, ' ')}</div>
                </div>
              </button>
              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2 z-50 space-y-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onTabChange('store_profile');
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 font-semibold text-slate-800"
                  >
                    {t('shopkeeper:erp.items.store_profile')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onTabChange('catalogue_overview');
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 font-semibold text-slate-800"
                  >
                    {t('shopkeeper:erp.items.product_catalogue')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onTabChange('staff');
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 font-semibold text-slate-800"
                  >
                    {t('shopkeeper:erp.items.staff')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onTabChange('settings');
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 font-semibold text-slate-800"
                  >
                    {t('shopkeeper:erp.items.settings')}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-rose-50 font-bold text-rose-600"
                  >
                    {t('shopkeeper:erp.logout')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto space-y-5">{children}</main>
      </div>
    </div>
  );
}
