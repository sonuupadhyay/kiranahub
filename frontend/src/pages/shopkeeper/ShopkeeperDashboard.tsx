import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Plus, Printer } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import {
  RetailerErpLayout,
  RetailerGlobalSearchItem,
} from '../../layouts/RetailerErpLayout';
import { Badge, Button, Card, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';
import { ShopkeeperCreditManagementPanel } from '../../components/ShopkeeperCreditManagementPanel';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';
import { AssignedAgreementsPanel } from '../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../components/PortalSupportDisputePanel';
import { RetailerOverviewModule } from './modules/RetailerOverviewModule';
import { RetailerWholesaleModule } from './modules/RetailerWholesaleModule';
import { RetailerOperationsModule } from './modules/RetailerOperationsModules';
import { RetailerStoreModule, StoreSubTab } from './modules/RetailerStoreModule';
import { RetailerCatalogueModule, CatalogueSubTab } from './modules/RetailerCatalogueModule';
import { RetailerInventoryModule, InventorySubTab } from './modules/RetailerInventoryModule';
import { RetailerB2cOrdersModule, B2cOrderSubTab } from './modules/RetailerB2cOrdersModule';
import { RetailerCustomerCrmModule, CrmSubTab } from './modules/RetailerCustomerCrmModule';
import { RetailerCreditManagementModule, CreditSubTab } from './modules/RetailerCreditManagementModule';
import { RetailerB2bMarketplaceModule, B2bMktSubTab } from './modules/RetailerB2bMarketplaceModule';
import { RetailerWholesalerCreditModule, WholesalerCreditSubTab } from './modules/RetailerWholesalerCreditModule';
import { RetailerFinanceSettlementModule, FinanceSubTab } from './modules/RetailerFinanceSettlementModule';
import { RetailerDeliveryManagementModule, DeliverySubTab } from './modules/RetailerDeliveryManagementModule';
import { RetailerReportsModule, ReportsSubTab } from './modules/RetailerReportsModule';
import { RetailerStaffModule, StaffSubTab } from './modules/RetailerStaffModule';
import { RetailerSettingsModule, SettingsSubTab } from './modules/RetailerSettingsModule';
import { B2B_WHOLESALER_MARKETPLACE_TAB_IDS, B2C_ORDER_MANAGEMENT_TAB_IDS, CUSTOMER_CREDIT_TAB_IDS, CUSTOMER_MANAGEMENT_TAB_IDS, DELIVERY_MANAGEMENT_TAB_IDS, FINANCE_SETTLEMENT_TAB_IDS, INVENTORY_MANAGEMENT_TAB_IDS, REPORTS_MODULE_TAB_IDS, SETTINGS_MODULE_TAB_IDS, STAFF_MANAGEMENT_TAB_IDS, STORE_MANAGEMENT_TAB_IDS, WHOLESALER_CREDIT_TAB_IDS } from '../../layouts/retailerNavConfig';

const CATALOGUE_MODULE_TABS = new Set([
  'catalogue_overview',
  'browse_master_products',
  'my_store_products',
  'add_new_product',
  'product_variants',
  'selling_price_mgmt',
  'product_discounts',
  'product_availability',
  'product_images',
  'pending_product_approvals',
  'inactive_products',
  'product_activity_history',
]);

const VALID_TABS = new Set([
  'overview',
  'analytics_summary',
  'store_overview',
  'store_profile',
  'store_branding',
  'store_address',
  'operating_hours',
  'store_holidays',
  'delivery_settings',
  'service_pincodes',
  'min_order_charges',
  'pickup_settings',
  'online_ordering',
  'store_preview',
  'store_visibility',
  'catalogue_overview',
  'browse_master_products',
  'my_store_products',
  'add_new_product',
  'product_variants',
  'selling_price_mgmt',
  'product_discounts',
  'product_availability',
  'product_images',
  'pending_product_approvals',
  'inactive_products',
  'product_activity_history',
  'inventory_overview',
  'current_stock',
  'add_stock',
  'stock_in',
  'stock_out',
  'stock_adjustment',
  'low_stock',
  'out_of_stock',
  'stock_transfer',
  'batch_management',
  'expiry_tracking',
  'inventory_history',
  'stock_valuation',
  'stock_reports',
  'inventory_settings',
  'b2c_order_dashboard',
  'b2c_new_orders',
  'b2c_pending_acceptance',
  'b2c_accepted_orders',
  'b2c_rejected_orders',
  'b2c_processing_orders',
  'b2c_packed_orders',
  'b2c_ready_for_pickup',
  'b2c_out_for_delivery',
  'b2c_delivered_orders',
  'b2c_cancelled_orders',
  'b2c_return_requests',
  'b2c_refund_management',
  'b2c_order_history',
  'b2c_order_reports',
  'b2c_order_settings',
  'crm_customer_dashboard',
  'crm_all_customers',
  'crm_new_customers',
  'crm_regular_customers',
  'crm_customer_profiles',
  'crm_purchase_history',
  'crm_sales_analytics',
  'crm_credit_eligibility',
  'crm_credit_outstanding',
  'crm_payment_history',
  'crm_customer_segments',
  'crm_customer_activity',
  'crm_customer_reports',
  'crm_customer_settings',
  'credit_dashboard',
  'credit_settings',
  'credit_customers',
  'active_credit_accounts',
  'credit_limit_management',
  'credit_transactions',
  'record_repayment',
  'repayment_history',
  'outstanding_balances',
  'upcoming_due_payments',
  'overdue_accounts',
  'credit_ledger',
  'customer_statements',
  'credit_reports_analytics',
  'credit_notifications',
  'credit_permissions',
  'pos',
  'b2c_orders',
  'customers',
  'wholesale_discover',
  'wholesale_catalog',
  'wholesale_orders',
  'wholesale_invoices',
  'products',
  'product_requests',
  'pricing',
  'inventory',
  'inventory_movements',
  'packaging',
  'delivery',
  'khata',
  'wholesale_credit',
  'commission',
  'finance',
  'promotions',
  'reports',
  'staff',
  'documents',
  'agreements',
  'notifications',
  'support',
  'settings',
  ...Array.from(B2B_WHOLESALER_MARKETPLACE_TAB_IDS),
  ...Array.from(WHOLESALER_CREDIT_TAB_IDS),
  ...Array.from(FINANCE_SETTLEMENT_TAB_IDS),
  ...Array.from(DELIVERY_MANAGEMENT_TAB_IDS),
  ...Array.from(REPORTS_MODULE_TAB_IDS),
  ...Array.from(STAFF_MANAGEMENT_TAB_IDS),
  ...Array.from(SETTINGS_MODULE_TAB_IDS),
]);

export function ShopkeeperDashboard() {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();

  const routeTab = useMemo(() => {
    const seg = location.pathname.replace(/^\/dashboard\/shopkeeper\/?/, '').split('/')[0];
    return seg && VALID_TABS.has(seg) ? seg : 'overview';
  }, [location.pathname]);

  const [activeTab, setActiveTab] = useState(routeTab);
  useEffect(() => {
    setActiveTab(routeTab);
  }, [routeTab]);

  const handleTabChange = (nextTab: string) => {
    const safeTab = VALID_TABS.has(nextTab) ? nextTab : 'overview';
    setActiveTab(safeTab);
    navigate(safeTab === 'overview' ? '/dashboard/shopkeeper' : `/dashboard/shopkeeper/${safeTab}`);
  };

  const [msg, setMsg] = useState('');
  const [msgTone, setMsgTone] = useState<'info' | 'error'>('info');
  const [orderNotes, setOrderNotes] = useState<Record<string, string>>({});

  const notifySuccess = (m: string) => {
    setMsgTone('info');
    setMsg(m);
  };
  const notifyError = (m: string) => {
    setMsgTone('error');
    setMsg(m);
  };

  // POS State
  const [posSearch, setPosSearch] = useState('');
  const [posCart, setPosCart] = useState<Array<{ productId: string; name: string; sellingPricePaise: number; quantity: number }>>([]);
  const [posPaymentMode, setPosPaymentMode] = useState<'cash' | 'upi' | 'online' | 'shopkeeper_credit'>('cash');
  const [posCustomerMobile, setPosCustomerMobile] = useState('');
  const [posDiscountRupees, setPosDiscountRupees] = useState('0');
  const [lastBill, setLastBill] = useState<{ billNumber: string; totalPaise: number; syncStatus: string } | null>(null);

  // New Product Form
  const [prodForm, setProdForm] = useState({
    name: '',
    brand: '',
    sku: '',
    packSize: '1 kg',
    categoryId: '',
    mrpRupees: '100',
    sellingRupees: '90',
    wholesaleRupees: '75',
    initialStock: '50',
    imageUrl: '',
  });

  // Master Catalogue Adopt State
  const [masterSearch, setMasterSearch] = useState('');
  const [selectedMaster, setSelectedMaster] = useState<{
    _id: string;
    name: string;
    nameI18n?: { hi?: string };
    brand: string;
    sku: string;
    packSize: string;
    unit: string;
    suggestedMrpPaise: number;
  } | null>(null);
  const [adoptSellingRupees, setAdoptSellingRupees] = useState('');
  const [adoptMrpRupees, setAdoptMrpRupees] = useState('');
  const [adoptStock, setAdoptStock] = useState('25');

  const { data: erpContext, error: erpContextErr } = useQuery({
    queryKey: ['shopkeeper-erp-context'],
    queryFn: async () => (await api.get('/shopkeeper/erp/context')).data.data,
    retry: false,
  });

  // If account is pending/rejected/suspended/not approved, redirect immediately to status screen
  useEffect(() => {
    const apiErr = erpContextErr as { response?: { status?: number; data?: { code?: string; message?: string } } } | null;
    if (
      apiErr?.response?.status === 403 &&
      ['SHOP_NOT_APPROVED', 'SHOP_RESTRICTED'].includes(apiErr.response.data?.code || '')
    ) {
      navigate('/registration-status', { replace: true });
    } else if (apiErr?.response?.status === 404 && apiErr.response.data?.code === 'SHOP_NOT_FOUND') {
      navigate('/register', { replace: true });
    }
  }, [erpContextErr, navigate]);

  const { data: shopData } = useQuery({
    queryKey: ['shopkeeper-shop'],
    queryFn: async () => (await api.get('/shopkeeper/shop')).data.data,
  });
  const shop = erpContext?.shop || shopData;

  const { data: products = [] } = useQuery({
    queryKey: ['shopkeeper-products'],
    queryFn: async () => (await api.get('/shopkeeper/products')).data.data,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['shopkeeper-orders'],
    queryFn: async () => (await api.get('/shopkeeper/orders')).data.data,
  });
  const { data: alerts } = useQuery({
    queryKey: ['shopkeeper-alerts'],
    queryFn: async () => (await api.get('/shopkeeper/inventory/alerts')).data.data,
  });
  const { data: posBills = [] } = useQuery({
    queryKey: ['shopkeeper-pos'],
    queryFn: async () => (await api.get('/shopkeeper/pos/bills')).data.data,
  });
  const { data: masterCatalogue = [] } = useQuery({
    queryKey: ['shopkeeper-master-catalogue', masterSearch],
    queryFn: async () =>
      (await api.get('/shopkeeper/master-catalogue', { params: { search: masterSearch || undefined } })).data.data,
  });
  const { data: productRequests = [] } = useQuery({
    queryKey: ['shopkeeper-product-requests'],
    queryFn: async () => (await api.get('/shopkeeper/product-requests')).data.data,
  });
  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get('/notifications')).data.data,
  });

  const filteredPosProducts = products.filter(
    (p: { name: string; sku: string; barcode?: string }) =>
      !posSearch ||
      p.name.toLowerCase().includes(posSearch.toLowerCase()) ||
      p.sku.toLowerCase().includes(posSearch.toLowerCase()) ||
      (p.barcode && p.barcode.includes(posSearch))
  );

  const addToPos = (prod: { _id: string; name: string; sellingPricePaise: number }) => {
    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod._id);
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [...prev, { productId: prod._id, name: prod.name, sellingPricePaise: prod.sellingPricePaise, quantity: 1 }];
    });
  };

  const submitPosBill = async () => {
    if (!posCart.length) return;
    try {
      const res = await api.post('/shopkeeper/pos/bills', {
        customerMobile: posCustomerMobile || undefined,
        items: posCart.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        discountPaise: toPaiseInput(Number(posDiscountRupees || 0)),
        paymentMode: posPaymentMode,
        clientGeneratedId: `POS-${Date.now()}`,
      });
      setLastBill(res.data.data);
      setPosCart([]);
      setPosCustomerMobile('');
      notifySuccess(`POS Bill #${res.data.data.billNumber} generated!`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['shopkeeper-pos'] }),
        qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }),
        qc.invalidateQueries({ queryKey: ['retailer-erp-dashboard'] }),
      ]);
    } catch (e) {
      notifyError(getApiError(e));
    }
  };

  const globalSearchItems = useMemo<RetailerGlobalSearchItem[]>(() => {
    const out: RetailerGlobalSearchItem[] = [];
    for (const tabId of VALID_TABS) {
      out.push({
        type: 'module',
        title: t(`shopkeeper:erp.items.${tabId}`),
        subtitle: t('shopkeeper:erp.portalLabel'),
        tab: tabId,
      });
    }
    for (const p of products.slice(0, 20)) {
      out.push({
        type: 'product',
        title: p.name,
        subtitle: `${p.sku} • ${formatINR(p.sellingPricePaise)}`,
        tab: 'products',
      });
    }
    for (const o of orders.slice(0, 15)) {
      out.push({
        type: 'order',
        title: o.orderNumber,
        subtitle: `${o.status} • ${formatINR(o.totalPaise)}`,
        tab: 'b2c_orders',
      });
    }
    return out;
  }, [products, orders, t]);

  const badges = useMemo(
    () => ({
      b2c_orders: orders.filter((o: { status: string }) => ['pending', 'pending_acceptance'].includes(o.status)).length || undefined,
      inventory: alerts?.lowStock?.length || undefined,
      service_pincodes: shop?.serviceablePincodes?.length || undefined,
      store_holidays: shop?.holidays?.length || undefined,
    }),
    [orders, alerts, shop]
  );

  return (
    <RetailerErpLayout
      activeTab={activeTab}
      onTabChange={handleTabChange}
      shopProfile={shop}
      permissions={erpContext?.permissions}
      isOwner={erpContext?.isOwner !== false}
      roleCode={erpContext?.roleCode || 'shop_owner'}
      badges={badges}
      globalSearchItems={globalSearchItems}
    >
      {msg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
            msgTone === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg('')} className="text-[11px] underline shrink-0">
            {isHindi ? 'बंद करें' : 'Dismiss'}
          </button>
        </div>
      )}

      {activeTab === 'overview' && <RetailerOverviewModule onNavigate={handleTabChange} />}

      {activeTab === 'analytics_summary' && (
        <div className="space-y-6">
          <RetailerOverviewModule onNavigate={handleTabChange} />
          <RoleAnalyticsPanel role="shopkeeper" />
        </div>
      )}

      {(activeTab === 'wholesale_discover' ||
        activeTab === 'wholesale_catalog' ||
        activeTab === 'wholesale_orders' ||
        activeTab === 'wholesale_invoices' ||
        activeTab === 'wholesale_credit') && (
        <RetailerWholesaleModule
          activeView={activeTab}
          onNavigate={handleTabChange}
          onSuccess={notifySuccess}
          onError={notifyError}
        />
      )}

      {(activeTab === 'pricing' ||
        activeTab === 'inventory_movements' ||
        activeTab === 'packaging' ||
        activeTab === 'delivery' ||
        activeTab === 'customers' ||
        activeTab === 'commission' ||
        activeTab === 'finance' ||
        activeTab === 'promotions' ||
        activeTab === 'reports' ||
        activeTab === 'staff' ||
        activeTab === 'documents' ||
        activeTab === 'settings') && (
        <RetailerOperationsModule
          view={activeTab}
          shop={shop}
          onSuccess={notifySuccess}
          onError={notifyError}
        />
      )}

      {activeTab === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-4 space-y-3">
            <input
              placeholder={t('shopkeeper:pos.scanOrSearch')}
              value={posSearch}
              onChange={(e) => setPosSearch(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto">
              {filteredPosProducts.map(
                (p: { _id: string; name: string; packSize: string; sellingPricePaise: number; inventory?: { availableStock: number } }) => (
                  <button
                    key={p._id}
                    type="button"
                    onClick={() => addToPos(p)}
                    className="text-left p-3 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/40"
                  >
                    <div className="text-xs font-bold text-slate-900 line-clamp-2">{p.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {p.packSize} • {isHindi ? 'स्टॉक:' : 'Stock:'} {p.inventory?.availableStock ?? 0}
                    </div>
                    <div className="text-sm font-black text-blue-700 mt-1">{formatINR(p.sellingPricePaise)}</div>
                  </button>
                )
              )}
            </div>
          </Card>

          <Card className="lg:col-span-5 p-4 space-y-3">
            <h3 className="font-extrabold text-base">{isHindi ? 'वर्तमान POS बिल' : 'Current POS Bill'}</h3>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {posCart.map((item) => (
                <div key={item.productId} className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded-lg">
                  <span>
                    {item.name} × {item.quantity}
                  </span>
                  <span className="font-bold">{formatINR(item.sellingPricePaise * item.quantity)}</span>
                </div>
              ))}
            </div>
            <input
              placeholder={t('shopkeeper:pos.customerMobile')}
              maxLength={10}
              value={posCustomerMobile}
              onChange={(e) => setPosCustomerMobile(e.target.value.replace(/\D/g, ''))}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={posPaymentMode}
                onChange={(e) => setPosPaymentMode(e.target.value as typeof posPaymentMode)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
              >
                <option value="cash">{t('common:paymentModes.cash')}</option>
                <option value="upi">{t('common:paymentModes.upi')}</option>
                <option value="online">{t('common:paymentModes.card')}</option>
                <option value="shopkeeper_credit">{t('common:paymentModes.shopkeeper_credit')}</option>
              </select>
              <input
                type="number"
                placeholder={isHindi ? 'छूट (₹)' : 'Discount (₹)'}
                value={posDiscountRupees}
                onChange={(e) => setPosDiscountRupees(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs"
              />
            </div>
            <div className="flex justify-between font-black text-base pt-2 border-t">
              <span>{t('shopkeeper:pos.billTotal')}</span>
              <span>
                {formatINR(
                  Math.max(
                    0,
                    posCart.reduce((s, i) => s + i.sellingPricePaise * i.quantity, 0) - toPaiseInput(Number(posDiscountRupees || 0))
                  )
                )}
              </span>
            </div>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={submitPosBill} disabled={posCart.length === 0}>
                {t('shopkeeper:pos.generateBill')}
              </Button>
              <Button variant="outline" onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
              </Button>
            </div>
            {lastBill && (
              <div className="p-2.5 rounded-xl bg-blue-50 text-xs font-bold text-blue-800">
                #{lastBill.billNumber} • {formatINR(lastBill.totalPaise)} ({lastBill.syncStatus})
              </div>
            )}
            <div className="pt-2 border-t">
              <p className="text-[11px] font-bold text-slate-400 uppercase mb-1">{t('shopkeeper:pos.recentBills')}</p>
              {posBills.slice(0, 5).map((b: { _id: string; billNumber: string; totalPaise: number; paymentMode: string }) => (
                <div key={b._id} className="flex justify-between text-xs py-1">
                  <span>
                    {b.billNumber} ({b.paymentMode})
                  </span>
                  <strong>{formatINR(b.totalPaise)}</strong>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'khata' && <ShopkeeperCreditManagementPanel shop={shop} onNotify={notifySuccess} />}

      {activeTab === 'b2c_orders' && (
        <div className="space-y-3">
          {!orders.length ? (
            <Card className="p-8 text-center text-sm text-slate-500">
              {isHindi ? 'कोई ग्राहक ऑर्डर अभी तक प्राप्त नहीं हुआ।' : 'No customer B2C orders found yet.'}
            </Card>
          ) : (
            orders.map(
              (o: {
                _id: string;
                orderNumber: string;
                totalPaise: number;
                status: string;
                paymentMode: string;
                statusHistory?: Array<{ status: string; timestamp: string; note?: string }>;
                buyerId?: { fullName: string; mobile: string };
              }) => {
                const transitionMap: Record<string, Array<{ status: string; label: string; variant?: 'primary' | 'outline' | 'danger' }>> = {
                  pending: [
                    { status: 'confirmed', label: isHindi ? 'पुष्टि करें' : 'Confirm', variant: 'outline' },
                    { status: 'accepted', label: t('common:actions.approve') },
                    { status: 'rejected', label: t('common:actions.reject'), variant: 'danger' },
                  ],
                  confirmed: [
                    { status: 'accepted', label: isHindi ? 'स्वीकार करें' : 'Accept' },
                    { status: 'processing', label: isHindi ? 'प्रोसेसिंग' : 'Processing', variant: 'outline' },
                    { status: 'packed', label: t('common:status.packed'), variant: 'outline' },
                  ],
                  accepted: [
                    { status: 'processing', label: isHindi ? 'प्रोसेसिंग' : 'Start Processing', variant: 'outline' },
                    { status: 'packed', label: t('common:status.packed') },
                  ],
                  processing: [
                    { status: 'packed', label: t('common:status.packed') },
                    { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
                  ],
                  packed: [
                    { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
                    { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                    { status: 'delivered', label: t('common:status.delivered') },
                  ],
                  ready_for_pickup: [
                    { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
                    { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                    { status: 'delivered', label: t('common:status.delivered') },
                  ],
                  dispatched: [
                    { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                    { status: 'delivered', label: t('common:status.delivered') },
                  ],
                  out_for_delivery: [{ status: 'delivered', label: t('common:status.delivered') }],
                };
                const validNext = transitionMap[o.status] || [];
                return (
                  <Card key={o._id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-extrabold text-slate-900">
                          {o.orderNumber} • {formatINR(o.totalPaise)}
                        </div>
                        <div className="text-xs text-slate-500">
                          {o.buyerId?.fullName} (+91 {o.buyerId?.mobile}) • {o.paymentMode}
                        </div>
                      </div>
                      <StatusPill status={o.status} />
                    </div>
                    {o.statusHistory && o.statusHistory.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                        {o.statusHistory.map((h, idx) => (
                          <span key={idx} className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200">
                            {h.status} ({formatDateIST(h.timestamp)})
                          </span>
                        ))}
                      </div>
                    )}
                    {validNext.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          value={orderNotes[o._id] || ''}
                          onChange={(e) => setOrderNotes({ ...orderNotes, [o._id]: e.target.value })}
                          placeholder={isHindi ? 'स्थिति नोट (वैकल्पिक)...' : 'Optional status note...'}
                          className="px-2.5 py-1.5 border rounded-xl text-xs min-w-[180px]"
                        />
                        {validNext.map((tr) => (
                          <Button
                            key={tr.status}
                            size="sm"
                            variant={tr.variant || 'primary'}
                            onClick={async () => {
                              try {
                                await api.patch(`/shopkeeper/orders/${o._id}/status`, {
                                  status: tr.status,
                                  ...(orderNotes[o._id]?.trim() ? { note: orderNotes[o._id].trim() } : {}),
                                });
                                setOrderNotes({ ...orderNotes, [o._id]: '' });
                                notifySuccess(`Order ${o.orderNumber} updated to ${tr.status.replace(/_/g, ' ')}`);
                                await qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] });
                              } catch (err) {
                                notifyError(getApiError(err));
                              }
                            }}
                          >
                            {tr.label}
                          </Button>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              }
            )
          )}
        </div>
      )}

      {(activeTab === 'products' || activeTab === 'product_requests') && (
        <div className="space-y-5">
          <Card className="p-5 border-blue-200 bg-gradient-to-r from-blue-50/60 to-white">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'मास्टर कैटलॉग से उत्पाद चुनें' : 'Select from Admin Master Catalogue'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'मास्टर उत्पाद चुनकर अपना स्टोर मूल्य व स्टॉक सेट करें — या नया उत्पाद स्वीकृति हेतु भेजें।'
                    : 'Adopt verified master products with your retail selling price & stock — or submit a missing SKU for Admin approval.'}
                </p>
              </div>
              <input
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                placeholder={isHindi ? 'नाम, SKU, ब्रांड खोजें...' : 'Search name, SKU, brand...'}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white min-w-[220px]"
              />
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
              {masterCatalogue.slice(0, 12).map(
                (mp: {
                  _id: string;
                  name: string;
                  nameI18n?: { hi?: string };
                  brand: string;
                  sku: string;
                  packSize: string;
                  unit: string;
                  suggestedMrpPaise: number;
                  alreadyListed?: boolean;
                }) => (
                  <div key={mp._id} className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{localizeField(mp.name, mp.nameI18n, isHindi ? 'hi' : 'en')}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {mp.brand} • {mp.packSize} • MRP {formatINR(mp.suggestedMrpPaise)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={mp.alreadyListed ? 'outline' : 'primary'}
                      disabled={mp.alreadyListed}
                      onClick={() => {
                        setSelectedMaster(mp);
                        const mrpR = String(Math.round((mp.suggestedMrpPaise || 0) / 100));
                        setAdoptMrpRupees(mrpR);
                        setAdoptSellingRupees(String(Math.max(1, Math.round(((mp.suggestedMrpPaise || 0) * 0.92) / 100))));
                      }}
                    >
                      {mp.alreadyListed ? (isHindi ? 'जोड़ा गया' : 'Added') : isHindi ? 'चुनें' : 'Select'}
                    </Button>
                  </div>
                )
              )}
            </div>

            {selectedMaster && (
              <form
                className="mt-3 p-3 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-end gap-2.5 text-xs"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api.post('/shopkeeper/products', {
                      masterProductId: selectedMaster._id,
                      mrpPaise: toPaiseInput(Number(adoptMrpRupees)),
                      sellingPricePaise: toPaiseInput(Number(adoptSellingRupees)),
                      initialStock: Number(adoptStock || 0),
                    });
                    setSelectedMaster(null);
                    notifySuccess(isHindi ? 'मास्टर उत्पाद स्टोर में जोड़ा गया!' : 'Master product added to your store!');
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }),
                      qc.invalidateQueries({ queryKey: ['shopkeeper-master-catalogue'] }),
                    ]);
                  } catch (err) {
                    notifyError(getApiError(err));
                  }
                }}
              >
                <div className="font-bold text-blue-950 mr-2">
                  {localizeField(selectedMaster.name, selectedMaster.nameI18n, isHindi ? 'hi' : 'en')} ({selectedMaster.packSize})
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">MRP ₹</label>
                  <input required type="number" value={adoptMrpRupees} onChange={(e) => setAdoptMrpRupees(e.target.value)} className="w-24 px-2 py-1.5 border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">{isHindi ? 'बिक्री मूल्य ₹' : 'Selling ₹'}</label>
                  <input required type="number" value={adoptSellingRupees} onChange={(e) => setAdoptSellingRupees(e.target.value)} className="w-24 px-2 py-1.5 border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">{isHindi ? 'प्रारंभिक स्टॉक' : 'Stock'}</label>
                  <input required type="number" value={adoptStock} onChange={(e) => setAdoptStock(e.target.value)} className="w-20 px-2 py-1.5 border rounded-lg bg-white" />
                </div>
                <Button type="submit" size="sm">
                  {isHindi ? 'स्टोर में जोड़ें' : 'Add to Store'}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedMaster(null)}>
                  {isHindi ? 'रद्द करें' : 'Cancel'}
                </Button>
              </form>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3 flex items-center gap-2">
              <Plus className="w-4 h-4" /> {isHindi ? 'खुदरा उत्पाद जोड़ें' : 'Add Retail Product'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/products', {
                    ...prodForm,
                    images: prodForm.imageUrl ? [prodForm.imageUrl] : [],
                    categoryId: prodForm.categoryId || categories[0]?._id,
                    mrpPaise: toPaiseInput(Number(prodForm.mrpRupees)),
                    sellingPricePaise: toPaiseInput(Number(prodForm.sellingRupees)),
                    wholesalePricePaise: prodForm.wholesaleRupees ? toPaiseInput(Number(prodForm.wholesaleRupees)) : undefined,
                    initialStock: Number(prodForm.initialStock),
                  });
                  notifySuccess(isHindi ? 'खुदरा उत्पाद जोड़ा गया!' : 'Retail product added!');
                  await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
                } catch (err) {
                  notifyError(getApiError(err));
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <input required placeholder={isHindi ? 'उत्पाद का नाम' : 'Product Name'} value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder={isHindi ? 'ब्रांड' : 'Brand'} value={prodForm.brand} onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder={isHindi ? 'SKU (अद्वितीय)' : 'SKU (unique)'} value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                {categories.map((c: { _id: string; name: string }) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input required type="number" placeholder="MRP (₹)" value={prodForm.mrpRupees} onChange={(e) => setProdForm({ ...prodForm, mrpRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder={isHindi ? 'बिक्री मूल्य (₹)' : 'Selling Price (₹)'} value={prodForm.sellingRupees} onChange={(e) => setProdForm({ ...prodForm, sellingRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-3">
                <ImageUploadInput
                  folder="kiranasetu/products"
                  value={prodForm.imageUrl}
                  onUploaded={(url) => setProdForm({ ...prodForm, imageUrl: url })}
                  label={isHindi ? 'उत्पाद चित्र अपलोड करें (Cloudinary)' : 'Upload Product Image (Cloudinary)'}
                />
              </div>
              <div className="sm:col-span-3 flex flex-wrap gap-2">
                <Button type="submit">{isHindi ? 'उत्पाद व स्टॉक जोड़ें' : 'Add Product & Stock'}</Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await api.post('/shopkeeper/product-requests', {
                        name: prodForm.name,
                        brand: prodForm.brand,
                        sku: prodForm.sku?.trim() || `REQ-${Date.now().toString(36).toUpperCase()}`,
                        categoryId: prodForm.categoryId || categories[0]?._id,
                        unit: 'pack',
                        packSize: prodForm.packSize,
                        suggestedMrpPaise: toPaiseInput(Number(prodForm.mrpRupees)),
                        sellerPricePaise: toPaiseInput(Number(prodForm.sellingRupees)),
                        initialStock: Number(prodForm.initialStock || 0),
                        images: prodForm.imageUrl ? [prodForm.imageUrl] : [],
                      });
                      notifySuccess(isHindi ? 'नया मास्टर उत्पाद अनुरोध एडमिन को भेजा गया!' : 'New product approval request sent to Admin!');
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-product-requests'] });
                    } catch (err) {
                      notifyError(getApiError(err));
                    }
                  }}
                >
                  {isHindi ? 'एडमिन स्वीकृति हेतु नया उत्पाद भेजें' : 'Submit New Product Request to Admin'}
                </Button>
              </div>
            </form>
          </Card>

          {productRequests.length > 0 && (
            <Card className="p-4 space-y-2 text-xs">
              <h4 className="font-extrabold text-sm text-slate-900">
                {isHindi ? 'मेरी मास्टर उत्पाद अनुरोध स्थिति' : 'My Submitted Product Requests'} ({productRequests.length})
              </h4>
              <div className="space-y-1.5">
                {productRequests.map((reqItem: { _id: string; name: string; brand: string; packSize: string; status: string; rejectionReason?: string }) => (
                  <div key={reqItem._id} className="p-2.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold">{reqItem.name}</span> ({reqItem.brand} • {reqItem.packSize})
                      {reqItem.rejectionReason && <p className="text-rose-700 font-semibold">{reqItem.rejectionReason}</p>}
                    </div>
                    <Badge tone={reqItem.status === 'approved' ? 'green' : reqItem.status === 'rejected' ? 'red' : 'amber'}>
                      {reqItem.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {activeTab === 'products' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {products.map((p: { _id: string; name: string; sku: string; sellingPricePaise: number; inventory?: { availableStock: number } }) => (
                <Card key={p._id} className="p-4 flex justify-between items-center text-sm">
                  <div>
                    <div className="font-bold">{p.name}</div>
                    <div className="text-xs text-slate-500">
                      {p.sku} • {isHindi ? 'उपलब्ध' : 'Avail'}: {p.inventory?.availableStock ?? 0}
                    </div>
                  </div>
                  <strong className="text-blue-700">{formatINR(p.sellingPricePaise)}</strong>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-4">
          {products.map(
            (p: { _id: string; name: string; inventory?: { availableStock: number; reservedStock: number; totalStock: number; damagedStock?: number } }) => (
              <Card key={p._id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-bold">{p.name}</div>
                  <div className="text-xs text-slate-500">
                    {isHindi ? 'कुल' : 'Total'}: {p.inventory?.totalStock ?? 0} | {isHindi ? 'आरक्षित' : 'Reserved'}:{' '}
                    {p.inventory?.reservedStock ?? 0} | {isHindi ? 'उपलब्ध' : 'Available'}:{' '}
                    <strong>{p.inventory?.availableStock ?? 0}</strong> | {isHindi ? 'क्षतिग्रस्त' : 'Damaged'}:{' '}
                    {p.inventory?.damagedStock ?? 0}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'stock_in', qty: 10 });
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
                    }}
                  >
                    {isHindi ? '+10 स्टॉक जोड़ें' : '+10 Stock In'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'damaged', qty: 1 });
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
                    }}
                  >
                    {isHindi ? '-1 क्षतिग्रस्त' : '-1 Damaged'}
                  </Button>
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {STORE_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerStoreModule
          activeSection={(activeTab === 'store_visibility' ? 'online_ordering' : activeTab) as StoreSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {CATALOGUE_MODULE_TABS.has(activeTab) && (
        <RetailerCatalogueModule
          activeSection={activeTab as CatalogueSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {INVENTORY_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerInventoryModule
          activeSection={activeTab as InventorySubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          onNavigateGlobalTab={(tab) => handleTabChange(tab)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {B2C_ORDER_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerB2cOrdersModule
          activeSection={activeTab as B2cOrderSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {CUSTOMER_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerCustomerCrmModule
          activeSection={activeTab as CrmSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {CUSTOMER_CREDIT_TAB_IDS.has(activeTab) && (
        <RetailerCreditManagementModule
          activeSection={activeTab as CreditSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {B2B_WHOLESALER_MARKETPLACE_TAB_IDS.has(activeTab) && (
        <RetailerB2bMarketplaceModule
          activeSection={activeTab as B2bMktSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {WHOLESALER_CREDIT_TAB_IDS.has(activeTab) && (
        <RetailerWholesalerCreditModule
          activeSection={activeTab as WholesalerCreditSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {FINANCE_SETTLEMENT_TAB_IDS.has(activeTab) && (
        <RetailerFinanceSettlementModule
          activeSection={activeTab as FinanceSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {DELIVERY_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerDeliveryManagementModule
          activeSection={activeTab as DeliverySubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {REPORTS_MODULE_TAB_IDS.has(activeTab) && (
        <RetailerReportsModule
          activeSection={activeTab as ReportsSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {STAFF_MANAGEMENT_TAB_IDS.has(activeTab) && (
        <RetailerStaffModule
          activeSection={activeTab as StaffSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          isHindi={isHindi}
          isOwner={erpContext?.isOwner !== false}
          permissions={erpContext?.permissions || []}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {SETTINGS_MODULE_TAB_IDS.has(activeTab) && (
        <RetailerSettingsModule
          activeSection={activeTab as SettingsSubTab}
          onNavigateSection={(sub) => handleTabChange(sub)}
          onNavigateGlobalTab={(tab) => handleTabChange(tab)}
          isHindi={isHindi}
          onNotifySuccess={notifySuccess}
          onNotifyError={notifyError}
        />
      )}

      {activeTab === 'agreements' && <AssignedAgreementsPanel onNotify={notifySuccess} />}

      {activeTab === 'notifications' && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.notifications')}</h3>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await api.patch('/notifications/read-all');
                await qc.invalidateQueries({ queryKey: ['notifications'] });
              }}
            >
              {t('shopkeeper:erp.markAllRead')}
            </Button>
          </div>
          {!notifications.length ? (
            <p className="text-xs text-slate-400 py-6 text-center">{t('shopkeeper:erp.noNotifications')}</p>
          ) : (
            <div className="space-y-2 text-xs">
              {notifications.map((n: { _id: string; title: string; titleHi?: string; message: string; messageHi?: string; createdAt: string; isRead?: boolean }) => (
                <div key={n._id} className={`p-3 rounded-xl border ${n.isRead ? 'border-slate-100 bg-white' : 'border-sky-200 bg-sky-50/70'}`}>
                  <div className="font-bold text-slate-900">{isHindi && n.titleHi ? n.titleHi : n.title}</div>
                  <div className="text-slate-600 mt-0.5">{isHindi && n.messageHi ? n.messageHi : n.message}</div>
                  <div className="text-[10px] text-slate-400 mt-1">{new Date(n.createdAt).toLocaleString()}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'support' && <PortalSupportDisputePanel portalRole="retailer" onNotify={notifySuccess} />}
    </RetailerErpLayout>
  );
}
